import { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Heart, Shield, Sparkles } from 'lucide-react';
import {
  ChronicleQuestSub,
  type ChroniclePrivateRole,
  type ChronicleQuestSyncPayload,
} from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

export function ChronicleQuestView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [role, setRole] = useState<ChroniclePrivateRole | null>(null);
  const [votedChoice, setVotedChoice] = useState<number | null>(null);
  const [sync, setSync] = useState<ChronicleQuestSyncPayload>({
    round: 1,
    totalRounds: 1,
    arcTitle: 'Chronicle Quest',
    chapter: 1,
    totalChapters: 4,
    phase: 'vote',
    sceneTitle: 'Chapter 1',
    sceneText: 'Preparing story arc...',
    survivalPct: 100,
    teamDiscovery: 0,
    choices: [],
    votedIds: [],
    chosenIdx: null,
    outcomeText: '',
    synergyTriggered: '',
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<ChronicleQuestSyncPayload>(payload);
      if (s && s.arcTitle) {
        setSync((prev) => {
          if (s.chapter !== prev.chapter || s.round !== prev.round) {
            setVotedChoice(null);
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
        if (msg.subType === ChronicleQuestSub.S_PRIVATE_ROLE) {
          const r = unpackMsg<ChroniclePrivateRole>(msg.payload);
          if (r && r.roleName) {
            setRole(r);
            setVotedChoice(null);
          }
        }
      },
    });
  }, []);

  const hasVoted = sync.votedIds.includes(playerId) || votedChoice !== null;
  const canVote = gameState === RoomLifecycleState.PLAYING && sync.phase === 'vote';

  const handleVote = (idx: number) => {
    if (!canVote) return;
    setVotedChoice(idx);
    wsClient.sendGamePayload(
      ChronicleQuestSub.C_VOTE_CHOICE,
      packMsg({ chapter: sync.chapter, choiceIdx: idx })
    );
  };

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden bg-[radial-gradient(ellipse_at_top,_rgba(168,85,247,0.16),_transparent_60%),_#070b14] p-2 sm:p-4">
      {/* Compact Story & Crew Telemetry Strip */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-purple-500/30 bg-slate-900/90 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="h-3.5 w-3.5 shrink-0 text-purple-400" />
          <span className="truncate font-extrabold text-white">{sync.arcTitle}</span>
          <span className="shrink-0 rounded bg-purple-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-200">
            Ch {sync.chapter}/{sync.totalChapters}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-200">
            <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
            {sync.survivalPct}%
          </span>
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
            {sync.teamDiscovery} XP
          </span>
          <span className="font-mono text-[10px] font-bold text-slate-300">
            {sync.votedIds.length}/{players.length} voted
          </span>
        </div>
      </div>

      {/* Private Crew Role Card */}
      {role && (
        <div className="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="h-4 w-4 shrink-0 text-cyan-300" />
            <div className="min-w-0">
              <span className="font-black text-white">{role.roleName}</span>
              <span className="mx-1.5 text-slate-400">&middot;</span>
              <span className="font-bold text-amber-300">{role.itemName}</span>
            </div>
          </div>
          <span className="hidden truncate text-[10px] text-cyan-200 sm:inline">
            {role.abilityHint}
          </span>
        </div>
      )}

      {/* Scene Narrative / Outcome Card */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col justify-center gap-2 overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-8 text-center font-mono text-5xl font-black text-white">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-3.5 shadow-xl sm:p-5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-purple-200 sm:text-base">{sync.sceneTitle}</h2>
              <span className="rounded-full bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                {Math.max(0, Math.ceil(stateTimer))}s
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-200 sm:text-sm">{sync.sceneText}</p>

            {sync.phase === 'outcome' && (
              <div className="mt-3 space-y-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3">
                <p className="text-xs font-extrabold text-emerald-200 sm:text-sm">
                  {sync.outcomeText}
                </p>
                {sync.synergyTriggered && (
                  <div className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-black text-amber-300">
                    <Sparkles className="h-3 w-3" />
                    <span>{sync.synergyTriggered}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3 Group Choice Cards in Thumb Zone */}
      {gameState !== RoomLifecycleState.COUNTDOWN && (
        <div className="mx-auto grid w-full max-w-3xl shrink-0 grid-cols-1 gap-1.5 sm:grid-cols-3 sm:gap-2">
          {sync.choices.map((opt) => {
            const isPicked = votedChoice === opt.idx;
            const isWinner = sync.phase === 'outcome' && sync.chosenIdx === opt.idx;
            const matchesMyRole = role?.roleName === opt.favoredRole;

            return (
              <button
                key={opt.idx}
                type="button"
                disabled={!canVote}
                onPointerDown={(e) => {
                  if (!canVote) return;
                  e.preventDefault();
                  handleVote(opt.idx);
                }}
                className={`flex flex-col justify-between rounded-xl border px-3 py-2 text-left transition active:scale-[0.98] ${
                  isWinner
                    ? 'border-emerald-400 bg-emerald-500/20 ring-2 ring-emerald-400/50'
                    : isPicked
                    ? 'border-purple-400 bg-purple-500/25 ring-1 ring-purple-300'
                    : 'border-slate-800 bg-slate-900/90 hover:border-purple-400/60'
                } disabled:cursor-default`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <span className="text-xs font-extrabold text-white">{opt.label}</span>
                  {isPicked && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-purple-300" />}
                </div>
                <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{opt.detail}</p>
                <div className="mt-1.5 flex items-center justify-between gap-1">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                      matchesMyRole
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {matchesMyRole ? `★ ${opt.favoredRole} Synergy` : opt.favoredRole}
                  </span>
                  {sync.phase === 'outcome' && (
                    <span className="font-mono text-[10px] font-bold text-emerald-300">
                      {opt.voteCount} votes
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {hasVoted && sync.phase === 'vote' && (
        <div className="text-center text-[10px] font-semibold text-purple-200/80">
          Vote locked — waiting for remaining crew...
        </div>
      )}
    </div>
  );
}
