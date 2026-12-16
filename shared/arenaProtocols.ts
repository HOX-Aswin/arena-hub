// Compact MessagePack sub-protocol enums and sync payload types for all 15 games.

export const enum GravityWellsSub {
  C_INPUT = 1, // [seq, qix, qiy]
  S_EVENT = 11, // { kind: 'tag' | 'boom', actorId, targetId }
}

export interface GravitySyncPayload {
  tick: number;
  kf: boolean;
  wells: [number, number, number][]; // [qx, qy, qmass]
  overchargedId: number;
  bombTimer: number; // tenths of sec
  // [id, qx, qy, qvx, qvy, lastSeq, flags(bit0=alive, bit1=overcharged), score]
  players: [number, number, number, number, number, number, number, number][];
}

export const enum TileCollapseSub {
  C_INPUT = 1, // [seq, qix, qiy, dash]
}

export interface TileCollapseSyncPayload {
  tick: number;
  // [id, qx, qy, lastSeq, flags(bit0=alive, bit1=dashing), dashCdTenths, score]
  players: [number, number, number, number, number, number, number][];
  // 91 hex states packed: 0=intact, 1=cracked, 2=vanished
  tiles: number[];
}

export const enum RicochetDuelSub {
  C_INPUT = 1, // [seq, qix, qiy, qAimAngle, fire, clientTs]
  S_HIT = 11, // { shooterId, victimId }
}

export interface RicochetSyncPayload {
  tick: number;
  round: number;
  totalRounds: number;
  // [id, qx, qy, qAngle, lastSeq, alive(0/1), reloadTenths, score]
  players: [number, number, number, number, number, number, number, number][];
  // [ownerId, qx, qy, qvx, qvy, bouncesLeft]
  bullets: [number, number, number, number, number, number][];
}

export const enum SplitOrStealSub {
  C_PICK_ACTION = 1, // { round, action: 'split' | 'steal' | 'shield' }
  S_ROUND_RESULT = 11, // { round, pot, choices: Record<string, string>, payouts: Record<string, number>, summary: string }
}

export interface SplitOrStealSyncPayload {
  round: number;
  totalRounds: number;
  phase: 'choose' | 'reveal';
  pot: number;
  lockedIds: number[];
}

export const enum SpyAmongPixelsSub {
  C_SUBMIT_CLUE = 1, // { round, clue }
  C_SUBMIT_VOTE = 2, // { round, targetId }
  S_SECRET_ROLE = 11, // { round, category, secretWord: string | null, isChameleon: boolean }
  S_ROUND_REVEAL = 12, // { round, chameleonId, secretWord, caught: boolean, voteCounts: Record<string, number>, summary: string }
}

export interface SpySyncPayload {
  round: number;
  totalRounds: number;
  phase: 'clue' | 'vote' | 'reveal';
  category: string;
  clues: Record<string, string>;
  votedIds: number[];
}

export const enum BidAndBluffSub {
  C_SUBMIT_BID = 1, // { round, bid }
  S_ROUND_RESULT = 11, // { round, pot, winningBid: number | null, winnerId: number | null, bids: Record<string, number> }
}

export interface BidSyncPayload {
  round: number;
  totalRounds: number;
  phase: 'bid' | 'reveal';
  pot: number;
  lockedIds: number[];
}

export const enum PathfinderSub {
  C_INPUT = 1, // [seq, qix, qiy, sprint]
  S_MAZE = 11, // { cols, rows, walls: number[], start: [number, number], exit: [number, number] }
}

export interface PathfinderSyncPayload {
  tick: number;
  round: number;
  totalRounds: number;
  phase: 'race' | 'round_end';
  // [id, qx, qy, lastSeq, finished(0/1), score]
  players: [number, number, number, number, number, number][];
}

export const enum ColorFloodSub {
  C_PICK_COLOR = 1, // { turn, color }
}

export interface ColorFloodSyncPayload {
  size: number;
  turn: number;
  totalTurns: number;
  grid: number[]; // color 0..5
  owners: number[]; // playerId or 0
  lockedIds: number[];
  playerColors: Record<string, number>;
  percents: Record<string, number>;
}

export const enum MirrorTraceSub {
  C_STEER = 1, // [steer (-1|0|1)]
}

export interface MirrorTraceSyncPayload {
  scrollY: number;
  halfWidth: number;
  controlsInverted: boolean;
  trackMirrored: boolean;
  glitchWarning: boolean;
  glitchLabel: string;
  // [id, qx, alive(0/1), score]
  players: [number, number, number, number][];
}

// --- 10. Ludo Arena ('ludo-arena') ---

export const enum LudoArenaSub {
  C_ROLL_DICE = 1,
  C_MOVE_TOKEN = 2, // { tokenIdx: number }
  S_MOVE_EVENT = 11, // { playerId, seat, tokenIdx, dice, fromProgress, toProgress, capturedIds, eventText }
}

export interface LudoPlayerState {
  playerId: number;
  seat: number; // 0=Red, 1=Green, 2=Yellow, 3=Blue
  tokens: number[]; // progress per token: -1=yard, 0..50=main track, 51..55=home col, 56=finished
  finishedCount: number;
  score: number;
}

export interface LudoSyncPayload {
  round: number;
  totalRounds: number;
  mode: 'quick' | 'classic';
  tokensPerPlayer: number;
  phase: 'roll' | 'move' | 'round_end';
  currentPlayerId: number;
  dice: number;
  consecutiveSixes: number;
  movableTokens: number[];
  players: LudoPlayerState[];
  lastEvent: string;
  winnerId: number;
}

// --- 11. Snakes & Ladders ('serpent-climb') ---

export const enum SerpentClimbSub {
  C_ROLL_DICE = 1,
  S_MOVE_EVENT = 11, // SerpentMoveEvent
}

export interface SerpentJumpLink {
  from: number;
  to: number;
}

export interface SerpentMoveEvent {
  seq: number;
  playerId: number;
  dice: number;
  fromPos: number;
  toPos: number;
  steps: number[]; // tile indices stepped through (incl. bounce-back)
  jumpType: 'none' | 'ladder' | 'snake';
  jumpFrom: number;
  jumpTo: number;
  pathCoords: [number, number][]; // [col+0.5, row+0.5] in 0..10 board space
  bonusRoll: boolean;
  eventText: string;
}

export interface SerpentPlayerState {
  playerId: number;
  pos: number; // 0..100
  score: number;
}

export interface SerpentClimbSyncPayload {
  round: number;
  totalRounds: number;
  phase: 'roll' | 'round_end';
  currentPlayerId: number;
  lastDice: number;
  ladders: SerpentJumpLink[];
  snakes: SerpentJumpLink[];
  players: SerpentPlayerState[];
  lastMove: SerpentMoveEvent | null;
  lastEvent: string;
  winnerId: number;
}

// --- 12. Wild Cards ('wild-cards') ---

export const enum WildCardsSub {
  C_PLAY_CARD = 1, // { cardId: number, chosenColor?: WildColor }
  C_DRAW_CARD = 2,
  C_PASS_TURN = 3,
  C_CALL_WILD = 4,
  C_CATCH_WILD = 5, // { targetId: number }
  S_PRIVATE_HAND = 11, // { hand: WildCardItem[], playableIds: number[] }
  S_ACTION_EVENT = 12, // { text: string, actorId: number }
}

export type WildColor = 'red' | 'yellow' | 'green' | 'blue';
export type WildCardColor = WildColor | 'wild';
export type WildCardValue =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4';

export interface WildCardItem {
  id: number;
  color: WildCardColor;
  value: WildCardValue;
}

export interface WildPublicPlayer {
  playerId: number;
  handCount: number;
  calledWild: boolean;
  canBeCaught: boolean;
  score: number;
}

export interface WildCardsSyncPayload {
  round: number;
  totalRounds: number;
  phase: 'play' | 'drew_playable' | 'round_end';
  currentPlayerId: number;
  direction: 1 | -1;
  activeColor: WildColor;
  topCard: WildCardItem;
  deckCount: number;
  discardCount: number;
  players: WildPublicPlayer[];
  lastEvent: string;
  winnerId: number;
}

// --- 13. Thirty-One Blitz ('thirty-one') ---

export const enum ThirtyOneSub {
  C_DRAW_DECK = 1,
  C_DRAW_DISCARD = 2,
  C_DISCARD_CARD = 3, // { cardId: number }
  C_KNOCK = 4,
  S_PRIVATE_HAND = 11, // { hand: PlayingCardItem[], handValue: number, justDrewId: number | null }
  S_ROUND_REVEAL = 12, // ThirtyOneRevealPayload
}

export type CardSuit = 'S' | 'H' | 'D' | 'C';
export type CardRank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A';

export interface PlayingCardItem {
  id: number;
  suit: CardSuit;
  rank: CardRank;
}

export interface ThirtyOnePublicPlayer {
  playerId: number;
  handCount: number;
  knocked: boolean;
  score: number;
}

export interface ThirtyOneRevealEntry {
  playerId: number;
  hand: PlayingCardItem[];
  handValue: number;
  isWinner: boolean;
}

export interface ThirtyOneRevealPayload {
  round: number;
  reason: 'blitz31' | 'knock' | 'deck_out';
  winnerIds: number[];
  entries: ThirtyOneRevealEntry[];
  summary: string;
}

export interface ThirtyOneSyncPayload {
  round: number;
  totalRounds: number;
  phase: 'draw' | 'discard' | 'reveal';
  currentPlayerId: number;
  knockerId: number;
  topDiscard: PlayingCardItem | null;
  deckCount: number;
  players: ThirtyOnePublicPlayer[];
  lastEvent: string;
}

// --- 14. Chronicle Quest ('chronicle-quest') ---

export const enum ChronicleQuestSub {
  C_VOTE_CHOICE = 1, // { chapter: number, choiceIdx: number }
  S_PRIVATE_ROLE = 11, // ChroniclePrivateRole
}

export interface ChroniclePrivateRole {
  roleName: string;
  itemName: string;
  abilityHint: string;
}

export interface ChronicleChoiceOption {
  idx: number;
  label: string;
  detail: string;
  favoredRole: string;
  voteCount: number;
}

export interface ChronicleQuestSyncPayload {
  round: number;
  totalRounds: number;
  arcTitle: string;
  chapter: number;
  totalChapters: number;
  phase: 'vote' | 'outcome';
  sceneTitle: string;
  sceneText: string;
  survivalPct: number;
  teamDiscovery: number;
  choices: ChronicleChoiceOption[];
  votedIds: number[];
  chosenIdx: number | null;
  outcomeText: string;
  synergyTriggered: string;
}

// --- 15. Alibi Express ('alibi-express') ---

export const enum AlibiExpressSub {
  C_FLAG_CLUE = 1, // { targetId: number, note: string }
  C_READY_NEXT = 2,
  C_VOTE_CULPRIT = 3, // { targetId: number }
  S_PRIVATE_DOSSIER = 11, // AlibiPrivateDossier
  S_FINALE_REVEAL = 12, // AlibiFinaleReveal
}

export interface AlibiPrivateDossier {
  suspectName: string;
  alibiWindow: string;
  secretClue: string;
  isCulprit: boolean;
  motive: string;
}

export interface AlibiPublicSuspect {
  playerId: number;
  suspectName: string;
  alibiWindow: string;
  flagCount: number;
  ready: boolean;
  voted: boolean;
}

export interface AlibiFinaleReveal {
  culpritPlayerId: number;
  culpritSuspectName: string;
  motive: string;
  caught: boolean;
  voteCounts: Record<string, number>;
  summary: string;
}

export interface AlibiExpressSyncPayload {
  round: number;
  totalRounds: number;
  caseTitle: string;
  caseSetting: string;
  act: number;
  totalActs: number;
  phase: 'investigate' | 'accuse' | 'finale';
  evidenceLog: string[];
  suspects: AlibiPublicSuspect[];
  flaggedNotes: { authorName: string; targetName: string; note: string }[];
}
