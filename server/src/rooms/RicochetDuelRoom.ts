import { RicochetDuelSub, type RicochetSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface WallRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DuelPlayer {
  x: number;
  y: number;
  angle: number;
  ix: number;
  iy: number;
  lastSeq: number;
  alive: boolean;
  reloadTimer: number;
}

interface LaserBullet {
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bouncesLeft: number;
  ageSec: number;
}

const ARENA_W = 900;
const ARENA_H = 600;
const PLAYER_R = 17;
const MOVE_SPEED = 240;
const BULLET_SPEED = 700;
const BULLET_R = 6;
const RELOAD_SEC = 2.0;
const ROUND_RESET_SEC = 1.8;

export const RICOCHET_WALLS: WallRect[] = [
  { x: 185, y: 135, w: 85, h: 115 },
  { x: 630, y: 135, w: 85, h: 115 },
  { x: 185, y: 350, w: 85, h: 115 },
  { x: 630, y: 350, w: 85, h: 115 },
  { x: 415, y: 245, w: 70, h: 110 },
];

export class RicochetDuelRoom extends BaseGameRoom {
  private readonly totalRounds: number;
  private round = 1;
  private roundResetTimer = 0;
  private tickCounter = 0;

  private bodies = new Map<number, DuelPlayer>();
  private bullets: LaserBullet[] = [];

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
      gameId: 'ricochet-duel',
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
    this.totalRounds = this.roundsPerGame === 1 ? 3 : this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.bodies.has(player.id)) {
      this.bodies.set(player.id, {
        x: 80,
        y: 80,
        angle: 0,
        ix: 0,
        iy: 0,
        lastSeq: 0,
        alive: true,
        reloadTimer: 0,
      });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.bodies.delete(player.id);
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

    // Move players + resolve wall/obstacle collisions
    const historyBatch = [];
    for (const [id, b] of this.bodies.entries()) {
      if (!b.alive) continue;
      if (b.reloadTimer > 0) b.reloadTimer = Math.max(0, b.reloadTimer - dt);
      b.x += b.ix * MOVE_SPEED * dt;
      b.y += b.iy * MOVE_SPEED * dt;
      this.resolvePlayerObstacles(b);
      historyBatch.push({ id, x: b.x, y: b.y, vx: b.ix * MOVE_SPEED, vy: b.iy * MOVE_SPEED, radius: PLAYER_R });
    }
    // Store in BaseGameRoom's 350ms circular history buffer for lag compensation
    this.recordHistoryFrame(historyBatch);

    // Step laser bullets with sub-steps for crisp bounces
    const subSteps = 4;
    const subDt = dt / subSteps;
    const nextBullets: LaserBullet[] = [];

    for (const bul of this.bullets) {
      let destroyed = false;
      bul.ageSec += dt;

      for (let s = 0; s < subSteps; s++) {
        const nextX = bul.x + bul.vx * subDt;
        const nextY = bul.y + bul.vy * subDt;

        // Outer boundary bounce
        let bounced = false;
        if (nextX - BULLET_R < 0 || nextX + BULLET_R > ARENA_W) {
          bul.vx = -bul.vx;
          bounced = true;
        } else {
          bul.x = nextX;
        }

        if (nextY - BULLET_R < 0 || nextY + BULLET_R > ARENA_H) {
          bul.vy = -bul.vy;
          bounced = true;
        } else {
          bul.y = nextY;
        }

        // Obstacle AABB bounce
        for (const w of RICOCHET_WALLS) {
          const cx = Math.max(w.x, Math.min(bul.x, w.x + w.w));
          const cy = Math.max(w.y, Math.min(bul.y, w.y + w.h));
          const dx = bul.x - cx;
          const dy = bul.y - cy;
          if (dx * dx + dy * dy <= BULLET_R * BULLET_R) {
            const penLeft = Math.abs(bul.x - w.x);
            const penRight = Math.abs(w.x + w.w - bul.x);
            const penTop = Math.abs(bul.y - w.y);
            const penBottom = Math.abs(w.y + w.h - bul.y);
            const minPen = Math.min(penLeft, penRight, penTop, penBottom);
            if (minPen === penLeft || minPen === penRight) {
              bul.vx = -bul.vx;
              bul.x += minPen === penLeft ? -3 : 3;
            } else {
              bul.vy = -bul.vy;
              bul.y += minPen === penTop ? -3 : 3;
            }
            bounced = true;
            break;
          }
        }

        if (bounced) {
          if (bul.bouncesLeft <= 0) {
            destroyed = true;
            break;
          }
          bul.bouncesLeft -= 1;
        }

        // Player hit check
        for (const [vid, victim] of this.bodies.entries()) {
          if (!victim.alive) continue;
          if (vid === bul.ownerId && bul.ageSec < 0.14) continue;
          const dist = Math.hypot(bul.x - victim.x, bul.y - victim.y);
          if (dist <= PLAYER_R + BULLET_R) {
            this.eliminateVictim(bul.ownerId, vid);
            destroyed = true;
            break;
          }
        }
        if (destroyed) break;
      }

      if (!destroyed) nextBullets.push(bul);
    }

    this.bullets = nextBullets;
  }

  protected override advanceRoundOrEnd(): void {
    this.endMatch();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || subType !== RicochetDuelSub.C_INPUT) return;
    if (this.roundResetTimer > 0) return;
    const tuple = unpackMsg<[number, number, number, number, number, number]>(payload);
    if (!Array.isArray(tuple) || tuple.length < 6) return;
    const b = this.bodies.get(player.id);
    if (!b || !b.alive) return;

    const seq = Math.max(0, Math.round(Number(tuple[0]) || 0));
    let ix = Math.max(-100, Math.min(100, Number(tuple[1]) || 0)) / 100;
    let iy = Math.max(-100, Math.min(100, Number(tuple[2]) || 0)) / 100;
    const mag = Math.hypot(ix, iy);
    if (mag > 1) {
      ix /= mag;
      iy /= mag;
    }
    b.ix = ix;
    b.iy = iy;
    b.angle = (Number(tuple[3]) || 0) / 1000;
    if (seq > b.lastSeq) b.lastSeq = seq;

    const fire = Number(tuple[4]) === 1;
    const clientTs = Number(tuple[5]) || Date.now();
    if (fire && b.reloadTimer <= 0) {
      this.fireShot(player, b, clientTs);
    }
  }

  protected onMatchEnd(): void {
    this.bullets = [];
  }

  protected onReturnToLobby(): void {
    this.bodies.clear();
    this.bullets = [];
  }

  protected buildStatePayload(): Uint8Array {
    const playersOut: RicochetSyncPayload['players'] = [];
    for (const p of this.players.values()) {
      const b = this.bodies.get(p.id);
      if (!b) continue;
      playersOut.push([
        p.id,
        Math.round(b.x * 10),
        Math.round(b.y * 10),
        Math.round(b.angle * 1000),
        b.lastSeq,
        b.alive ? 1 : 0,
        Math.round(b.reloadTimer * 10),
        p.score,
      ]);
    }

    const sync: RicochetSyncPayload = {
      tick: this.tickCounter,
      round: this.round,
      totalRounds: this.totalRounds,
      players: playersOut,
      bullets: this.bullets.map((bul) => [
        bul.ownerId,
        Math.round(bul.x * 10),
        Math.round(bul.y * 10),
        Math.round(bul.vx * 10),
        Math.round(bul.vy * 10),
        bul.bouncesLeft,
      ]),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private fireShot(shooter: ConnectedPlayer, body: DuelPlayer, clientTs: number): void {
    body.reloadTimer = RELOAD_SEC;
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    const muzzleX = body.x + cos * (PLAYER_R + 8);
    const muzzleY = body.y + sin * (PLAYER_R + 8);

    // Lag-compensated close-range muzzle check using BaseGameRoom's 350ms history buffer
    const rewound = this.getRewoundPositions(clientTs, 60);
    for (const [vid, snap] of rewound.entries()) {
      if (vid === shooter.id) continue;
      const liveVictim = this.bodies.get(vid);
      if (!liveVictim || !liveVictim.alive) continue;
      const dx = snap.x - muzzleX;
      const dy = snap.y - muzzleY;
      const proj = dx * cos + dy * sin;
      if (proj >= 0 && proj <= 42) {
        const perp = Math.abs(dx * -sin + dy * cos);
        if (perp <= snap.radius + BULLET_R) {
          this.eliminateVictim(shooter.id, vid);
          return;
        }
      }
    }

    this.bullets.push({
      ownerId: shooter.id,
      x: muzzleX,
      y: muzzleY,
      vx: cos * BULLET_SPEED,
      vy: sin * BULLET_SPEED,
      bouncesLeft: 3,
      ageSec: 0,
    });
  }

  private eliminateVictim(shooterId: number, victimId: number): void {
    const victim = this.bodies.get(victimId);
    if (!victim || !victim.alive) return;
    victim.alive = false;

    if (shooterId !== victimId) {
      const shooter = this.players.get(shooterId);
      if (shooter) shooter.score += 250;
    }
    this.broadcastGamePayload(
      RicochetDuelSub.S_HIT,
      shooterId,
      packMsg({ shooterId, victimId })
    );
    this.broadcastRoomPlayers();

    const alive = this.getAliveIds();
    if (alive.length <= 1) {
      this.finishRound(alive[0]);
    }
  }

  private resolvePlayerObstacles(b: DuelPlayer): void {
    b.x = Math.max(PLAYER_R, Math.min(ARENA_W - PLAYER_R, b.x));
    b.y = Math.max(PLAYER_R, Math.min(ARENA_H - PLAYER_R, b.y));
    for (const w of RICOCHET_WALLS) {
      const cx = Math.max(w.x, Math.min(b.x, w.x + w.w));
      const cy = Math.max(w.y, Math.min(b.y, w.y + w.h));
      const dx = b.x - cx;
      const dy = b.y - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq < PLAYER_R * PLAYER_R && distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        b.x += (dx / dist) * (PLAYER_R - dist);
        b.y += (dy / dist) * (PLAYER_R - dist);
      }
    }
  }

  private setupRound(): void {
    this.roundResetTimer = 0;
    this.bullets = [];
    const spawns = [
      [80, 80, 0.3],
      [ARENA_W - 80, ARENA_H - 80, -2.8],
      [ARENA_W - 80, 80, 2.7],
      [80, ARENA_H - 80, -0.4],
      [ARENA_W / 2, 65, Math.PI / 2],
      [ARENA_W / 2, ARENA_H - 65, -Math.PI / 2],
      [65, ARENA_H / 2, 0],
      [ARENA_W - 65, ARENA_H / 2, Math.PI],
    ];
    const ids = Array.from(this.players.keys());
    for (let i = 0; i < ids.length; i++) {
      const sp = spawns[i % spawns.length];
      this.bodies.set(ids[i], {
        x: sp[0],
        y: sp[1],
        angle: sp[2],
        ix: 0,
        iy: 0,
        lastSeq: 0,
        alive: true,
        reloadTimer: 0,
      });
    }
    this.broadcastStateSync();
  }

  private finishRound(winnerId: number | undefined): void {
    if (winnerId) {
      const w = this.players.get(winnerId);
      if (w) w.score += 150;
    }
    this.broadcastRoomPlayers();
    this.roundResetTimer = ROUND_RESET_SEC;
  }

  private getAliveIds(): number[] {
    const out: number[] = [];
    for (const [id, b] of this.bodies.entries()) {
      if (b.alive && this.players.has(id)) out.push(id);
    }
    return out;
  }
}
