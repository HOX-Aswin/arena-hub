import {
  SketchRushSub,
  type SketchPhase,
  type SketchSyncState,
} from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { SKETCH_WORDS } from '../data/sketchWords.js';

export type StrokePoint = [number, number, number, number, number]; // [qx, qy, colorIdx, brushSize, isStart]

const CHOOSE_DURATION_SEC = 5;
const TURN_END_DURATION_SEC = 3;
const MAX_STROKE_POINTS = 12000;

export class SketchRushRoom extends BaseGameRoom {
  private readonly turnDurationSec: number;
  private readonly turnsPerPlayer: number;

  private turnOrder: number[] = [];
  private turnIndex = 0;
  private totalTurns = 0;

  private phase: SketchPhase = 'choosing';
  private drawerId = 0;
  private wordChoices: string[] = [];
  private secretWord = '';
  private revealedIndices = new Set<number>();
  private hintStage = 0;
  private solvedIds = new Set<number>();
  private strokes: StrokePoint[] = [];
  private chatSeq = 1;
  private usedWords = new Set<string>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const turnSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(20, overrides.roundDurationSec)
        : 60;
    super({
      roomCode,
      gameId: 'sketch-rush',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: turnSec,
      roundDurationSec: turnSec,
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
    this.turnDurationSec = turnSec;
    this.turnsPerPlayer = this.roundsPerGame === 1 ? 2 : this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {
    // Wait for match start
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.turnOrder = this.turnOrder.filter((id) => id !== player.id);
    if (this.state !== 2 /* PLAYING */) return;

    if (this.players.size < this.minPlayers) return;

    if (player.id === this.drawerId) {
      this.enterTurnEnd(`${player.name} left the match.`);
      return;
    }

    if (this.phase === 'drawing' && this.allGuessersSolved()) {
      this.enterTurnEnd('Everyone guessed the word!');
    }
  }

  protected onMatchPrepare(): void {
    this.usedWords.clear();
    this.strokes = [];
    this.solvedIds.clear();
    this.revealedIndices.clear();
    this.secretWord = '';
    this.wordChoices = [];
    this.hintStage = 0;
    this.turnIndex = 0;
    const ids = Array.from(this.players.keys());
    this.turnOrder = [];
    for (let r = 0; r < this.turnsPerPlayer; r++) {
      for (const id of ids) {
        this.turnOrder.push(id);
      }
    }
    this.totalTurns = this.turnOrder.length;
  }

  protected onMatchStart(): void {
    this.beginTurn(0);
  }

  protected onTick(_dt: number): void {
    if (this.phase !== 'drawing' || !this.secretWord) return;

    // Reveal progressive letter hints at 50% (e.g. 30s) and 25% (e.g. 15s) remaining
    const halfTime = this.turnDurationSec * 0.5;
    const quarterTime = this.turnDurationSec * 0.25;

    if (this.hintStage === 0 && this.stateTimer <= halfTime) {
      this.hintStage = 1;
      if (this.revealRandomLetter()) {
        this.broadcastStateSync();
      }
    } else if (this.hintStage === 1 && this.stateTimer <= quarterTime) {
      this.hintStage = 2;
      if (this.revealRandomLetter()) {
        this.broadcastStateSync();
      }
    }
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'choosing') {
      const picked = this.wordChoices[0] ?? 'rocket';
      this.startDrawingPhase(picked);
      return;
    }

    if (this.phase === 'drawing') {
      this.enterTurnEnd(`Time is up! The word was "${this.secretWord}".`);
      return;
    }

    // phase === 'turn_end'
    const nextIdx = this.turnIndex + 1;
    if (nextIdx >= this.turnOrder.length || this.players.size < this.minPlayers) {
      this.endMatch();
    } else {
      this.beginTurn(nextIdx);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */) return;

    switch (subType) {
      case SketchRushSub.C_SELECT_WORD: {
        if (this.phase !== 'choosing' || player.id !== this.drawerId) return;
        const msg = unpackMsg<{ wordIndex?: number }>(payload);
        const idx = Math.max(0, Math.min(this.wordChoices.length - 1, Number(msg?.wordIndex) || 0));
        const chosen = this.wordChoices[idx] ?? this.wordChoices[0] ?? 'apple';
        this.startDrawingPhase(chosen);
        break;
      }

      case SketchRushSub.C_STROKE: {
        if (this.phase !== 'drawing' || player.id !== this.drawerId) return;
        const pt = unpackMsg<StrokePoint>(payload);
        if (!Array.isArray(pt) || pt.length < 5) return;
        const clean: StrokePoint = [
          Math.max(0, Math.min(10000, Math.round(Number(pt[0]) || 0))),
          Math.max(0, Math.min(10000, Math.round(Number(pt[1]) || 0))),
          Math.max(0, Math.min(15, Math.round(Number(pt[2]) || 0))),
          Math.max(2, Math.min(40, Math.round(Number(pt[3]) || 6))),
          pt[4] ? 1 : 0,
        ];
        if (this.strokes.length < MAX_STROKE_POINTS) {
          this.strokes.push(clean);
        }
        this.broadcastGamePayload(SketchRushSub.S_STROKE, player.id, packMsg(clean));
        break;
      }

      case SketchRushSub.C_CLEAR: {
        if (this.phase !== 'drawing' || player.id !== this.drawerId) return;
        this.strokes = [];
        this.broadcastGamePayload(SketchRushSub.S_CLEAR, player.id, packMsg(null));
        break;
      }

      case SketchRushSub.C_UNDO: {
        if (this.phase !== 'drawing' || player.id !== this.drawerId) return;
        if (this.strokes.length === 0) return;
        let cut = this.strokes.length - 1;
        while (cut > 0 && this.strokes[cut][4] !== 1) {
          cut--;
        }
        this.strokes = this.strokes.slice(0, cut);
        this.broadcastGamePayload(
          SketchRushSub.S_UNDO,
          player.id,
          packMsg({ strokes: this.strokes })
        );
        break;
      }

      case SketchRushSub.C_GUESS: {
        if (this.phase !== 'drawing') return;
        if (player.id === this.drawerId || this.solvedIds.has(player.id)) {
          // Prevent solved players or drawer from spoiling the secret word in chat
          return;
        }
        const msg = unpackMsg<{ text?: string }>(payload);
        const raw = typeof msg?.text === 'string' ? msg.text.trim().slice(0, 64) : '';
        if (!raw) return;

        if (raw.toLowerCase() === this.secretWord.toLowerCase()) {
          this.solvedIds.add(player.id);
          const ratio = Math.max(0, Math.min(1, this.stateTimer / Math.max(1, this.turnDurationSec)));
          const guessPoints = Math.round(150 + 350 * ratio);
          player.score += guessPoints;

          const drawer = this.players.get(this.drawerId);
          if (drawer) {
            drawer.score += 75;
          }

          this.broadcastChat(player.name, `${player.name} guessed the word! (+${guessPoints})`, 'correct');
          this.broadcastRoomPlayers();
          this.broadcastStateSync();

          if (this.allGuessersSolved()) {
            this.enterTurnEnd(`Everyone guessed "${this.secretWord}"!`);
          }
        } else {
          this.broadcastChat(player.name, raw, 'guess');
        }
        break;
      }

      default:
        break;
    }
  }

  protected onMatchEnd(): void {
    this.secretWord = '';
    this.wordChoices = [];
  }

  protected onReturnToLobby(): void {
    this.strokes = [];
    this.solvedIds.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const sync: SketchSyncState = {
      phase: this.phase,
      drawerId: this.drawerId,
      turnIndex: this.turnIndex,
      totalTurns: this.totalTurns,
      maskedWord: this.phase === 'drawing' ? this.formatMaskedWord() : '',
      solvedIds: Array.from(this.solvedIds),
      revealedWord: this.phase === 'turn_end' ? this.secretWord : '',
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private beginTurn(index: number): void {
    // Skip any player who disconnected before their turn
    while (index < this.turnOrder.length && !this.players.has(this.turnOrder[index])) {
      index++;
    }
    if (index >= this.turnOrder.length) {
      this.endMatch();
      return;
    }

    this.turnIndex = index;
    this.drawerId = this.turnOrder[index];
    this.phase = 'choosing';
    this.secretWord = '';
    this.revealedIndices.clear();
    this.hintStage = 0;
    this.solvedIds.clear();
    this.strokes = [];
    this.stateTimer = CHOOSE_DURATION_SEC;

    this.wordChoices = this.pickThreeWords();
    const drawer = this.players.get(this.drawerId);

    this.broadcastGamePayload(SketchRushSub.S_CLEAR, 0, packMsg(null));
    if (drawer) {
      this.sendGamePayload(
        drawer.ws,
        SketchRushSub.S_WORD_CHOICES,
        drawer.id,
        packMsg({ choices: this.wordChoices })
      );
      this.broadcastChat('System', `${drawer.name} is choosing a word...`, 'system');
    }

    this.broadcastStateSync();
  }

  private startDrawingPhase(word: string): void {
    this.secretWord = word;
    this.usedWords.add(word);
    this.phase = 'drawing';
    this.revealedIndices.clear();
    this.hintStage = 0;
    this.solvedIds.clear();
    this.strokes = [];
    this.stateTimer = this.turnDurationSec;

    const drawer = this.players.get(this.drawerId);
    if (drawer) {
      this.sendGamePayload(
        drawer.ws,
        SketchRushSub.S_SECRET_WORD,
        drawer.id,
        packMsg({ word: this.secretWord })
      );
      this.broadcastChat('System', `${drawer.name} started drawing!`, 'system');
    }
    this.broadcastStateSync();
  }

  private enterTurnEnd(banner: string): void {
    this.phase = 'turn_end';
    this.stateTimer = TURN_END_DURATION_SEC;
    this.broadcastChat('System', banner, 'system');
    this.broadcastStateSync();
  }

  private pickThreeWords(): string[] {
    let pool = SKETCH_WORDS.filter((w) => !this.usedWords.has(w.word));
    if (this.difficulty === 'easy') {
      const easy = pool.filter((w) => w.tier !== 'hard');
      if (easy.length >= 3) pool = easy;
    } else if (this.difficulty === 'hard') {
      const hard = pool.filter((w) => w.tier !== 'easy');
      if (hard.length >= 3) pool = hard;
    }
    if (pool.length < 3) {
      this.usedWords.clear();
      pool = SKETCH_WORDS;
    }
    const copy = [...pool];
    const picks: string[] = [];
    for (let i = 0; i < 3 && copy.length > 0; i++) {
      const idx = Math.floor(Math.random() * copy.length);
      picks.push(copy[idx].word);
      copy.splice(idx, 1);
    }
    return picks;
  }

  private revealRandomLetter(): boolean {
    const candidates: number[] = [];
    for (let i = 0; i < this.secretWord.length; i++) {
      if (this.secretWord[i] !== ' ' && !this.revealedIndices.has(i)) {
        candidates.push(i);
      }
    }
    const maxReveals = Math.max(1, Math.floor(this.secretWord.replace(/\s+/g, '').length * 0.45));
    if (candidates.length === 0 || this.revealedIndices.size >= maxReveals) return false;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.revealedIndices.add(pick);
    return true;
  }

  private formatMaskedWord(): string {
    return this.secretWord
      .split('')
      .map((ch, idx) => {
        if (ch === ' ') return '  ';
        return this.revealedIndices.has(idx) ? ch.toUpperCase() : '_';
      })
      .join(' ');
  }

  private allGuessersSolved(): boolean {
    const guessers = Array.from(this.players.keys()).filter((id) => id !== this.drawerId);
    return guessers.length > 0 && guessers.every((id) => this.solvedIds.has(id));
  }

  private broadcastChat(
    sender: string,
    text: string,
    kind: 'guess' | 'correct' | 'system'
  ): void {
    this.broadcastGamePayload(
      SketchRushSub.S_CHAT,
      0,
      packMsg({ id: this.chatSeq++, sender, text, kind })
    );
  }
}
