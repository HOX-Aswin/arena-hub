import { useCallback, useEffect, useState } from 'react';
import { Check, Code2, Flame, X } from 'lucide-react';
import { CodeSprintSub, type CodeSprintSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

interface ChallengePayload {
  roundIndex: number;
  totalRounds: number;
  language: string;
  code: string;
  question: string;
  options: string[];
}

interface RevealPayload {
  roundIndex: number;
  correctIndex: number;
  explanation: string;
  optionCounts: number[];
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'];

export function CodeSprintView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [challenge, setChallenge] = useState<ChallengePayload | null>(null);
  const [pickedChoice, setPickedChoice] = useState<number | null>(null);
  const [reveal, setReveal] = useState<RevealPayload | null>(null);
  const [syncState, setSyncState] = useState<CodeSprintSyncState>({
    roundIndex: 0,
    totalRounds: 8,
    phase: 'question',
    answeredIds: [],
    streaks: {},
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<CodeSprintSyncState>(payload);
      if (sync && typeof sync.roundIndex === 'number') {
        setSyncState(sync);
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === CodeSprintSub.S_CHALLENGE) {
          const data = unpackMsg<ChallengePayload>(msg.payload);
          if (data && data.question) {
            setChallenge(data);
            setPickedChoice(null);
            setReveal(null);
          }
        } else if (msg.subType === CodeSprintSub.S_ANSWER_ACK) {
          const ack = unpackMsg<{ roundIndex?: number; choiceIndex?: number }>(msg.payload);
          if (typeof ack?.choiceIndex === 'number') {
            setPickedChoice(ack.choiceIndex);
          }
        } else if (msg.subType === CodeSprintSub.S_REVEAL) {
          const rev = unpackMsg<RevealPayload>(msg.payload);
          if (rev) {
            setReveal(rev);
          }
        }
      },
    });
  }, []);

  const canAnswer =
    gameState === RoomLifecycleState.PLAYING &&
    syncState.phase === 'question' &&
    pickedChoice === null &&
    challenge !== null;

  const submitChoice = useCallback(
    (idx: number) => {
      if (!canAnswer || !challenge) return;
      setPickedChoice(idx);
      wsClient.sendGamePayload(
        CodeSprintSub.C_SUBMIT_CHOICE,
        packMsg({ roundIndex: challenge.roundIndex, choiceIndex: idx })
      );
    },
    [canAnswer, challenge]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canAnswer) return;
      const upper = e.key.toUpperCase();
      if (e.key === '1' || upper === 'A') submitChoice(0);
      else if (e.key === '2' || upper === 'B') submitChoice(1);
      else if (e.key === '3' || upper === 'C') submitChoice(2);
      else if (e.key === '4' || upper === 'D') submitChoice(3);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canAnswer, submitChoice]);

  const myStreak = syncState.streaks[String(playerId)] ?? 0;
  const codeLines = (challenge?.code ?? '').split('\n');

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2.5 sm:p-4">
      {/* Top Meta Bar */}
      <div className="mx-auto flex w-full max-w-4xl shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-violet-400" />
          <span className="font-mono font-bold text-white">
            Challenge {syncState.roundIndex + 1}/{syncState.totalRounds}
          </span>
          {challenge?.language && (
            <span className="rounded bg-violet-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-violet-300">
              {challenge.language}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-slate-400">
            Locked: {syncState.answeredIds.length}/{players.length}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono font-bold text-amber-300">
            <Flame className="h-3.5 w-3.5" />
            {myStreak}
          </span>
        </div>
      </div>

      {/* Main Code Snippet + Options */}
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col justify-center gap-2.5 overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN || !challenge ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <div className="text-xs font-bold uppercase tracking-widest text-violet-300">
              Code Sprint Starting
            </div>
            <div className="mt-1 font-mono text-5xl font-black text-white">
              {Math.max(1, Math.ceil(stateTimer))}
            </div>
          </div>
        ) : (
          <>
            {/* Code Block with Line Numbers */}
            <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3 shadow-inner sm:p-4">
              <div className="overflow-x-auto font-mono text-xs leading-relaxed sm:text-sm">
                {codeLines.map((line, i) => (
                  <div key={i} className="flex gap-3 whitespace-pre">
                    <span className="w-5 shrink-0 select-none text-right text-slate-600">
                      {i + 1}
                    </span>
                    <span className="text-cyan-100">{line}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2.5 border-t border-slate-800/80 pt-2 text-xs font-bold text-white sm:text-sm">
                {challenge.question}
              </div>
            </div>

            {/* 4 Tap-Friendly Option Cards */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {challenge.options.map((opt, idx) => {
                const isPicked = pickedChoice === idx;
                const isRevealed = reveal !== null && reveal.roundIndex === challenge.roundIndex;
                const isCorrect = isRevealed && reveal.correctIndex === idx;
                const isWrongPick = isRevealed && isPicked && reveal.correctIndex !== idx;

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canAnswer}
                    onClick={() => submitChoice(idx)}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left font-mono text-xs font-bold transition sm:py-3 sm:text-sm ${
                      isCorrect
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                        : isWrongPick
                        ? 'border-rose-500 bg-rose-500/20 text-rose-100'
                        : isPicked
                        ? 'border-cyan-400 bg-cyan-500/20 text-white'
                        : 'border-slate-700 bg-slate-900/90 text-slate-100 hover:border-violet-400/60'
                    } disabled:cursor-default`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800 text-xs font-black text-violet-300">
                        {OPTION_LABELS[idx]}
                      </span>
                      <span className="break-words">{opt}</span>
                    </div>

                    {isCorrect && <Check className="h-4 w-4 shrink-0 text-emerald-400" />}
                    {isWrongPick && <X className="h-4 w-4 shrink-0 text-rose-400" />}
                  </button>
                );
              })}
            </div>

            {/* Reveal Explanation */}
            {reveal && reveal.roundIndex === challenge.roundIndex && (
              <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2 text-xs text-violet-100">
                <strong className="text-violet-300">Explanation: </strong>
                {reveal.explanation}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
