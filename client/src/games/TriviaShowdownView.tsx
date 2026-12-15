import { useCallback, useEffect, useState } from 'react';
import { Check, Flame, HelpCircle, X } from 'lucide-react';
import { TriviaShowdownSub, type TriviaSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

interface QuestionPayload {
  questionIndex: number;
  totalQuestions: number;
  category: string;
  question: string;
  choices: string[];
}

interface RevealPayload {
  questionIndex: number;
  correctIndex: number;
  optionCounts: number[];
}

const CHOICE_THEMES = [
  { key: 'A', base: 'border-rose-500/40 bg-rose-500/15 hover:border-rose-400 text-rose-100' },
  { key: 'B', base: 'border-sky-500/40 bg-sky-500/15 hover:border-sky-400 text-sky-100' },
  { key: 'C', base: 'border-amber-500/40 bg-amber-500/15 hover:border-amber-400 text-amber-100' },
  { key: 'D', base: 'border-emerald-500/40 bg-emerald-500/15 hover:border-emerald-400 text-emerald-100' },
];

export function TriviaShowdownView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [question, setQuestion] = useState<QuestionPayload | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [reveal, setReveal] = useState<RevealPayload | null>(null);
  const [syncState, setSyncState] = useState<TriviaSyncState>({
    questionIndex: 0,
    totalQuestions: 10,
    phase: 'question',
    answeredIds: [],
    streaks: {},
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<TriviaSyncState>(payload);
      if (sync && typeof sync.questionIndex === 'number') {
        setSyncState(sync);
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === TriviaShowdownSub.S_QUESTION) {
          const data = unpackMsg<QuestionPayload>(msg.payload);
          if (data && data.question) {
            setQuestion(data);
            setPicked(null);
            setReveal(null);
          }
        } else if (msg.subType === TriviaShowdownSub.S_ANSWER_ACK) {
          const ack = unpackMsg<{ choiceIndex?: number }>(msg.payload);
          if (typeof ack?.choiceIndex === 'number') {
            setPicked(ack.choiceIndex);
          }
        } else if (msg.subType === TriviaShowdownSub.S_REVEAL) {
          const rev = unpackMsg<RevealPayload>(msg.payload);
          if (rev) setReveal(rev);
        }
      },
    });
  }, []);

  const canAnswer =
    gameState === RoomLifecycleState.PLAYING &&
    syncState.phase === 'question' &&
    picked === null &&
    question !== null;

  const submitChoice = useCallback(
    (idx: number) => {
      if (!canAnswer || !question) return;
      setPicked(idx);
      wsClient.sendGamePayload(
        TriviaShowdownSub.C_SUBMIT_CHOICE,
        packMsg({ questionIndex: question.questionIndex, choiceIndex: idx })
      );
    },
    [canAnswer, question]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canAnswer) return;
      const u = e.key.toUpperCase();
      if (e.key === '1' || u === 'A') submitChoice(0);
      else if (e.key === '2' || u === 'B') submitChoice(1);
      else if (e.key === '3' || u === 'C') submitChoice(2);
      else if (e.key === '4' || u === 'D') submitChoice(3);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canAnswer, submitChoice]);

  const myStreak = syncState.streaks[String(playerId)] ?? 0;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2.5 overflow-hidden p-2.5 sm:p-5">
      {/* Header Bar */}
      <div className="mx-auto flex w-full max-w-4xl shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-amber-400" />
          <span className="font-mono font-bold text-white">
            Question {syncState.questionIndex + 1}/{syncState.totalQuestions}
          </span>
          {question?.category && (
            <span className="rounded-full border border-amber-400/30 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
              {question.category}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-slate-400">
            Answered: {syncState.answeredIds.length}/{players.length}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono font-bold text-amber-300">
            <Flame className="h-3.5 w-3.5" />
            {myStreak}
          </span>
        </div>
      </div>

      {/* Question Card + 2x2 Color Grid */}
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col justify-center gap-3 overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN || !question ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <div className="text-xs font-bold uppercase tracking-widest text-amber-300">
              Trivia Showdown Starting
            </div>
            <div className="mt-1 font-mono text-5xl font-black text-white">
              {Math.max(1, Math.ceil(stateTimer))}
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 text-center shadow-xl sm:p-6">
              <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-amber-400 transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, (stateTimer / 15) * 100))}%` }}
                />
              </div>
              <h2 className="text-base font-extrabold leading-snug text-white sm:text-2xl">
                {question.question}
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {question.choices.map((choice, idx) => {
                const theme = CHOICE_THEMES[idx];
                const isPicked = picked === idx;
                const isRevealed = reveal !== null && reveal.questionIndex === question.questionIndex;
                const isCorrect = isRevealed && reveal.correctIndex === idx;
                const isWrong = isRevealed && isPicked && reveal.correctIndex !== idx;
                const voteCount = isRevealed ? reveal.optionCounts[idx] ?? 0 : null;

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canAnswer}
                    onClick={() => submitChoice(idx)}
                    className={`flex items-center justify-between gap-2 rounded-2xl border-2 px-4 py-3 text-left text-sm font-bold transition active:scale-[0.99] sm:py-4 sm:text-base ${
                      isCorrect
                        ? 'border-emerald-400 bg-emerald-500/25 text-white'
                        : isWrong
                        ? 'border-rose-500 bg-rose-500/25 text-white'
                        : isPicked
                        ? 'border-cyan-300 bg-cyan-500/25 text-white ring-2 ring-cyan-400/30'
                        : theme.base
                    } disabled:cursor-default`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-950/60 font-mono text-xs font-black">
                        {theme.key}
                      </span>
                      <span className="break-words">{choice}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {voteCount !== null && (
                        <span className="rounded-full bg-slate-950/60 px-2 py-0.5 font-mono text-xs">
                          {voteCount}
                        </span>
                      )}
                      {isCorrect && <Check className="h-5 w-5 text-emerald-400" />}
                      {isWrong && <X className="h-5 w-5 text-rose-400" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
