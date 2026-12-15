import WebSocket from 'ws';
import {
  encodeError,
  encodeGameEvent,
  encodeRoomPlayers,
  encodeSnapshot,
  encodeWelcome,
  RoomLifecycleState,
  type GameEvent,
  type GameSnapshot,
  type InputState,
  type RoomPlayerInfo,
} from '../../../shared/protocol.js';
import {
  COUNTDOWN_DURATION_SEC,
  FIXED_DT,
  MATCH_DURATION_SEC,
  SERVER_TICK_HZ,
  SNAPSHOT_HZ,
} from '../../../shared/arenaPhysics.js';

export interface ConnectedPlayer {
  id: number;
  name: string;
  colorIndex: number;
  ws: WebSocket;
  connected: boolean;
  score: number;
  tags: number;
  lastProcessedInputSeq: number;
  inputQueue: InputState[];
  latestInput: InputState;
}

export interface RoomOptions {
  roomCode: string;
  gameId: string;
  minPlayers: number;
  maxPlayers: number;
  countdownSeconds?: number;
  matchDurationSeconds?: number;
  onEmpty: (roomCode: string) => void;
}

/**
 * Abstract hub room abstraction handling player lifecycle, host assignment,
 * state machine transitions (LOBBY -> COUNTDOWN -> PLAYING -> GAME_OVER),
 * 30 Hz fixed simulation loop, and 20 Hz binary snapshot broadcast.
 */
export abstract class BaseGameRoom {
  public readonly roomCode: string;
  public readonly gameId: string;
  public readonly minPlayers: number;
  public readonly maxPlayers: number;
  public readonly createdAt: number = Date.now();

  protected readonly countdownDuration: number;
  protected readonly matchDuration: number;
  private readonly onEmpty: (roomCode: string) => void;

  protected players = new Map<number, ConnectedPlayer>();
  protected hostId = 0;
  protected state: RoomLifecycleState = RoomLifecycleState.LOBBY;
  protected stateTimer = 0;
  protected serverTick = 0;

  private nextPlayerId = 1;
  private tickInterval: NodeJS.Timeout | null = null;
  private snapshotInterval: NodeJS.Timeout | null = null;
  private lastTickTime = performance.now();
  private accumulator = 0;
  private destroyed = false;

  constructor(options: RoomOptions) {
    this.roomCode = options.roomCode;
    this.gameId = options.gameId;
    this.minPlayers = options.minPlayers;
    this.maxPlayers = options.maxPlayers;
    this.countdownDuration = options.countdownSeconds ?? COUNTDOWN_DURATION_SEC;
    this.matchDuration = options.matchDurationSeconds ?? MATCH_DURATION_SEC;
    this.onEmpty = options.onEmpty;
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
      tags: p.tags,
    }));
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
      colorIndex: colorIndex % 6,
      ws,
      connected: true,
      score: 0,
      tags: 0,
      lastProcessedInputSeq: 0,
      inputQueue: [],
      latestInput: { seq: 0, up: false, down: false, left: false, right: false, dash: false },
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

  public removePlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player) return;

    this.players.delete(playerId);
    this.onPlayerLeftRoom(player);

    if (this.players.size === 0) {
      this.destroy();
      this.onEmpty(this.roomCode);
      return;
    }

    // Reassign host if needed
    if (this.hostId === playerId) {
      const nextHost = this.players.values().next().value;
      this.hostId = nextHost ? nextHost.id : 0;
    }

    // End active match if fewer than minPlayers remain
    if (
      (this.state === RoomLifecycleState.COUNTDOWN || this.state === RoomLifecycleState.PLAYING) &&
      this.players.size < this.minPlayers
    ) {
      this.state = RoomLifecycleState.GAME_OVER;
      this.stateTimer = 0;
      this.broadcastSnapshot();
    }

    this.broadcastRoomPlayers();
  }

  public handleInput(playerId: number, input: InputState): void {
    const player = this.players.get(playerId);
    if (!player) return;

    // Drop duplicate or out-of-order stale sequence numbers
    if (input.seq <= player.lastProcessedInputSeq) return;

    // During COUNTDOWN, track live held directional state & ack sequence directly
    // while gating movement/dash until PLAYING begins.
    if (this.state === RoomLifecycleState.COUNTDOWN) {
      player.lastProcessedInputSeq = input.seq;
      player.latestInput = { ...input, dash: false };
      return;
    }

    if (this.state !== RoomLifecycleState.PLAYING) return;

    const lastQueued = player.inputQueue[player.inputQueue.length - 1];
    if (lastQueued && input.seq <= lastQueued.seq) return;

    // Bound queue to prevent memory abuse on bursts
    if (player.inputQueue.length >= 30) {
      player.inputQueue.shift();
    }
    player.inputQueue.push(input);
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
      player.lastProcessedInputSeq = 0;
      player.inputQueue.length = 0;
      player.latestInput = {
        seq: 0,
        up: false,
        down: false,
        left: false,
        right: false,
        dash: false,
      };
    }

    this.state = RoomLifecycleState.COUNTDOWN;
    this.stateTimer = this.countdownDuration;
    this.onMatchPrepare();
    this.broadcastRoomPlayers();
    this.broadcastSnapshot();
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
      player.lastProcessedInputSeq = 0;
      player.inputQueue.length = 0;
      player.latestInput = {
        seq: 0,
        up: false,
        down: false,
        left: false,
        right: false,
        dash: false,
      };
    }
    this.onReturnToLobby();
    this.broadcastRoomPlayers();
  }

  protected broadcastRoomPlayers(): void {
    const buf = encodeRoomPlayers({
      hostId: this.hostId,
      state: this.state,
      stateTimer: this.stateTimer,
      players: this.getPlayerSummaries(),
    });
    this.broadcastBinary(buf);
  }

  protected broadcastSnapshot(): void {
    const snap = this.buildSnapshot();
    this.broadcastBinary(encodeSnapshot(snap), true);
  }

  protected emitGameEvent(event: GameEvent): void {
    this.broadcastBinary(encodeGameEvent(event));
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
    if (this.tickInterval) return;

    this.lastTickTime = performance.now();
    // 30 Hz fixed simulation loop (with accumulator for drift stability)
    const tickMs = Math.round(1000 / SERVER_TICK_HZ);
    this.tickInterval = setInterval(() => {
      const now = performance.now();
      const elapsedSec = Math.min(0.25, (now - this.lastTickTime) / 1000);
      this.lastTickTime = now;
      this.accumulator += elapsedSec;

      while (this.accumulator >= FIXED_DT) {
        this.stepServerTick(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }
    }, tickMs);

    // 25 Hz separated network snapshot broadcast (decoupled from 30 Hz physics tick)
    const snapMs = Math.round(1000 / SNAPSHOT_HZ);
    this.snapshotInterval = setInterval(() => {
      if (
        this.state === RoomLifecycleState.COUNTDOWN ||
        this.state === RoomLifecycleState.PLAYING ||
        this.state === RoomLifecycleState.GAME_OVER
      ) {
        this.broadcastSnapshot();
      }
    }, snapMs);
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
        this.broadcastSnapshot();
      }
      return;
    }

    if (this.state === RoomLifecycleState.PLAYING) {
      this.stateTimer -= dt;
      this.onTick(dt);

      if (this.stateTimer <= 0) {
        this.stateTimer = 0;
        this.state = RoomLifecycleState.GAME_OVER;
        this.onMatchEnd();
        this.broadcastRoomPlayers();
        this.broadcastSnapshot();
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
  protected abstract onMatchPrepare(): void;
  protected abstract onMatchStart(): void;
  protected abstract onTick(dt: number): void;
  protected abstract onMatchEnd(): void;
  protected abstract onReturnToLobby(): void;
  protected abstract buildSnapshot(): GameSnapshot;
}
