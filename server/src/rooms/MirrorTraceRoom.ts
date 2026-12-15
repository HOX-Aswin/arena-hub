import { MirrorTraceSub, type MirrorTraceSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface TraceRunner {
  x: number;
  steer: number; // -1, 0, 1
  alive: boolean;
  surviveAccum: number;
}

const TRACK_W = 1000;
const ROUND_RESET_SEC = 1.8;

export function sampleTrackCenter(y: number): number {
  const c =
    500 +
    195 * Math.sin(y * 0.0041) +
    95 * Math.sin(y * 0.0105 + 1.2) +
    45 * Math.cos(y * 0.0022);
  return Math.max(170, Math.min(TRACK_W - 170, c));
}

export class MirrorTraceRoom extends BaseGameRoom {
  private readonly baseSpeed: number;
  private readonly startHalfWidth: number;
  private readonly totalRounds: number;

  private round = 1;
  private roundResetTimer = 0;
  private scrollY = 0;
  private halfWidth = 135;
  private controlsInverted = false;
  private trackMirrored = false;
  private glitchWarning = false;
  private glitchLabel = '';
  private nextGlitchTimer = 8;
  private runners = new Map<number, TraceRunner>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const duration =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? overrides.roundDurationSec
        : 60;
    super({
      roomCode,
      gameId: 'mirror-trace',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: duration,
      roundDurationSec: duration,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 30,
      snapshotHz: 25,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.totalRounds = this.roundsPerGame;
    this.baseSpeed = this.difficulty === 'easy' ? 185 : this.difficulty === 'hard' ? 275 : 225;
    this.startHalfWidth = this.difficulty === 'easy' ? 160 : this.difficulty === 'hard' ? 115 : 135;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.runners.has(player.id)) {
      this.runners.set(player.id, {
        x: sampleTrackCenter(0),
        steer: 0,
        alive: true,
        surviveAccum: 0,
      });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.runners.delete(player.id);
    if (this.state !== 2) return;
    const alive = this.getAliveIds();
    if (alive.length <= 1) this.finishRound(alive[0]);
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupRound();
  }

  protected onMatchStart(): void {
    this.stateTimer = Math.max(45, this.matchDuration * this.totalRounds);
    this.broadcastStateSync();
  }

  protected onTick(dt: number): void {
    if (this.roundResetTimer > 0) {
      this.roundResetTimer -= dt;
      if (this.roundResetTimer <= 0) {
        if (this.round >= this.totalRounds) {
          this.endMatch();
          return;
        }
        this.round += 1;
        this.setupRound();
      }
      return;
    }

    this.scrollY += this.baseSpeed * dt;
    this.halfWidth = Math.max(76, this.halfWidth - dt * 1.15);

    // Synchronized global glitch every 7-9 seconds
    this.nextGlitchTimer -= dt;
    this.glitchWarning = this.nextGlitchTimer <= 1.2 && this.nextGlitchTimer > 0;
    if (this.glitchWarning && !this.glitchLabel) {
      this.glitchLabel = 'GLITCH INCOMING!';
    }

    if (this.nextGlitchTimer <= 0) {
      this.nextGlitchTimer = 7 + Math.random() * 2;
      this.glitchWarning = false;
      if (Math.random() < 0.55) {
        this.controlsInverted = !this.controlsInverted;
        this.glitchLabel = this.controlsInverted ? 'CONTROLS INVERTED!' : 'CONTROLS NORMAL';
      } else {
        this.trackMirrored = !this.trackMirrored;
        this.glitchLabel = this.trackMirrored ? 'TRACK MIRRORED!' : 'TRACK NORMAL';
      }
    }

    const center = sampleTrackCenter(this.scrollY);
    const steerSpeed = 380;
    let scoreChanged = false;
    let anyOut = false;

    for (const [id, r] of this.runners.entries()) {
      if (!r.alive) continue;
      const effectiveDir = this.controlsInverted ? -r.steer : r.steer;
      r.x += effectiveDir * steerSpeed * dt;

      if (Math.abs(r.x - center) > this.halfWidth) {
        r.alive = false;
        anyOut = true;
        continue;
      }

      r.surviveAccum += dt;
      if (r.surviveAccum >= 1.0) {
        r.surviveAccum -= 1.0;
        const p = this.players.get(id);
        if (p) {
          p.score += 25;
          scoreChanged = true;
        }
      }
    }

    if (scoreChanged || anyOut) {
      this.broadcastRoomPlayers();
    }
    if (anyOut) {
      const alive = this.getAliveIds();
      if (alive.length <= 1) {
        this.finishRound(alive[0]);
      }
    }
  }

  protected override advanceRoundOrEnd(): void {
    for (const id of this.getAliveIds()) {
      const p = this.players.get(id);
      if (p) p.score += 150;
    }
    this.endMatch();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || subType !== MirrorTraceSub.C_STEER) return;
    const tuple = unpackMsg<[number]>(payload);
    const r = this.runners.get(player.id);
    if (!r || !r.alive || !Array.isArray(tuple)) return;
    const val = Number(tuple[0]) || 0;
    r.steer = val < 0 ? -1 : val > 0 ? 1 : 0;
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.runners.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersOut: MirrorTraceSyncPayload['players'] = [];
    for (const p of this.players.values()) {
      const r = this.runners.get(p.id);
      if (!r) continue;
      playersOut.push([p.id, Math.round(r.x * 10), r.alive ? 1 : 0, p.score]);
    }
    const sync: MirrorTraceSyncPayload = {
      scrollY: Math.round(this.scrollY),
      halfWidth: Math.round(this.halfWidth),
      controlsInverted: this.controlsInverted,
      trackMirrored: this.trackMirrored,
      glitchWarning: this.glitchWarning,
      glitchLabel: this.glitchLabel,
      players: playersOut,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRound(): void {
    this.roundResetTimer = 0;
    this.scrollY = 0;
    this.halfWidth = this.startHalfWidth;
    this.controlsInverted = false;
    this.trackMirrored = false;
    this.glitchWarning = false;
    this.glitchLabel = '';
    this.nextGlitchTimer = 7 + Math.random() * 2;
    const startX = sampleTrackCenter(0);

    for (const id of this.players.keys()) {
      this.runners.set(id, {
        x: startX,
        steer: 0,
        alive: true,
        surviveAccum: 0,
      });
    }
    this.broadcastStateSync();
  }

  private finishRound(winnerId: number | undefined): void {
    if (winnerId) {
      const p = this.players.get(winnerId);
      if (p) p.score += 250;
    }
    this.broadcastRoomPlayers();
    this.roundResetTimer = ROUND_RESET_SEC;
  }

  private getAliveIds(): number[] {
    const out: number[] = [];
    for (const [id, r] of this.runners.entries()) {
      if (r.alive && this.players.has(id)) out.push(id);
    }
    return out;
  }
}
