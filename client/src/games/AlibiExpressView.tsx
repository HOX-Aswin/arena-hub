import { useEffect, useState } from 'react';
import { Check, Eye, FileText, Flag, Gavel, Search } from 'lucide-react';
import {
  AlibiExpressSub,
  type AlibiExpressSyncPayload,
  type AlibiFinaleReveal,
  type AlibiPrivateDossier,
} from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

export function AlibiExpressView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [dossier, setDossier] = useState<AlibiPrivateDossier | null>(null);
  const [finale, setFinale] = useState<AlibiFinaleReveal | null>(null);
  const [votedTarget, setVotedTarget] = useState<number | null>(null);
  const [sync, setSync] = useState<AlibiExpressSyncPayload>({
    round: 1,
    totalRounds: 1,
    caseTitle: 'Alibi Express',
    caseSetting: '',
    act: 1,
    totalActs: 3,
    phase: 'investigate',
    evidenceLog: [],
    suspects: [],
    flaggedNotes: [],
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<AlibiExpressSyncPayload>(payload);
      if (s && s.caseTitle) {
        setSync((prev) => {
          if (s.round !== prev.round) {
            setFinale(null);
            setVotedTarget(null);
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
        if (msg.subType === AlibiExpressSub.S_PRIVATE_DOSSIER) {
          const d = unpackMsg<AlibiPrivateDossier>(msg.payload);
          if (d && d.suspectName) {
            setDossier(d);
            setFinale(null);
            setVotedTarget(null);
          }
        } else if (msg.subType === AlibiExpressSub.S_FINALE_REVEAL) {
          const rev = unpackMsg<AlibiFinaleReveal>(msg.payload);
          if (rev) setFinale(rev);
        }
      },
    });
  }, []);

  const meSuspect = sync.suspects.find((s) => s.playerId === playerId);
  const canInvestigate = gameState === RoomLifecycleState.PLAYING && sync.phase === 'investigate';
  const canAccuse =
    gameState === RoomLifecycleState.PLAYING &&
    sync.phase === 'accuse' &&
    votedTarget === null &&
    !meSuspect?.voted;

  const handleFlag = (targetId: number, alibiWindow: string) => {
    if (gameState !== RoomLifecycleState.PLAYING || sync.phase === 'finale') return;
    wsClient.sendGamePayload(
      AlibiExpressSub.C_FLAG_CLUE,
      packMsg({ targetId, note: `Questioned ${alibiWindow}` })
    );
  };

  const handleReadyNext = () => {
    if (!canInvestigate || meSuspect?.ready) return;
    wsClient.sendGamePayload(AlibiExpressSub.C_READY_NEXT, new Uint8Array(0));
  };

  const handleVoteCulprit = (targetId: number) => {
    if (!canAccuse) return;
    if (players.length >= 3 && targetId === playerId) return;
    setVotedTarget(targetId);
    wsClient.sendGamePayload(AlibiExpressSub.C_VOTE_CULPRIT, packMsg({ targetId }));
  };

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden bg-[radial-gradient(ellipse_at_top,_rgba(236,72,153,0.14),_transparent_60%),_#070b14] p-2 sm:p-4">
      {/* Top Case Header */}
      <div className="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between gap-2 rounded-xl border border-pink-500/30 bg-slate-900/90 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-pink-400" />
          <span className="truncate font-extrabold text-white">{sync.caseTitle}</span>
          <span className="shrink-0 rounded bg-pink-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-pink-200">
            Act {sync.act}/{sync.totalActs}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-cyan-300">
          {sync.phase} &middot; {Math.max(0, Math.ceil(stateTimer))}s
        </span>
      </div>

      {/* Private Suspect Dossier */}
      {dossier && (
        <div
          className={`mx-auto w-full max-w-3xl shrink-0 rounded-xl border px-3 py-2 text-xs ${
            dossier.isCulprit
              ? 'border-rose-500/50 bg-rose-500/15'
              : 'border-cyan-500/35 bg-cyan-500/10'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="flex items-center gap-1.5 font-black text-white">
              <Eye className={`h-3.5 w-3.5 ${dossier.isCulprit ? 'text-rose-300' : 'text-cyan-300'}`} />
              <span>
                You are {dossier.suspectName} ({dossier.isCulprit ? 'THE CULPRIT' : 'Innocent'})
              </span>
            </div>
            <span className="font-mono text-[10px] font-bold text-amber-300">
              Alibi: {dossier.alibiWindow}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-200">
            <span className="font-bold text-slate-400">Secret Clue: </span>
            {dossier.secretClue}
          </p>
        </div>
      )}

      {/* Main Evidence Log + Suspect Board */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="flex flex-1 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/85 p-8 font-mono text-5xl font-black text-white">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : (
          <>
            {finale && (
              <div
                className={`rounded-xl border p-3 text-center ${
                  finale.caught
                    ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                    : 'border-rose-400/50 bg-rose-500/15 text-rose-100'
                }`}
              >
                <div className="text-sm font-black">{finale.summary}</div>
                <div className="mt-0.5 text-xs text-slate-200">Motive: {finale.motive}</div>
              </div>
            )}

            {/* Evidence Log */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/85 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-pink-300">
                <FileText className="h-3 w-3" />
                <span>Crime-Scene Evidence ({sync.caseSetting})</span>
              </div>
              <div className="space-y-1">
                {sync.evidenceLog.map((ev, i) => (
                  <p key={i} className="text-[11px] leading-snug text-slate-200">
                    {ev}
                  </p>
                ))}
              </div>
            </div>

            {/* Suspects Grid */}
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {sync.suspects.map((s) => {
                const meta = players.find((p) => p.id === s.playerId);
                const isSelf = s.playerId === playerId;
                const isVoted = votedTarget === s.playerId;
                const isRevealedCulprit = finale?.culpritPlayerId === s.playerId;
                const voteCount = finale?.voteCounts[String(s.playerId)] ?? 0;

                return (
                  <div
                    key={s.playerId}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                      isRevealedCulprit
                        ? 'border-rose-400 bg-rose-500/20'
                        : isVoted
                        ? 'border-pink-400 bg-pink-500/20'
                        : 'border-slate-800 bg-slate-900/85'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                        <span className="truncate">{s.suspectName}</span>
                        <span className="text-[10px] font-normal text-slate-400">
                          ({meta?.name ?? `P${s.playerId}`}
                          {isSelf ? ' · You' : ''})
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-amber-300">
                        {s.alibiWindow}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {sync.phase !== 'finale' && !isSelf && (
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            handleFlag(s.playerId, s.alibiWindow);
                          }}
                          title="Flag alibi contradiction"
                          className="inline-flex items-center gap-0.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-200 active:scale-95"
                        >
                          <Flag className="h-2.5 w-2.5" />
                          <span>{s.flagCount}</span>
                        </button>
                      )}

                      {sync.phase === 'accuse' && (
                        <button
                          type="button"
                          disabled={!canAccuse || (players.length >= 3 && isSelf)}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            handleVoteCulprit(s.playerId);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-black uppercase transition ${
                            isVoted
                              ? 'bg-pink-400 text-slate-950'
                              : canAccuse && !(players.length >= 3 && isSelf)
                              ? 'border border-pink-400/60 bg-pink-500/20 text-pink-200 hover:bg-pink-500/35'
                              : 'border border-slate-700 bg-slate-800 text-slate-500'
                          }`}
                        >
                          {isVoted ? <Check className="h-3 w-3" /> : <Gavel className="h-3 w-3" />}
                          <span>{isVoted ? 'Voted' : 'Accuse'}</span>
                        </button>
                      )}

                      {finale && (
                        <span className="rounded-full bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-200">
                          {voteCount}v
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Bottom Thumb Action Bar */}
      {sync.phase === 'investigate' && gameState === RoomLifecycleState.PLAYING && (
        <div className="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/95 px-3 py-2">
          <span className="truncate text-[11px] text-slate-300">
            {sync.flaggedNotes[0]
              ? `${sync.flaggedNotes[0].authorName} flagged ${sync.flaggedNotes[0].targetName}`
              : 'Compare alibis & flag contradictions!'}
          </span>
          <button
            type="button"
            disabled={!canInvestigate || Boolean(meSuspect?.ready)}
            onPointerDown={(e) => {
              e.preventDefault();
              handleReadyNext();
            }}
            className="shrink-0 rounded-lg bg-gradient-to-r from-pink-400 to-purple-400 px-3.5 py-1.5 text-xs font-black text-slate-950 disabled:opacity-45"
          >
            {meSuspect?.ready ? 'Ready ✓' : sync.act === 1 ? 'Next Act →' : 'To Accusation →'}
          </button>
        </div>
      )}
    </div>
  );
}
