import {
  ThirtyOneSub,
  type CardRank,
  type CardSuit,
  type PlayingCardItem,
  type ThirtyOnePublicPlayer,
  type ThirtyOneRevealEntry,
  type ThirtyOneRevealPayload,
  type ThirtyOneSyncPayload,
} from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const TURN_TIMER_SEC = 15;
const REVEAL_PAUSE_SEC = 5.0;

const SUITS: CardSuit[] = ['S', 'H', 'D', 'C'];
const RANKS: CardRank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function createStandardDeck(): PlayingCardItem[] {
  const deck: PlayingCardItem[] = [];
  let id = 1;
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: id++, suit, rank });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function rankPoints(rank: CardRank): number {
  if (rank === 'A') return 11;
  if (rank === 'K' || rank === 'Q' || rank === 'J' || rank === '10') return 10;
  return Number(rank);
}

export function evaluateThirtyOneHand(cards: PlayingCardItem[]): number {
  if (cards.length === 0) return 0;
  if (cards.length === 3 && cards[0].rank === cards[1].rank && cards[1].rank === cards[2].rank) {
    return 30.5;
  }
  const suitTotals: Record<CardSuit, number> = { S: 0, H: 0, D: 0, C: 0 };
  for (const c of cards) {
    suitTotals[c.suit] += rankPoints(c.rank);
  }
  return Math.max(suitTotals.S, suitTotals.H, suitTotals.D, suitTotals.C);
}

export class ThirtyOneRoom extends BaseGameRoom {
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'draw' | 'discard' | 'reveal' = 'draw';
  private turnOrder: number[] = [];
  private turnIdx = 0;
  private knockerId = 0;
  private deck: PlayingCardItem[] = [];
  private discardPile: PlayingCardItem[] = [];
  private hands = new Map<number, PlayingCardItem[]>();
  private justDrewId: number | null = null;
  private justDrewFromDiscardId: number | null = null;
  private lastEvent = 'Build 31 in one suit or 30.5 three-of-a-kind!';

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'thirty-one',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 6,
      matchDurationSeconds: TURN_TIMER_SEC,
      roundDurationSec: TURN_TIMER_SEC,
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
    this.totalRounds = this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    const idx = this.turnOrder.indexOf(player.id);
    if (idx !== -1) {
      const wasCurrent = this.turnOrder[this.turnIdx] === player.id;
      const leavingHand = this.hands.get(player.id) ?? [];
      if (leavingHand.length > 0) {
        this.deck.unshift(...leavingHand);
      }
      this.hands.delete(player.id);
      this.turnOrder.splice(idx, 1);
      if (this.knockerId === player.id) {
        this.knockerId = 0;
      }

      if (this.state === 2 && this.phase !== 'reveal') {
        if (this.turnOrder.length <= 1) {
          this.triggerReveal('knock');
          return;
        }
        if (idx < this.turnIdx) {
          this.turnIdx = Math.max(0, this.turnIdx - 1);
        } else if (this.turnIdx >= this.turnOrder.length) {
          this.turnIdx = 0;
        }
        if (wasCurrent) {
          this.phase = 'draw';
          this.justDrewId = null;
          this.justDrewFromDiscardId = null;
          this.stateTimer = TURN_TIMER_SEC;
          this.lastEvent = `${player.name} left. Next player's turn.`;
        }
        this.syncAll();
      }
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupRoundState();
  }

  protected onMatchStart(): void {
    this.stateTimer = TURN_TIMER_SEC;
    // Check if anyone was dealt an immediate 31 Blitz
    const dealtBlitz = this.findBlitz31Player();
    if (dealtBlitz) {
      this.triggerReveal('blitz31');
      return;
    }
    this.syncAll();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'reveal') {
      if (this.round >= this.totalRounds) {
        this.endMatch();
      } else {
        this.round += 1;
        this.setupRoundState();
        this.stateTimer = TURN_TIMER_SEC;
        this.broadcastRoomPlayers();
        const dealtBlitz = this.findBlitz31Player();
        if (dealtBlitz) {
          this.triggerReveal('blitz31');
          return;
        }
        this.syncAll();
      }
      return;
    }

    // 15s turn timer expired -> AFK smart draw/discard fallback
    const activeId = this.getCurrentPlayerId();
    const activePlayer = this.players.get(activeId);
    if (!activePlayer) {
      this.advanceTurn();
      return;
    }

    if (this.phase === 'draw') {
      const drawn = this.drawFromDeck(activeId);
      if (!drawn) {
        this.triggerReveal('deck_out');
        return;
      }
    }

    const bestDiscardId = this.pickBestDiscardId(activeId);
    if (bestDiscardId !== null) {
      this.executeDiscard(activeId, bestDiscardId, true);
    } else {
      this.advanceTurn();
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase === 'reveal') return;
    if (player.id !== this.getCurrentPlayerId()) return;

    if (subType === ThirtyOneSub.C_DRAW_DECK && this.phase === 'draw') {
      const card = this.drawFromDeck(player.id);
      if (!card) {
        this.triggerReveal('deck_out');
        return;
      }
      this.phase = 'discard';
      this.justDrewId = card.id;
      this.justDrewFromDiscardId = null;
      this.stateTimer = TURN_TIMER_SEC;
      this.lastEvent = `${player.name} drew from the deck — pick 1 card to discard.`;
      this.syncAll();
      return;
    }

    if (subType === ThirtyOneSub.C_DRAW_DISCARD && this.phase === 'draw') {
      const top = this.discardPile.pop();
      if (!top) return;
      const hand = this.hands.get(player.id);
      if (!hand) return;
      hand.push(top);
      this.phase = 'discard';
      this.justDrewId = top.id;
      this.justDrewFromDiscardId = top.id;
      this.stateTimer = TURN_TIMER_SEC;
      this.lastEvent = `${player.name} took ${top.rank}${top.suit} from discard — pick 1 card to discard.`;
      this.syncAll();
      return;
    }

    if (subType === ThirtyOneSub.C_KNOCK && this.phase === 'draw' && this.knockerId === 0) {
      this.knockerId = player.id;
      this.lastEvent = `${player.name} KNOCKED! Final turn for everyone else!`;
      this.advanceTurn();
      return;
    }

    if (subType === ThirtyOneSub.C_DISCARD_CARD && this.phase === 'discard') {
      const msg = unpackMsg<{ cardId?: number }>(payload);
      const cardId = Number(msg?.cardId);
      if (!Number.isInteger(cardId)) return;
      const hand = this.hands.get(player.id) ?? [];
      if (
        this.justDrewFromDiscardId !== null &&
        cardId === this.justDrewFromDiscardId &&
        hand.length > 1
      ) {
        return; // Cannot discard the exact card just picked from the discard pile
      }
      this.executeDiscard(player.id, cardId, false);
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.hands.clear();
    this.deck = [];
    this.discardPile = [];
    this.turnOrder = [];
  }

  protected buildStatePayload(): Uint8Array {
    const publicPlayers: ThirtyOnePublicPlayer[] = this.turnOrder.map((pid) => ({
      playerId: pid,
      handCount: (this.hands.get(pid) ?? []).length,
      knocked: this.knockerId === pid,
      score: this.players.get(pid)?.score ?? 0,
    }));

    const topDiscard =
      this.discardPile.length > 0 ? this.discardPile[this.discardPile.length - 1] : null;

    const sync: ThirtyOneSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      currentPlayerId: this.getCurrentPlayerId(),
      knockerId: this.knockerId,
      topDiscard,
      deckCount: this.deck.length,
      players: publicPlayers,
      lastEvent: this.lastEvent,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRoundState(): void {
    this.deck = createStandardDeck();
    this.discardPile = [];
    this.hands.clear();
    this.phase = 'draw';
    this.knockerId = 0;
    this.justDrewId = null;
    this.justDrewFromDiscardId = null;

    // Seat up to 6 players cleanly
    this.turnOrder = Array.from(this.players.keys()).slice(0, 6);
    this.turnIdx = 0;

    for (const pid of this.turnOrder) {
      this.hands.set(pid, this.deck.splice(0, 3));
    }
    const starter = this.deck.pop();
    if (starter) this.discardPile.push(starter);

    const first = this.players.get(this.getCurrentPlayerId());
    this.lastEvent = `${first?.name ?? 'Player'}'s turn — draw or knock!`;
  }

  private getCurrentPlayerId(): number {
    return this.turnOrder[this.turnIdx] ?? 0;
  }

  private drawFromDeck(playerId: number): PlayingCardItem | null {
    if (this.deck.length === 0) {
      if (this.discardPile.length <= 1) return null;
      const top = this.discardPile.pop()!;
      this.deck = this.discardPile;
      for (let i = this.deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
      }
      this.discardPile = [top];
    }
    const card = this.deck.pop();
    if (!card) return null;
    const hand = this.hands.get(playerId);
    if (!hand) return null;
    hand.push(card);
    return card;
  }

  private executeDiscard(playerId: number, cardId: number, isAuto: boolean): void {
    const hand = this.hands.get(playerId);
    const p = this.players.get(playerId);
    if (!hand || !p) return;

    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx === -1) return;
    const [discarded] = hand.splice(idx, 1);
    this.discardPile.push(discarded);
    this.justDrewId = null;
    this.justDrewFromDiscardId = null;

    const val = evaluateThirtyOneHand(hand);
    if (val === 31) {
      this.lastEvent = `${p.name} hit 31 BLITZ!`;
      this.triggerReveal('blitz31');
      return;
    }

    this.lastEvent = `${p.name} ${isAuto ? 'auto-' : ''}discarded ${discarded.rank}${discarded.suit}.`;
    this.advanceTurn();
  }

  private advanceTurn(): void {
    if (this.turnOrder.length === 0) return;
    this.phase = 'draw';
    this.justDrewId = null;
    this.justDrewFromDiscardId = null;
    this.stateTimer = TURN_TIMER_SEC;
    this.turnIdx = (this.turnIdx + 1) % this.turnOrder.length;

    const nextId = this.getCurrentPlayerId();
    if (this.knockerId !== 0 && nextId === this.knockerId) {
      this.triggerReveal('knock');
      return;
    }
    this.syncAll();
  }

  private findBlitz31Player(): number {
    for (const pid of this.turnOrder) {
      const hand = this.hands.get(pid) ?? [];
      if (evaluateThirtyOneHand(hand) === 31) return pid;
    }
    return 0;
  }

  private pickBestDiscardId(playerId: number): number | null {
    const hand = this.hands.get(playerId) ?? [];
    if (hand.length === 0) return null;
    let bestDropId = hand[0].id;
    let bestScore = -1;

    for (let i = 0; i < hand.length; i++) {
      const candidate = hand[i];
      if (
        this.justDrewFromDiscardId !== null &&
        candidate.id === this.justDrewFromDiscardId &&
        hand.length > 1
      ) {
        continue;
      }
      const remaining = hand.filter((_, idx) => idx !== i);
      const val = evaluateThirtyOneHand(remaining);
      if (val > bestScore) {
        bestScore = val;
        bestDropId = candidate.id;
      }
    }
    return bestDropId;
  }

  private triggerReveal(reason: 'blitz31' | 'knock' | 'deck_out'): void {
    this.phase = 'reveal';
    this.justDrewId = null;
    this.justDrewFromDiscardId = null;
    this.stateTimer = REVEAL_PAUSE_SEC;

    let topVal = -1;
    const values = new Map<number, number>();
    for (const pid of this.turnOrder) {
      const val = evaluateThirtyOneHand(this.hands.get(pid) ?? []);
      values.set(pid, val);
      if (val > topVal) topVal = val;
    }

    const winnerIds = this.turnOrder.filter((pid) => values.get(pid) === topVal);

    for (const pid of this.turnOrder) {
      const p = this.players.get(pid);
      if (!p) continue;
      const val = values.get(pid) ?? 0;
      if (winnerIds.includes(pid)) {
        const winPts = val === 31 ? 600 : winnerIds.length === 1 ? 400 : 250;
        p.score += winPts;
      } else {
        p.score += Math.round(val * 5);
      }
    }

    const entries: ThirtyOneRevealEntry[] = this.turnOrder.map((pid) => ({
      playerId: pid,
      hand: this.hands.get(pid) ?? [],
      handValue: values.get(pid) ?? 0,
      isWinner: winnerIds.includes(pid),
    }));

    const winnerNames = winnerIds
      .map((id) => this.players.get(id)?.name ?? `P${id}`)
      .join(' & ');
    const summary =
      reason === 'blitz31'
        ? `31 BLITZ! ${winnerNames} wins with 31!`
        : `${winnerNames} wins the showdown with ${topVal}!`;
    this.lastEvent = summary;

    const revealPayload: ThirtyOneRevealPayload = {
      round: this.round,
      reason,
      winnerIds,
      entries,
      summary,
    };

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      ThirtyOneSub.S_ROUND_REVEAL,
      0,
      packMsg(revealPayload as unknown as Record<string, never>)
    );
    this.syncAll();
  }

  private syncAll(): void {
    this.broadcastStateSync();
    this.sendAllPrivateHands();
  }

  private sendAllPrivateHands(): void {
    const currentId = this.getCurrentPlayerId();
    for (const pid of this.turnOrder) {
      const p = this.players.get(pid);
      if (!p) continue;
      const hand = this.hands.get(pid) ?? [];
      this.sendGamePayload(
        p.ws,
        ThirtyOneSub.S_PRIVATE_HAND,
        pid,
        packMsg({
          hand: hand as unknown as Record<string, never>[],
          handValue: evaluateThirtyOneHand(hand),
          justDrewId: pid === currentId ? this.justDrewId : null,
        })
      );
    }
  }
}
