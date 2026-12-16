import { useRef, type ReactNode } from 'react';
import { Box, Flame, LogOut, Maximize2, Minimize2, Timer } from 'lucide-react';
import type { GameMetadata, TournamentState } from '@shared/games';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import type { FullscreenControls } from '../hooks/useFullscreen';
import { useViewPerspective } from '../hooks/useViewPerspective';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface GameShellProps {
  roomCode: string;
  gameTitle: string;
  gameMeta?: GameMetadata;
  players: RoomPlayerInfo[];
  playerId: number;
  gameState: RoomLifecycleState;
  stateTimer: number;
  tournamentState: TournamentState | null;
  pingMs: number | null;
  connectionState: ConnectionState;
  fullscreen: FullscreenControls;
  onLeaveRoom: () => void;
  children: ReactNode;
}

function isCoarseTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)')?.matches === true
  );
}

export function GameShell({
  gameTitle,
  players,
  playerId,
  gameState,
  stateTimer,
  tournamentState,
  pingMs,
  connectionState,
  fullscreen,
  onLeaveRoom,
  children,
}: GameShellProps) {
  const triedFirstTouchFullscreen = useRef(false);
  const { effectivePerspective, webglSupported, togglePerspective } = useViewPerspective();

  const handleFirstPointerDown = () => {
    if (triedFirstTouchFullscreen.current) return;
    triedFirstTouchFullscreen.current = true;
    if (isCoarseTouchDevice() && !fullscreen.isFullscreen) {
      fullscreen.enterFullscreen(true);
    }
  };

  const getPlayerTotal = (p: RoomPlayerInfo) =>
    gameState === RoomLifecycleState.INTERMISSION || gameState === RoomLifecycleState.GAME_OVER
      ? tournamentState?.cumulativeScores[p.id] ?? p.cumulativeScore
      : p.cumulativeScore + p.score;

  const rankedPlayers = [...players].sort((a, b) => getPlayerTotal(b) - getPlayerTotal(a));
  const myRankIdx = rankedPlayers.findIndex((p) => p.id === playerId);
  const myPlayer = myRankIdx >= 0 ? rankedPlayers[myRankIdx] : undefined;
  const myRank = myRankIdx >= 0 ? myRankIdx + 1 : 1;
  const myScore = myPlayer ? getPlayerTotal(myPlayer) : 0;

  const totalGames = tournamentState?.totalGames ?? 0;
  const currentGameIdx = tournamentState?.currentGameIndex ?? 0;
  const formattedTime = `${Math.max(0, Math.ceil(stateTimer))}s`;

  return (
    <div
      onPointerDown={handleFirstPointerDown}
      className="arena-viewport arena-touch-lock fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#090d16] text-slate-100"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Ultra-Slim Single-Line Top HUD Strip (max 36px on mobile, >92% left for game stage) */}
      <header
        className="flex h-9 max-h-9 shrink-0 items-center justify-between gap-1.5 border-b border-slate-800/90 bg-slate-950/95"
        style={{
          paddingLeft: 'max(8px, env(safe-area-inset-left))',
          paddingRight: 'max(8px, env(safe-area-inset-right))',
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11px] font-extrabold tracking-tight text-white sm:text-xs">
            {gameTitle}
          </span>

          {totalGames > 0 && (
            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-300">
              R{currentGameIdx + 1}/{totalGames}
            </span>
          )}

          {tournamentState?.isDoublePoints && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-black text-amber-300">
              <Flame className="h-2.5 w-2.5" />
              <span>2x</span>
            </span>
          )}

          {(gameState === RoomLifecycleState.COUNTDOWN ||
            gameState === RoomLifecycleState.PLAYING ||
            gameState === RoomLifecycleState.INTERMISSION) && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
              <Timer className="h-2.5 w-2.5" />
              <span>{formattedTime}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="inline-flex items-center rounded-full border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-cyan-200">
            #{myRank} &middot; {myScore}
          </span>

          <button
            type="button"
            disabled={!webglSupported}
            onClick={togglePerspective}
            aria-label={`Switch to ${effectivePerspective === '3d' ? '2D' : '3D'} perspective`}
            title={
              webglSupported
                ? `Perspective: ${effectivePerspective.toUpperCase()} (tap to toggle)`
                : 'WebGL unavailable — locked to 2D'
            }
            className={`inline-flex h-6 items-center gap-0.5 rounded-full border px-1.5 font-mono text-[10px] font-black transition ${
              effectivePerspective === '3d'
                ? 'border-amber-400/60 bg-amber-400/20 text-amber-200 hover:bg-amber-400/30'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-400/50 hover:text-white'
            } disabled:cursor-not-allowed disabled:opacity-45`}
          >
            <Box className="h-2.5 w-2.5" />
            <span>{effectivePerspective.toUpperCase()}</span>
          </button>

          <PingBadge connectionState={connectionState} pingMs={pingMs} compact />

          {fullscreen.isSupported && (
            <button
              type="button"
              onClick={() => fullscreen.toggleFullscreen(true)}
              aria-label={fullscreen.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={fullscreen.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              {fullscreen.isFullscreen ? (
                <Minimize2 className="h-3 w-3" />
              ) : (
                <Maximize2 className="h-3 w-3" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            aria-label="Leave room"
            title="Leave room"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 text-[10px] font-bold text-rose-200 transition hover:bg-rose-500/20"
          >
            <LogOut className="h-3 w-3" />
          </button>
        </div>
      </header>

      {/* Full Remaining Game Stage */}
      <main
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{
          paddingLeft: 'env(safe-area-inset-left)',
          paddingRight: 'env(safe-area-inset-right)',
        }}
      >
        {children}
      </main>
    </div>
  );
}
