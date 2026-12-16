import { useEffect, useState } from 'react';
import { BellRing, Crown, Layers } from 'lucide-react';
import {
  ThirtyOneSub,
  type CardSuit,
  type PlayingCardItem,
  type ThirtyOneRevealPayload,
  type ThirtyOneSyncPayload,
} from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const SUIT_META: Record<CardSuit, { symbol: string; isRed: boolean }> = {
  S: { symbol: '♠', isRed: false },
  H: { symbol: '♥', isRed: true },
  D: { symbol: '♦', isRed: true },
  C: { symbol: '♣', isRed: false },
};

function PlayingCardFace({
  card,
  tappable = false,
  badge,
  large = false,
  compact = false,
  onSelect,
}: {
  card: PlayingCardItem;
  tappable?: boolean;
  badge?: string;
  large?: boolean;
  compact?: boolean;
  onSelect?: () => void;
}) {
  const suit = SUIT_META[card.suit] ?? SUIT_META.S;
  const colorClass = suit.isRed ? 'text-rose-600' : 'text-slate-900';

  return (
    <button
      type="button"
      disabled={!onSelect}
      onPointerDown={(e) => {
        if (!onSelect) return;
        e.preventDefault();
        onSelect();
      }}
      className={`relative flex shrink-0 flex-col items-center justify-between rounded-xl border-2 bg-gradient-to-br from-white via-slate-50 to-slate-200 shadow-xl transition-all ${
        compact
          ? 'h-14 w-10 p-1'
          : large
          ? 'h-28 w-20 p-1.5 sm:h-32 sm:w-24'
          : 'h-[98px] w-[70px] p-1.5 sm:h-[116px] sm:w-[82px]'
      } ${
        tappable
          ? '-translate-y-1.5 cursor-pointer border-cyan-400 ring-2 ring-cyan-300 shadow-[0_8px_22px_rgba(34,211,238,0.35)] active:scale-95'
          : 'cursor-default border-slate-300'
      }`}
    >
      {badge && (
        <span className="absolute -top-2 right-1 rounded bg-amber-400 px-1 py-0.5 font-mono text-[8px] font-black text-slate-950 shadow">
          {badge}
        </span>
      )}

      <div className={`self-start font-mono font-black leading-none ${colorClass} ${compact ? 'text-[9px]' : 'text-xs'}`}>
        {card.rank}
        <span className="ml-0.5">{suit.symbol}</span>
      </div>

      <div className={`leading-none ${colorClass} ${compact ? 'text-base' : 'text-3xl sm:text-4xl'}`}>
        {suit.symbol}
      </div>

      <div
        className={`rotate-180 self-end font-mono font-black leading-none ${colorClass} ${
          compact ? 'text-[9px]' : 'text-xs'
        }`}
      >
        {card.rank}
        <span className="ml-0.5">{suit.symbol}</span>
      </div>
    </button>
  );
}

export function ThirtyOneView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const is3D = effectivePerspective === '3d';
  const [hand, setHand] = useState<PlayingCardItem[]>([]);
  const [handValue, setHandValue] = useState<number>(0);
  const [justDrewId, setJustDrewId] = useState<number | null>(null);
  const [tookFromDiscardId, setTookFromDiscardId] = useState<number | null>(null);
  const [reveal, setReveal] = useState<ThirtyOneRevealPayload | null>(null);
  const [sync, setSync] = useState<ThirtyOneSyncPayload>({
    round: 1,
    totalRounds: 1,
    phase: 'draw',
    currentPlayerId: 0,
    knockerId: 0,
    topDiscard: null,
    deckCount: 52,
    players: [],
    lastEvent: 'Dealing 3 cards...',
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<ThirtyOneSyncPayload>(payload);
      if (s && Array.isArray(s.players)) {
        setSync(s);
        if (s.phase !== 'reveal') setReveal(null);
        if (s.phase === 'draw') setTookFromDiscardId(null);
      }
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === ThirtyOneSub.S_PRIVATE_HAND) {
          const data = unpackMsg<{
            hand?: PlayingCardItem[];
            handValue?: number;
            justDrewId?: number | null;
          }>(msg.payload);
          if (Array.isArray(data?.hand)) {
            setHand(data.hand);
            setHandValue(Number(data.handValue) || 0);
            setJustDrewId(data.justDrewId ?? null);
          }
        } else if (msg.subType === ThirtyOneSub.S_ROUND_REVEAL) {
          const rev = unpackMsg<ThirtyOneRevealPayload>(msg.payload);
          if (rev) setReveal(rev);
        }
      },
    });
  }, []);

  const isMyTurn =
    gameState === RoomLifecycleState.PLAYING &&
    sync.currentPlayerId === playerId &&
    sync.phase !== 'reveal';

  const canDraw = isMyTurn && sync.phase === 'draw';
  const canDiscard = isMyTurn && sync.phase === 'discard';
  const canKnock = canDraw && sync.knockerId === 0;

  const opponents = sync.players.filter((p) => p.playerId !== playerId);
  const activeActor = players.find((p) => p.id === sync.currentPlayerId);

  const handleDrawDeck = () => {
    if (!canDraw) return;
    setTookFromDiscardId(null);
    wsClient.sendGamePayload(ThirtyOneSub.C_DRAW_DECK, new Uint8Array(0));
  };

  const handleDrawDiscard = () => {
    if (!canDraw || !sync.topDiscard) return;
    setTookFromDiscardId(sync.topDiscard.id);
    wsClient.sendGamePayload(ThirtyOneSub.C_DRAW_DISCARD, new Uint8Array(0));
  };

  const handleKnock = () => {
    if (!canKnock) return;
    wsClient.sendGamePayload(ThirtyOneSub.C_KNOCK, new Uint8Array(0));
  };

  const handleDiscard = (cardId: number) => {
    if (!canDiscard) return;
    if (tookFromDiscardId !== null && cardId === tookFromDiscardId && hand.length > 1) {
      return;
    }
    wsClient.sendGamePayload(ThirtyOneSub.C_DISCARD_CARD, packMsg({ cardId }));
  };

  return (
    <div className="relative flex h-full w-full flex-col justify-between gap-2 overflow-hidden bg-[radial-gradient(ellipse_at_center,_#0f766e_0%,_#115e59_45%,_#042f2e_100%)] p-2 sm:p-3">
      {/* Top Opponent Hand-Count Pills */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center justify-center gap-1.5">
        {opponents.map((opp) => {
          const meta = players.find((p) => p.id === opp.playerId);
          const isTurn = opp.playerId === sync.currentPlayerId && sync.phase !== 'reveal';
          return (
            <div
              key={opp.playerId}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow backdrop-blur ${
                isTurn
                  ? 'border-cyan-300 bg-slate-950/90 text-white ring-2 ring-cyan-400/50'
                  : 'border-teal-200/20 bg-slate-950/70 text-slate-200'
              }`}
            >
              <span className="max-w-[70px] truncate">{meta?.name ?? `P${opp.playerId}`}</span>
              <span className="inline-flex items-center gap-0.5 rounded bg-teal-500/25 px-1.5 py-0.5 font-mono text-[10px] text-teal-200">
                <Layers className="h-2.5 w-2.5" />
                {opp.handCount}
              </span>
              {opp.knocked && (
                <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">
                  KNOCKED
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Center Card Table: Deck + Discard OR Showdown Reveal */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-teal-300/30 bg-slate-950/85 px-10 py-8 text-center font-mono text-5xl font-black text-white shadow-2xl">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : sync.phase === 'reveal' && reveal ? (
          <div className="mx-auto flex max-h-full w-full max-w-2xl flex-col gap-2 overflow-y-auto rounded-2xl border border-amber-400/50 bg-slate-950/90 p-3 shadow-2xl backdrop-blur">
            <div className="flex items-center justify-center gap-2 text-center text-sm font-black text-amber-300">
              <Crown className="h-4 w-4" />
              <span>{reveal.summary}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {reveal.entries.map((entry) => {
                const meta = players.find((p) => p.id === entry.playerId);
                return (
                  <div
                    key={entry.playerId}
                    className={`flex items-center justify-between rounded-xl border px-2.5 py-2 ${
                      entry.isWinner
                        ? 'border-amber-400 bg-amber-500/15'
                        : 'border-slate-800 bg-slate-900/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-white">
                        {meta?.name ?? `P${entry.playerId}`}
                        {entry.playerId === playerId ? ' (You)' : ''}
                      </div>
                      <div className="font-mono text-xs font-black text-cyan-300">
                        {entry.handValue} pts
                      </div>
                    </div>
                    <div className="flex gap-1">
                      {entry.hand.map((c) => (
                        <PlayingCardFace key={c.id} card={c} compact />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/65 px-3 py-1 text-[11px] font-bold text-slate-200 backdrop-blur">
              <span>
                {isMyTurn
                  ? sync.phase === 'draw'
                    ? 'YOUR TURN — Draw or Knock'
                    : 'YOUR TURN — Tap 1 card to Discard'
                  : `${activeActor?.name ?? 'Player'}'s turn`}
              </span>
              <span className="text-slate-400">&middot;</span>
              <span className="font-mono text-cyan-300">{Math.max(0, Math.ceil(stateTimer))}s</span>
              {sync.knockerId !== 0 && (
                <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">
                  FINAL ROUND
                </span>
              )}
            </div>

            <div
              className="flex items-center justify-center gap-5 transition-transform duration-300 sm:gap-8"
              style={
                is3D
                  ? { transform: 'perspective(900px) rotateX(14deg)' }
                  : undefined
              }
            >
              {/* Deck Draw Pile */}
              <button
                type="button"
                disabled={!canDraw}
                onPointerDown={(e) => {
                  if (!canDraw) return;
                  e.preventDefault();
                  handleDrawDeck();
                }}
                className={`flex h-28 w-20 flex-col items-center justify-center rounded-xl border-2 bg-gradient-to-br from-sky-900 via-slate-900 to-slate-950 shadow-2xl transition sm:h-32 sm:w-24 ${
                  canDraw
                    ? 'cursor-pointer border-cyan-300 ring-2 ring-cyan-400/50 hover:scale-105 active:scale-95'
                    : 'cursor-default border-slate-600/80 opacity-85'
                }`}
              >
                <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 font-mono text-xs font-black text-cyan-200">
                  DECK
                </span>
                <span className="mt-1.5 font-mono text-[10px] font-bold text-slate-300">
                  {canDraw ? 'TAP DRAW' : `${sync.deckCount} cards`}
                </span>
              </button>

              {/* Top Discard Pile */}
              <div className="flex flex-col items-center gap-1">
                {sync.topDiscard ? (
                  <PlayingCardFace
                    card={sync.topDiscard}
                    large
                    tappable={canDraw}
                    badge={canDraw ? 'TAKE' : undefined}
                    onSelect={canDraw ? handleDrawDiscard : undefined}
                  />
                ) : (
                  <div className="flex h-28 w-20 items-center justify-center rounded-xl border-2 border-dashed border-white/20 text-[10px] font-bold text-white/40 sm:h-32 sm:w-24">
                    Empty
                  </div>
                )}
                <span className="font-mono text-[10px] font-bold uppercase text-teal-200/80">
                  Discard
                </span>
              </div>
            </div>

            <div className="max-w-md truncate px-3 text-center text-xs font-semibold text-teal-100/90">
              {sync.lastEvent}
            </div>
          </>
        )}
      </div>

      {/* Bottom Thumb Area: Score Pill + KNOCK Button + Fanned Cards */}
      <div className="mx-auto flex w-full max-w-2xl shrink-0 flex-col items-center gap-2">
        <div className="flex w-full items-center justify-between gap-2 px-1">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-slate-950/80 px-3 py-1 text-xs font-black text-white">
            <span className="text-slate-300">Suit Score:</span>
            <span className="font-mono text-cyan-300">
              {handValue === 30.5 ? '30.5 (Trips!)' : `${handValue} / 31`}
            </span>
          </div>

          <button
            type="button"
            disabled={!canKnock}
            onPointerDown={(e) => {
              if (!canKnock) return;
              e.preventDefault();
              handleKnock();
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-black uppercase tracking-wider shadow-lg transition ${
              canKnock
                ? 'cursor-pointer bg-gradient-to-r from-amber-300 to-orange-500 text-slate-950 ring-2 ring-white hover:brightness-105 active:scale-95'
                : 'border border-white/10 bg-slate-950/60 text-slate-500'
            }`}
          >
            <BellRing className="h-3.5 w-3.5" />
            <span>{sync.knockerId === playerId ? 'You Knocked' : 'Knock'}</span>
          </button>
        </div>

        <div className="flex w-full items-end justify-center px-2 pb-1 pt-2">
          <div className="flex items-end justify-center">
            {hand.map((card, idx) => {
              const blockedDiscard =
                canDiscard && tookFromDiscardId === card.id && hand.length > 1;
              const tappable = canDiscard && !blockedDiscard;
              const mid = (hand.length - 1) / 2;
              const fanDeg = is3D ? (idx - mid) * 3.2 : 0;
              return (
                <div
                  key={card.id}
                  className={idx === 0 ? '' : '-ml-2 sm:-ml-1'}
                  style={{
                    zIndex: tappable ? 20 + idx : idx,
                    transform: is3D ? `rotate(${fanDeg}deg)` : undefined,
                  }}
                >
                  <PlayingCardFace
                    card={card}
                    tappable={tappable}
                    badge={
                      blockedDiscard
                        ? 'HOLD'
                        : justDrewId === card.id
                        ? 'NEW'
                        : tappable
                        ? 'DROP'
                        : undefined
                    }
                    onSelect={tappable ? () => handleDiscard(card.id) : undefined}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
