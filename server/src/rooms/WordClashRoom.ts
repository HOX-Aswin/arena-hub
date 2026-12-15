import { WordClashSub, type WordClashSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { TARGET_WORDS_5, VALID_GUESSES_5 } from '../data/words5.js';

interface PlayerBoard {
  guesses: string[];
  masks: number[][];
  solved: boolean;
  failed: boolean;
}

const MAX_ATTEMPTS = 6;
const REVEAL_PAUSE_SEC = 3;

export class WordClashRoom extends BaseGameRoom {
  private readonly roundDurationSec: number;
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'playing' | 'reveal' = 'playing';
  private targetWord = '';
  private usedTargets = new Set<string>();
  private boards = new Map<number, PlayerBoard>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const duration =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? overrides.roundDurationSec
        : 90;
    super({
      roomCode,
      gameId: 'word-clash',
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
    this.roundDurationSec = duration;
    this.totalRounds = this.roundsPerGame === 1 ? 3 : this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.boards.has(player.id)) {
      this.boards.set(player.id, { guesses: [], masks: [], solved: false, failed: false });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.boards.delete(player.id);
    if (this.state === 2 && this.phase === 'playing' && this.players.size >= this.minPlayers) {
      if (this.allPlayersDone()) {
        this.enterRevealPhase();
      }
    }
  }

  protected onMatchPrepare(): void {
    this.usedTargets.clear();
    this.round = 1;
    this.phase = 'playing';
    this.targetWord = '';
    this.resetBoards();
  }

  protected onMatchStart(): void {
    this.startRound(1);
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom stateTimer
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'playing') {
      this.enterRevealPhase();
      return;
    }

    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.startRound(this.round + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'playing') return;
    if (subType !== WordClashSub.C_SUBMIT_GUESS) return;

    const board = this.boards.get(player.id);
    if (!board || board.solved || board.failed || board.guesses.length >= MAX_ATTEMPTS) return;

    const msg = unpackMsg<{ word?: string }>(payload);
    const word = typeof msg?.word === 'string' ? msg.word.trim().toUpperCase() : '';

    if (!/^[A-Z]{5}$/.test(word)) {
      this.sendGamePayload(
        player.ws,
        WordClashSub.S_GUESS_RESULT,
        player.id,
        packMsg({ valid: false, reason: 'Guess must be 5 letters.' })
      );
      return;
    }

    if (!VALID_GUESSES_5.has(word)) {
      this.sendGamePayload(
        player.ws,
        WordClashSub.S_GUESS_RESULT,
        player.id,
        packMsg({ valid: false, reason: 'Word not in Word Clash dictionary.' })
      );
      return;
    }

    const mask = this.evaluateWordleMask(word, this.targetWord);
    const row = board.guesses.length;
    board.guesses.push(word);
    board.masks.push(mask);

    if (word === this.targetWord) {
      board.solved = true;
      const attemptsLeft = MAX_ATTEMPTS - board.guesses.length;
      const speedRatio = Math.max(0, Math.min(1, this.stateTimer / Math.max(1, this.roundDurationSec)));
      const pts = Math.round(150 + attemptsLeft * 100 + 250 * speedRatio);
      player.score += pts;
      this.broadcastRoomPlayers();
    } else if (board.guesses.length >= MAX_ATTEMPTS) {
      board.failed = true;
    }

    this.sendGamePayload(
      player.ws,
      WordClashSub.S_GUESS_RESULT,
      player.id,
      packMsg({
        valid: true,
        word,
        mask,
        row,
        solved: board.solved,
        failed: board.failed,
      })
    );

    this.broadcastStateSync();

    if (this.allPlayersDone()) {
      this.enterRevealPhase();
    }
  }

  protected onMatchEnd(): void {
    this.targetWord = '';
  }

  protected onReturnToLobby(): void {
    this.boards.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const opponents = Array.from(this.players.keys()).map((id) => {
      const b = this.boards.get(id);
      return {
        id,
        solved: b?.solved ?? false,
        failed: b?.failed ?? false,
        masks: b?.masks ?? [],
      };
    });

    const sync: WordClashSyncState = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      revealedWord: this.phase === 'reveal' ? this.targetWord : '',
      opponents,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'playing';
    this.stateTimer = this.roundDurationSec;
    this.resetBoards();
    this.targetWord = this.pickTargetWord();
    this.broadcastGamePayload(
      WordClashSub.S_ROUND_REVEAL,
      0,
      packMsg({ targetWord: '', round: this.round, totalRounds: this.totalRounds })
    );
    this.broadcastStateSync();
  }

  private enterRevealPhase(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_PAUSE_SEC;
    this.broadcastGamePayload(
      WordClashSub.S_ROUND_REVEAL,
      0,
      packMsg({ targetWord: this.targetWord, round: this.round, totalRounds: this.totalRounds })
    );
    this.broadcastStateSync();
  }

  private resetBoards(): void {
    for (const id of this.players.keys()) {
      this.boards.set(id, { guesses: [], masks: [], solved: false, failed: false });
    }
  }

  private pickTargetWord(): string {
    let candidates = TARGET_WORDS_5.filter((w) => !this.usedTargets.has(w));
    if (candidates.length === 0) {
      this.usedTargets.clear();
      candidates = TARGET_WORDS_5;
    }
    const word = candidates[Math.floor(Math.random() * candidates.length)];
    this.usedTargets.add(word);
    return word;
  }

  private allPlayersDone(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      const b = this.boards.get(id);
      if (!b || (!b.solved && !b.failed)) return false;
    }
    return true;
  }

  private evaluateWordleMask(guess: string, target: string): number[] {
    const mask = [0, 0, 0, 0, 0];
    const counts: Record<string, number> = {};

    for (let i = 0; i < 5; i++) {
      if (guess[i] === target[i]) {
        mask[i] = 2;
      } else {
        const ch = target[i];
        counts[ch] = (counts[ch] ?? 0) + 1;
      }
    }

    for (let i = 0; i < 5; i++) {
      if (mask[i] === 2) continue;
      const ch = guess[i];
      if ((counts[ch] ?? 0) > 0) {
        mask[i] = 1;
        counts[ch] -= 1;
      }
    }

    return mask;
  }
}
