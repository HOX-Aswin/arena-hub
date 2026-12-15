import { useCallback, useEffect, useState } from 'react';
import { PLAYER_PALETTE } from '@shared/games';
import { ColorFloodSub, type ColorFloodSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const FLOOD_SWATCHES = [
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Slate', hex: '#e2e8f0' },
];

export function ColorFloodView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [pickedColor, setPickedColor] = useState<number | null>(null);
  const [sync, setSync] = useState<ColorFloodSyncPayload>({
    size: 14,
    turn: 1,
    totalTurns: 12,
    grid: [],
    owners: [],
    lockedIds: [],
    playerColors: {},
    percents: {},
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<ColorFloodSyncPayload>(payload);
      if (s && Array.isArray(s.grid)) {
        setSync((prev) => {
          if (s.turn !== prev.turn) setPickedColor(null);
          return s;
        });
      }
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);
    return wsClient.subscribe({ onStateSync: (m) => apply(m.payload) });
  }, []);

  const canPick =
    gameState === RoomLifecycleState.PLAYING && !sync.lockedIds.includes(playerId);

  const pickColor = useCallback(
    (cIdx: number) => {
      if (!canPick) return;
      setPickedColor(cIdx);
      wsClient.sendGamePayload(
        ColorFloodSub.C_PICK_COLOR,
        packMsg({ turn: sync.turn, color: cIdx })
      );
    },
    [canPick, sync.turn]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canPick) return;
      if (e.key >= '1' && e.key <= '6') {
        pickColor(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canPick, pickColor]);

  const n = sync.size || 14;
  const myPct = sync.percents[String(playerId)] ?? 0;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2 sm:p-3">
      {/* Compact Turn + Territory Strip */}
      <div className="mx-auto flex w-full max-w-2xl shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs">
        <span className="font-mono font-bold text-pink-300">
          Turn {sync.turn}/{sync.totalTurns}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {players.slice(0, 4).map((p) => {
            const pal = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
            const pct = sync.percents[String(p.id)] ?? 0;
            return (
              <span key={p.id} className="inline-flex items-center gap-1 font-mono text-[11px]">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: pal.fill }} />
                <span className="max-w-[56px] truncate font-bold text-white">{p.name}</span>
                <span className="text-cyan-300">{pct}%</span>
              </span>
            );
          })}
        </div>
        <span className="font-mono font-bold text-slate-300">
          {gameState === RoomLifecycleState.COUNTDOWN
            ? `${Math.max(1, Math.ceil(stateTimer))}s`
            : `${myPct}% owned`}
        </span>
      </div>

      {/* Full-Screen Square Flood Grid */}
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div
          className="grid aspect-square h-full max-h-[min(100%,460px)] w-auto max-w-full gap-[1.5px] rounded-xl border border-slate-800 bg-slate-950 p-1.5"
          style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
        >
          {sync.grid.map((cIdx, idx) => {
            const ownerId = sync.owners[idx] ?? 0;
            const ownerMeta = ownerId > 0 ? players.find((p) => p.id === ownerId) : undefined;
            const ownerPal = ownerMeta
              ? PLAYER_PALETTE[ownerMeta.colorIndex % PLAYER_PALETTE.length]
              : undefined;
            const swatch = FLOOD_SWATCHES[cIdx] ?? FLOOD_SWATCHES[0];

            return (
              <div
                key={idx}
                className="relative flex items-center justify-center rounded-[2px] transition-colors duration-200"
                style={{
                  backgroundColor: swatch.hex,
                  boxShadow: ownerId === playerId ? 'inset 0 0 0 1.5px #ffffff' : undefined,
                }}
              >
                {ownerPal && ownerId !== playerId && (
                  <span
                    className="h-1.5 w-1.5 rounded-full border border-slate-950"
                    style={{ backgroundColor: ownerPal.fill }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 6 Bottom Color Swatches */}
      <div className="mx-auto grid w-full max-w-xl shrink-0 grid-cols-6 gap-1.5 sm:gap-2">
        {FLOOD_SWATCHES.map((sw, idx) => {
          const isPicked = pickedColor === idx;
          return (
            <button
              key={sw.name}
              type="button"
              disabled={!canPick}
              onPointerDown={(e) => {
                e.preventDefault();
                pickColor(idx);
              }}
              aria-label={sw.name}
              className={`flex h-12 items-center justify-center rounded-xl border-2 font-mono text-xs font-black text-slate-950 shadow-lg transition active:scale-95 disabled:opacity-55 sm:h-14 ${
                isPicked ? 'scale-105 border-white ring-2 ring-cyan-400' : 'border-slate-950/60'
              }`}
              style={{ backgroundColor: sw.hex }}
            >
              {idx + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
