import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Send, UserSearch } from 'lucide-react';
import { SpyAmongPixelsSub, type SpySyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

interface SecretRolePayload {
  round: number;
  category: string;
  secretWord: string | null;
  isChameleon: boolean;
}

interface RevealPayload {
  round: number;
  chameleonId: number;
  secretWord: string;
  caught: boolean;
  voteCounts: Record<string, number>;
  summary: string;
}

export function SpyAmongPixelsView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [role, setRole] = useState<SecretRolePayload | null>(null);
  const [clueInput, setClueInput] = useState('');
  const [votedTarget, setVotedTarget] = useState<number | null>(null);
  const [reveal, setReveal] = useState<RevealPayload | null>(null);
  const [sync, setSync] = useState<SpySyncPayload>({
    round: 1,
    totalRounds: 3,
    phase: 'clue',
    category: '',
    clues: {},
    votedIds: [],
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<SpySyncPayload>(payload);
      if (s && s.phase) setSync(s);
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === SpyAmongPixelsSub.S_SECRET_ROLE) {
          const r = unpackMsg<SecretRolePayload>(msg.payload);
          if (r) {
            setRole(r);
            setClueInput('');
            setVotedTarget(null);
            setReveal(null);
          }
        } else if (msg.subType === SpyAmongPixelsSub.S_ROUND_REVEAL) {
          const rev = unpackMsg<RevealPayload>(msg.payload);
          if (rev) setReveal(rev);
        }
      },
    });
  }, []);

  const hasClue = Boolean(sync.clues[String(playerId)]);
  const canSubmitClue =
    gameState === RoomLifecycleState.PLAYING && sync.phase === 'clue' && !hasClue;
  const canVote =
    gameState === RoomLifecycleState.PLAYING && sync.phase === 'vote' && votedTarget === null;

  const submitClue = (e: React.FormEvent) => {
    e.preventDefault();
    const first = clueInput.trim().split(/\s+/)[0] ?? '';
    if (!first || !canSubmitClue) return;
    wsClient.sendGamePayload(
      SpyAmongPixelsSub.C_SUBMIT_CLUE,
      packMsg({ round: sync.round, clue: first })
    );
    setClueInput('');
  };

  const castVote = (targetId: number) => {
    if (!canVote) return;
    if (players.length >= 3 && targetId === playerId) return;
    setVotedTarget(targetId);
    wsClient.sendGamePayload(
      SpyAmongPixelsSub.C_SUBMIT_VOTE,
      packMsg({ round: sync.round, targetId })
    );
  };

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2.5 sm:p-4">
      {/* Secret Role Banner */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2">
        <div className="flex items-center gap-2">
          {role?.isChameleon ? (
            <EyeOff className="h-4 w-4 text-rose-400" />
          ) : (
            <Eye className="h-4 w-4 text-violet-400" />
          )}
          <div className="text-xs">
            <span className="font-mono font-bold text-slate-400">
              Round {sync.round}/{sync.totalRounds} &middot; {sync.category}
            </span>
            <div className="font-black text-white">
              {role?.isChameleon
                ? 'YOU ARE THE CHAMELEON (Blend in!)'
                : role?.secretWord
                ? `Secret Word: ${role.secretWord}`
                : 'Waiting for role...'}
            </div>
          </div>
        </div>
        <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 font-mono text-xs font-bold uppercase text-violet-200">
          {sync.phase} &middot; {Math.max(0, Math.ceil(stateTimer))}s
        </span>
      </div>

      {/* Main Clue Cards / Voting Grid */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col justify-center gap-2.5 overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center font-mono text-5xl font-black text-white">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : (
          <>
            {reveal && (
              <div
                className={`rounded-xl border px-4 py-2.5 text-center text-sm font-black ${
                  reveal.caught
                    ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                }`}
              >
                {reveal.summary} (Word: {reveal.secretWord})
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {players.map((p) => {
                const clue = sync.clues[String(p.id)];
                const isSelf = p.id === playerId;
                const disabledVote = !canVote || (players.length >= 3 && isSelf);
                const isPicked = votedTarget === p.id;
                const isRevealedCham = reveal?.chameleonId === p.id;
                const votesOn = reveal?.voteCounts[String(p.id)] ?? 0;

                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabledVote}
                    onClick={() => castVote(p.id)}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                      isRevealedCham
                        ? 'border-rose-400 bg-rose-500/20'
                        : isPicked
                        ? 'border-cyan-400 bg-cyan-500/20'
                        : 'border-slate-800 bg-slate-900/85 hover:border-violet-400/50'
                    } disabled:cursor-default`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        <span>{p.name}</span>
                        {isSelf && <span className="text-[10px] text-cyan-300">(You)</span>}
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-black text-violet-300">
                        {clue ? clue : 'Thinking...'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {sync.phase === 'vote' && !disabledVote && (
                        <UserSearch className="h-4 w-4 text-slate-400" />
                      )}
                      {isPicked && <Check className="h-4 w-4 text-cyan-300" />}
                      {reveal && (
                        <span className="rounded-full bg-slate-950 px-2 py-0.5 font-mono text-xs text-slate-300">
                          {votesOn}v
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Compact 1-Word Clue Input */}
      {sync.phase === 'clue' && (
        <form
          onSubmit={submitClue}
          className="mx-auto flex w-full max-w-xl shrink-0 gap-2 rounded-xl border border-slate-800 bg-slate-900/95 p-2"
        >
          <input
            type="text"
            value={clueInput}
            disabled={!canSubmitClue}
            maxLength={20}
            onChange={(e) => setClueInput(e.target.value.replace(/\s+/g, ''))}
            placeholder={hasClue ? 'Clue submitted — waiting...' : 'Enter a 1-word clue...'}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-white placeholder-slate-500 outline-none focus:border-violet-400 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canSubmitClue || !clueInput.trim()}
            className="inline-flex items-center gap-1 rounded-lg bg-violet-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Send</span>
          </button>
        </form>
      )}
    </div>
  );
}
