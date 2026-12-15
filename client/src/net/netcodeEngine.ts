import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  FIXED_DT,
  INTERP_DELAY_MS,
  stepPlayerPhysics,
  type PhysicsBody,
} from '@shared/arenaPhysics';
import {
  PlayerSnapshotFlag,
  RoomLifecycleState,
  type GameSnapshot,
  type InputState,
  type SnapshotPlayer,
} from '@shared/protocol';

interface TimedSnapshot {
  receivedAt: number;
  snapshot: GameSnapshot;
}

export interface RenderedPlayerState {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dashCooldown: number;
  flags: number;
  score: number;
  isLocal: boolean;
}

export interface InterpolatedWorldState {
  gameState: RoomLifecycleState;
  stateTimeRemaining: number;
  orbHolderId: number;
  orbX: number;
  orbY: number;
  players: RenderedPlayerState[];
  pendingInputCount: number;
  lastReconcileCorrectionPx: number;
}

const RECONCILE_SNAP_THRESHOLD_PX = 2.0;
const MAX_SNAPSHOT_BUFFER = 40;

export class NetcodeEngine {
  private nextSeq = 1;
  private lastProcessedSeq = 0;
  private pendingInputs: InputState[] = [];
  private snapshotBuffer: TimedSnapshot[] = [];

  private predictedBody: PhysicsBody = {
    x: ARENA_WIDTH / 2,
    y: ARENA_HEIGHT / 2,
    vx: 0,
    vy: 0,
    dashTimer: 0,
    dashCooldown: 0,
    lastMoveX: 1,
    lastMoveY: 0,
  };

  private localFlags = 0;
  private localScore = 0;
  private initializedLocal = false;
  private lastGameState: RoomLifecycleState = RoomLifecycleState.LOBBY;
  private lastCorrectionPx = 0;

  public reset(): void {
    this.nextSeq = 1;
    this.lastProcessedSeq = 0;
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.initializedLocal = false;
    this.lastGameState = RoomLifecycleState.LOBBY;
    this.lastCorrectionPx = 0;
  }

  /**
   * Client-Side Prediction:
   * Assigns an incrementing sequence number, stores the input in the pending buffer,
   * and immediately steps the local physics body before server acknowledgment.
   */
  public applyLocalInput(rawInput: Omit<InputState, 'seq'>, canMove: boolean): InputState {
    const seq = this.nextSeq++;
    const input: InputState = { seq, ...rawInput };

    if (canMove && this.initializedLocal) {
      const hasDirectionOrDash =
        input.up || input.down || input.left || input.right || input.dash;
      const isMovingOrCooling =
        Math.hypot(this.predictedBody.vx, this.predictedBody.vy) > 0.05 ||
        this.predictedBody.dashTimer > 0 ||
        this.predictedBody.dashCooldown > 0;

      if (hasDirectionOrDash || isMovingOrCooling) {
        this.pendingInputs.push(input);
        if (this.pendingInputs.length > 90) {
          this.pendingInputs.shift();
        }
        stepPlayerPhysics(this.predictedBody, input, FIXED_DT);
      }
    }

    return input;
  }

  /**
   * Server Reconciliation + Snapshot Buffering:
   * Discards acknowledged inputs, compares server state + replayed unacknowledged inputs
   * against local prediction, and snaps if divergence exceeds threshold.
   */
  public pushSnapshot(snapshot: GameSnapshot, localPlayerId: number): void {
    const now = performance.now();
    this.snapshotBuffer.push({ receivedAt: now, snapshot });
    if (this.snapshotBuffer.length > MAX_SNAPSHOT_BUFFER) {
      this.snapshotBuffer.shift();
    }

    const serverLocal = snapshot.players.find((p) => p.id === localPlayerId);
    if (!serverLocal || !Number.isFinite(serverLocal.x) || !Number.isFinite(serverLocal.y)) return;

    this.localFlags = serverLocal.flags;
    this.localScore = serverLocal.score;

    const isFreshMatchStart =
      !this.initializedLocal ||
      (this.lastGameState !== RoomLifecycleState.COUNTDOWN &&
        snapshot.gameState === RoomLifecycleState.COUNTDOWN) ||
      (this.lastGameState === RoomLifecycleState.GAME_OVER &&
        snapshot.gameState === RoomLifecycleState.PLAYING);

    // Reset local prediction & sequence counters cleanly when a new match begins
    if (isFreshMatchStart) {
      this.initializedLocal = true;
      this.nextSeq = 1;
      this.lastProcessedSeq = 0;
      this.pendingInputs = [];
      this.predictedBody = this.bodyFromSnapshot(serverLocal);
      this.lastGameState = snapshot.gameState;
      this.lastCorrectionPx = 0;
      return;
    }

    // When transitioning COUNTDOWN -> PLAYING, keep nextSeq aligned with countdown acks
    // and initialize predicted body from the server's tick-0 spawn snapshot.
    if (
      this.lastGameState !== RoomLifecycleState.PLAYING &&
      snapshot.gameState === RoomLifecycleState.PLAYING
    ) {
      this.lastProcessedSeq = serverLocal.lastProcessedInputSeq;
      this.pendingInputs = [];
      this.predictedBody = this.bodyFromSnapshot(serverLocal);
      this.lastGameState = snapshot.gameState;
      this.lastCorrectionPx = 0;
      return;
    }

    this.lastGameState = snapshot.gameState;
    this.lastProcessedSeq = Math.max(this.lastProcessedSeq, serverLocal.lastProcessedInputSeq);

    // 1. Discard inputs already processed by the authoritative server
    this.pendingInputs = this.pendingInputs.filter(
      (inp) => inp.seq > this.lastProcessedSeq
    );

    if (snapshot.gameState !== RoomLifecycleState.PLAYING) {
      this.predictedBody = this.bodyFromSnapshot(serverLocal);
      this.lastCorrectionPx = 0;
      return;
    }

    // 2. Reconstruct authoritative state and replay remaining unacknowledged inputs
    const reconciled = this.bodyFromSnapshot(serverLocal, this.predictedBody);
    for (const pending of this.pendingInputs) {
      stepPlayerPhysics(reconciled, pending, FIXED_DT);
    }

    // 3. Snap if divergence exceeds threshold
    const dx = reconciled.x - this.predictedBody.x;
    const dy = reconciled.y - this.predictedBody.y;
    const divergence = Math.hypot(dx, dy);
    this.lastCorrectionPx = divergence;

    if (divergence > RECONCILE_SNAP_THRESHOLD_PX) {
      this.predictedBody = reconciled;
    } else {
      // Keep velocity and cooldown aligned even for sub-threshold differences
      this.predictedBody.vx = reconciled.vx;
      this.predictedBody.vy = reconciled.vy;
      this.predictedBody.dashCooldown = reconciled.dashCooldown;
      this.predictedBody.dashTimer = reconciled.dashTimer;
    }
  }

  /**
   * Builds the current frame's render world:
   * - Local player uses immediate predicted position (zero input lag)
   * - Remote players use entity interpolation ~80ms behind real time
   */
  public getWorldState(localPlayerId: number, nowMs: number = performance.now()): InterpolatedWorldState | null {
    if (this.snapshotBuffer.length === 0) return null;

    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    const latest = latestEntry.snapshot;
    const renderTime = nowMs - INTERP_DELAY_MS;

    // Locate surrounding snapshots [s0, s1] around renderTime
    let s0 = this.snapshotBuffer[0];
    let s1 = latestEntry;

    for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
      const a = this.snapshotBuffer[i];
      const b = this.snapshotBuffer[i + 1];
      if (a.receivedAt <= renderTime && b.receivedAt >= renderTime) {
        s0 = a;
        s1 = b;
        break;
      }
    }

    if (renderTime >= latestEntry.receivedAt) {
      s0 = latestEntry;
      s1 = latestEntry;
    }

    const span = s1.receivedAt - s0.receivedAt;
    const alpha = span > 0.001 ? Math.max(0, Math.min(1, (renderTime - s0.receivedAt) / span)) : 0;

    const s0ById = new Map<number, SnapshotPlayer>();
    for (const p of s0.snapshot.players) s0ById.set(p.id, p);

    const renderedPlayers: RenderedPlayerState[] = [];
    for (const p1 of s1.snapshot.players) {
      if (!Number.isFinite(p1.x) || !Number.isFinite(p1.y)) continue;

      if (p1.id === localPlayerId && this.initializedLocal) {
        const lx = Number.isFinite(this.predictedBody.x) ? this.predictedBody.x : p1.x;
        const ly = Number.isFinite(this.predictedBody.y) ? this.predictedBody.y : p1.y;
        renderedPlayers.push({
          id: p1.id,
          x: lx,
          y: ly,
          vx: Number.isFinite(this.predictedBody.vx) ? this.predictedBody.vx : 0,
          vy: Number.isFinite(this.predictedBody.vy) ? this.predictedBody.vy : 0,
          dashCooldown: this.predictedBody.dashCooldown,
          flags: this.localFlags,
          score: this.localScore,
          isLocal: true,
        });
        continue;
      }

      const p0 = s0ById.get(p1.id);
      if (p0 && Number.isFinite(p0.x) && Number.isFinite(p0.y)) {
        renderedPlayers.push({
          id: p1.id,
          x: p0.x + (p1.x - p0.x) * alpha,
          y: p0.y + (p1.y - p0.y) * alpha,
          vx: p0.vx + (p1.vx - p0.vx) * alpha,
          vy: p0.vy + (p1.vy - p0.vy) * alpha,
          dashCooldown: p1.dashCooldown,
          flags: p1.flags,
          score: p1.score,
          isLocal: false,
        });
      } else {
        renderedPlayers.push({
          id: p1.id,
          x: p1.x,
          y: p1.y,
          vx: p1.vx,
          vy: p1.vy,
          dashCooldown: p1.dashCooldown,
          flags: p1.flags,
          score: p1.score,
          isLocal: false,
        });
      }
    }

    // Interpolate orb smoothly, or lock onto carrier's rendered position
    const orbHolderId = latest.orbHolderId;
    let orbX = s0.snapshot.orbX + (s1.snapshot.orbX - s0.snapshot.orbX) * alpha;
    let orbY = s0.snapshot.orbY + (s1.snapshot.orbY - s0.snapshot.orbY) * alpha;
    if (orbHolderId !== 0) {
      const holder = renderedPlayers.find((p) => p.id === orbHolderId);
      if (holder) {
        orbX = holder.x;
        orbY = holder.y;
      }
    }

    return {
      gameState: latest.gameState,
      stateTimeRemaining: latest.stateTimeRemaining,
      orbHolderId,
      orbX,
      orbY,
      players: renderedPlayers,
      pendingInputCount: this.pendingInputs.length,
      lastReconcileCorrectionPx: this.lastCorrectionPx,
    };
  }

  private bodyFromSnapshot(snap: SnapshotPlayer, prev?: PhysicsBody): PhysicsBody {
    const isDashing = (snap.flags & PlayerSnapshotFlag.DASHING) !== 0;
    const activeThreshold = DASH_COOLDOWN_SEC - DASH_DURATION_SEC;
    const dashTimer =
      isDashing && snap.dashCooldown > activeThreshold
        ? snap.dashCooldown - activeThreshold
        : 0;

    return {
      x: snap.x,
      y: snap.y,
      vx: snap.vx,
      vy: snap.vy,
      dashTimer,
      dashCooldown: snap.dashCooldown,
      lastMoveX: prev?.lastMoveX ?? 1,
      lastMoveY: prev?.lastMoveY ?? 0,
    };
  }
}
