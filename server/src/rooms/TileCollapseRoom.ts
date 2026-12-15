import { TileCollapseSub, type TileCollapseSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface HexTile {
  q: number;
  r: number;
  x: number;
  y: number;
  state: 0 | 1 | 2 | 3; // 0=intact, 1=cracked(0.6s), 2=vanishing(0.4s), 3=vanished
  timer: number;
}

interface SpleefPlayer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ix: number;
  iy: number;
  dashPressed: boolean;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirY: number;
  lastSeq: number;
  alive: boolean;
}

const HEX_RADIUS_BOARD = 5; // 91 tiles
const HEX_SIZE = 38;
const SQRT3 = Math.sqrt(3);
const PLAYER_SPEED = 240;
const DASH_SPEED = 600;
const DASH_DURATION = 0.24;
const DASH_COOLDOWN = 2.0;
const ROUND_RESET_PAUSE = 1.8;

export class TileCollapseRoom extends BaseGameRoom {
  private readonly crackDuration: number;
  private readonly vanishDuration: number;
  private readonly totalRounds: number;

  private round = 1;
  private roundResetTimer = 0;
  private tickCounter = 0;
  private tiles: HexTile[] = [];
  private tileLookup = new Map<string, HexTile>();
  private bodies = new Map<number, SpleefPlayer>();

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
      gameId: 'tile-collapse',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: duration,
      roundDurationSec: duration,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 25,
      snapshotHz: 20,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.totalRounds = this.roundsPerGame;
    this.crackDuration = this.difficulty === 'hard' ? 0.45 : this.difficulty === 'easy' ? 0.75 : 0.6;
    this.vanishDuration = 0.4;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.bodies.has(player.id)) {
      this.bodies.set(player.id, this.makePlayer(0, 0));
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.bodies.delete(player.id);
    if (this.state !== 2) return;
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

    // Update cracking/vanishing tiles
    for (const t of this.tiles) {
      if (t.state === 1) {
        t.timer -= dt;
        if (t.timer <= 0) {
          t.state = 2;
          t.timer = this.vanishDuration;
        }
      } else if (t.state === 2) {
        t.timer -= dt;
        if (t.timer <= 0) {
          t.state = 3;
          t.timer = 0;
        }
      }
    }

    // Update players
    let anyEliminated = false;
    for (const [id, b] of this.bodies.entries()) {
      if (!b.alive) continue;

      if (b.dashCooldown > 0) b.dashCooldown = Math.max(0, b.dashCooldown - dt);

      if (b.dashPressed && b.dashCooldown <= 0 && b.dashTimer <= 0) {
        const mag = Math.hypot(b.ix, b.iy);
        b.dashDirX = mag > 0.1 ? b.ix / mag : 1;
        b.dashDirY = mag > 0.1 ? b.iy / mag : 0;
        b.dashTimer = DASH_DURATION;
        b.dashCooldown = DASH_COOLDOWN;
        b.dashPressed = false;
      }

      if (b.dashTimer > 0) {
        b.dashTimer = Math.max(0, b.dashTimer - dt);
        b.vx = b.dashDirX * DASH_SPEED;
        b.vy = b.dashDirY * DASH_SPEED;
      } else {
        b.vx = b.ix * PLAYER_SPEED;
        b.vy = b.iy * PLAYER_SPEED;
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Check hex tile under player (only fall if not mid-dash)
      const tile = this.pixelToTile(b.x, b.y);
      if (b.dashTimer <= 0) {
        if (!tile || tile.state === 3) {
          b.alive = false;
          anyEliminated = true;
          for (const other of this.players.values()) {
            if (other.id !== id && this.bodies.get(other.id)?.alive) {
              other.score += 30;
            }
          }
          continue;
        }
      }

      if (tile && tile.state === 0) {
        tile.state = 1;
        tile.timer = this.crackDuration;
      }
    }

    if (anyEliminated) {
      this.broadcastRoomPlayers();
      const alive = this.getAliveIds();
      if (alive.length <= 1) {
        this.finishRound(alive[0]);
      }
    }
  }

  protected override advanceRoundOrEnd(): void {
    for (const id of this.getAliveIds()) {
      const p = this.players.get(id);
      if (p) p.score += 100;
    }
    this.endMatch();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || subType !== TileCollapseSub.C_INPUT) return;
    const tuple = unpackMsg<[number, number, number, number]>(payload);
    if (!Array.isArray(tuple) || tuple.length < 4) return;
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
    if (tuple[3]) b.dashPressed = true;
    if (seq > b.lastSeq) b.lastSeq = seq;
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.bodies.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersOut: TileCollapseSyncPayload['players'] = [];
    for (const p of this.players.values()) {
      const b = this.bodies.get(p.id);
      if (!b) continue;
      const flags = (b.alive ? 1 : 0) | (b.dashTimer > 0 ? 2 : 0);
      playersOut.push([
        p.id,
        Math.round(b.x * 10),
        Math.round(b.y * 10),
        b.lastSeq,
        flags,
        Math.round(b.dashCooldown * 10),
        p.score,
      ]);
    }
    const sync: TileCollapseSyncPayload = {
      tick: this.tickCounter,
      players: playersOut,
      tiles: this.tiles.map((t) => t.state),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRound(): void {
    this.roundResetTimer = 0;
    this.tiles = [];
    this.tileLookup.clear();

    for (let r = -HEX_RADIUS_BOARD; r <= HEX_RADIUS_BOARD; r++) {
      const q1 = Math.max(-HEX_RADIUS_BOARD, -r - HEX_RADIUS_BOARD);
      const q2 = Math.min(HEX_RADIUS_BOARD, -r + HEX_RADIUS_BOARD);
      for (let q = q1; q <= q2; q++) {
        const x = HEX_SIZE * SQRT3 * (q + r / 2);
        const y = HEX_SIZE * 1.5 * r;
        const tile: HexTile = { q, r, x, y, state: 0, timer: 0 };
        this.tiles.push(tile);
        this.tileLookup.set(`${q},${r}`, tile);
      }
    }

    const ids = Array.from(this.players.keys());
    const n = Math.max(1, ids.length);
    for (let i = 0; i < ids.length; i++) {
      const angle = (i / n) * Math.PI * 2;
      const rDist = HEX_SIZE * 4.2;
      this.bodies.set(ids[i], this.makePlayer(Math.cos(angle) * rDist, Math.sin(angle) * rDist));
    }
    this.broadcastStateSync();
  }

  private makePlayer(x: number, y: number): SpleefPlayer {
    return {
      x,
      y,
      vx: 0,
      vy: 0,
      ix: 0,
      iy: 0,
      dashPressed: false,
      dashTimer: 0,
      dashCooldown: 0,
      dashDirX: 1,
      dashDirY: 0,
      lastSeq: 0,
      alive: true,
    };
  }

  private pixelToTile(x: number, y: number): HexTile | undefined {
    const fq = ((SQRT3 / 3) * x - (1 / 3) * y) / HEX_SIZE;
    const fr = ((2 / 3) * y) / HEX_SIZE;
    const fs = -fq - fr;

    let rq = Math.round(fq);
    let rr = Math.round(fr);
    const rs = Math.round(fs);
    const dq = Math.abs(rq - fq);
    const dr = Math.abs(rr - fr);
    const ds = Math.abs(rs - fs);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;

    return this.tileLookup.get(`${rq},${rr}`);
  }

  private finishRound(winnerId: number | undefined): void {
    if (winnerId) {
      const w = this.players.get(winnerId);
      if (w) w.score += 250;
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
