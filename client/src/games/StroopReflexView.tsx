import { useCallback, useEffect, useState } from 'react';
import { Eye, Lock, Zap } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import { StroopReflexSub, type StroopSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

type StroopTuple = [number, number, number]; // [wordColor, inkColor, ruleMode]

const COLORS = [
  {
    name: 'RED',
    keyHint: '1 / R',
    textHex: '#ef4444',
    btnClass: 'border-rose-400 bg-rose-500 text-white active:bg-rose-600',
  },
  {
    name: 'BLUE',
    keyHint: '2 / B',
    textHex: '#3b82f6',
    btnClass: 'border-sky-400 bg-blue-600 text-white active:bg-blue-700',
  },
  {
    name: 'GREEN',
    keyHint: '3 / G',
    textHex: '#22c55e',
    btnClass: 'border-emerald-400 bg-emerald-500 text-slate-950 active:bg-emerald-600',
  },
  {
    name: 'YELLOW',
    keyHint: '4 / Y',
    textHex: '#facc15',
    btnClass: 'border-yellow-300 bg-yellow-400 text-slate-950 active:bg-yellow-500',
  },
];

export function StroopReflexView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [prompts, setPrompts] = useState<StroopTuple[]>([]);
  const [promptIdx, setPromptIdx] = useState(0);
  const [lockedOut, setLockedOut] = useState(false);
  const [syncState, setSyncState] = useState<StroopSyncState>({ totalPrompts: 40, players: [] });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<StroopSyncState>(payload);
      if (sync && Array.isArray(sync.players)) {
        setSyncState(sync);
        const me = sync.players.find((p) => p.id === playerId);
        if (me) setPromptIdx((prev) => Math.max(prev, me.idx));
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === StroopReflexSub.S_PROMPTS) {
          const data = unpackMsg<{ prompts?: StroopTuple[] }>(msg.payload);
          if (Array.isArray(data?.prompts)) {
            setPrompts(data.prompts);
            setPromptIdx(0);
            setLockedOut(false);
          }
        } else if (msg.subType === StroopReflexSub.S_TAP_RESULT) {
          const res = unpackMsg<{
            ok?: boolean;
            promptIndex?: number;
            lockedUntilMs?: number;
          }>(msg.payload);
          if (!res) return;
          if (res.ok) {
            setPromptIdx(res.promptIndex ?? 0);
          } else {
            setLockedOut(true);
            window.setTimeout(() => setLockedOut(false), res.lockedUntilMs || 300);
          }
        }
      },
    });
  }, [playerId]);

  const canTap = gameState === RoomLifecycleState.PLAYING && !lockedOut && prompts.length > 0;

  const tapColor = useCallback(
    (chosenColor: number) => {
      if (!canTap) return;
      wsClient.sendGamePayload(
        StroopReflexSub.C_TAP_COLOR,
        packMsg({ promptIndex: promptIdx, chosenColor })
      );
    },
    [canTap, promptIdx]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canTap) return;
      const u = e.key.toUpperCase();
      if (e.key === '1' || u === 'R') tapColor(0);
      else if (e.key === '2' || u === 'B') tapColor(1);
      else if (e.key === '3' || u === 'G') tapColor(2);
      else if (e.key === '4' || u === 'Y') tapColor(3);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canTap, tapColor]);

  const current = prompts.length > 0 ? prompts[promptIdx % prompts.length] : null;
  const wordColor = current ? COLORS[current[0]] : COLORS[0];
  const inkColor = current ? COLORS[current[1]] : COLORS[1];
  const ruleMode = current ? current[2] : 0; // 0=INK, 1=WORD

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2.5 overflow-hidden p-2.5 sm:p-4">
      {/* Top Scores Strip */}
      <div className="mx-auto flex w-full max-w-4xl shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2 font-mono font-bold text-yellow-300">
          <Zap className="h-4 w-4" />
          <span>
            Stimulus #{promptIdx + 1} (Deck {syncState.totalPrompts})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[...players]
            .sort((a, b) => b.score - a.score)
            .slice(0, 4)
            .map((p) => {
              const pal = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
              return (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px]"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: pal.fill }} />
                  <span className="max-w-[70px] truncate font-semibold text-white">{p.name}</span>
                  <span className="font-mono font-bold text-cyan-300">{p.score}</span>
                </span>
              );
            })}
        </div>
      </div>

      {/* Center Stimulus Display */}
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4">
        {gameState === RoomLifecycleState.COUNTDOWN || !current ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <div className="text-xs font-bold uppercase tracking-widest text-yellow-300">
              Stroop Reflex Starting
            </div>
            <div className="mt-1 font-mono text-5xl font-black text-white">
              {Math.max(1, Math.ceil(stateTimer))}
            </div>
          </div>
        ) : (
          <div
            className={`relative flex w-full flex-1 flex-col items-center justify-center gap-4 rounded-2xl border-2 p-6 text-center transition ${
              lockedOut
                ? 'border-rose-500 bg-rose-500/15'
                : 'border-slate-800 bg-slate-900/90'
            }`}
          >
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-black uppercase tracking-widest sm:text-sm ${
                ruleMode === 0
                  ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-amber-400/50 bg-amber-500/15 text-amber-200'
              }`}
            >
              <Eye className="h-4 w-4" />
              <span>{ruleMode === 0 ? 'TAP INK COLOR' : 'TAP WORD MEANING'}</span>
            </div>

            <div
              className="select-none font-mono text-5xl font-black tracking-wider drop-shadow sm:text-7xl"
              style={{ color: inkColor.textHex }}
            >
              {wordColor.name}
            </div>

            {lockedOut && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/25 px-3 py-1 text-xs font-black text-rose-200">
                <Lock className="h-3.5 w-3.5" />
                <span>-50 pts &middot; Lockout!</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4 Large Bottom Color Buttons */}
      <div className="mx-auto grid w-full max-w-2xl shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-4">
        {COLORS.map((c, idx) => (
          <button
            key={c.name}
            type="button"
            disabled={!canTap}
            onPointerDown={(e) => {
              e.preventDefault();
              tapColor(idx);
            }}
            className={`flex h-16 flex-col items-center justify-center rounded-2xl border-2 font-mono shadow-lg transition active:scale-95 disabled:opacity-50 sm:h-20 ${c.btnClass}`}
          >
            <span className="text-base font-black tracking-wider sm:text-lg">{c.name}</span>
            <span className="text-[10px] font-bold opacity-80">{c.keyHint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
