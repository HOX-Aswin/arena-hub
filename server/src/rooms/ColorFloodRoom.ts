import { ColorFloodSub, type ColorFloodSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const TOTAL_TURNS = 12;

export class ColorFloodRoom extends BaseGameRoom {
  private readonly gridSize: number;
  private readonly turnSec: number;

  private turn = 1;
  private grid: number[] = [];
  private owners: number[] = [];
  private playerColors = new Map<number, number>();
  private queuedMoves = new Map<number, number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const tSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(3, Math.round(4 * (overrides.roundDurationSec / 45)))
        : 4;
    super({
      roomCode,
      gameId: 'color-flood',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: tSec,
      roundDurationSec: tSec,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 10,
      snapshotHz: 10,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.turnSec = tSec;
    this.gridSize = this.difficulty === 'easy' ? 12 : this.difficulty === 'hard' ? 16 : 14;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.queuedMoves.delete(player.id);
    if (this.state === 2 && this.allLocked()) {
      this.resolveTurn();
    }
  }

  protected onMatchPrepare(): void {
    this.turn = 1;
    this.queuedMoves.clear();
    this.initGrid();
  }

  protected onMatchStart(): void {
    this.stateTimer = this.turnSec;
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    this.resolveTurn();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || subType !== ColorFloodSub.C_PICK_COLOR) return;
    const msg = unpackMsg<{ turn?: number; color?: number }>(payload);
    if (Number(msg?.turn) !== this.turn) return;
    const color = Number(msg?.color);
    if (!Number.isInteger(color) || color < 0 || color > 5) return;

    this.queuedMoves.set(player.id, color);
    this.broadcastStateSync();

    if (this.allLocked()) {
      this.resolveTurn();
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.queuedMoves.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const colorObj: Record<string, number> = {};
    const pctObj: Record<string, number> = {};
    const totalCells = this.gridSize * this.gridSize;
    const counts = new Map<number, number>();
    for (const o of this.owners) {
      if (o > 0) counts.set(o, (counts.get(o) ?? 0) + 1);
    }

    for (const p of this.players.values()) {
      colorObj[String(p.id)] = this.playerColors.get(p.id) ?? 0;
      const owned = counts.get(p.id) ?? 0;
      pctObj[String(p.id)] = Math.round((owned / Math.max(1, totalCells)) * 100);
    }

    const sync: ColorFloodSyncPayload = {
      size: this.gridSize,
      turn: this.turn,
      totalTurns: TOTAL_TURNS,
      grid: this.grid,
      owners: this.owners,
      lockedIds: Array.from(this.queuedMoves.keys()),
      playerColors: colorObj,
      percents: pctObj,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private initGrid(): void {
    const n = this.gridSize;
    const total = n * n;
    this.grid = Array.from({ length: total }, () => Math.floor(Math.random() * 6));
    this.owners = new Array(total).fill(0);
    this.playerColors.clear();

    const anchors = [
      [0, 0],
      [n - 1, n - 1],
      [n - 1, 0],
      [0, n - 1],
      [Math.floor(n / 2), 0],
      [Math.floor(n / 2), n - 1],
      [0, Math.floor(n / 2)],
      [n - 1, Math.floor(n / 2)],
    ];

    const ids = Array.from(this.players.keys());
    for (let i = 0; i < ids.length; i++) {
      const pid = ids[i];
      const [c, r] = anchors[i % anchors.length];
      const idx = r * n + c;
      const startColor = i % 6;
      this.owners[idx] = pid;
      this.grid[idx] = startColor;
      this.playerColors.set(pid, startColor);
    }

    this.recomputeScores();
  }

  private resolveTurn(): void {
    const n = this.gridSize;

    // Order players by smallest territory first (fair tie-break on contested cells)
    const ownedCounts = new Map<number, number>();
    for (const o of this.owners) {
      if (o > 0) ownedCounts.set(o, (ownedCounts.get(o) ?? 0) + 1);
    }

    const order = Array.from(this.players.keys()).sort(
      (a, b) => (ownedCounts.get(a) ?? 0) - (ownedCounts.get(b) ?? 0)
    );

    for (const pid of order) {
      const chosen = this.queuedMoves.get(pid) ?? this.playerColors.get(pid) ?? 0;
      this.playerColors.set(pid, chosen);

      // Recolor all currently owned tiles of pid
      const queue: number[] = [];
      const visited = new Uint8Array(n * n);
      for (let i = 0; i < this.owners.length; i++) {
        if (this.owners[i] === pid) {
          this.grid[i] = chosen;
          queue.push(i);
          visited[i] = 1;
        }
      }

      // BFS into orthogonally adjacent neutral cells matching chosen color
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const cx = cur % n;
        const cy = Math.floor(cur / n);
        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx < n - 1 ? cur + 1 : -1,
          cy > 0 ? cur - n : -1,
          cy < n - 1 ? cur + n : -1,
        ];
        for (const nb of neighbors) {
          if (nb < 0 || visited[nb]) continue;
          if (this.owners[nb] === 0 && this.grid[nb] === chosen) {
            visited[nb] = 1;
            this.owners[nb] = pid;
            queue.push(nb);
          }
        }
      }
    }

    this.recomputeScores();
    this.queuedMoves.clear();

    if (this.turn >= TOTAL_TURNS) {
      // Bonus to top territory holder
      let topId = 0;
      let topScore = -1;
      for (const p of this.players.values()) {
        if (p.score > topScore) {
          topScore = p.score;
          topId = p.id;
        }
      }
      if (topId > 0) {
        const w = this.players.get(topId);
        if (w) w.score += 200;
      }
      this.broadcastRoomPlayers();
      this.broadcastStateSync();
      this.endMatch();
      return;
    }

    this.turn += 1;
    this.stateTimer = this.turnSec;
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private recomputeScores(): void {
    const total = this.gridSize * this.gridSize;
    const counts = new Map<number, number>();
    for (const o of this.owners) {
      if (o > 0) counts.set(o, (counts.get(o) ?? 0) + 1);
    }
    for (const p of this.players.values()) {
      const owned = counts.get(p.id) ?? 0;
      p.score = Math.round((owned / Math.max(1, total)) * 1000);
    }
  }

  private allLocked(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.queuedMoves.has(id));
  }
}
