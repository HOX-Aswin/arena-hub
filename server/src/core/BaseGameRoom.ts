import WebSocket from 'ws';
import {
  DEFAULT_COUNTDOWN_SEC,
  DEFAULT_MATCH_DURATION_SEC,
  type GameDifficulty,
} from '../../../shared/games.js';
import {
  encodeError,
  encodeRoomPlayers,
  encodeServerGamePayload,
  encodeStateSync,
  encodeWelcome,
  RoomLifecycleState,
  type RoomPlayerInfo,
} from '../../../shared/protocol.js';

export interface ConnectedPlayer {
  id: number;
  name: string;
  colorIndex: number;
  ws: WebSocket;
  connected: boolean;
  score: number;
  cumulativeScore: number;
  tags: number;
}

export interface PlayerHistorySnapshot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface TimestampedHistoryFrame {
  timestamp: number;
  players: Map<number, PlayerHistorySnapshot>;
}

export interface RoomOptions {
  roomCode: string;
  gameId: string;
  minPlayers: number;
  maxPlayers: number;
  countdownSeconds?: number;
  matchDurationSeconds?: number;
  roundDurationSec?: number;
  roundsPerGame?: number;
  difficulty?: GameDifficulty;
  currentGameIndex?: number;
  totalGames?: number;
  tickHz?: number;
  snapshotHz?: number;
  onEmpty: (roomCode: string) => void;
  onMatchComplete?: (roundScores: Map<number, number>) => void;
  onRosterDirty?: () => void;
}

/**
 * Abstract hub room abstraction handling player lifecycle, host assignment,
 * state machine transitions (LOBBY -> COUNTDOWN -> PLAYING -> GAME_OVER),
 * event-driven or fixed-tick simulation loops, state sync broadcasts,
 * and a 350ms circular history buffer for lag compensation.
 */
export abstract class BaseGameRoom {
  public readonly roomCode: string;
  public readonly gameId: string;
  public readonly minPlayers: number;
  public readonly maxPlayers: number;
  public readonly createdAt: number = Date.now();

  protected readonly countdownDuration: number;
  protected readonly matchDuration: number;
  protected readonly roundsPerGame: number;
  protected readonly difficulty: GameDifficulty;
  protected readonly currentGameIndex: number;
  protected readonly totalGames: number;
  protected readonly tickHz: number;
  protected readonly snapshotHz: number;
  private readonly onEmpty: (roomCode: string) => void;
  private readonly onMatchComplete?: (roundScores: Map<number, number>) => void;
  private readonly onRosterDirty?: () => void;

  protected players = new Map<number, ConnectedPlayer>();
  protected hostId = 0;
  protected state: RoomLifecycleState = RoomLifecycleState.LOBBY;
  protected stateTimer = 0;
  protected serverTick = 0;
  protected currentRound = 1;
  protected managedByOrchestrator = false;

  private static readonly HISTORY_WINDOW_MS = 350;
  private static readonly MAX_HISTORY_FRAMES = 12;
  private static readonly MAX_REWIND_MS = 250;

  private nextPlayerId = 1;
  private tickInterval: NodeJS.Timeout | null = null;
  private snapshotInterval: NodeJS.Timeout | null = null;
  private lastTickTime = performance.now();
  private accumulator = 0;
  private destroyed = false;

  // Circular lag-compensation history buffer (~350ms / 12 frames)
  private historyBuffer: TimestampedHistoryFrame[] = [];
  private historyWriteIdx = 0;
  private historyCount = 0;

  constructor(options: RoomOptions) {
    this.roomCode = options.roomCode;
    this.gameId = options.gameId;
    this.minPlayers = options.minPlayers;
    this.maxPlayers = options.maxPlayers;
    this.countdownDuration = options.countdownSeconds ?? DEFAULT_COUNTDOWN_SEC;

    const nativeDuration = options.matchDurationSeconds ?? DEFAULT_MATCH_DURATION_SEC;
    this.matchDuration =
      options.roundDurationSec && options.roundDurationSec > 0
        ? options.roundDurationSec
        : nativeDuration;

    this.roundsPerGame = Math.max(1, options.roundsPerGame ?? 1);
    this.difficulty = options.difficulty ?? 'mixed';
    this.currentGameIndex = options.currentGameIndex ?? 0;
    this.totalGames = options.totalGames ?? 1;
    this.tickHz = options.tickHz ?? 20;
    this.snapshotHz = options.snapshotHz ?? 20;
    this.onEmpty = options.onEmpty;
    this.onMatchComplete = options.onMatchComplete;
    this.onRosterDirty = options.onRosterDirty;
  }

  public get playerCount(): number {
    return this.players.size;
  }

  public get currentState(): RoomLifecycleState {
    return this.state;
  }

  public get currentHostId(): number {
    return this.hostId;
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

  /**
   * Used by RoomController to mount persistent party room players directly into
   * a tournament game module and immediately start countdown/play.
   */
  public startOrchestratedMatch(players: ConnectedPlayer[], hostId: number): void {
    if (this.destroyed) return;
    this.managedByOrchestrator = true;
    this.hostId = hostId;
    this.players.clear();
    this.currentRound = 1;

    for (const p of players) {
      p.score = 0;
      p.tags = 0;
      this.players.set(p.id, p);
      this.onPlayerJoinedRoom(p);
    }

    this.state = RoomLifecycleState.COUNTDOWN;
    this.stateTimer = this.countdownDuration;
    this.historyBuffer = [];
    this.historyWriteIdx = 0;
    this.historyCount = 0;
    this.onMatchPrepare();
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
    this.ensureLoopsRunning();
  }

  public addPlayer(ws: WebSocket, rawName: string): ConnectedPlayer | null {
    if (this.destroyed) return null;

    if (this.players.size >= this.maxPlayers) {
      this.sendBinary(ws, encodeError(403, `Room ${this.roomCode} is full (${this.maxPlayers} max).`));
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

    this.onPlayerJoinedRoom(player);

    this.sendBinary(
      ws,
      encodeWelcome({
        playerId: id,
        hostId: this.hostId,
        roomCode: this.roomCode,
        gameId: this.gameId,
        state: this.state,
        stateTimer: this.stateTimer,
      })
    );

    this.broadcastRoomPlayers();
    this.ensureLoopsRunning();
    return player;
  }

  public removePlayer(playerId: number, newHostId?: number): void {
    const player = this.players.get(playerId);
    if (!player) return;

    this.players.delete(playerId);
    this.onPlayerLeftRoom(player);

    if (this.players.size === 0) {
      this.destroy();
      if (!this.managedByOrchestrator) {
        this.onEmpty(this.roomCode);
      }
      return;
    }

    if (newHostId !== undefined) {
      this.hostId = newHostId;
    } else if (this.hostId === playerId) {
      const nextHost = this.players.values().next().value;
      this.hostId = nextHost ? nextHost.id : 0;
    }

    if (
      (this.state === RoomLifecycleState.COUNTDOWN || this.state === RoomLifecycleState.PLAYING) &&
      this.players.size < this.minPlayers
    ) {
      this.endMatch();
      return;
    }

    if (!this.managedByOrchestrator) {
      this.broadcastRoomPlayers();
    }
  }

  public handlePlayerPayload(playerId: number, subType: number, payload: Uint8Array): void {
    const player = this.players.get(playerId);
    if (!player) return;
    this.onPlayerPayload(player, subType, payload);
  }

  public requestStartMatch(requesterId: number): void {
    if (requesterId !== this.hostId) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(403, 'Only the room host can start the match.'));
      return;
    }
    if (this.state !== RoomLifecycleState.LOBBY) return;
    if (this.players.size < this.minPlayers) {
      const p = this.players.get(requesterId);
      if (p) {
        this.sendBinary(
          p.ws,
          encodeError(400, `Need at least ${this.minPlayers} players to start.`)
        );
      }
      return;
    }

    for (const player of this.players.values()) {
      player.score = 0;
      player.tags = 0;
    }

    this.currentRound = 1;
    this.state = RoomLifecycleState.COUNTDOWN;
    this.stateTimer = this.countdownDuration;
    this.historyBuffer = [];
    this.historyWriteIdx = 0;
    this.historyCount = 0;
    this.onMatchPrepare();
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  public requestReturnToLobby(requesterId: number): void {
    if (requesterId !== this.hostId) {
      const p = this.players.get(requesterId);
      if (p) this.sendBinary(p.ws, encodeError(403, 'Only the host can return the room to lobby.'));
      return;
    }
    if (this.state !== RoomLifecycleState.GAME_OVER) return;

    this.state = RoomLifecycleState.LOBBY;
    this.stateTimer = 0;
    for (const player of this.players.values()) {
      player.score = 0;
      player.tags = 0;
    }
    this.historyBuffer = [];
    this.historyWriteIdx = 0;
    this.historyCount = 0;
    this.onReturnToLobby();
    this.broadcastRoomPlayers();
  }

  /**
   * Advances to the next round or ends the current game if all rounds completed.
   */
  protected advanceRoundOrEnd(): void {
    if (this.currentRound < this.roundsPerGame) {
      this.currentRound += 1;
      this.stateTimer = this.matchDuration;
      this.onMatchPrepare();
      this.onMatchStart();
      this.broadcastRoomPlayers();
      this.broadcastStateSync();
    } else {
      this.endMatch();
    }
  }

  protected endMatch(): void {
    if (this.state === RoomLifecycleState.GAME_OVER) return;
    this.stateTimer = 0;
    this.state = RoomLifecycleState.GAME_OVER;
    this.onMatchEnd();

    if (this.onMatchComplete) {
      const roundScores = new Map<number, number>();
      for (const p of this.players.values()) {
        roundScores.set(p.id, p.score);
      }
      this.onMatchComplete(roundScores);
      return;
    }

    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  protected broadcastRoomPlayers(): void {
    if (this.onRosterDirty) {
      this.onRosterDirty();
      return;
    }
    const buf = encodeRoomPlayers({
      hostId: this.hostId,
      state: this.state,
      stateTimer: this.stateTimer,
      players: this.getPlayerSummaries(),
    });
    this.broadcastBinary(buf);
  }

  protected broadcastStateSync(): void {
    const buf = encodeStateSync({
      serverTick: this.serverTick,
      serverTimeMs: Date.now(),
      gameState: this.state,
      stateTimeRemaining: Math.max(0, this.stateTimer),
      currentGameIndex: this.currentGameIndex,
      totalGames: this.totalGames,
      payload: this.buildStatePayload(),
    });
    this.broadcastBinary(buf, true);
  }

  protected broadcastGamePayload(subType: number, actorId: number, payload: Uint8Array): void {
    this.broadcastBinary(encodeServerGamePayload({ subType, actorId, payload }));
  }

  protected sendGamePayload(
    ws: WebSocket,
    subType: number,
    actorId: number,
    payload: Uint8Array
  ): void {
    this.sendBinary(ws, encodeServerGamePayload({ subType, actorId, payload }));
  }

  protected recordHistoryFrame(
    players: ReadonlyArray<PlayerHistorySnapshot>,
    timestamp: number = Date.now()
  ): void {
    if (this.state !== RoomLifecycleState.PLAYING) return;
    const playersMap = new Map<number, PlayerHistorySnapshot>();
    for (const p of players) {
      playersMap.set(p.id, { ...p });
    }

    const frame: TimestampedHistoryFrame = { timestamp, players: playersMap };
    if (this.historyBuffer.length < BaseGameRoom.MAX_HISTORY_FRAMES) {
      this.historyBuffer.push(frame);
      this.historyCount = this.historyBuffer.length;
    } else {
      this.historyBuffer[this.historyWriteIdx] = frame;
      this.historyWriteIdx = (this.historyWriteIdx + 1) % BaseGameRoom.MAX_HISTORY_FRAMES;
      this.historyCount = BaseGameRoom.MAX_HISTORY_FRAMES;
    }
  }

  public getRewoundPositions(
    clientTimestamp: number,
    clientPingMs: number
  ): Map<number, PlayerHistorySnapshot> {
    const now = Date.now();
    const halfRtt = Math.max(0, clientPingMs) * 0.5;
    const rawRewindMs =
      clientTimestamp > 0 && clientTimestamp <= now && now - clientTimestamp <= 1000
        ? Math.max(now - clientTimestamp, halfRtt)
        : halfRtt;
    const clampedRewindMs = Math.min(BaseGameRoom.MAX_REWIND_MS, Math.max(0, rawRewindMs));
    const targetTime = now - clampedRewindMs;

    const minValidTs = now - BaseGameRoom.HISTORY_WINDOW_MS;
    const frames: TimestampedHistoryFrame[] = [];
    for (let i = 0; i < this.historyCount; i++) {
      const idx =
        this.historyBuffer.length < BaseGameRoom.MAX_HISTORY_FRAMES
          ? i
          : (this.historyWriteIdx + i) % BaseGameRoom.MAX_HISTORY_FRAMES;
      const frame = this.historyBuffer[idx];
      if (frame && frame.timestamp >= minValidTs) {
        frames.push(frame);
      }
    }

    if (frames.length === 0) return new Map();
    if (targetTime <= frames[0].timestamp) return new Map(frames[0].players);
    const latest = frames[frames.length - 1];
    if (targetTime >= latest.timestamp) return new Map(latest.players);

    let f0 = frames[0];
    let f1 = latest;
    for (let i = 0; i < frames.length - 1; i++) {
      if (frames[i].timestamp <= targetTime && frames[i + 1].timestamp >= targetTime) {
        f0 = frames[i];
        f1 = frames[i + 1];
        break;
      }
    }

    const span = f1.timestamp - f0.timestamp;
    const alpha = span > 0.001 ? Math.max(0, Math.min(1, (targetTime - f0.timestamp) / span)) : 0;
    const rewound = new Map<number, PlayerHistorySnapshot>();

    for (const [id, p1] of f1.players.entries()) {
      const p0 = f0.players.get(id);
      if (!p0) {
        rewound.set(id, { ...p1 });
        continue;
      }
      rewound.set(id, {
        id,
        x: p0.x + (p1.x - p0.x) * alpha,
        y: p0.y + (p1.y - p0.y) * alpha,
        vx: p0.vx + (p1.vx - p0.vx) * alpha,
        vy: p0.vy + (p1.vy - p0.vy) * alpha,
        radius: p1.radius,
      });
    }

    return rewound;
  }

  protected broadcastBinary(buf: ArrayBuffer, dropIfBackpressured = false): void {
    for (const player of this.players.values()) {
      if (player.ws.readyState === WebSocket.OPEN) {
        if (dropIfBackpressured && player.ws.bufferedAmount > 65536) {
          continue;
        }
        player.ws.send(buf);
      }
    }
  }

  protected sendBinary(ws: WebSocket, buf: ArrayBuffer): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(buf);
    }
  }

  private ensureLoopsRunning(): void {
    if (this.tickInterval || this.tickHz <= 0) return;

    const fixedDt = 1 / this.tickHz;
    this.lastTickTime = performance.now();
    const tickMs = Math.max(10, Math.round(1000 / this.tickHz));
    this.tickInterval = setInterval(() => {
      const now = performance.now();
      const elapsedSec = Math.min(0.25, (now - this.lastTickTime) / 1000);
      this.lastTickTime = now;
      this.accumulator += elapsedSec;

      while (this.accumulator >= fixedDt) {
        this.stepServerTick(fixedDt);
        this.accumulator -= fixedDt;
      }
    }, tickMs);

    if (this.snapshotHz > 0) {
      const snapMs = Math.max(16, Math.round(1000 / this.snapshotHz));
      this.snapshotInterval = setInterval(() => {
        if (
          this.state === RoomLifecycleState.COUNTDOWN ||
          this.state === RoomLifecycleState.PLAYING
        ) {
          this.broadcastStateSync();
        }
      }, snapMs);
    }
  }

  private stepServerTick(dt: number): void {
    this.serverTick++;

    if (this.state === RoomLifecycleState.COUNTDOWN) {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = RoomLifecycleState.PLAYING;
        this.stateTimer = this.matchDuration;
        this.onMatchStart();
        this.broadcastRoomPlayers();
        this.broadcastStateSync();
      }
      return;
    }

    if (this.state === RoomLifecycleState.PLAYING) {
      this.stateTimer -= dt;
      this.onTick(dt);

      if (this.stateTimer <= 0) {
        this.advanceRoundOrEnd();
      }
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    if (this.snapshotInterval) {
      clearInterval(this.snapshotInterval);
      this.snapshotInterval = null;
    }
  }

  protected abstract onPlayerJoinedRoom(player: ConnectedPlayer): void;
  protected abstract onPlayerLeftRoom(player: ConnectedPlayer): void;
  protected abstract onPlayerPayload(
    player: ConnectedPlayer,
    subType: number,
    payload: Uint8Array
  ): void;
  protected abstract onMatchPrepare(): void;
  protected abstract onMatchStart(): void;
  protected abstract onTick(dt: number): void;
  protected abstract onMatchEnd(): void;
  protected abstract onReturnToLobby(): void;
  protected abstract buildStatePayload(): Uint8Array;
}
