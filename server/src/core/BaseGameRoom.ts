import WebSocket from 'ws';
import {
  encodeError,
  encodeGameEvent,
  encodeRoomPlayers,
  encodeSnapshot,
  encodeWelcome,
  quantizePlayer,
  RoomLifecycleState,
  type GameEvent,
  type GameSnapshot,
  type InputState,
  type QuantizedPlayerTuple,
  type RoomPlayerInfo,
} from '../../../shared/protocol.js';
import {
  COUNTDOWN_DURATION_SEC,
  FIXED_DT,
  INTERP_DELAY_MS,
  MATCH_DURATION_SEC,
  PLAYER_RADIUS,
  SERVER_TICK_HZ,
  SNAPSHOT_HZ,
} from '../../../shared/arenaPhysics.js';

export interface PlayerHitboxSnapshot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface TimestampedHistoryFrame {
  timestamp: number;
  players: Map<number, PlayerHitboxSnapshot>;
}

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

  private static readonly KEYFRAME_INTERVAL_TICKS = 30;
  private static readonly HISTORY_WINDOW_MS = 350;
  private static readonly MAX_HISTORY_FRAMES = 12;
  private static readonly MAX_REWIND_MS = 250;

  private nextPlayerId = 1;
  private tickInterval: NodeJS.Timeout | null = null;
  private snapshotInterval: NodeJS.Timeout | null = null;
  private lastTickTime = performance.now();
  private accumulator = 0;
  private destroyed = false;

  // Delta compression tracking
  private lastSentQuantized = new Map<number, QuantizedPlayerTuple>();
  private snapshotBroadcastCount = 0;
  private forceKeyframe = true;

  // Circular lag-compensation history buffer (~350ms / 12 ticks)
  private historyBuffer: TimestampedHistoryFrame[] = [];
  private historyWriteIdx = 0;
  private historyCount = 0;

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
    this.forceKeyframe = true;
    this.ensureLoopsRunning();
    return player;
  }

  public removePlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player) return;

    this.players.delete(playerId);
    this.lastSentQuantized.delete(playerId);
    this.forceKeyframe = true;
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
      this.broadcastSnapshot(true);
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
    this.lastSentQuantized.clear();
    this.snapshotBroadcastCount = 0;
    this.historyBuffer = [];
    this.historyWriteIdx = 0;
    this.historyCount = 0;
    this.forceKeyframe = true;
    this.onMatchPrepare();
    this.broadcastRoomPlayers();
    this.broadcastSnapshot(true);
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
    this.lastSentQuantized.clear();
    this.historyBuffer = [];
    this.historyWriteIdx = 0;
    this.historyCount = 0;
    this.forceKeyframe = true;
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

  protected broadcastSnapshot(forceKeyframeOverride = false): void {
    const snap = this.buildSnapshot();
    this.recordHistoryFrame(snap);

    const isKeyframe =
      forceKeyframeOverride ||
      this.forceKeyframe ||
      this.snapshotBroadcastCount % BaseGameRoom.KEYFRAME_INTERVAL_TICKS === 0;

    this.snapshotBroadcastCount++;
    this.forceKeyframe = false;

    if (isKeyframe) {
      this.lastSentQuantized.clear();
      for (const p of snap.players) {
        this.lastSentQuantized.set(p.id, quantizePlayer(p));
      }
      this.broadcastBinary(encodeSnapshot({ ...snap, isKeyframe: true }), true);
      return;
    }

    const changedPlayers = [];
    for (const p of snap.players) {
      const nextQ = quantizePlayer(p);
      const prevQ = this.lastSentQuantized.get(p.id);
      if (
        !prevQ ||
        prevQ[1] !== nextQ[1] ||
        prevQ[2] !== nextQ[2] ||
        prevQ[3] !== nextQ[3] ||
        prevQ[4] !== nextQ[4] ||
        prevQ[5] !== nextQ[5] ||
        prevQ[6] !== nextQ[6] ||
        prevQ[8] !== nextQ[8]
      ) {
        this.lastSentQuantized.set(p.id, nextQ);
        changedPlayers.push(p);
      }
    }

    this.broadcastBinary(
      encodeSnapshot({
        ...snap,
        isKeyframe: false,
        players: changedPlayers,
      }),
      true
    );
  }

  protected getPlayerHitboxRadius(): number {
    return PLAYER_RADIUS;
  }

  private recordHistoryFrame(snap: GameSnapshot): void {
    if (snap.gameState !== RoomLifecycleState.PLAYING) return;
    const radius = this.getPlayerHitboxRadius();
    const playersMap = new Map<number, PlayerHitboxSnapshot>();
    for (const p of snap.players) {
      playersMap.set(p.id, {
        id: p.id,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        radius,
      });
    }

    const frame: TimestampedHistoryFrame = {
      timestamp: snap.serverTimeMs,
      players: playersMap,
    };

    if (this.historyBuffer.length < BaseGameRoom.MAX_HISTORY_FRAMES) {
      this.historyBuffer.push(frame);
      this.historyCount = this.historyBuffer.length;
    } else {
      this.historyBuffer[this.historyWriteIdx] = frame;
      this.historyWriteIdx = (this.historyWriteIdx + 1) % BaseGameRoom.MAX_HISTORY_FRAMES;
      this.historyCount = BaseGameRoom.MAX_HISTORY_FRAMES;
    }
  }

  /**
   * Rewinds player hitbox positions for server-side lag compensation (max 250ms).
   * Used by hit-scan/projectile games (e.g. Neon Tanks, Quick Draw) to validate hits
   * against where targets were on the shooter's screen.
   */
  public getRewoundPositions(
    clientTimestamp: number,
    clientPingMs: number
  ): Map<number, PlayerHitboxSnapshot> {
    const now = Date.now();
    const halfRtt = Math.max(0, clientPingMs) * 0.5;
    const rawRewindMs =
      clientTimestamp > 0 && clientTimestamp <= now && now - clientTimestamp <= 1000
        ? Math.max(now - clientTimestamp, halfRtt)
        : halfRtt + INTERP_DELAY_MS;
    const clampedRewindMs = Math.min(BaseGameRoom.MAX_REWIND_MS, Math.max(0, rawRewindMs));
    const targetTime = now - clampedRewindMs;

    // Collect valid frames within the 350ms history window in chronological order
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

    if (frames.length === 0) {
      const fallback = new Map<number, PlayerHitboxSnapshot>();
      const radius = this.getPlayerHitboxRadius();
      for (const p of this.buildSnapshot().players) {
        fallback.set(p.id, { id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy, radius });
      }
      return fallback;
    }

    if (targetTime <= frames[0].timestamp) {
      return new Map(frames[0].players);
    }

    const latest = frames[frames.length - 1];
    if (targetTime >= latest.timestamp) {
      return new Map(latest.players);
    }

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
    const rewound = new Map<number, PlayerHitboxSnapshot>();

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
        this.broadcastSnapshot(true);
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
        this.broadcastSnapshot(true);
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
