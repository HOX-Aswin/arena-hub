import { useEffect, useState } from 'react';
import { Check, Handshake, Shield, Skull, Sparkles } from 'lucide-react';
import { SplitOrStealSub, type SplitOrStealSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

interface RoundResult {
  round: number;
  pot: number;
  choices: Record<string, string>;
  payouts: Record<string, number>;
  summary: string;
}

export function SplitOrStealView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [picked, setPicked] = useState<'split' | 'steal' | 'shield' | null>(null);
  const [result, setResult] = useState<RoundResult | null>(null);
  const [sync, setSync] = useState<SplitOrStealSyncPayload>({
    round: 1,
    totalRounds: 5,
    phase: 'choose',
    pot: 600,
    lockedIds: [],
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<SplitOrStealSyncPayload>(payload);
      if (s && typeof s.round === 'number') {
        setSync((prev) => {
          if (s.round !== prev.round || s.phase === 'choose') {
            if (s.round !== prev.round) {
              setPicked(null);
              setResult(null);
            }
          }
          return s;
        });
      }
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === SplitOrStealSub.S_ROUND_RESULT) {
          const r = unpackMsg<RoundResult>(msg.payload);
          if (r) setResult(r);
        }
      },
    });
  }, []);

  const canPick = gameState === RoomLifecycleState.PLAYING && sync.phase === 'choose';

  const selectAction = (action: 'split' | 'steal' | 'shield') => {
    if (!canPick) return;
    setPicked(action);
    wsClient.sendGamePayload(
      SplitOrStealSub.C_PICK_ACTION,
      packMsg({ round: sync.round, action })
    );
  };

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2.5 sm:p-4">
      {/* Pot & Round Banner */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between rounded-xl border border-amber-500/30 bg-slate-900/90 px-4 py-2">
        <div>
          <div className="font-mono text-[11px] font-bold text-slate-400">
            Round {sync.round}/{sync.totalRounds}
          </div>
          <div className="flex items-center gap-1.5 text-lg font-black text-amber-300 sm:text-2xl">
            <Sparkles className="h-5 w-5" />
            <span>{sync.pot} PTS POT</span>
          </div>
        </div>
        <div className="text-right font-mono text-xs text-slate-300">
          <div>Locked: {sync.lockedIds.length}/{players.length}</div>
          <div className="text-slate-400">{Math.max(0, Math.ceil(stateTimer))}s</div>
        </div>
      </div>

      {/* Main Choice Cards or Reveal */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col justify-center overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center font-mono text-5xl font-black text-white">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : sync.phase === 'reveal' && result ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="text-center text-base font-black text-amber-300 sm:text-xl">
              {result.summary}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {players.map((p) => {
                const ch = result.choices[String(p.id)] ?? 'split';
                const pay = result.payouts[String(p.id)] ?? 0;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs sm:text-sm ${
                      p.id === playerId
                        ? 'border-cyan-400/50 bg-cyan-500/10'
                        : 'border-slate-800 bg-slate-950/70'
                    }`}
                  >
                    <span className="font-bold text-white">{p.name}</span>
                    <div className="flex items-center gap-2 font-mono">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-black uppercase ${
                          ch === 'steal'
                            ? 'bg-rose-500/20 text-rose-300'
                            : ch === 'shield'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {ch}
                      </span>
                      <span className="font-black text-amber-300">+{pay}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {[
              {
                id: 'split' as const,
                title: 'SPLIT',
                desc: 'Share remaining pot equally if nobody steals.',
                Icon: Handshake,
                theme: 'border-emerald-500/40 bg-emerald-500/10 hover:border-emerald-400 text-emerald-200',
              },
              {
                id: 'steal' as const,
                title: 'STEAL',
                desc: 'Take 100% if sole thief; 0 pts if 2+ players steal!',
                Icon: Skull,
                theme: 'border-rose-500/40 bg-rose-500/10 hover:border-rose-400 text-rose-200',
              },
              {
                id: 'shield' as const,
                title: 'SHIELD',
                desc: 'Block steals for a guaranteed 30% pot cut.',
                Icon: Shield,
                theme: 'border-sky-500/40 bg-sky-500/10 hover:border-sky-400 text-sky-200',
              },
            ].map(({ id, title, desc, Icon, theme }) => {
              const active = picked === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={!canPick}
                  onClick={() => selectAction(id)}
                  className={`relative flex flex-col items-center justify-center gap-2 rounded-2xl border-2 p-4 text-center transition active:scale-[0.98] sm:p-6 ${
                    active ? 'border-cyan-300 bg-cyan-500/20 text-white ring-2 ring-cyan-400/30' : theme
                  }`}
                >
                  {active && (
                    <span className="absolute right-3 top-3 rounded-full bg-cyan-400 p-1 text-slate-950">
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </span>
                  )}
                  <Icon className="h-9 w-9 sm:h-11 sm:w-11" />
                  <div className="text-lg font-black tracking-wider">{title}</div>
                  <p className="text-xs opacity-85">{desc}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact Ready Chips */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap justify-center gap-1.5">
        {players.map((p) => {
          const locked = sync.lockedIds.includes(p.id);
          return (
            <span
              key={p.id}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                locked
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-900 text-slate-500'
              }`}
            >
              {p.name} {locked ? '✓' : '...'}
            </span>
          );
        })}
      </div>
    </div>
  );
}
