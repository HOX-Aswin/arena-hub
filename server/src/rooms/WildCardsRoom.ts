import {
  WildCardsSub,
  type WildCardColor,
  type WildCardItem,
  type WildCardsSyncPayload,
  type WildCardValue,
  type WildColor,
  type WildPublicPlayer,
} from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const TURN_TIMER_SEC = 15;
const ROUND_END_PAUSE_SEC = 4.0;
const WILD_COLORS: WildColor[] = ['red', 'yellow', 'green', 'blue'];

function createWildDeck(): WildCardItem[] {
  const deck: WildCardItem[] = [];
  let nextId = 1;

  for (const color of WILD_COLORS) {
    deck.push({ id: nextId++, color, value: '0' });
    const doubledValues: WildCardValue[] = [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      'skip',
      'reverse',
      'draw2',
    ];
    for (const val of doubledValues) {
      deck.push({ id: nextId++, color, value: val });
      deck.push({ id: nextId++, color, value: val });
    }
  }

  for (let i = 0; i < 4; i++) {
    deck.push({ id: nextId++, color: 'wild', value: 'wild' });
    deck.push({ id: nextId++, color: 'wild', value: 'wild4' });
  }

  return shuffleArray(deck);
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cardPoints(card: WildCardItem): number {
  if (card.color === 'wild') return 50;
  if (card.value === 'skip' || card.value === 'reverse' || card.value === 'draw2') return 20;
  return Number(card.value) || 0;
}

export class WildCardsRoom extends BaseGameRoom {
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'play' | 'drew_playable' | 'round_end' = 'play';
  private turnOrder: number[] = [];
  private turnIdx = 0;
  private direction: 1 | -1 = 1;
  private deck: WildCardItem[] = [];
  private discardPile: WildCardItem[] = [];
  private hands = new Map<number, WildCardItem[]>();
  private calledWild = new Map<number, boolean>();
  private activeColor: WildColor = 'red';
  private drawnCardId: number | null = null;
  private lastEvent = 'Match the color or symbol!';
  private winnerId = 0;

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'wild-cards',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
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
      this.calledWild.delete(player.id);
      this.turnOrder.splice(idx, 1);

      if (this.state === 2 && this.phase !== 'round_end') {
        if (this.turnOrder.length <= 1) {
          this.finishRound(this.turnOrder[0] ?? 0, 'Opponent left — round awarded!');
          return;
        }
        if (idx < this.turnIdx) {
          this.turnIdx = Math.max(0, this.turnIdx - 1);
        } else if (this.turnIdx >= this.turnOrder.length) {
          this.turnIdx = 0;
        }
        if (wasCurrent) {
          this.phase = 'play';
          this.drawnCardId = null;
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
    this.syncAll();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'round_end') {
      if (this.round >= this.totalRounds) {
        this.endMatch();
      } else {
        this.round += 1;
        this.setupRoundState();
        this.stateTimer = TURN_TIMER_SEC;
        this.broadcastRoomPlayers();
        this.syncAll();
      }
      return;
    }

    // 15s turn timer expired -> AFK fallback: auto-draw / auto-pass
    const activeId = this.getCurrentPlayerId();
    const activePlayer = this.players.get(activeId);
    if (!activePlayer) {
      this.advanceTurn(1);
      return;
    }

    if (this.phase === 'drew_playable') {
      this.lastEvent = `${activePlayer.name} timed out & passed.`;
      this.advanceTurn(1);
      return;
    }

    const drawn = this.drawCards(activeId, 1);
    if (drawn.length > 0) {
      const card = drawn[0];
      if (this.isCardPlayable(card)) {
        const autoColor = this.pickBestColorForPlayer(activeId);
        this.playCardInternal(activeId, card.id, autoColor, true);
        return;
      }
      this.lastEvent = `${activePlayer.name} auto-drew 1 card.`;
    } else {
      this.lastEvent = `${activePlayer.name} timed out.`;
    }
    this.advanceTurn(1);
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase === 'round_end') return;

    if (subType === WildCardsSub.C_CALL_WILD) {
      const hand = this.hands.get(player.id);
      if (!hand) return;
      if (hand.length <= 2) {
        this.calledWild.set(player.id, true);
        this.lastEvent = `${player.name} called WILD!`;
        this.broadcastAction(player.id, `${player.name} called WILD!`);
        this.syncAll();
      }
      return;
    }

    if (subType === WildCardsSub.C_CATCH_WILD) {
      const msg = unpackMsg<{ targetId?: number }>(payload);
      const targetId = Number(msg?.targetId);
      if (!targetId || targetId === player.id) return;
      const targetHand = this.hands.get(targetId);
      const targetPlayer = this.players.get(targetId);
      if (!targetHand || !targetPlayer) return;
      if (targetHand.length === 1 && !this.calledWild.get(targetId)) {
        this.drawCards(targetId, 2);
        this.calledWild.set(targetId, false);
        const text = `${player.name} caught ${targetPlayer.name} — +2 penalty!`;
        this.lastEvent = text;
        this.broadcastAction(player.id, text);
        this.syncAll();
      }
      return;
    }

    // Only active turn player can play, draw, or pass
    if (player.id !== this.getCurrentPlayerId()) return;

    if (subType === WildCardsSub.C_PLAY_CARD) {
      const msg = unpackMsg<{ cardId?: number; chosenColor?: string }>(payload);
      const cardId = Number(msg?.cardId);
      if (!Number.isInteger(cardId)) return;

      if (this.phase === 'drew_playable' && cardId !== this.drawnCardId) {
        return;
      }

      const rawColor = msg?.chosenColor;
      const chosenColor: WildColor = WILD_COLORS.includes(rawColor as WildColor)
        ? (rawColor as WildColor)
        : this.pickBestColorForPlayer(player.id);

      this.playCardInternal(player.id, cardId, chosenColor, false);
      return;
    }

    if (subType === WildCardsSub.C_DRAW_CARD && this.phase === 'play') {
      const drawn = this.drawCards(player.id, 1);
      if (drawn.length === 0) {
        this.lastEvent = `${player.name} couldn't draw (deck empty) — turn passed.`;
        this.advanceTurn(1);
        return;
      }
      const card = drawn[0];
      this.calledWild.set(player.id, false);
      if (this.isCardPlayable(card)) {
        this.phase = 'drew_playable';
        this.drawnCardId = card.id;
        this.stateTimer = Math.max(8, this.stateTimer);
        this.lastEvent = `${player.name} drew a playable card!`;
        this.syncAll();
      } else {
        this.lastEvent = `${player.name} drew a card.`;
        this.advanceTurn(1);
      }
      return;
    }

    if (subType === WildCardsSub.C_PASS_TURN && this.phase === 'drew_playable') {
      this.lastEvent = `${player.name} kept drawn card & passed.`;
      this.advanceTurn(1);
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.hands.clear();
    this.calledWild.clear();
    this.deck = [];
    this.discardPile = [];
    this.turnOrder = [];
  }

  protected buildStatePayload(): Uint8Array {
    const publicPlayers: WildPublicPlayer[] = this.turnOrder.map((pid) => {
      const hand = this.hands.get(pid) ?? [];
      const called = Boolean(this.calledWild.get(pid));
      return {
        playerId: pid,
        handCount: hand.length,
        calledWild: called,
        canBeCaught: hand.length === 1 && !called,
        score: this.players.get(pid)?.score ?? 0,
      };
    });

    const topCard = this.getTopCard();
    const sync: WildCardsSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      currentPlayerId: this.getCurrentPlayerId(),
      direction: this.direction,
      activeColor: this.activeColor,
      topCard,
      deckCount: this.deck.length,
      discardCount: this.discardPile.length,
      players: publicPlayers,
      lastEvent: this.lastEvent,
      winnerId: this.winnerId,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRoundState(): void {
    this.deck = createWildDeck();
    this.discardPile = [];
    this.hands.clear();
    this.calledWild.clear();
    this.phase = 'play';
    this.direction = 1;
    this.drawnCardId = null;
    this.winnerId = 0;

    this.turnOrder = Array.from(this.players.keys());
    this.turnIdx = 0;

    for (const pid of this.turnOrder) {
      const hand = this.deck.splice(0, 7);
      this.hands.set(pid, hand);
      this.calledWild.set(pid, false);
    }

    // Start discard pile with a standard number card (0..9)
    let starterIdx = this.deck.findIndex(
      (c) => c.color !== 'wild' && c.value >= '0' && c.value <= '9'
    );
    if (starterIdx === -1) starterIdx = 0;
    const [starter] = this.deck.splice(starterIdx, 1);
    const firstCard: WildCardItem = starter ?? { id: 999, color: 'red', value: '0' };
    this.discardPile.push(firstCard);
    this.activeColor =
      firstCard.color === 'wild'
        ? WILD_COLORS[Math.floor(Math.random() * WILD_COLORS.length)]
        : firstCard.color;

    const first = this.players.get(this.getCurrentPlayerId());
    this.lastEvent = `${first?.name ?? 'Player'}'s turn!`;
  }

  private getCurrentPlayerId(): number {
    return this.turnOrder[this.turnIdx] ?? 0;
  }

  private getTopCard(): WildCardItem {
    return (
      this.discardPile[this.discardPile.length - 1] ?? {
        id: 0,
        color: this.activeColor,
        value: '0',
      }
    );
  }

  private isCardPlayable(card: WildCardItem): boolean {
    if (card.color === 'wild') return true;
    if (card.color === this.activeColor) return true;
    const top = this.getTopCard();
    return card.value === top.value;
  }

  private playCardInternal(
    playerId: number,
    cardId: number,
    chosenColor: WildColor,
    isAuto: boolean
  ): void {
    const hand = this.hands.get(playerId);
    const p = this.players.get(playerId);
    if (!hand || !p) return;

    const cardIdx = hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) return;
    const card = hand[cardIdx];
    if (!this.isCardPlayable(card)) return;

    hand.splice(cardIdx, 1);
    this.discardPile.push(card);

    if (hand.length !== 1) {
      this.calledWild.set(playerId, false);
    }

    if (card.color === 'wild') {
      this.activeColor = chosenColor;
    } else {
      this.activeColor = card.color as WildColor;
    }

    if (hand.length === 0) {
      this.finishRound(playerId, `${p.name} emptied their hand & won!`);
      return;
    }

    let stepAdvance = 1;
    let actionNote = `${p.name} ${isAuto ? 'auto-' : ''}played ${card.color === 'wild' ? card.value.toUpperCase() : `${card.color} ${card.value}`}`;

    if (card.value === 'reverse') {
      if (this.turnOrder.length === 2) {
        stepAdvance = 2; // In 2-player UNO, Reverse acts as Skip
        actionNote = `${p.name} played Reverse (acts as Skip in 2P)!`;
      } else {
        this.direction = this.direction === 1 ? -1 : 1;
        actionNote = `${p.name} reversed direction!`;
      }
    } else if (card.value === 'skip') {
      const skippedId = this.peekPlayerId(1);
      const skippedName = this.players.get(skippedId)?.name ?? 'Next';
      stepAdvance = 2;
      actionNote = `${p.name} skipped ${skippedName}!`;
    } else if (card.value === 'draw2') {
      const victimId = this.peekPlayerId(1);
      const victimName = this.players.get(victimId)?.name ?? 'Next';
      this.drawCards(victimId, 2);
      this.calledWild.set(victimId, false);
      stepAdvance = 2;
      actionNote = `${p.name} hit ${victimName} with +2!`;
    } else if (card.value === 'wild') {
      actionNote = `${p.name} played Wild -> ${this.activeColor.toUpperCase()}!`;
    } else if (card.value === 'wild4') {
      const victimId = this.peekPlayerId(1);
      const victimName = this.players.get(victimId)?.name ?? 'Next';
      this.drawCards(victimId, 4);
      this.calledWild.set(victimId, false);
      stepAdvance = 2;
      actionNote = `${p.name} hit ${victimName} with Wild +4 (${this.activeColor.toUpperCase()})!`;
    }

    this.lastEvent = actionNote;
    this.broadcastAction(playerId, actionNote);
    this.advanceTurn(stepAdvance);
  }

  private peekPlayerId(stepsForward: number): number {
    if (this.turnOrder.length === 0) return 0;
    const len = this.turnOrder.length;
    const idx = (((this.turnIdx + this.direction * stepsForward) % len) + len) % len;
    return this.turnOrder[idx] ?? 0;
  }

  private advanceTurn(stepsForward: number): void {
    this.phase = 'play';
    this.drawnCardId = null;
    this.stateTimer = TURN_TIMER_SEC;
    if (this.turnOrder.length > 0) {
      const len = this.turnOrder.length;
      this.turnIdx = (((this.turnIdx + this.direction * stepsForward) % len) + len) % len;
    }
    this.syncAll();
  }

  private drawCards(playerId: number, count: number): WildCardItem[] {
    const hand = this.hands.get(playerId);
    if (!hand) return [];
    const drawn: WildCardItem[] = [];

    for (let i = 0; i < count; i++) {
      if (this.deck.length === 0) {
        if (this.discardPile.length <= 1) break;
        const top = this.discardPile.pop()!;
        this.deck = shuffleArray(this.discardPile);
        this.discardPile = [top];
      }
      const next = this.deck.pop();
      if (!next) break;
      hand.push(next);
      drawn.push(next);
    }
    return drawn;
  }

  private finishRound(winnerId: number, summary: string): void {
    this.phase = 'round_end';
    this.winnerId = winnerId;
    this.drawnCardId = null;
    this.stateTimer = ROUND_END_PAUSE_SEC;

    let oppPoints = 0;
    for (const [pid, hand] of this.hands.entries()) {
      const p = this.players.get(pid);
      if (!p) continue;
      if (pid === winnerId) continue;
      for (const c of hand) oppPoints += cardPoints(c);
      p.score += Math.max(0, 100 - hand.length * 10);
    }

    const winner = this.players.get(winnerId);
    if (winner) {
      winner.score += 300 + oppPoints;
    }

    this.lastEvent = summary;
    this.broadcastRoomPlayers();
    this.syncAll();
  }

  private pickBestColorForPlayer(playerId: number): WildColor {
    const hand = this.hands.get(playerId) ?? [];
    const counts: Record<WildColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of hand) {
      if (c.color !== 'wild') {
        counts[c.color as WildColor] += 1;
      }
    }
    let best: WildColor = 'red';
    let bestCount = -1;
    for (const c of WILD_COLORS) {
      if (counts[c] > bestCount) {
        bestCount = counts[c];
        best = c;
      }
    }
    return best;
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
      const isTurn = pid === currentId && this.state === 2 && this.phase !== 'round_end';
      const playableIds = isTurn
        ? hand
            .filter((c) => {
              if (this.phase === 'drew_playable') return c.id === this.drawnCardId;
              return this.isCardPlayable(c);
            })
            .map((c) => c.id)
        : [];

      this.sendGamePayload(
        p.ws,
        WildCardsSub.S_PRIVATE_HAND,
        pid,
        packMsg({
          hand: hand as unknown as Record<string, never>[],
          playableIds,
        })
      );
    }
  }

  private broadcastAction(actorId: number, text: string): void {
    this.broadcastGamePayload(
      WildCardsSub.S_ACTION_EVENT,
      actorId,
      packMsg({ actorId, text })
    );
  }
}
