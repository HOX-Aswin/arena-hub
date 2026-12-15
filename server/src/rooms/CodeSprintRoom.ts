import { CodeSprintSub, type CodeSprintSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { CODE_CHALLENGES, type CodeChallenge } from '../data/codeChallenges.js';

const REVEAL_DURATION_SEC = 3.5;

export class CodeSprintRoom extends BaseGameRoom {
  private readonly totalRounds: number;
  private readonly questionDurationSec: number;

  private selectedChallenges: CodeChallenge[] = [];
  private roundIndex = 0;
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
        ? Math.max(10, Math.round(20 * (overrides.roundDurationSec / 45)))
        : 20;
    super({
      roomCode,
      gameId: 'code-sprint',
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
    this.totalRounds = this.roundsPerGame === 1 ? 8 : Math.min(24, this.roundsPerGame * 4);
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
    this.roundIndex = 0;
    this.phase = 'question';
    this.answers.clear();
    this.streaks.clear();
    for (const id of this.players.keys()) {
      this.streaks.set(id, 0);
    }
    this.selectedChallenges = this.pickChallenges();
  }

  protected onMatchStart(): void {
    this.startRound(0);
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom stateTimer
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'question') {
      this.enterRevealPhase();
      return;
    }

    const next = this.roundIndex + 1;
    if (next >= this.selectedChallenges.length) {
      this.endMatch();
    } else {
      this.startRound(next);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'question') return;
    if (subType !== CodeSprintSub.C_SUBMIT_CHOICE) return;
    if (this.answers.has(player.id)) return;

    const msg = unpackMsg<{ roundIndex?: number; choiceIndex?: number }>(payload);
    if (Number(msg?.roundIndex) !== this.roundIndex) return;
    const choiceIndex = Number(msg?.choiceIndex);
    if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3) return;

    this.answers.set(player.id, { choiceIndex, timeLeft: Math.max(0, this.stateTimer) });
    this.sendGamePayload(
      player.ws,
      CodeSprintSub.S_ANSWER_ACK,
      player.id,
      packMsg({ roundIndex: this.roundIndex, choiceIndex })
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
    const sync: CodeSprintSyncState = {
      roundIndex: this.roundIndex,
      totalRounds: this.selectedChallenges.length || this.totalRounds,
      phase: this.phase,
      answeredIds: Array.from(this.answers.keys()),
      streaks: streakRecord,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(idx: number): void {
    this.roundIndex = idx;
    this.phase = 'question';
    this.answers.clear();
    this.stateTimer = this.questionDurationSec;

    const ch = this.selectedChallenges[idx];
    if (!ch) {
      this.endMatch();
      return;
    }

    this.broadcastGamePayload(
      CodeSprintSub.S_CHALLENGE,
      0,
      packMsg({
        roundIndex: idx,
        totalRounds: this.selectedChallenges.length,
        language: ch.language,
        code: ch.code,
        question: ch.question,
        options: ch.options,
      })
    );
    this.broadcastStateSync();
  }

  private enterRevealPhase(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_DURATION_SEC;

    const ch = this.selectedChallenges[this.roundIndex];
    const counts = [0, 0, 0, 0];

    for (const p of this.players.values()) {
      const sub = this.answers.get(p.id);
      if (sub) {
        counts[sub.choiceIndex] = (counts[sub.choiceIndex] ?? 0) + 1;
        if (ch && sub.choiceIndex === ch.answerIndex) {
          const nextStreak = (this.streaks.get(p.id) ?? 0) + 1;
          this.streaks.set(p.id, nextStreak);
          const ratio = Math.max(0, Math.min(1, sub.timeLeft / Math.max(1, this.questionDurationSec)));
          const speedPts = Math.round(300 + 400 * ratio);
          const streakBonus = Math.min(300, (nextStreak - 1) * 75);
          p.score += speedPts + streakBonus;
        } else {
          this.streaks.set(p.id, 0);
        }
      } else {
        this.streaks.set(p.id, 0);
      }
    }

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      CodeSprintSub.S_REVEAL,
      0,
      packMsg({
        roundIndex: this.roundIndex,
        correctIndex: ch?.answerIndex ?? 0,
        explanation: ch?.explanation ?? '',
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

  private pickChallenges(): CodeChallenge[] {
    let pool = [...CODE_CHALLENGES];
    if (this.difficulty === 'easy') {
      const filtered = pool.filter((c) => c.difficulty !== 'hard');
      if (filtered.length >= this.totalRounds) pool = filtered;
    } else if (this.difficulty === 'hard') {
      const filtered = pool.filter((c) => c.difficulty !== 'easy');
      if (filtered.length >= this.totalRounds) pool = filtered;
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, this.totalRounds);
  }
}
