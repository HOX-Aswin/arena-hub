// Compact MessagePack sub-protocol enums and sync payload types for all 9 games.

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
