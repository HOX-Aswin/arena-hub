import { MathBlitzSub, type MathSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

interface MathProblem {
  text: string;
  answer: number;
}

const TOTAL_PROBLEMS = 50;

export class MathBlitzRoom extends BaseGameRoom {
  private problems: MathProblem[] = [];
  private progress = new Map<number, { idx: number; streak: number }>();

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
      gameId: 'math-blitz',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: duration,
      roundDurationSec: duration,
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
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.progress.has(player.id)) {
      this.progress.set(player.id, { idx: 0, streak: 0 });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.progress.delete(player.id);
  }

  protected onMatchPrepare(): void {
    this.problems = this.generateProblemSequence();
    for (const id of this.players.keys()) {
      this.progress.set(id, { idx: 0, streak: 0 });
    }
  }

  protected onMatchStart(): void {
    this.broadcastGamePayload(
      MathBlitzSub.S_PROBLEMS,
      0,
      packMsg({ problems: this.problems.map((p) => p.text) })
    );
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {
    // Timer handled by BaseGameRoom
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */) return;
    if (subType !== MathBlitzSub.C_SUBMIT_ANSWER) return;

    const msg = unpackMsg<{ problemIndex?: number; answer?: number; explicit?: boolean }>(payload);
    const pState = this.progress.get(player.id);
    if (!pState) return;
    if (pState.idx >= this.problems.length) return;
    if (Number(msg?.problemIndex) !== pState.idx) return;

    const submitted = Number(msg?.answer);
    if (!Number.isInteger(submitted)) return;

    const problem = this.problems[pState.idx];
    if (submitted === problem.answer) {
      pState.streak += 1;
      const pts = 100 + Math.min(100, (pState.streak - 1) * 15);
      player.score += pts;
      pState.idx += 1;

      if (pState.idx >= this.problems.length) {
        // Finisher speed bonus
        player.score += 300;
      }

      this.sendGamePayload(
        player.ws,
        MathBlitzSub.S_ANSWER_RESULT,
        player.id,
        packMsg({
          correct: true,
          problemIndex: pState.idx,
          streak: pState.streak,
          score: player.score,
        })
      );

      this.broadcastRoomPlayers();
      this.broadcastStateSync();

      if (this.allPlayersFinished()) {
        this.advanceRoundOrEnd();
      }
    } else if (msg?.explicit) {
      pState.streak = 0;
      this.sendGamePayload(
        player.ws,
        MathBlitzSub.S_ANSWER_RESULT,
        player.id,
        packMsg({
          correct: false,
          problemIndex: pState.idx,
          streak: 0,
          score: player.score,
        })
      );
    }
  }

  protected onMatchEnd(): void {
    // Complete
  }

  protected onReturnToLobby(): void {
    this.progress.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersState = Array.from(this.players.values()).map((p) => {
      const st = this.progress.get(p.id) ?? { idx: 0, streak: 0 };
      return {
        id: p.id,
        idx: st.idx,
        score: p.score,
        streak: st.streak,
      };
    });
    const sync: MathSyncState = {
      totalProblems: this.problems.length || TOTAL_PROBLEMS,
      players: playersState,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private allPlayersFinished(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      const st = this.progress.get(id);
      if (!st || st.idx < this.problems.length) return false;
    }
    return true;
  }

  private generateProblemSequence(): MathProblem[] {
    const list: MathProblem[] = [];
    const randInt = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;

    for (let i = 0; i < TOTAL_PROBLEMS; i++) {
      const kind = i % 5;
      const tierScale =
        this.difficulty === 'easy'
          ? 0
          : this.difficulty === 'hard'
          ? 2
          : i < 15
          ? 0
          : i < 35
          ? 1
          : 2;

      if (kind === 0) {
        // 2-digit addition
        const a = randInt(12 + tierScale * 15, 49 + tierScale * 25);
        const b = randInt(11 + tierScale * 10, 48 + tierScale * 24);
        list.push({ text: `${a} + ${b}`, answer: a + b });
      } else if (kind === 1) {
        // 2-digit subtraction (non-negative)
        const b = randInt(11, 39 + tierScale * 15);
        const diff = randInt(9 + tierScale * 8, 55 + tierScale * 20);
        const a = b + diff;
        list.push({ text: `${a} - ${b}`, answer: diff });
      } else if (kind === 2) {
        // Multiplication up to 19 x 19
        const maxFactor = tierScale === 0 ? 12 : tierScale === 1 ? 16 : 19;
        const a = randInt(4 + tierScale * 3, maxFactor);
        const b = randInt(4 + tierScale * 2, maxFactor);
        list.push({ text: `${a} × ${b}`, answer: a * b });
      } else if (kind === 3) {
        // Exact integer division
        const divisor = randInt(3 + tierScale * 2, 12 + tierScale * 3);
        const quotient = randInt(4 + tierScale * 2, 15 + tierScale * 4);
        list.push({ text: `${divisor * quotient} ÷ ${divisor}`, answer: quotient });
      } else {
        // Alternate percentages and squares
        if (i % 10 === 4) {
          const pctOptions = tierScale === 0 ? [10, 25, 50] : [10, 20, 25, 40, 50, 75];
          const pct = pctOptions[randInt(0, pctOptions.length - 1)];
          const step = pct === 25 || pct === 75 ? 4 : pct === 50 ? 2 : 10;
          const mult = randInt(2, tierScale === 0 ? 10 : 18);
          const base = step * mult * (step === 10 ? 1 : 5);
          list.push({ text: `${pct}% of ${base}`, answer: Math.round((pct / 100) * base) });
        } else {
          const minSq = tierScale === 0 ? 4 : tierScale === 1 ? 8 : 11;
          const maxSq = tierScale === 0 ? 12 : tierScale === 1 ? 16 : 21;
          const n = randInt(minSq, maxSq);
          list.push({ text: `${n}²`, answer: n * n });
        }
      }
    }

    return list;
  }
}
