import { ArrowRight, Crown, Flame, Timer, Trophy } from 'lucide-react';
import {
  getGameById,
  PLAYER_PALETTE,
  type GameMetadata,
  type RoomMatchConfig,
  type TournamentState,
} from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';

interface IntermissionViewProps {
  players: RoomPlayerInfo[];
  playerId: number;
  hostId: number;
  stateTimer: number;
  tournamentState: TournamentState | null;
  roomConfig: RoomMatchConfig;
  gamesCatalog: GameMetadata[];
}

export function IntermissionView({
  players,
  playerId,
  hostId,
  stateTimer,
  tournamentState,
  roomConfig,
  gamesCatalog,
}: IntermissionViewProps) {
  const currentIdx = tournamentState?.currentGameIndex ?? 0;
  const totalGames = Math.max(1, tournamentState?.totalGames ?? 1);
  const nextGameId = tournamentState?.nextGameId ?? '';
  const nextMeta = nextGameId ? getGameById(nextGameId, gamesCatalog) : undefined;
  const nextIsFinalDouble =
    roomConfig.scoringMode === 'double-final' &&
    totalGames > 0 &&
    currentIdx + 1 === totalGames - 1;
  const showDoubleBanner = Boolean(tournamentState?.isDoublePoints || nextIsFinalDouble);

  const sortedPlayers = [...players].sort((a, b) => {
    const aTotal = tournamentState?.cumulativeScores[a.id] ?? a.cumulativeScore;
    const bTotal = tournamentState?.cumulativeScores[b.id] ?? b.cumulativeScore;
    return bTotal - aTotal || b.score - a.score;
  });

  const secondsLeft = Math.max(0, Math.ceil(stateTimer));

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto p-3 sm:p-6">
      <div className="flex w-full max-w-2xl flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-2xl backdrop-blur sm:gap-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
              Game {currentIdx + 1} of {totalGames} Complete
            </div>
            <h2 className="text-lg font-black text-white sm:text-2xl">
              Intermission Standings
            </h2>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 font-mono text-xs font-extrabold text-cyan-200 sm:text-sm">
            <Timer className="h-4 w-4 text-cyan-300" />
            <span>Next in {secondsLeft}s</span>
          </div>
        </div>

        {/* Next Game Callout */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs sm:text-sm">
            <ArrowRight className="h-4 w-4 text-cyan-400" />
            <span className="text-slate-400">Up Next:</span>
            <span className="font-extrabold text-white">
              {nextMeta?.name ?? (nextGameId || 'Next Arena Game')}
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
              Game {Math.min(totalGames, currentIdx + 2)}/{totalGames}
            </span>
          </div>

          {showDoubleBanner && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              <span>2x Final Points</span>
            </span>
          )}
        </div>

        {/* Cumulative Leaderboard */}
        <div className="flex flex-col gap-1.5">
          {sortedPlayers.map((p, idx) => {
            const palette = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
            const total = tournamentState?.cumulativeScores[p.id] ?? p.cumulativeScore;
            const isSelf = p.id === playerId;
            return (
              <div
                key={p.id}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
                  isSelf
                    ? 'border-cyan-500/40 bg-cyan-500/10'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-xs font-black text-slate-200">
                    {idx === 0 ? <Trophy className="h-3.5 w-3.5 text-amber-400" /> : `#${idx + 1}`}
                  </span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: palette.fill }}
                  />
                  <span className="truncate text-sm font-bold text-white">{p.name}</span>
                  {p.id === hostId && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                  {isSelf && (
                    <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-cyan-200">
                      You
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-3 font-mono text-xs sm:text-sm">
                  {p.score > 0 && (
                    <span className="font-semibold text-emerald-300">+{p.score}</span>
                  )}
                  <span className="font-black text-white">{total} pts</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
