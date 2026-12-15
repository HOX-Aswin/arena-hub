import { useCallback, useEffect, useState } from 'react';
import { Check, Flame, Globe2, X } from 'lucide-react';
import { FlagSprintSub, type FlagSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { FlagSvg } from '../components/FlagSvg';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

interface FlagPromptPayload {
  roundIndex: number;
  totalRounds: number;
  isoCode: string;
  countryName: string;
  promptType: 'flag-to-country' | 'country-to-capital';
  options: string[];
}

interface FlagRevealPayload {
  roundIndex: number;
  correctIndex: number;
  fact: string;
}

export function FlagSprintView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [prompt, setPrompt] = useState<FlagPromptPayload | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [reveal, setReveal] = useState<FlagRevealPayload | null>(null);
  const [syncState, setSyncState] = useState<FlagSyncState>({
    roundIndex: 0,
    totalRounds: 12,
    phase: 'question',
    answeredIds: [],
    combos: {},
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<FlagSyncState>(payload);
      if (sync && typeof sync.roundIndex === 'number') {
        setSyncState(sync);
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === FlagSprintSub.S_PROMPT) {
          const data = unpackMsg<FlagPromptPayload>(msg.payload);
          if (data && data.isoCode) {
            setPrompt(data);
            setPicked(null);
            setReveal(null);
          }
        } else if (msg.subType === FlagSprintSub.S_ANSWER_ACK) {
          const ack = unpackMsg<{ choiceIndex?: number }>(msg.payload);
          if (typeof ack?.choiceIndex === 'number') setPicked(ack.choiceIndex);
        } else if (msg.subType === FlagSprintSub.S_REVEAL) {
          const rev = unpackMsg<FlagRevealPayload>(msg.payload);
          if (rev) setReveal(rev);
        }
      },
    });
  }, []);

  const canAnswer =
    gameState === RoomLifecycleState.PLAYING &&
    syncState.phase === 'question' &&
    picked === null &&
    prompt !== null;

  const submitChoice = useCallback(
    (idx: number) => {
      if (!canAnswer || !prompt) return;
      setPicked(idx);
      wsClient.sendGamePayload(
        FlagSprintSub.C_SUBMIT_CHOICE,
        packMsg({ roundIndex: prompt.roundIndex, choiceIndex: idx })
      );
    },
    [canAnswer, prompt]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canAnswer) return;
      if (e.key >= '1' && e.key <= '4') {
        submitChoice(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canAnswer, submitChoice]);

  const myCombo = syncState.combos[String(playerId)] ?? 0;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2.5 overflow-hidden p-2.5 sm:p-4">
      <div className="mx-auto flex w-full max-w-4xl shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Globe2 className="h-4 w-4 text-teal-400" />
          <span className="font-mono font-bold text-white">
            Round {syncState.roundIndex + 1}/{syncState.totalRounds}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-slate-400">
            Answered: {syncState.answeredIds.length}/{players.length}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-500/15 px-2.5 py-0.5 font-mono font-bold text-teal-300">
            <Flame className="h-3.5 w-3.5" />
            {myCombo}x Combo
          </span>
        </div>
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col items-center justify-center gap-3 overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN || !prompt ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <div className="text-xs font-bold uppercase tracking-widest text-teal-300">
              Flag &amp; Capital Sprint
            </div>
            <div className="mt-1 font-mono text-5xl font-black text-white">
              {Math.max(1, Math.ceil(stateTimer))}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2 text-center">
              <div className="text-xs font-bold uppercase tracking-wider text-teal-300">
                {prompt.promptType === 'flag-to-country'
                  ? 'Which country does this flag belong to?'
                  : `What is the capital of ${prompt.countryName}?`}
              </div>
              <FlagSvg isoCode={prompt.isoCode} className="w-40 sm:w-56" />
              {prompt.promptType === 'country-to-capital' && (
                <div className="text-lg font-black text-white sm:text-2xl">
                  {prompt.countryName}
                </div>
              )}
            </div>

            <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
              {prompt.options.map((opt, idx) => {
                const isPicked = picked === idx;
                const isRevealed = reveal !== null && reveal.roundIndex === prompt.roundIndex;
                const isCorrect = isRevealed && reveal.correctIndex === idx;
                const isWrong = isRevealed && isPicked && reveal.correctIndex !== idx;

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canAnswer}
                    onClick={() => submitChoice(idx)}
                    className={`flex items-center justify-between gap-2 rounded-xl border-2 px-4 py-3 text-left text-sm font-bold transition active:scale-[0.99] sm:text-base ${
                      isCorrect
                        ? 'border-emerald-400 bg-emerald-500/25 text-white'
                        : isWrong
                        ? 'border-rose-500 bg-rose-500/25 text-white'
                        : isPicked
                        ? 'border-cyan-400 bg-cyan-500/20 text-white'
                        : 'border-slate-700 bg-slate-900/90 text-slate-100 hover:border-teal-400/60'
                    } disabled:cursor-default`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-xs font-black text-teal-300">
                        {idx + 1}
                      </span>
                      <span>{opt}</span>
                    </div>
                    {isCorrect && <Check className="h-4 w-4 text-emerald-400" />}
                    {isWrong && <X className="h-4 w-4 text-rose-400" />}
                  </button>
                );
              })}
            </div>

            {reveal && reveal.roundIndex === prompt.roundIndex && (
              <div className="rounded-xl border border-teal-500/30 bg-teal-500/10 px-3.5 py-1.5 text-xs font-semibold text-teal-200">
                {reveal.fact}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
