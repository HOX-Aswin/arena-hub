import { TriviaShowdownSub, type TriviaSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { TRIVIA_QUESTIONS, type TriviaQuestion } from '../data/triviaQuestions.js';

const REVEAL_DURATION_SEC = 2.5;

export class TriviaShowdownRoom extends BaseGameRoom {
  private readonly totalQuestions: number;
  private readonly questionDurationSec: number;

  private selectedQuestions: TriviaQuestion[] = [];
  private questionIndex = 0;
  private phase: 'question' | 'reveal' = 'question';
  private answers = new Map<number, { choiceIndex: number; timeLeft: number }>();
  private streaks = new Map<number, number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const qSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(8, Math.round(15 * (overrides.roundDurationSec / 45)))
        : 15;
    super({
      roomCode,
      gameId: 'trivia-showdown',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: qSec,
      roundDurationSec: qSec,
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
    this.questionDurationSec = qSec;
    this.totalQuestions = this.roundsPerGame === 1 ? 10 : Math.min(30, this.roundsPerGame * 5);
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.streaks.has(player.id)) {
      this.streaks.set(player.id, 0);
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.answers.delete(player.id);
    this.streaks.delete(player.id);
    if (this.state === 2 && this.phase === 'question' && this.allAnswered()) {
      this.enterRevealPhase();
    }
  }

  protected onMatchPrepare(): void {
    this.questionIndex = 0;
    this.phase = 'question';
    this.answers.clear();
    this.streaks.clear();
    for (const id of this.players.keys()) {
      this.streaks.set(id, 0);
    }
    const pool = [...TRIVIA_QUESTIONS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    this.selectedQuestions = pool.slice(0, this.totalQuestions);
  }

  protected onMatchStart(): void {
    this.startQuestion(0);
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom stateTimer
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'question') {
      this.enterRevealPhase();
      return;
    }

    const next = this.questionIndex + 1;
    if (next >= this.selectedQuestions.length) {
      this.endMatch();
    } else {
      this.startQuestion(next);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'question') return;
    if (subType !== TriviaShowdownSub.C_SUBMIT_CHOICE) return;
    if (this.answers.has(player.id)) return;

    const msg = unpackMsg<{ questionIndex?: number; choiceIndex?: number }>(payload);
    if (Number(msg?.questionIndex) !== this.questionIndex) return;
    const choiceIndex = Number(msg?.choiceIndex);
    if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3) return;

    this.answers.set(player.id, { choiceIndex, timeLeft: Math.max(0, this.stateTimer) });
    this.sendGamePayload(
      player.ws,
      TriviaShowdownSub.S_ANSWER_ACK,
      player.id,
      packMsg({ questionIndex: this.questionIndex, choiceIndex })
    );
    this.broadcastStateSync();

    if (this.allAnswered()) {
      this.enterRevealPhase();
    }
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.answers.clear();
    this.streaks.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const streakRecord: Record<string, number> = {};
    for (const [id, st] of this.streaks.entries()) {
      streakRecord[String(id)] = st;
    }
    const sync: TriviaSyncState = {
      questionIndex: this.questionIndex,
      totalQuestions: this.selectedQuestions.length || this.totalQuestions,
      phase: this.phase,
      answeredIds: Array.from(this.answers.keys()),
      streaks: streakRecord,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startQuestion(idx: number): void {
    this.questionIndex = idx;
    this.phase = 'question';
    this.answers.clear();
    this.stateTimer = this.questionDurationSec;

    const q = this.selectedQuestions[idx];
    if (!q) {
      this.endMatch();
      return;
    }

    this.broadcastGamePayload(
      TriviaShowdownSub.S_QUESTION,
      0,
      packMsg({
        questionIndex: idx,
        totalQuestions: this.selectedQuestions.length,
        category: q.category,
        question: q.question,
        choices: q.choices,
      })
    );
    this.broadcastStateSync();
  }

  private enterRevealPhase(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_DURATION_SEC;

    const q = this.selectedQuestions[this.questionIndex];
    const counts = [0, 0, 0, 0];

    for (const p of this.players.values()) {
      const sub = this.answers.get(p.id);
      if (sub) {
        counts[sub.choiceIndex] = (counts[sub.choiceIndex] ?? 0) + 1;
        if (q && sub.choiceIndex === q.answerIndex) {
          const nextStreak = (this.streaks.get(p.id) ?? 0) + 1;
          this.streaks.set(p.id, nextStreak);
          const ratio = Math.max(0, Math.min(1, sub.timeLeft / Math.max(1, this.questionDurationSec)));
          // 500-1000 speed-weighted points + streak bonus
          const pts = Math.round(500 + 500 * ratio);
          const streakBonus = Math.min(400, (nextStreak - 1) * 100);
          p.score += pts + streakBonus;
        } else {
          this.streaks.set(p.id, 0);
        }
      } else {
        this.streaks.set(p.id, 0);
      }
    }

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      TriviaShowdownSub.S_REVEAL,
      0,
      packMsg({
        questionIndex: this.questionIndex,
        correctIndex: q?.answerIndex ?? 0,
        optionCounts: counts,
      })
    );
    this.broadcastStateSync();
  }

  private allAnswered(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      if (!this.answers.has(id)) return false;
    }
    return true;
  }
}
