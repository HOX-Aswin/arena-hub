import { GravityWellsSub, type GravitySyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface GravityPlayerBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ix: number;
  iy: number;
  lastSeq: number;
  alive: boolean;
}

interface GravityWell {
  orbitRadius: number;
  angle: number;
  angularSpeed: number;
  mass: number;
  x: number;
  y: number;
}

const ARENA_RADIUS = 440;
const PLAYER_RADIUS = 18;
const THRUST_ACCEL = 880;
const BOMB_FUSE_SEC = 15;
const TAG_IMMUNITY_SEC = 0.65;
const ROUND_RESET_PAUSE = 1.8;

export class GravityWellsRoom extends BaseGameRoom {
  private readonly totalRounds: number;
  private round = 1;
  private roundResetTimer = 0;

  private bodies = new Map<number, GravityPlayerBody>();
  private wells: GravityWell[] = [];
  private overchargedId = 0;
  private bombTimer = BOMB_FUSE_SEC;
  private tagImmunity = 0;
  private lastSentQuantized = new Map<number, string>();
  private tickCounter = 0;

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
      gameId: 'gravity-wells',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: duration,
      roundDurationSec: duration,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 25,
      snapshotHz: 25,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.totalRounds = this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.bodies.has(player.id)) {
      this.bodies.set(player.id, {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ix: 0,
        iy: 0,
        lastSeq: 0,
        alive: true,
      });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.bodies.delete(player.id);
    this.lastSentQuantized.delete(player.id);
    if (this.state !== 2) return;

    if (player.id === this.overchargedId) {
      this.assignRandomOvercharged();
    }
    const alive = this.getAliveIds();
    if (alive.length <= 1) {
      this.finishRound(alive[0]);
    }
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
    this.tickCounter++;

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

    // Shift gravity wells
    for (const w of this.wells) {
      w.angle += w.angularSpeed * dt;
      w.x = Math.cos(w.angle) * w.orbitRadius;
      w.y = Math.sin(w.angle) * w.orbitRadius;
    }

    // Integrate physics for alive players
    const dragFactor = Math.pow(0.96, dt * 25);
    for (const body of this.bodies.values()) {
      if (!body.alive) continue;

      let ax = body.ix * THRUST_ACCEL;
      let ay = body.iy * THRUST_ACCEL;

      for (const w of this.wells) {
        const dx = w.x - body.x;
        const dy = w.y - body.y;
        const distSq = Math.max(2600, dx * dx + dy * dy);
        const dist = Math.sqrt(distSq);
        const pull = (w.mass * 24000) / distSq;
        ax += (dx / dist) * pull;
        ay += (dy / dist) * pull;
      }

      body.vx = (body.vx + ax * dt) * dragFactor;
      body.vy = (body.vy + ay * dt) * dragFactor;

      const speed = Math.hypot(body.vx, body.vy);
      if (speed > 460) {
        body.vx = (body.vx / speed) * 460;
        body.vy = (body.vy / speed) * 460;
      }

      body.x += body.vx * dt;
      body.y += body.vy * dt;

      // Circular arena boundary bounce
      const maxR = ARENA_RADIUS - PLAYER_RADIUS;
      const r = Math.hypot(body.x, body.y);
      if (r > maxR && r > 0.001) {
        const nx = body.x / r;
        const ny = body.y / r;
        body.x = nx * maxR;
        body.y = ny * maxR;
        const dot = body.vx * nx + body.vy * ny;
        if (dot > 0) {
          body.vx -= 1.65 * dot * nx;
          body.vy -= 1.65 * dot * ny;
        }
      }
    }

    // Player-to-player bounce & Overcharged tag transfer
    if (this.tagImmunity > 0) this.tagImmunity = Math.max(0, this.tagImmunity - dt);

    const aliveIds = this.getAliveIds();
    for (let i = 0; i < aliveIds.length; i++) {
      for (let j = i + 1; j < aliveIds.length; j++) {
        const idA = aliveIds[i];
        const idB = aliveIds[j];
        const a = this.bodies.get(idA);
        const b = this.bodies.get(idB);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = PLAYER_RADIUS * 2;
        if (dist < minDist && dist > 0.001) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (minDist - dist) * 0.5;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          // Impulse exchange
          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const imp = -vn * 0.9;
            a.vx -= imp * nx;
            a.vy -= imp * ny;
            b.vx += imp * nx;
            b.vy += imp * ny;
          }

          if (this.tagImmunity <= 0) {
            if (idA === this.overchargedId) {
              this.transferCharge(idA, idB);
            } else if (idB === this.overchargedId) {
              this.transferCharge(idB, idA);
            }
          }
        }
      }
    }

    // Countdown Overcharged 15s bomb
    this.bombTimer -= dt;
    if (this.bombTimer <= 0) {
      const victimBody = this.bodies.get(this.overchargedId);
      const victim = this.players.get(this.overchargedId);
      if (victimBody) {
        victimBody.alive = false;
      }
      this.broadcastGamePayload(
        GravityWellsSub.S_EVENT,
        this.overchargedId,
        packMsg({ kind: 'boom', actorId: this.overchargedId, targetId: this.overchargedId })
      );

      for (const p of this.players.values()) {
        if (p.id !== victim?.id && this.bodies.get(p.id)?.alive) {
          p.score += 150;
        }
      }
      this.broadcastRoomPlayers();

      const remaining = this.getAliveIds();
      if (remaining.length <= 1) {
        this.finishRound(remaining[0]);
      } else {
        this.assignRandomOvercharged();
      }
    }
  }

  protected override advanceRoundOrEnd(): void {
    // Score alive survivors if global clock ends
    for (const id of this.getAliveIds()) {
      const p = this.players.get(id);
      if (p) p.score += 100;
    }
    this.endMatch();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || subType !== GravityWellsSub.C_INPUT) return;
    const tuple = unpackMsg<[number, number, number]>(payload);
    if (!Array.isArray(tuple) || tuple.length < 3) return;
    const body = this.bodies.get(player.id);
    if (!body || !body.alive) return;

    const seq = Math.max(0, Math.round(Number(tuple[0]) || 0));
    let ix = Math.max(-100, Math.min(100, Number(tuple[1]) || 0)) / 100;
    let iy = Math.max(-100, Math.min(100, Number(tuple[2]) || 0)) / 100;
    const mag = Math.hypot(ix, iy);
    if (mag > 1) {
      ix /= mag;
      iy /= mag;
    }
    body.ix = ix;
    body.iy = iy;
    if (seq > body.lastSeq) body.lastSeq = seq;
  }

  protected onMatchEnd(): void {
    // Complete
  }

  protected onReturnToLobby(): void {
    this.bodies.clear();
    this.lastSentQuantized.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const isKeyframe = this.tickCounter % 25 === 0 || this.state !== 2;
    const playersOut: GravitySyncPayload['players'] = [];

    for (const p of this.players.values()) {
      const b = this.bodies.get(p.id);
      if (!b) continue;
      const qx = Math.round(b.x * 10);
      const qy = Math.round(b.y * 10);
      const qvx = Math.round(b.vx * 10);
      const qvy = Math.round(b.vy * 10);
      const flags = (b.alive ? 1 : 0) | (p.id === this.overchargedId ? 2 : 0);
      const tuple: GravitySyncPayload['players'][number] = [
        p.id,
        qx,
        qy,
        qvx,
        qvy,
        b.lastSeq,
        flags,
        p.score,
      ];
      const key = tuple.join(',');
      if (isKeyframe || this.lastSentQuantized.get(p.id) !== key) {
        this.lastSentQuantized.set(p.id, key);
        playersOut.push(tuple);
      }
    }

    const sync: GravitySyncPayload = {
      tick: this.tickCounter,
      kf: isKeyframe,
      wells: this.wells.map((w) => [Math.round(w.x * 10), Math.round(w.y * 10), Math.round(w.mass * 10)]),
      overchargedId: this.overchargedId,
      bombTimer: Math.max(0, Math.round(this.bombTimer * 10)),
      players: playersOut,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRound(): void {
    this.roundResetTimer = 0;
    this.lastSentQuantized.clear();
    const ids = Array.from(this.players.keys());
    const n = Math.max(1, ids.length);
    for (let i = 0; i < ids.length; i++) {
      const angle = (i / n) * Math.PI * 2;
      const r = ARENA_RADIUS * 0.62;
      this.bodies.set(ids[i], {
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        ix: 0,
        iy: 0,
        lastSeq: 0,
        alive: true,
      });
    }

    const wellCount = this.difficulty === 'easy' ? 2 : 3;
    const massBase = this.difficulty === 'easy' ? 4.5 : this.difficulty === 'hard' ? 8.2 : 6.4;
    this.wells = [];
    for (let i = 0; i < wellCount; i++) {
      const orbitR = i === 0 ? 110 : 185 + i * 35;
      const angle = (i / wellCount) * Math.PI * 2;
      const speed = (i % 2 === 0 ? 1 : -1) * (0.45 + i * 0.14);
      this.wells.push({
        orbitRadius: orbitR,
        angle,
        angularSpeed: speed,
        mass: massBase,
        x: Math.cos(angle) * orbitR,
        y: Math.sin(angle) * orbitR,
      });
    }

    this.assignRandomOvercharged();
    this.broadcastStateSync();
  }

  private assignRandomOvercharged(): void {
    const alive = this.getAliveIds();
    if (alive.length === 0) {
      this.overchargedId = 0;
      return;
    }
    this.overchargedId = alive[Math.floor(Math.random() * alive.length)];
    this.bombTimer = BOMB_FUSE_SEC;
    this.tagImmunity = TAG_IMMUNITY_SEC;
  }

  private transferCharge(fromId: number, toId: number): void {
    this.overchargedId = toId;
    this.tagImmunity = TAG_IMMUNITY_SEC;
    const tagger = this.players.get(fromId);
    if (tagger) {
      tagger.score += 50;
      this.broadcastRoomPlayers();
    }
    this.broadcastGamePayload(
      GravityWellsSub.S_EVENT,
      fromId,
      packMsg({ kind: 'tag', actorId: fromId, targetId: toId })
    );
  }

  private finishRound(winnerId: number | undefined): void {
    if (winnerId) {
      const winner = this.players.get(winnerId);
      if (winner) winner.score += 300;
    }
    this.broadcastRoomPlayers();
    this.roundResetTimer = ROUND_RESET_PAUSE;
  }

  private getAliveIds(): number[] {
    const out: number[] = [];
    for (const [id, b] of this.bodies.entries()) {
      if (b.alive && this.players.has(id)) out.push(id);
    }
    return out;
  }
}
