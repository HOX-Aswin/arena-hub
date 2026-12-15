// Shared sub-protocol IDs and typed payload shapes for all modular games.
// Actual wire encoding uses compact MessagePack binary frames via shared/msgpack.ts.

export const enum SketchRushSub {
  C_SELECT_WORD = 1,
  C_STROKE = 2,
  C_CLEAR = 3,
  C_UNDO = 4,
  C_GUESS = 5,

  S_WORD_CHOICES = 11,
  S_SECRET_WORD = 12,
  S_STROKE = 13,
  S_CLEAR = 14,
  S_UNDO = 15,
  S_CHAT = 16,
  S_FULL_CANVAS = 17,
}

export type SketchPhase = 'choosing' | 'drawing' | 'turn_end';

export interface SketchSyncState {
  phase: SketchPhase;
  drawerId: number;
  turnIndex: number;
  totalTurns: number;
  maskedWord: string;
  solvedIds: number[];
  revealedWord: string;
}

export const enum MathBlitzSub {
  C_SUBMIT_ANSWER = 1,
  S_PROBLEMS = 11,
  S_ANSWER_RESULT = 12,
}

export interface MathPlayerProgress {
  id: number;
  idx: number;
  score: number;
  streak: number;
}

export interface MathSyncState {
  totalProblems: number;
  players: MathPlayerProgress[];
}

export const enum WordClashSub {
  C_SUBMIT_GUESS = 1,
  S_GUESS_RESULT = 11,
  S_ROUND_REVEAL = 12,
}

export interface WordOpponentGrid {
  id: number;
  solved: boolean;
  failed: boolean;
  masks: number[][];
}

export interface WordClashSyncState {
  round: number;
  totalRounds: number;
  phase: 'playing' | 'reveal';
  revealedWord: string;
  opponents: WordOpponentGrid[];
}

export const enum BombChainSub {
  C_TYPE_PREVIEW = 1,
  C_SUBMIT_WORD = 2,
  S_TYPE_PREVIEW = 11,
  S_EVENT = 12,
}

export interface BombPlayerState {
  id: number;
  lives: number;
  eliminated: boolean;
  score: number;
}

export interface BombChainSyncState {
  activePlayerId: number;
  prompt: string;
  fuseTotal: number;
  usedCount: number;
  players: BombPlayerState[];
}

export const enum CodeSprintSub {
  C_SUBMIT_CHOICE = 1,
  S_CHALLENGE = 11,
  S_ANSWER_ACK = 12,
  S_REVEAL = 13,
}

export interface CodeSprintSyncState {
  roundIndex: number;
  totalRounds: number;
  phase: 'question' | 'reveal';
  answeredIds: number[];
  streaks: Record<string, number>;
}

export const enum MemoryMatrixSub {
  C_TAP_CELL = 1,
  S_LEVEL_START = 11,
  S_TAP_RESULT = 12,
}

export interface MemoryPlayerState {
  id: number;
  step: number;
  strikes: number;
  completed: boolean;
  eliminated: boolean;
  score: number;
}

export interface MemoryMatrixSyncState {
  level: number;
  maxLevels: number;
  gridSize: number;
  seqLength: number;
  phase: 'memorize' | 'input' | 'level_end';
  players: MemoryPlayerState[];
}

export const enum TriviaShowdownSub {
  C_SUBMIT_CHOICE = 1,
  S_QUESTION = 11,
  S_ANSWER_ACK = 12,
  S_REVEAL = 13,
}

export interface TriviaSyncState {
  questionIndex: number;
  totalQuestions: number;
  phase: 'question' | 'reveal';
  answeredIds: number[];
  streaks: Record<string, number>;
}

export const enum CategoryDashSub {
  C_UPDATE_DRAFTS = 1,
  S_ROUND_PROMPT = 11,
  S_ROUND_RESULTS = 12,
}

export interface CategorySyncState {
  round: number;
  totalRounds: number;
  phase: 'writing' | 'results';
  letter: string;
  categories: string[];
  lockedIds: number[];
}

export const enum FlagSprintSub {
  C_SUBMIT_CHOICE = 1,
  S_PROMPT = 11,
  S_ANSWER_ACK = 12,
  S_REVEAL = 13,
}

export interface FlagSyncState {
  roundIndex: number;
  totalRounds: number;
  phase: 'question' | 'reveal';
  answeredIds: number[];
  combos: Record<string, number>;
}

export const enum StroopReflexSub {
  C_TAP_COLOR = 1,
  S_PROMPTS = 11,
  S_TAP_RESULT = 12,
}

export interface StroopPlayerProgress {
  id: number;
  idx: number;
  score: number;
}

export interface StroopSyncState {
  totalPrompts: number;
  players: StroopPlayerProgress[];
}
