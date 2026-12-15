import { useEffect, useRef, useState } from 'react';
import { Check, Lock, Sparkles } from 'lucide-react';
import { CategoryDashSub, type CategorySyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

interface RoundResultsPayload {
  round: number;
  letter: string;
  categories: string[];
  rows: Array<{
    playerId: number;
    name: string;
    entries: Array<{ word: string; valid: boolean; unique: boolean; points: number }>;
    roundTotal: number;
  }>;
}

export function CategoryDashView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [answers, setAnswers] = useState<string[]>(['', '', '', '', '']);
  const [lockedIn, setLockedIn] = useState(false);
  const [results, setResults] = useState<RoundResultsPayload | null>(null);
  const [syncState, setSyncState] = useState<CategorySyncState>({
    round: 1,
    totalRounds: 3,
    phase: 'writing',
    letter: 'A',
    categories: [],
    lockedIds: [],
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<CategorySyncState>(payload);
      if (sync && Array.isArray(sync.categories)) {
        setSyncState(sync);
        setLockedIn(sync.lockedIds.includes(playerId));
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === CategoryDashSub.S_ROUND_PROMPT) {
          setAnswers(['', '', '', '', '']);
          setLockedIn(false);
          setResults(null);
          window.setTimeout(() => inputRefs.current[0]?.focus(), 30);
        } else if (msg.subType === CategoryDashSub.S_ROUND_RESULTS) {
          const data = unpackMsg<RoundResultsPayload>(msg.payload);
          if (data) setResults(data);
        }
      },
    });
  }, [playerId]);

  const canType =
    gameState === RoomLifecycleState.PLAYING && syncState.phase === 'writing' && !lockedIn;

  const updateAnswer = (idx: number, val: string) => {
    if (!canType) return;
    const next = [...answers];
    next[idx] = val.slice(0, 36);
    setAnswers(next);
    wsClient.sendGamePayload(
      CategoryDashSub.C_UPDATE_DRAFTS,
      packMsg({ answers: next, lockIn: false })
    );
  };

  const handleLockIn = () => {
    if (!canType) return;
    setLockedIn(true);
    wsClient.sendGamePayload(
      CategoryDashSub.C_UPDATE_DRAFTS,
      packMsg({ answers, lockIn: true })
    );
  };

  const handleFieldKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (idx < 4) {
      inputRefs.current[idx + 1]?.focus();
    } else {
      handleLockIn();
    }
  };

  return (
    <div className="flex h-full w-full flex-col gap-2.5 overflow-hidden p-2.5 sm:p-4">
      {/* Top Letter + Countdown Strip */}
      <div className="mx-auto flex w-full max-w-4xl shrink-0 items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-orange-400/50 bg-orange-500/20 font-mono text-2xl font-black text-orange-300 shadow">
            {syncState.letter}
          </div>
          <div>
            <div className="font-mono text-xs font-bold text-orange-300">
              Round {syncState.round}/{syncState.totalRounds}
            </div>
            <div className="text-xs text-slate-300">
              All 5 words must start with <strong>{syncState.letter}</strong>
            </div>
          </div>
        </div>

        <div className="text-right font-mono text-xs">
          <div className="font-bold text-white">
            Locked: {syncState.lockedIds.length}/{players.length}
          </div>
          <div className="text-slate-400">{Math.max(0, Math.ceil(stateTimer))}s</div>
        </div>
      </div>

      {/* Form or Round Breakdown Results */}
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col justify-center overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <div className="text-xs font-bold uppercase tracking-widest text-orange-300">
              Category Dash Starting
            </div>
            <div className="mt-1 font-mono text-5xl font-black text-white">
              {Math.max(1, Math.ceil(stateTimer))}
            </div>
          </div>
        ) : syncState.phase === 'results' && results ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-3 sm:p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-black text-white">
                <Sparkles className="h-4 w-4 text-orange-400" />
                <span>Round {results.round} Breakdown (Letter {results.letter})</span>
              </div>
              <span className="text-[11px] text-slate-400">
                100 unique &middot; 50 duplicate
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 pr-2">Player</th>
                    {results.categories.map((cat) => (
                      <th key={cat} className="px-2 py-1.5">
                        {cat}
                      </th>
                    ))}
                    <th className="py-1.5 pl-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {results.rows.map((row) => (
                    <tr key={row.playerId} className="border-b border-slate-800/60">
                      <td className="py-2 pr-2 font-bold text-white">{row.name}</td>
                      {row.entries.map((e, i) => (
                        <td key={i} className="px-2 py-2">
                          {e.word ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                                !e.valid
                                  ? 'bg-rose-500/15 text-rose-300 line-through'
                                  : e.unique
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-200'
                              }`}
                            >
                              <span>{e.word}</span>
                              {e.points > 0 && (
                                <span className="font-mono text-[10px]">+{e.points}</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      ))}
                      <td className="py-2 pl-2 text-right font-mono font-black text-cyan-300">
                        +{row.roundTotal}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900/85 p-3 sm:p-4">
            {syncState.categories.map((cat, idx) => (
              <div key={cat} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                <label className="w-44 shrink-0 text-xs font-bold text-slate-300">
                  {idx + 1}. {cat}
                </label>
                <input
                  ref={(el) => {
                    inputRefs.current[idx] = el;
                  }}
                  type="text"
                  value={answers[idx]}
                  disabled={!canType}
                  onChange={(e) => updateAnswer(idx, e.target.value)}
                  onKeyDown={(e) => handleFieldKeyDown(idx, e)}
                  placeholder={`${syncState.letter}...`}
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-semibold text-white placeholder-slate-600 outline-none focus:border-orange-400 disabled:opacity-55"
                />
              </div>
            ))}

            <div className="mt-1 flex items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
              <span className="text-[11px] text-slate-400">
                Press Enter to jump to the next field
              </span>
              <button
                type="button"
                disabled={!canType}
                onClick={handleLockIn}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-400 to-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 disabled:opacity-45"
              >
                {lockedIn ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    <span>Locked In</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                    <span>Submit All</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
