import { Award, Crown, LogOut, Medal, RotateCcw, Trophy } from 'lucide-react';
import { PLAYER_PALETTE, type TournamentState } from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';

interface PodiumViewProps {
  players: RoomPlayerInfo[];
  playerId: number;
  hostId: number;
  tournamentState: TournamentState | null;
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
}

export function PodiumView({
  players,
  playerId,
  hostId,
  tournamentState,
  onReturnToLobby,
  onLeaveRoom,
}: PodiumViewProps) {
  const isHost = playerId === hostId;

  const standings = [...players].sort((a, b) => {
    const aTotal = tournamentState?.cumulativeScores[a.id] ?? a.cumulativeScore;
    const bTotal = tournamentState?.cumulativeScores[b.id] ?? b.cumulativeScore;
    return bTotal - aTotal || b.score - a.score;
  });

  const topThree = standings.slice(0, 3);
  const podiumOrder =
    topThree.length >= 2
      ? [topThree[1], topThree[0], ...(topThree[2] ? [topThree[2]] : [])]
      : topThree;

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto p-3 sm:p-6">
      <div className="flex w-full max-w-3xl flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-2xl backdrop-blur sm:gap-5 sm:p-6">
        <div className="text-center">
          <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Trophy className="h-3.5 w-3.5" />
            <span>Final Tournament Podium</span>
          </div>
          <h2 className="text-xl font-black text-white sm:text-3xl">
            {standings[0] ? `${standings[0].name} Wins the Party!` : 'Match Complete'}
          </h2>
        </div>

        {/* Top 3 Podium Cards */}
        {podiumOrder.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:items-end sm:gap-3">
            {podiumOrder.map((player) => {
              const rank = standings.findIndex((s) => s.id === player.id) + 1;
              const palette = PLAYER_PALETTE[player.colorIndex % PLAYER_PALETTE.length];
              const total = tournamentState?.cumulativeScores[player.id] ?? player.cumulativeScore;
              const isFirst = rank === 1;
              const isSecond = rank === 2;
              const RankIcon = isFirst ? Trophy : isSecond ? Award : Medal;

              return (
                <div
                  key={player.id}
                  className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center sm:p-4 ${
                    isFirst
                      ? 'border-amber-400/50 bg-gradient-to-b from-amber-500/20 to-slate-950/90 sm:py-6'
                      : isSecond
                      ? 'border-slate-500/40 bg-slate-950/80 sm:py-4'
                      : 'border-amber-700/40 bg-slate-950/70 sm:py-3'
                  }`}
                >
                  <RankIcon
                    className={`mb-1.5 h-6 w-6 ${
                      isFirst
                        ? 'text-amber-400'
                        : isSecond
                        ? 'text-slate-300'
                        : 'text-amber-600'
                    }`}
                  />
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                    #{rank} Place
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: palette.fill }}
                    />
                    <span className="max-w-[140px] truncate text-sm font-black text-white sm:text-base">
                      {player.name}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-lg font-black text-cyan-300">
                    {total} pts
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Remaining Players */}
        {standings.length > 3 && (
          <div className="flex flex-col gap-1.5">
            {standings.slice(3).map((p, idx) => {
              const total = tournamentState?.cumulativeScores[p.id] ?? p.cumulativeScore;
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs sm:text-sm"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-400">#{idx + 4}</span>
                    <span className="font-bold text-white">{p.name}</span>
                    {p.id === hostId && <Crown className="h-3.5 w-3.5 text-amber-400" />}
                  </div>
                  <span className="font-mono font-bold text-slate-200">{total} pts</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={onLeaveRoom}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/20 sm:text-sm"
          >
            <LogOut className="h-4 w-4" />
            <span>Leave Room</span>
          </button>

          {isHost ? (
            <button
              type="button"
              onClick={onReturnToLobby}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-teal-400 px-5 py-2.5 text-xs font-extrabold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-105 sm:text-sm"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Play Again (Return to Lobby)</span>
            </button>
          ) : (
            <span className="text-xs text-slate-400">
              Waiting for the host to start another round...
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
