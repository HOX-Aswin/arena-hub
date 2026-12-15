import { PathfinderSub, type PathfinderSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface MazeRunner {
  x: number;
  y: number;
  ix: number;
  iy: number;
  sprint: boolean;
  lastSeq: number;
  finished: boolean;
}

const CELL_SIZE = 48;
const PLAYER_R = 11;
const BASE_SPEED = 190;
const SPRINT_SPEED = 290;
const ROUND_END_PAUSE = 2.2;

export class PathfinderRoom extends BaseGameRoom {
  private readonly cols: number;
  private readonly rows: number;
  private readonly totalRounds: number;
  private readonly roundSec: number;

  private round = 1;
  private phase: 'race' | 'round_end' = 'race';
  private tickCounter = 0;
  private walls: number[] = [];
  private runners = new Map<number, MazeRunner>();
  private finishOrder: number[] = [];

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
      gameId: 'pathfinder',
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
    this.roundSec = duration;
    this.totalRounds = this.roundsPerGame;
    const dim = this.difficulty === 'easy' ? 11 : this.difficulty === 'hard' ? 19 : 15;
    this.cols = dim;
    this.rows = dim;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.runners.has(player.id)) {
      this.runners.set(player.id, {
        x: CELL_SIZE / 2,
        y: CELL_SIZE / 2,
        ix: 0,
        iy: 0,
        sprint: false,
        lastSeq: 0,
        finished: false,
      });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.runners.delete(player.id);
    if (this.state === 2 && this.phase === 'race' && this.allFinished()) {
      this.enterRoundEnd();
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupMazeRound(1);
  }

  protected onMatchStart(): void {
    this.broadcastMaze();
    this.broadcastStateSync();
  }

  protected onTick(dt: number): void {
    this.tickCounter++;
    if (this.phase !== 'race') return;

    const exitCx = (this.cols - 0.5) * CELL_SIZE;
    const exitCy = (this.rows - 0.5) * CELL_SIZE;

    for (const [id, r] of this.runners.entries()) {
      if (r.finished) continue;
      const spd = r.sprint ? SPRINT_SPEED : BASE_SPEED;
      const dx = r.ix * spd * dt;
      const dy = r.iy * spd * dt;
      this.moveWithMazeCollisions(r, dx, dy);

      if (Math.hypot(r.x - exitCx, r.y - exitCy) <= CELL_SIZE * 0.42) {
        r.finished = true;
        this.finishOrder.push(id);
        const rank = this.finishOrder.length;
        const pts = rank === 1 ? 500 : rank === 2 ? 350 : rank === 3 ? 250 : 150;
        const player = this.players.get(id);
        if (player) player.score += pts;
        this.broadcastRoomPlayers();
      }
    }

    if (this.allFinished()) {
      this.enterRoundEnd();
    }
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'race') {
      this.enterRoundEnd();
      return;
    }
    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.setupMazeRound(this.round + 1);
      this.broadcastMaze();
      this.broadcastStateSync();
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase !== 'race') return;
    if (subType !== PathfinderSub.C_INPUT) return;

    const tuple = unpackMsg<[number, number, number, number]>(payload);
    if (!Array.isArray(tuple) || tuple.length < 4) return;
    const r = this.runners.get(player.id);
    if (!r || r.finished) return;

    const seq = Math.max(0, Math.round(Number(tuple[0]) || 0));
    let ix = Math.max(-100, Math.min(100, Number(tuple[1]) || 0)) / 100;
    let iy = Math.max(-100, Math.min(100, Number(tuple[2]) || 0)) / 100;
    const mag = Math.hypot(ix, iy);
    if (mag > 1) {
      ix /= mag;
      iy /= mag;
    }
    r.ix = ix;
    r.iy = iy;
    r.sprint = tuple[3] === 1;
    if (seq > r.lastSeq) r.lastSeq = seq;
  }

  protected onMatchEnd(): void {
    // Complete
  }

  protected onReturnToLobby(): void {
    this.runners.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersOut: PathfinderSyncPayload['players'] = [];
    for (const p of this.players.values()) {
      const r = this.runners.get(p.id);
      if (!r) continue;
      playersOut.push([
        p.id,
        Math.round(r.x * 10),
        Math.round(r.y * 10),
        r.lastSeq,
        r.finished ? 1 : 0,
        p.score,
      ]);
    }
    const sync: PathfinderSyncPayload = {
      tick: this.tickCounter,
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      players: playersOut,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupMazeRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'race';
    this.stateTimer = this.roundSec;
    this.finishOrder = [];
    this.walls = this.generateMaze(this.cols, this.rows);

    for (const id of this.players.keys()) {
      this.runners.set(id, {
        x: CELL_SIZE / 2,
        y: CELL_SIZE / 2,
        ix: 0,
        iy: 0,
        sprint: false,
        lastSeq: 0,
        finished: false,
      });
    }
  }

  private enterRoundEnd(): void {
    if (this.phase === 'round_end') return;
    this.phase = 'round_end';
    this.stateTimer = ROUND_END_PAUSE;
    this.broadcastStateSync();
  }

  private broadcastMaze(): void {
    this.broadcastGamePayload(
      PathfinderSub.S_MAZE,
      0,
      packMsg({
        cols: this.cols,
        rows: this.rows,
        walls: this.walls,
        start: [0, 0],
        exit: [this.cols - 1, this.rows - 1],
      })
    );
  }

  private allFinished(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      if (!this.runners.get(id)?.finished) return false;
    }
    return true;
  }

  private generateMaze(cols: number, rows: number): number[] {
    // 1=N, 2=E, 4=S, 8=W
    const walls = new Array(cols * rows).fill(15);
    const visited = new Array(cols * rows).fill(false);
    const stack: number[] = [0];
    visited[0] = true;

    const dirs = [
      { dc: 0, dr: -1, bit: 1, opp: 4 },
      { dc: 1, dr: 0, bit: 2, opp: 8 },
      { dc: 0, dr: 1, bit: 4, opp: 1 },
      { dc: -1, dr: 0, bit: 8, opp: 2 },
    ];

    while (stack.length > 0) {
      const idx = stack[stack.length - 1];
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const neighbors: Array<{ nextIdx: number; bit: number; opp: number }> = [];

      for (const d of dirs) {
        const nc = c + d.dc;
        const nr = r + d.dr;
        if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
          const nIdx = nr * cols + nc;
          if (!visited[nIdx]) neighbors.push({ nextIdx: nIdx, bit: d.bit, opp: d.opp });
        }
      }

      if (neighbors.length === 0) {
        stack.pop();
        continue;
      }

      const pick = neighbors[Math.floor(Math.random() * neighbors.length)];
      walls[idx] &= ~pick.bit;
      walls[pick.nextIdx] &= ~pick.opp;
      visited[pick.nextIdx] = true;
      stack.push(pick.nextIdx);
    }

    return walls;
  }

  private moveWithMazeCollisions(r: MazeRunner, dx: number, dy: number): void {
    const steps = 2;
    for (let s = 0; s < steps; s++) {
      r.x += dx / steps;
      r.y += dy / steps;

      const minX = PLAYER_R;
      const maxX = this.cols * CELL_SIZE - PLAYER_R;
      const minY = PLAYER_R;
      const maxY = this.rows * CELL_SIZE - PLAYER_R;
      r.x = Math.max(minX, Math.min(maxX, r.x));
      r.y = Math.max(minY, Math.min(maxY, r.y));

      const cellC = Math.max(0, Math.min(this.cols - 1, Math.floor(r.x / CELL_SIZE)));
      const cellR = Math.max(0, Math.min(this.rows - 1, Math.floor(r.y / CELL_SIZE)));

      // Check surrounding cells' wall segments (4px thick half-wall)
      for (let rr = Math.max(0, cellR - 1); rr <= Math.min(this.rows - 1, cellR + 1); rr++) {
        for (let cc = Math.max(0, cellC - 1); cc <= Math.min(this.cols - 1, cellC + 1); cc++) {
          const w = this.walls[rr * this.cols + cc];
          const x0 = cc * CELL_SIZE;
          const y0 = rr * CELL_SIZE;
          const x1 = x0 + CELL_SIZE;
          const y1 = y0 + CELL_SIZE;
          const halfT = 2.5;

          if (w & 1) this.pushOutRect(r, x0 - halfT, y0 - halfT, CELL_SIZE + halfT * 2, halfT * 2);
          if (w & 2) this.pushOutRect(r, x1 - halfT, y0 - halfT, halfT * 2, CELL_SIZE + halfT * 2);
          if (w & 4) this.pushOutRect(r, x0 - halfT, y1 - halfT, CELL_SIZE + halfT * 2, halfT * 2);
          if (w & 8) this.pushOutRect(r, x0 - halfT, y0 - halfT, halfT * 2, CELL_SIZE + halfT * 2);
        }
      }
    }
  }

  private pushOutRect(r: MazeRunner, rx: number, ry: number, rw: number, rh: number): void {
    const cx = Math.max(rx, Math.min(r.x, rx + rw));
    const cy = Math.max(ry, Math.min(r.y, ry + rh));
    const dx = r.x - cx;
    const dy = r.y - cy;
    const distSq = dx * dx + dy * dy;
    if (distSq < PLAYER_R * PLAYER_R && distSq > 0.0001) {
      const dist = Math.sqrt(distSq);
      r.x += (dx / dist) * (PLAYER_R - dist);
      r.y += (dy / dist) * (PLAYER_R - dist);
    }
  }
}
