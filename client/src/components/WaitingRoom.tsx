import { useState } from 'react';
import { Check, Copy, Crown, LogOut, Play, Users } from 'lucide-react';
import { PLAYER_PALETTE, type GameMetadata } from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface WaitingRoomProps {
  roomCode: string;
  gameId: string;
  game?: GameMetadata;
  playerId: number;
  hostId: number;
  players: RoomPlayerInfo[];
  connectionState: ConnectionState;
  pingMs: number | null;
  errorMsg: string | null;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
}

export function WaitingRoom({
  roomCode,
  gameId,
  game,
  playerId,
  hostId,
  players,
  connectionState,
  pingMs,
  errorMsg,
  onStartMatch,
  onLeaveRoom,
}: WaitingRoomProps) {
  const [copied, setCopied] = useState(false);
  const minPlayers = game?.minPlayers ?? 2;
  const maxPlayers = game?.maxPlayers ?? 8;
  const isHost = playerId === hostId;
  const canStart = isHost && players.length >= minPlayers;

  const shareUrl = `${window.location.origin}/#${roomCode}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
            Waiting Room · {game?.name ?? gameId}
          </div>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="font-mono text-3xl font-black tracking-[0.2em] text-white">
              #{roomCode}
            </h1>
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied Link!' : 'Copy Invite Link'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <PingBadge connectionState={connectionState} pingMs={pingMs} />
          <button
            onClick={onLeaveRoom}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-rose-500/40 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            Leave
          </button>
        </div>
      </header>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[1.2fr_1fr]">
        {/* Connected Players List */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-300">
              <Users className="h-4 w-4 text-cyan-400" />
              Connected Players ({players.length}/{maxPlayers})
            </h2>
          </div>

          <div className="mt-4 space-y-2.5">
            {players.map((p) => {
              const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/75 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="h-3.5 w-3.5 rounded-full"
                      style={{ backgroundColor: color, boxShadow: `0 0 10px ${color}` }}
                    />
                    <span className="font-semibold text-white">{p.name}</span>
                    {p.id === playerId && (
                      <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300">
                        YOU
                      </span>
                    )}
                  </div>
                  {p.id === hostId && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                      <Crown className="h-3 w-3" />
                      HOST
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Match Controls & Rules */}
        <section className="flex flex-col justify-between gap-5 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
          <div className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
              {game?.name ?? 'Match Briefing'}
            </h2>
            <p className="text-xs leading-relaxed text-slate-400">
              {game?.description ?? 'Ready to begin once all players have joined the room.'}
            </p>
            {game && game.controls.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Controls
                </div>
                {game.controls.map((c) => (
                  <div key={c} className="font-mono text-xs text-cyan-200">
                    {c}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            {isHost ? (
              <>
                <button
                  onClick={onStartMatch}
                  disabled={!canStart}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-5 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Start Match
                </button>
                {!canStart && (
                  <p className="text-center text-xs text-amber-300/90">
                    Waiting for at least {minPlayers} players. Share{' '}
                    <code className="font-mono text-cyan-300">/#{roomCode}</code> to invite players.
                  </p>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-center text-xs text-slate-400">
                Waiting for the room host to start the match...
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
