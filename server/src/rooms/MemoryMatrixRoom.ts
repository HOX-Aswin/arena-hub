import { MemoryMatrixSub, type MemoryMatrixSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface MatrixPlayerProgress {
  step: number;
  strikes: number;
  completed: boolean;
  eliminated: boolean;
}

const MAX_LEVELS = 10;
const MAX_STRIKES = 3;
const MEMORIZE_WINDOW_SEC = 2.0;
const LEVEL_END_SEC = 2.0;

function getLevelConfig(level: number): { gridSize: number; seqLength: number } {
  if (level <= 3) return { gridSize: 4, seqLength: 3 + level }; // 4, 5, 6
  if (level <= 6) return { gridSize: 5, seqLength: 2 + level }; // 6, 7, 8
  return { gridSize: 6, seqLength: Math.min(11, 1 + level) }; // 8, 9, 10, 11
}

export class MemoryMatrixRoom extends BaseGameRoom {
  private readonly inputBaseSec: number;
  private readonly maxLevels: number;

  private level = 1;
  private gridSize = 4;
  private sequence: number[] = [];
  private phase: 'memorize' | 'input' | 'level_end' = 'memorize';
  private progress = new Map<number, MatrixPlayerProgress>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const inputSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(8, Math.round(15 * (overrides.roundDurationSec / 45)))
        : 15;
    super({
      roomCode,
      gameId: 'memory-matrix',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: inputSec,
      roundDurationSec: inputSec,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 20,
      snapshotHz: 10,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.inputBaseSec = inputSec;
    this.maxLevels = this.roundsPerGame === 1 ? MAX_LEVELS : Math.min(12, this.roundsPerGame * 4);
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.progress.has(player.id)) {
      this.progress.set(player.id, { step: 0, strikes: 0, completed: false, eliminated: false });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.progress.delete(player.id);
    if (this.state === 2 && this.phase === 'input' && this.allActiveDone()) {
      this.enterLevelEnd();
    }
  }

  protected onMatchPrepare(): void {
    this.level = 1;
    this.phase = 'memorize';
    this.progress.clear();
    for (const id of this.players.keys()) {
      this.progress.set(id, { step: 0, strikes: 0, completed: false, eliminated: false });
    }
  }

  protected onMatchStart(): void {
    this.startLevel(1);
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom stateTimer
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'memorize') {
      this.phase = 'input';
      this.stateTimer = this.inputBaseSec + Math.floor(this.sequence.length * 0.5);
      this.broadcastStateSync();
      return;
    }

    if (this.phase === 'input') {
      // Penalize anyone active who did not finish in time
      for (const st of this.progress.values()) {
        if (!st.eliminated && !st.completed) {
          st.strikes += 1;
          if (st.strikes >= MAX_STRIKES) {
            st.eliminated = true;
          }
        }
      }
      this.enterLevelEnd();
      return;
    }

    // phase === 'level_end'
    const aliveCount = Array.from(this.progress.values()).filter((s) => !s.eliminated).length;
    if (this.level >= this.maxLevels || aliveCount === 0) {
      this.endMatch();
    } else {
      this.startLevel(this.level + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'input') return;
    if (subType !== MemoryMatrixSub.C_TAP_CELL) return;

    const st = this.progress.get(player.id);
    if (!st || st.eliminated || st.completed) return;

    const msg = unpackMsg<{ cellIndex?: number }>(payload);
    const cellIndex = Number(msg?.cellIndex);
    const totalCells = this.gridSize * this.gridSize;
    if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= totalCells) return;

    const expectedCell = this.sequence[st.step];
    if (cellIndex === expectedCell) {
      st.step += 1;
      const finished = st.step >= this.sequence.length;
      if (finished) {
        st.completed = true;
        const speedBonus = Math.round(this.stateTimer * 15);
        player.score += 200 + this.level * 50 + speedBonus;
        this.broadcastRoomPlayers();
      }
      this.sendGamePayload(
        player.ws,
        MemoryMatrixSub.S_TAP_RESULT,
        player.id,
        packMsg({
          ok: true,
          cellIndex,
          step: st.step,
          strikes: st.strikes,
          completed: finished,
          eliminated: st.eliminated,
        })
      );
      this.broadcastStateSync();

      if (this.allActiveDone()) {
        this.enterLevelEnd();
      }
    } else {
      st.strikes += 1;
      if (st.strikes >= MAX_STRIKES) {
        st.eliminated = true;
      }
      this.sendGamePayload(
        player.ws,
        MemoryMatrixSub.S_TAP_RESULT,
        player.id,
        packMsg({
          ok: false,
          cellIndex,
          step: st.step,
          strikes: st.strikes,
          completed: st.completed,
          eliminated: st.eliminated,
        })
      );
      this.broadcastStateSync();

      if (this.allActiveDone()) {
        this.enterLevelEnd();
      }
    }
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.progress.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersState = Array.from(this.players.values()).map((p) => {
      const st = this.progress.get(p.id) ?? {
        step: 0,
        strikes: 0,
        completed: false,
        eliminated: false,
      };
      return {
        id: p.id,
        step: st.step,
        strikes: st.strikes,
        completed: st.completed,
        eliminated: st.eliminated,
        score: p.score,
      };
    });

    const sync: MemoryMatrixSyncState = {
      level: this.level,
      maxLevels: this.maxLevels,
      gridSize: this.gridSize,
      seqLength: this.sequence.length,
      phase: this.phase,
      players: playersState,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startLevel(levelNum: number): void {
    this.level = levelNum;
    const cfg = getLevelConfig(levelNum);
    const diffBoost = this.difficulty === 'hard' ? 1 : this.difficulty === 'easy' ? -1 : 0;
    this.gridSize = cfg.gridSize;
    const targetLen = Math.max(3, Math.min(11, cfg.seqLength + diffBoost));

    // Sample distinct random cells
    const total = this.gridSize * this.gridSize;
    const indices = Array.from({ length: total }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    this.sequence = indices.slice(0, targetLen);

    for (const st of this.progress.values()) {
      st.step = 0;
      st.completed = false;
    }

    this.phase = 'memorize';
    this.stateTimer = MEMORIZE_WINDOW_SEC;

    this.broadcastGamePayload(
      MemoryMatrixSub.S_LEVEL_START,
      0,
      packMsg({
        level: this.level,
        gridSize: this.gridSize,
        sequence: this.sequence,
        memorizeSec: MEMORIZE_WINDOW_SEC,
      })
    );
    this.broadcastStateSync();
  }

  private enterLevelEnd(): void {
    if (this.phase === 'level_end') return;
    this.phase = 'level_end';
    this.stateTimer = LEVEL_END_SEC;
    this.broadcastStateSync();
  }

  private allActiveDone(): boolean {
    const active = Array.from(this.progress.values()).filter((s) => !s.eliminated);
    return active.length === 0 || active.every((s) => s.completed);
  }
}
