import { useEffect, useState } from 'react';
import { AlertTriangle, Megaphone, RotateCw, SkipForward, Trophy } from 'lucide-react';
import {
  WildCardsSub,
  type WildCardColor,
  type WildCardItem,
  type WildCardsSyncPayload,
  type WildColor,
} from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const COLOR_STYLES: Record<
  WildCardColor,
  { bg: string; border: string; badge: string; text: string; hex: string }
> = {
  red: {
    bg: 'from-rose-500 to-red-700',
    border: 'border-rose-300',
    badge: 'bg-red-900/60',
    text: 'text-rose-400',
    hex: '#ef4444',
  },
  yellow: {
    bg: 'from-amber-400 to-yellow-600',
    border: 'border-amber-200',
    badge: 'bg-amber-900/60',
    text: 'text-amber-300',
    hex: '#eab308',
  },
  green: {
    bg: 'from-emerald-400 to-green-700',
    border: 'border-emerald-200',
    badge: 'bg-emerald-950/60',
    text: 'text-emerald-400',
    hex: '#22c55e',
  },
  blue: {
    bg: 'from-sky-400 to-blue-700',
    border: 'border-sky-200',
    badge: 'bg-blue-950/60',
    text: 'text-sky-400',
    hex: '#3b82f6',
  },
  wild: {
    bg: 'from-slate-700 via-slate-800 to-slate-950',
    border: 'border-slate-300',
    badge: 'bg-slate-900/80',
    text: 'text-white',
    hex: '#a855f7',
  },
};

function formatCardLabel(val: WildCardItem['value']): string {
  switch (val) {
    case 'skip':
      return '⊘';
    case 'reverse':
      return '⇄';
    case 'draw2':
      return '+2';
    case 'wild':
      return 'WILD';
    case 'wild4':
      return '+4';
    default:
      return val;
  }
}

function WildCardFace({
  card,
  playable = false,
  dimmed = false,
  large = false,
  onSelect,
}: {
  card: WildCardItem;
  playable?: boolean;
  dimmed?: boolean;
  large?: boolean;
  onSelect?: () => void;
}) {
  const style = COLOR_STYLES[card.color] ?? COLOR_STYLES.wild;
  const label = formatCardLabel(card.value);
  const isWord = label.length > 2;

  return (
    <button
      type="button"
      disabled={!onSelect}
      onPointerDown={(e) => {
        if (!onSelect) return;
        e.preventDefault();
        onSelect();
      }}
      className={`relative flex shrink-0 flex-col items-center justify-between overflow-hidden rounded-xl border-2 bg-gradient-to-br p-1.5 shadow-xl transition-all ${
        style.bg
      } ${style.border} ${
        large ? 'h-28 w-20 sm:h-32 sm:w-24' : 'h-[90px] w-[62px] sm:h-[108px] sm:w-[74px]'
      } ${
        playable
          ? '-translate-y-2 cursor-pointer ring-2 ring-white shadow-[0_8px_22px_rgba(255,255,255,0.28)] active:scale-95'
          : dimmed
          ? 'cursor-default opacity-50 saturate-75'
          : 'cursor-default'
      }`}
    >
      {/* Wild 4-quadrant emblem */}
      {card.color === 'wild' && (
        <div className="pointer-events-none absolute inset-0 grid grid-cols-2 grid-rows-2 opacity-25">
          <div className="bg-red-500" />
          <div className="bg-blue-500" />
          <div className="bg-amber-400" />
          <div className="bg-emerald-500" />
        </div>
      )}

      <span className="relative z-10 self-start font-mono text-[10px] font-black leading-none text-white drop-shadow">
        {label}
      </span>

      <div className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/40 bg-white/15 backdrop-blur-[1px] sm:h-12 sm:w-12">
        <span
          className={`font-black leading-none text-white drop-shadow ${
            isWord ? 'text-xs' : 'text-xl sm:text-2xl'
          }`}
        >
          {label}
        </span>
      </div>

      <span className="relative z-10 self-end rotate-180 font-mono text-[10px] font-black leading-none text-white drop-shadow">
        {label}
      </span>
    </button>
  );
}

export function WildCardsView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const is3D = effectivePerspective === '3d';
  const [hand, setHand] = useState<WildCardItem[]>([]);
  const [playableIds, setPlayableIds] = useState<number[]>([]);
  const [pendingWildCardId, setPendingWildCardId] = useState<number | null>(null);
  const [sync, setSync] = useState<WildCardsSyncPayload>({
    round: 1,
    totalRounds: 1,
    phase: 'play',
    currentPlayerId: 0,
    direction: 1,
    activeColor: 'red',
    topCard: { id: 0, color: 'red', value: '0' },
    deckCount: 0,
    discardCount: 0,
    players: [],
    lastEvent: 'Dealing cards...',
    winnerId: 0,
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<WildCardsSyncPayload>(payload);
      if (s && Array.isArray(s.players)) setSync(s);
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === WildCardsSub.S_PRIVATE_HAND) {
          const data = unpackMsg<{ hand?: WildCardItem[]; playableIds?: number[] }>(msg.payload);
          if (Array.isArray(data?.hand)) {
            setHand(data.hand);
            setPlayableIds(Array.isArray(data.playableIds) ? data.playableIds : []);
          }
        }
      },
    });
  }, []);

  const isMyTurn =
    gameState === RoomLifecycleState.PLAYING &&
    sync.currentPlayerId === playerId &&
    sync.phase !== 'round_end';

  const canDraw = isMyTurn && sync.phase === 'play';
  const canPass = isMyTurn && sync.phase === 'drew_playable';
  const myPublic = sync.players.find((p) => p.playerId === playerId);
  const canCallWild =
    gameState === RoomLifecycleState.PLAYING &&
    sync.phase !== 'round_end' &&
    hand.length > 0 &&
    hand.length <= 2 &&
    !myPublic?.calledWild;

  const opponents = sync.players.filter((p) => p.playerId !== playerId);
  const playableSet = new Set(playableIds);
  const activeActor = players.find((p) => p.id === sync.currentPlayerId);
  const activeColorStyle = COLOR_STYLES[sync.activeColor] ?? COLOR_STYLES.red;

  const handleCardTap = (card: WildCardItem) => {
    if (!isMyTurn || !playableSet.has(card.id)) return;
    if (card.color === 'wild') {
      setPendingWildCardId(card.id);
      return;
    }
    wsClient.sendGamePayload(WildCardsSub.C_PLAY_CARD, packMsg({ cardId: card.id }));
  };

  const handleChooseWildColor = (color: WildColor) => {
    if (pendingWildCardId === null) return;
    const cardId = pendingWildCardId;
    setPendingWildCardId(null);
    wsClient.sendGamePayload(
      WildCardsSub.C_PLAY_CARD,
      packMsg({ cardId, chosenColor: color })
    );
  };

  const handleDraw = () => {
    if (!canDraw) return;
    wsClient.sendGamePayload(WildCardsSub.C_DRAW_CARD, new Uint8Array(0));
  };

  const handlePass = () => {
    if (!canPass) return;
    wsClient.sendGamePayload(WildCardsSub.C_PASS_TURN, new Uint8Array(0));
  };

  const handleCallWild = () => {
    if (!canCallWild) return;
    wsClient.sendGamePayload(WildCardsSub.C_CALL_WILD, new Uint8Array(0));
  };

  const handleCatchWild = (targetId: number) => {
    wsClient.sendGamePayload(WildCardsSub.C_CATCH_WILD, packMsg({ targetId }));
  };

  return (
    <div className="relative flex h-full w-full flex-col justify-between gap-2 overflow-hidden bg-[radial-gradient(ellipse_at_center,_#065f46_0%,_#064e3b_45%,_#022c22_100%)] p-2 sm:p-3">
      {/* Top Opponent Hand-Count Pills */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center justify-center gap-1.5">
        {opponents.map((opp) => {
          const meta = players.find((p) => p.id === opp.playerId);
          const isTurn = opp.playerId === sync.currentPlayerId && sync.phase !== 'round_end';
          return (
            <div
              key={opp.playerId}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow backdrop-blur ${
                isTurn
                  ? 'border-amber-300 bg-slate-950/90 text-white ring-2 ring-amber-400/50'
                  : 'border-emerald-300/20 bg-slate-950/70 text-slate-200'
              }`}
            >
              <span className="max-w-[68px] truncate">{meta?.name ?? `P${opp.playerId}`}</span>
              <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                {opp.handCount}
              </span>
              {opp.calledWild && opp.handCount === 1 && (
                <span className="rounded bg-amber-400 px-1 py-0.5 text-[9px] font-black text-slate-950">
                  WILD!
                </span>
              )}
              {opp.canBeCaught && (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleCatchWild(opp.playerId);
                  }}
                  className="inline-flex animate-pulse items-center gap-0.5 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-black text-white shadow"
                >
                  <AlertTriangle className="h-3 w-3" />
                  <span>CATCH +2!</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Center Felt Table: Draw Pile + Discard Pile + Active Color Ring */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-emerald-400/30 bg-slate-950/85 px-10 py-8 text-center font-mono text-5xl font-black text-white shadow-2xl">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/65 px-3 py-1 text-[11px] font-bold text-slate-200 backdrop-blur">
              <RotateCw
                className={`h-3.5 w-3.5 text-emerald-300 ${
                  sync.direction === -1 ? '-scale-x-100' : ''
                }`}
              />
              <span>
                {sync.phase === 'round_end'
                  ? sync.lastEvent
                  : isMyTurn
                  ? 'YOUR TURN'
                  : `${activeActor?.name ?? 'Player'}'s turn`}
              </span>
              <span className="text-slate-400">&middot;</span>
              <span className="font-mono text-amber-300">{Math.max(0, Math.ceil(stateTimer))}s</span>
            </div>

            <div
              className="flex items-center justify-center gap-5 transition-transform duration-300 sm:gap-8"
              style={
                is3D
                  ? { transform: 'perspective(900px) rotateX(14deg)' }
                  : undefined
              }
            >
              {/* Draw Pile */}
              <button
                type="button"
                disabled={!canDraw}
                onPointerDown={(e) => {
                  if (!canDraw) return;
                  e.preventDefault();
                  handleDraw();
                }}
                className={`relative flex h-28 w-20 flex-col items-center justify-center rounded-xl border-2 bg-gradient-to-br from-slate-800 to-slate-950 shadow-2xl transition sm:h-32 sm:w-24 ${
                  canDraw
                    ? 'cursor-pointer border-cyan-300 ring-2 ring-cyan-400/50 hover:scale-105 active:scale-95'
                    : 'cursor-default border-slate-600/80 opacity-85'
                }`}
              >
                <div className="rounded-full border border-rose-400/50 bg-rose-500/20 px-2 py-1 font-mono text-xs font-black text-rose-200">
                  WILD
                </div>
                <span className="mt-1.5 font-mono text-[10px] font-bold text-slate-300">
                  {canDraw ? 'TAP DRAW' : `${sync.deckCount} left`}
                </span>
              </button>

              {/* Active Color + Discard Pile */}
              <div className="relative flex flex-col items-center gap-1.5">
                <div
                  className="rounded-2xl p-1.5 shadow-2xl"
                  style={{
                    boxShadow: `0 0 28px ${activeColorStyle.hex}88`,
                    border: `2px solid ${activeColorStyle.hex}`,
                  }}
                >
                  <WildCardFace card={sync.topCard} large />
                </div>
                <span
                  className="rounded-full px-2 py-0.5 font-mono text-[10px] font-black uppercase text-white shadow"
                  style={{ backgroundColor: activeColorStyle.hex }}
                >
                  {sync.activeColor}
                </span>
              </div>
            </div>

            <div className="max-w-md truncate px-3 text-center text-xs font-semibold text-emerald-100/90">
              {sync.lastEvent}
            </div>

            {canPass && (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  handlePass();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-400 px-4 py-1.5 text-xs font-black text-slate-950 shadow-lg active:scale-95"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>Keep &amp; Pass Turn</span>
              </button>
            )}

            {sync.phase === 'round_end' && (
              <div className="rounded-2xl border border-amber-400/60 bg-slate-950/90 px-4 py-2.5 text-center shadow-2xl">
                <div className="inline-flex items-center gap-1.5 text-sm font-black text-amber-300">
                  <Trophy className="h-4 w-4" />
                  <span>{sync.lastEvent}</span>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Thumb Zone: CALL WILD! + Fanned Private Hand */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-1.5">
        <div className="flex w-full items-center justify-between gap-2 px-1">
          <span className="font-mono text-[11px] font-bold text-emerald-200">
            Your Hand ({hand.length})
          </span>

          <button
            type="button"
            disabled={!canCallWild}
            onPointerDown={(e) => {
              if (!canCallWild) return;
              e.preventDefault();
              handleCallWild();
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-black uppercase tracking-wider shadow-lg transition ${
              myPublic?.calledWild
                ? 'border border-emerald-400 bg-emerald-500/25 text-emerald-200'
                : canCallWild
                ? 'animate-bounce cursor-pointer bg-gradient-to-r from-amber-400 to-rose-500 text-slate-950 ring-2 ring-white'
                : 'border border-white/10 bg-slate-950/60 text-slate-500'
            }`}
          >
            <Megaphone className="h-3.5 w-3.5" />
            <span>{myPublic?.calledWild ? 'WILD Called!' : 'CALL WILD!'}</span>
          </button>
        </div>

        <div className="flex w-full items-end justify-start overflow-x-auto px-2 pb-1 pt-3 sm:justify-center">
          <div className="flex items-end">
            {hand.map((card, idx) => {
              const isPlayable = isMyTurn && playableSet.has(card.id);
              const mid = (hand.length - 1) / 2;
              const fanDeg = is3D ? (idx - mid) * 2.4 : 0;
              return (
                <div
                  key={card.id}
                  className={idx === 0 ? '' : hand.length > 7 ? '-ml-4 sm:-ml-3' : '-ml-2 sm:-ml-1.5'}
                  style={{
                    zIndex: isPlayable ? 30 + idx : idx,
                    transform: is3D ? `rotate(${fanDeg}deg)` : undefined,
                  }}
                >
                  <WildCardFace
                    card={card}
                    playable={isPlayable}
                    dimmed={isMyTurn && !isPlayable}
                    onSelect={isPlayable ? () => handleCardTap(card) : undefined}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Wild Color-Chooser Modal */}
      {pendingWildCardId !== null && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
            <h3 className="mb-3 text-center text-sm font-black uppercase tracking-wider text-white">
              Choose Wild Color
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              {(['red', 'yellow', 'green', 'blue'] as WildColor[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleChooseWildColor(c);
                  }}
                  className="h-14 rounded-xl border-2 border-white/40 text-xs font-black uppercase tracking-wider text-white shadow-lg transition active:scale-95"
                  style={{ backgroundColor: COLOR_STYLES[c].hex }}
                >
                  {c}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPendingWildCardId(null)}
              className="mt-3 w-full rounded-lg border border-slate-700 py-1.5 text-xs font-bold text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
