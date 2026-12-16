import WebSocket from 'ws';
import {
  DEFAULT_ROOM_CONFIG,
  INTERMISSION_DURATION_SEC,
  sanitizeRoomConfig,
  type RoomMatchConfig,
  type TournamentState,
} from '../../../shared/games.js';
import {
  encodeError,
  encodeRoomConfigUpdated,
  encodeRoomPlayers,
  encodeStateSync,
  encodeTournamentState,
  encodeWelcome,
  RoomLifecycleState,
  type RoomPlayerInfo,
} from '../../../shared/protocol.js';
import type { BaseGameRoom, ConnectedPlayer } from './BaseGameRoom.js';
import type { GameRegistry } from './GameRegistry.js';

/**
 * TournamentOrchestrator / RoomController:
 * Owns persistent party room connections, host-configurable RoomMatchConfig,
 * multi-game playlist resolution (custom or Fisher-Yates random), intermission
 * transitions (5s), 2x final scoring, cumulative tournament scores, and lobby rematches.
 */
export class RoomController {
  public readonly roomCode: string;
  public readonly createdAt: number = Date.now();

  private players = new Map<number, ConnectedPlayer>();
  private hostId = 0;
  private nextPlayerId = 1;
  private config: RoomMatchConfig = { ...DEFAULT_ROOM_CONFIG };
  private state: RoomLifecycleState = RoomLifecycleState.LOBBY;
  private stateTimer = 0;

  private playlist: string[] = [];
  private currentGameIndex = 0;
  private activeGameRoom: BaseGameRoom | null = null;
  private intermissionTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(
    roomCode: string,
    private readonly registry: GameRegistry,
    private readonly onEmpty: (roomCode: string) => void
  ) {
    this.roomCode = roomCode;
  }

  public get playerCount(): number {
    return this.players.size;
  }

  public get maxPlayers(): number {
    return this.config.maxPlayers;
  }

  public get currentState(): RoomLifecycleState {
    return this.activeGameRoom ? this.activeGameRoom.currentState : this.state;
  }

  public get currentGameId(): string {
    return this.playlist[this.currentGameIndex] ?? '';
  }

  public get currentConfig(): RoomMatchConfig {
    return this.config;
  }

  public getPlayerSummaries(): RoomPlayerInfo[] {
    return Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      colorIndex: p.colorIndex,
      connected: p.connected,
      score: p.score,
      cumulativeScore: p.cumulativeScore,
      tags: p.tags,
    }));
  }

  public addPlayer(ws: WebSocket, rawName: string): ConnectedPlayer | null {
    if (this.destroyed) return null;

    if (this.players.size >= this.config.maxPlayers) {
      this.sendBinary(
        ws,
        encodeError(403, `Room ${this.roomCode} is full (${this.config.maxPlayers} max).`)
      );
      return null;
    }

    if (this.state !== RoomLifecycleState.LOBBY) {
      this.sendBinary(
        ws,
        encodeError(409, `Match in room ${this.roomCode} is already in progress.`)
      );
      return null;
    }

    const id = this.nextPlayerId++;
    const usedColors = new Set(Array.from(this.players.values()).map((p) => p.colorIndex));
    let colorIndex = 0;
    while (usedColors.has(colorIndex) && colorIndex < 16) {
      colorIndex++;
    }

    const cleanName = rawName.trim().slice(0, 20) || `Player ${id}`;
    const player: ConnectedPlayer = {
      id,
      name: cleanName,
      colorIndex: colorIndex % 8,
      ws,
      connected: true,
      score: 0,
      cumulativeScore: 0,
      tags: 0,
    };

    this.players.set(id, player);
    if (this.hostId === 0 || !this.players.has(this.hostId)) {
      this.hostId = id;
    }

    this.sendBinary(
      ws,
      encodeWelcome({
        playerId: id,
        hostId: this.hostId,
        roomCode: this.roomCode,
        gameId: this.currentGameId,
        state: this.state,
        stateTimer: this.stateTimer,
      })
    );
    this.sendBinary(ws, encodeRoomConfigUpdated(this.config));
    this.sendBinary(ws, encodeTournamentState(this.buildTournamentState()));

    this.broadcastRoomPlayers();
    return player;
  }

  public removePlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player) return;

    this.players.delete(playerId);

    if (this.players.size === 0) {
      this.destroy();
      this.onEmpty(this.roomCode);
      return;
    }

    if (this.hostId === playerId) {
      const nextHost = this.players.values().next().value;
      this.hostId = nextHost ? nextHost.id : 0;
    }

    if (this.activeGameRoom) {
      this.activeGameRoom.removePlayer(playerId, this.hostId);
    }

    this.broadcastRoomPlayers();
  }

  public updateConfig(requesterId: number, rawConfig: Partial<RoomMatchConfig>): void {
    if (requesterId !== this.hostId) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(403, 'Only the room host can update match settings.'));
      return;
    }

    if (this.state !== RoomLifecycleState.LOBBY) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(409, 'Cannot change settings while a match is running.'));
      return;
    }

    const sanitized = sanitizeRoomConfig(rawConfig, Math.max(2, this.players.size));
    // Keep only registered active game IDs if custom selection is sent
    const validIds = sanitized.selectedGameIds.filter((id) => {
      const entry = this.registry.get(id);
      return entry && entry.metadata.status === 'active';
    });

    this.config = {
      ...sanitized,
      selectedGameIds: validIds,
    };

    this.broadcastBinary(encodeRoomConfigUpdated(this.config));
    this.broadcastRoomPlayers();
  }

  public requestStartMatch(requesterId: number): void {
    if (requesterId !== this.hostId) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(403, 'Only the room host can start the match.'));
      return;
    }

    if (this.state !== RoomLifecycleState.LOBBY) return;

    const activeGames = this.registry.listActive();
    if (activeGames.length === 0) {
      const p = this.players.get(requesterId);
      if (p) {
        this.sendBinary(
          p.ws,
          encodeError(400, 'No game modules are registered in GameRegistry yet.')
        );
      }
      return;
    }

    const resolvedPlaylist = this.resolvePlaylist(activeGames.map((g) => g.id));
    if (resolvedPlaylist.length === 0) {
      const p = this.players.get(requesterId);
      if (p) {
        const msg =
          this.config.selectionMode === 'random'
            ? 'Select at least one category tag with active games to start.'
            : 'Select at least one game to start the match.';
        this.sendBinary(p.ws, encodeError(400, msg));
      }
      return;
    }

    // Check minimum player count across the selected playlist
    const minRequired = resolvedPlaylist.reduce((minAcc, gid) => {
      const meta = this.registry.get(gid)?.metadata;
      return Math.max(minAcc, meta?.minPlayers ?? 2);
    }, 2);

    if (this.players.size < minRequired) {
      const p = this.players.get(requesterId);
      if (p) {
        this.sendBinary(
          p.ws,
          encodeError(400, `Need at least ${minRequired} players to start this playlist.`)
        );
      }
      return;
    }

    this.playlist = resolvedPlaylist;
    this.currentGameIndex = 0;
    for (const p of this.players.values()) {
      p.score = 0;
      p.cumulativeScore = 0;
      p.tags = 0;
    }

    this.launchGameAtIndex(0);
  }

  public requestReturnToLobby(requesterId: number): void {
    if (requesterId !== this.hostId) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(403, 'Only the host can return the room to lobby.'));
      return;
    }

    if (this.state !== RoomLifecycleState.GAME_OVER) return;

    this.clearIntermissionTimer();
    this.destroyActiveGame();

    this.state = RoomLifecycleState.LOBBY;
    this.stateTimer = 0;
    this.playlist = [];
    this.currentGameIndex = 0;

    for (const p of this.players.values()) {
      p.score = 0;
      p.cumulativeScore = 0;
      p.tags = 0;
    }

    this.broadcastTournamentState();
    this.broadcastRoomPlayers();
  }

  public handlePlayerPayload(playerId: number, subType: number, payload: Uint8Array): void {
    if (!this.activeGameRoom) return;
    this.activeGameRoom.handlePlayerPayload(playerId, subType, payload);
  }

  private resolvePlaylist(availableIds: string[]): string[] {
    if (this.config.selectionMode === 'custom') {
      return this.config.selectedGameIds.filter((id) => availableIds.includes(id));
    }

    const allowedSet = new Set(this.config.allowedTags);
    const taggedPool = availableIds.filter((id) => {
      const tags = this.registry.get(id)?.metadata.tags ?? [];
      return tags.some((t) => allowedSet.has(t));
    });
    if (taggedPool.length === 0) {
      return [];
    }

    // Fisher-Yates shuffle exclusively from tag-matching modules
    const targetCount = this.config.randomGameCount;
    const queue: string[] = [];
    while (queue.length < targetCount) {
      const pool = [...taggedPool];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      // Avoid immediate back-to-back repeat across shuffle boundaries when >1 game exists
      if (queue.length > 0 && pool.length > 1 && pool[0] === queue[queue.length - 1]) {
        [pool[0], pool[1]] = [pool[1], pool[0]];
      }
      for (const id of pool) {
        queue.push(id);
        if (queue.length >= targetCount) break;
      }
    }
    return queue;
  }

  private launchGameAtIndex(index: number): void {
    this.clearIntermissionTimer();
    this.destroyActiveGame();

    const gameId = this.playlist[index];
    const entry = gameId ? this.registry.get(gameId) : undefined;
    if (!entry) {
      this.enterFinalPodium();
      return;
    }

    this.currentGameIndex = index;
    this.state = RoomLifecycleState.COUNTDOWN;

    const room = entry.createRoom(
      this.roomCode,
      () => {
        // Empty handling is owned by RoomController
      },
      {
        roundDurationSec: this.config.roundDurationSec,
        roundsPerGame: this.config.roundsPerGame,
        difficulty: this.config.difficulty,
        maxPlayers: this.config.maxPlayers,
        currentGameIndex: this.currentGameIndex,
        totalGames: this.playlist.length,
        onMatchComplete: (roundScores) => {
          this.handleGameComplete(roundScores);
        },
        onRosterDirty: () => {
          this.broadcastRoomPlayers();
        },
      }
    );

    this.activeGameRoom = room;
    this.broadcastTournamentState();
    room.startOrchestratedMatch(Array.from(this.players.values()), this.hostId);
  }

  private handleGameComplete(roundScores: Map<number, number>): void {
    const isFinalGame = this.currentGameIndex >= this.playlist.length - 1;
    const multiplier = this.config.scoringMode === 'double-final' && isFinalGame ? 2 : 1;

    for (const player of this.players.values()) {
      const earned = roundScores.get(player.id) ?? player.score;
      const weighted = Math.round(earned * multiplier);
      player.score = weighted;
      player.cumulativeScore += weighted;
    }

    this.destroyActiveGame();

    if (!isFinalGame && this.players.size >= 2) {
      this.startIntermission();
    } else {
      this.enterFinalPodium();
    }
  }

  private startIntermission(): void {
    this.state = RoomLifecycleState.INTERMISSION;
    this.stateTimer = INTERMISSION_DURATION_SEC;
    this.broadcastTournamentState();
    this.broadcastRoomPlayers();
    this.broadcastIntermissionSync();

    this.intermissionTimer = setInterval(() => {
      this.stateTimer = Math.max(0, this.stateTimer - 0.5);
      this.broadcastIntermissionSync();
      if (this.stateTimer <= 0) {
        this.clearIntermissionTimer();
        this.launchGameAtIndex(this.currentGameIndex + 1);
      }
    }, 500);
  }

  private enterFinalPodium(): void {
    this.clearIntermissionTimer();
    this.state = RoomLifecycleState.GAME_OVER;
    this.stateTimer = 0;
    this.broadcastTournamentState();
    this.broadcastRoomPlayers();
    this.broadcastIntermissionSync();
  }

  private broadcastIntermissionSync(): void {
    this.broadcastBinary(
      encodeStateSync({
        serverTick: 0,
        serverTimeMs: Date.now(),
        gameState: this.state,
        stateTimeRemaining: Math.max(0, this.stateTimer),
        currentGameIndex: this.currentGameIndex,
        totalGames: this.playlist.length,
        payload: new Uint8Array(0),
      })
    );
  }

  private buildTournamentState(): TournamentState {
    const cumulativeScores: Record<number, number> = {};
    for (const p of this.players.values()) {
      cumulativeScores[p.id] = p.cumulativeScore;
    }
    const totalGames = this.playlist.length;
    const isFinalGame = totalGames > 0 && this.currentGameIndex === totalGames - 1;
    return {
      currentGameIndex: this.currentGameIndex,
      totalGames,
      currentGameId: this.playlist[this.currentGameIndex] ?? '',
      nextGameId: this.playlist[this.currentGameIndex + 1] ?? '',
      currentRound: 1,
      totalRounds: this.config.roundsPerGame,
      isDoublePoints: this.config.scoringMode === 'double-final' && isFinalGame,
      cumulativeScores,
    };
  }

  private broadcastTournamentState(): void {
    this.broadcastBinary(encodeTournamentState(this.buildTournamentState()));
  }

  private broadcastRoomPlayers(): void {
    const effectiveState = this.activeGameRoom ? this.activeGameRoom.currentState : this.state;
    this.broadcastBinary(
      encodeRoomPlayers({
        hostId: this.hostId,
        state: effectiveState,
        stateTimer: this.stateTimer,
        players: this.getPlayerSummaries(),
      })
    );
  }

  private broadcastBinary(buf: ArrayBuffer): void {
    for (const p of this.players.values()) {
      if (p.ws.readyState === WebSocket.OPEN) {
        p.ws.send(buf);
      }
    }
  }

  private sendBinary(ws: WebSocket, buf: ArrayBuffer): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(buf);
    }
  }

  private clearIntermissionTimer(): void {
    if (this.intermissionTimer) {
      clearInterval(this.intermissionTimer);
      this.intermissionTimer = null;
    }
  }

  private destroyActiveGame(): void {
    if (this.activeGameRoom) {
      this.activeGameRoom.destroy();
      this.activeGameRoom = null;
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearIntermissionTimer();
    this.destroyActiveGame();
  }
}
