import { useCallback, useEffect, useState } from 'react';
import { Calculator, Check, Delete, Flame } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import { MathBlitzSub, type MathSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

export function MathBlitzView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [problems, setProblems] = useState<string[]>([]);
  const [syncState, setSyncState] = useState<MathSyncState>({ totalProblems: 50, players: [] });
  const [problemIdx, setProblemIdx] = useState(0);
  const [streak, setStreak] = useState(0);
  const [draft, setDraft] = useState('');
  const [flash, setFlash] = useState<'ok' | 'bad' | null>(null);

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<MathSyncState>(payload);
      if (sync && Array.isArray(sync.players)) {
        setSyncState(sync);
        const me = sync.players.find((p) => p.id === playerId);
        if (me) {
          setProblemIdx((prev) => Math.max(prev, me.idx));
          setStreak(me.streak);
        }
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === MathBlitzSub.S_PROBLEMS) {
          const data = unpackMsg<{ problems?: string[] }>(msg.payload);
          if (Array.isArray(data?.problems)) {
            setProblems(data.problems);
            setProblemIdx(0);
            setStreak(0);
            setDraft('');
          }
        } else if (msg.subType === MathBlitzSub.S_ANSWER_RESULT) {
          const res = unpackMsg<{
            correct?: boolean;
            problemIndex?: number;
            streak?: number;
          }>(msg.payload);
          if (res?.correct) {
            setProblemIdx(res.problemIndex ?? 0);
            setStreak(res.streak ?? 0);
            setDraft('');
            setFlash('ok');
            window.setTimeout(() => setFlash(null), 180);
          } else {
            setStreak(0);
            setDraft('');
            setFlash('bad');
            window.setTimeout(() => setFlash(null), 260);
          }
        }
      },
    });
  }, [playerId]);

  const submitValue = useCallback(
    (rawStr: string, explicit: boolean) => {
      if (gameState !== RoomLifecycleState.PLAYING) return;
      if (problemIdx >= problems.length) return;
      if (!rawStr || rawStr === '-') return;
      const num = Number(rawStr);
      if (!Number.isInteger(num)) return;
      wsClient.sendGamePayload(
        MathBlitzSub.C_SUBMIT_ANSWER,
        packMsg({ problemIndex: problemIdx, answer: num, explicit })
      );
    },
    [gameState, problemIdx, problems.length]
  );

  const pushDigit = useCallback(
    (ch: string) => {
      if (gameState !== RoomLifecycleState.PLAYING) return;
      setDraft((prev) => {
        if (ch === '-') {
          const next = prev.startsWith('-') ? prev.slice(1) : `-${prev}`;
          submitValue(next, false);
          return next;
        }
        if (prev.length >= 7) return prev;
        const next = prev + ch;
        submitValue(next, false);
        return next;
      });
    },
    [gameState, submitValue]
  );

  const popDigit = useCallback(() => {
    setDraft((prev) => {
      const next = prev.slice(0, -1);
      if (next && next !== '-') submitValue(next, false);
      return next;
    });
  }, [submitValue]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (gameState !== RoomLifecycleState.PLAYING) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === '-') {
        e.preventDefault();
        pushDigit('-');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        popDigit();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submitValue(draft, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draft, gameState, popDigit, pushDigit, submitValue]);

  const currentProblem = problems[problemIdx] ?? '';
  const total = Math.max(1, syncState.totalProblems || problems.length || 50);

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-hidden p-2.5 sm:p-4 lg:flex-row lg:gap-4">
      {/* Main Problem + Keypad Column */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-between gap-2.5">
        {/* Progress + Streak Bar */}
        <div className="flex w-full max-w-xl shrink-0 items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-mono font-bold text-cyan-300">
            <Calculator className="h-4 w-4" />
            Problem {Math.min(total, problemIdx + 1)} / {total}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono font-bold text-amber-300">
            <Flame className="h-3.5 w-3.5" />
            Streak {streak}
          </span>
        </div>

        {/* High-Contrast Problem Card */}
        <div
          className={`flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-3 rounded-2xl border bg-slate-900/85 p-4 text-center transition ${
            flash === 'ok'
              ? 'border-emerald-400 bg-emerald-500/15'
              : flash === 'bad'
              ? 'border-rose-500 bg-rose-500/15'
              : 'border-slate-800'
          }`}
        >
          {gameState === RoomLifecycleState.COUNTDOWN ? (
            <div className="text-center">
              <div className="text-xs font-bold uppercase tracking-widest text-cyan-300">
                Get Ready
              </div>
              <div className="mt-1 font-mono text-5xl font-black text-white">
                {Math.max(1, Math.ceil(stateTimer))}
              </div>
            </div>
          ) : problemIdx >= total ? (
            <div className="text-lg font-black text-emerald-300 sm:text-2xl">
              All {total} Problems Solved! Waiting for clock...
            </div>
          ) : (
            <>
              <div className="font-mono text-4xl font-black tracking-tight text-white sm:text-6xl">
                {currentProblem || '...'}
              </div>
              <div className="flex h-12 min-w-[160px] items-center justify-center rounded-xl border border-cyan-500/40 bg-slate-950 px-5 font-mono text-2xl font-black text-cyan-300 sm:h-14 sm:text-3xl">
                {draft || <span className="text-slate-600">?</span>}
              </div>
              <div className="text-[11px] text-slate-400">
                Auto-submits on match &middot; Enter submits manually
              </div>
            </>
          )}
        </div>

        {/* Zero-Latency On-Screen Number Pad */}
        <div className="grid w-full max-w-sm shrink-0 grid-cols-3 gap-1.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '-', '0'].map((key) => (
            <button
              key={key}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                pushDigit(key);
              }}
              className="flex h-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 font-mono text-lg font-black text-white active:scale-95 active:bg-cyan-500/20 sm:h-12"
            >
              {key}
            </button>
          ))}
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              popDigit();
            }}
            aria-label="Backspace"
            className="flex h-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 active:scale-95 sm:h-12"
          >
            <Delete className="h-5 w-5" />
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              submitValue(draft, true);
            }}
            className="col-span-3 flex h-9 items-center justify-center gap-1.5 rounded-xl bg-cyan-400 text-xs font-extrabold uppercase tracking-wider text-slate-950 active:scale-98"
          >
            <Check className="h-4 w-4 stroke-[3]" />
            <span>Submit (Enter)</span>
          </button>
        </div>
      </div>

      {/* Live Opponent Progress Bars */}
      <aside className="flex shrink-0 flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-3 lg:w-72">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Live Race Progress
        </div>
        <div className="flex flex-col gap-2 overflow-y-auto">
          {[...players]
            .sort((a, b) => b.score - a.score)
            .map((p) => {
              const st = syncState.players.find((x) => x.id === p.id);
              const idx = st?.idx ?? 0;
              const pct = Math.min(100, Math.round((idx / total) * 100));
              const palette = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
              return (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2"
                >
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="truncate font-bold text-white">
                      {p.name} {p.id === playerId ? '(You)' : ''}
                    </span>
                    <span className="font-mono font-bold text-cyan-300">
                      {idx}/{total} &middot; {p.score}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{ width: `${pct}%`, backgroundColor: palette.fill }}
                    />
                  </div>
                </div>
              );
            })}
        </div>
      </aside>
    </div>
  );
}
