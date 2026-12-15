import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Delete, CornerDownLeft } from 'lucide-react';
import { WordClashSub, type WordClashSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

interface GuessRow {
  word: string;
  mask: number[];
}

const KEY_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

function tileClass(state: number | undefined): string {
  if (state === 2) return 'border-emerald-400 bg-emerald-500 text-slate-950';
  if (state === 1) return 'border-amber-400 bg-amber-400 text-slate-950';
  if (state === 0) return 'border-slate-700 bg-slate-700 text-slate-200';
  return 'border-slate-700 bg-slate-900/90 text-white';
}

function miniTileClass(state: number): string {
  if (state === 2) return 'bg-emerald-400';
  if (state === 1) return 'bg-amber-400';
  return 'bg-slate-600';
}

export function WordClashView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [rows, setRows] = useState<GuessRow[]>([]);
  const [currentGuess, setCurrentGuess] = useState('');
  const [solved, setSolved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<WordClashSyncState>({
    round: 1,
    totalRounds: 3,
    phase: 'playing',
    revealedWord: '',
    opponents: [],
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<WordClashSyncState>(payload);
      if (sync && Array.isArray(sync.opponents)) {
        setSyncState(sync);
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === WordClashSub.S_GUESS_RESULT) {
          const res = unpackMsg<{
            valid?: boolean;
            reason?: string;
            word?: string;
            mask?: number[];
            solved?: boolean;
            failed?: boolean;
          }>(msg.payload);
          if (!res?.valid) {
            setFeedback(res?.reason ?? 'Invalid word');
            window.setTimeout(() => setFeedback(null), 1500);
            return;
          }
          if (res.word && Array.isArray(res.mask)) {
            setRows((prev) => [...prev, { word: res.word!, mask: res.mask! }]);
            setCurrentGuess('');
            setFeedback(null);
            if (res.solved) setSolved(true);
            if (res.failed) setFailed(true);
          }
        } else if (msg.subType === WordClashSub.S_ROUND_REVEAL) {
          const rev = unpackMsg<{ targetWord?: string }>(msg.payload);
          if (!rev?.targetWord) {
            // New round started
            setRows([]);
            setCurrentGuess('');
            setSolved(false);
            setFailed(false);
            setFeedback(null);
          }
        }
      },
    });
  }, []);

  const canInput =
    gameState === RoomLifecycleState.PLAYING &&
    syncState.phase === 'playing' &&
    !solved &&
    !failed &&
    rows.length < 6;

  const submitGuess = useCallback(() => {
    if (!canInput) return;
    if (currentGuess.length !== 5) {
      setFeedback('Enter 5 letters');
      window.setTimeout(() => setFeedback(null), 1100);
      return;
    }
    wsClient.sendGamePayload(
      WordClashSub.C_SUBMIT_GUESS,
      packMsg({ word: currentGuess })
    );
  }, [canInput, currentGuess]);

  const handleKey = useCallback(
    (key: string) => {
      if (!canInput) return;
      if (key === 'ENTER') {
        submitGuess();
        return;
      }
      if (key === 'BACK') {
        setCurrentGuess((prev) => prev.slice(0, -1));
        return;
      }
      if (/^[A-Z]$/.test(key)) {
        setCurrentGuess((prev) => (prev.length < 5 ? prev + key : prev));
      }
    },
    [canInput, submitGuess]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canInput) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        handleKey('ENTER');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKey('BACK');
      } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        handleKey(e.key.toUpperCase());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canInput, handleKey]);

  const letterStatus = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of rows) {
      for (let i = 0; i < 5; i++) {
        const ch = r.word[i];
        const score = r.mask[i];
        if (map[ch] === undefined || score > map[ch]) {
          map[ch] = score;
        }
      }
    }
    return map;
  }, [rows]);

  const opponents = syncState.opponents.filter((o) => o.id !== playerId);

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-hidden p-2 sm:p-3 lg:flex-row">
      {/* Main 6x5 Board + On-Screen Keyboard */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-between gap-2">
        <div className="flex w-full max-w-md shrink-0 items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs">
          <span className="font-mono font-bold text-emerald-300">
            Round {syncState.round}/{syncState.totalRounds}
          </span>
          {feedback ? (
            <span className="font-bold text-amber-300">{feedback}</span>
          ) : syncState.phase === 'reveal' && syncState.revealedWord ? (
            <span className="font-mono font-black tracking-widest text-cyan-300">
              WORD: {syncState.revealedWord}
            </span>
          ) : solved ? (
            <span className="inline-flex items-center gap-1 font-bold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Solved!
            </span>
          ) : (
            <span className="text-slate-400">
              {gameState === RoomLifecycleState.COUNTDOWN
                ? `Starting in ${Math.max(1, Math.ceil(stateTimer))}s`
                : 'Guess the 5-letter word'}
            </span>
          )}
        </div>

        {/* 6x5 Grid */}
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <div className="grid grid-rows-6 gap-1.5">
            {Array.from({ length: 6 }).map((_, rIdx) => {
              const submitted = rows[rIdx];
              const isActiveRow = rIdx === rows.length && canInput;
              return (
                <div key={rIdx} className="grid grid-cols-5 gap-1.5">
                  {Array.from({ length: 5 }).map((__, cIdx) => {
                    const letter = submitted
                      ? submitted.word[cIdx]
                      : isActiveRow
                      ? currentGuess[cIdx] ?? ''
                      : '';
                    const maskState = submitted ? submitted.mask[cIdx] : undefined;
                    return (
                      <div
                        key={cIdx}
                        className={`flex h-10 w-10 items-center justify-center rounded-lg border-2 font-mono text-lg font-black uppercase transition sm:h-12 sm:w-12 sm:text-xl ${
                          isActiveRow && letter
                            ? 'border-cyan-400 bg-slate-900 text-white'
                            : tileClass(maskState)
                        }`}
                      >
                        {letter}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        {/* On-Screen QWERTY Keyboard */}
        <div className="flex w-full max-w-lg shrink-0 flex-col gap-1">
          {KEY_ROWS.map((keyRow, idx) => (
            <div key={idx} className="flex justify-center gap-1">
              {keyRow.map((k) => {
                const status = letterStatus[k];
                const isWide = k === 'ENTER' || k === 'BACK';
                return (
                  <button
                    key={k}
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      handleKey(k);
                    }}
                    className={`flex h-9 items-center justify-center rounded-lg border font-mono text-xs font-extrabold transition active:scale-95 sm:h-10 ${
                      isWide ? 'px-2.5 sm:px-3' : 'flex-1 max-w-[40px]'
                    } ${
                      status === 2
                        ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                        : status === 1
                        ? 'border-amber-400 bg-amber-400 text-slate-950'
                        : status === 0
                        ? 'border-slate-800 bg-slate-800 text-slate-500'
                        : 'border-slate-700 bg-slate-900 text-white'
                    }`}
                  >
                    {k === 'BACK' ? (
                      <Delete className="h-4 w-4" />
                    ) : k === 'ENTER' ? (
                      <CornerDownLeft className="h-4 w-4" />
                    ) : (
                      k
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Opponent Live Mini Color Grids (No Letters Leaked) */}
      <aside className="flex shrink-0 flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 lg:w-64">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Opponents Live Boards
        </div>
        <div className="grid grid-cols-2 gap-2 overflow-y-auto lg:grid-cols-1">
          {opponents.map((opp) => {
            const pInfo = players.find((p) => p.id === opp.id);
            return (
              <div
                key={opp.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2"
              >
                <div className="min-w-0 pr-2">
                  <div className="truncate text-xs font-bold text-white">
                    {pInfo?.name ?? `Player ${opp.id}`}
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {opp.solved
                      ? 'SOLVED'
                      : opp.failed
                      ? 'OUT'
                      : `${opp.masks.length}/6 tries`}
                  </div>
                </div>
                <div className="flex flex-col gap-0.5">
                  {Array.from({ length: 6 }).map((_, rIdx) => {
                    const rowMask = opp.masks[rIdx];
                    return (
                      <div key={rIdx} className="flex gap-0.5">
                        {Array.from({ length: 5 }).map((__, cIdx) => (
                          <span
                            key={cIdx}
                            className={`h-2 w-2 rounded-[2px] ${
                              rowMask ? miniTileClass(rowMask[cIdx]) : 'bg-slate-800'
                            }`}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
