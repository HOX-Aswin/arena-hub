import { useRef, type ReactNode } from 'react';
import { Flame, LogOut, Maximize2, Minimize2, Timer } from 'lucide-react';
import {
  PLAYER_PALETTE,
  type GameMetadata,
  type TournamentState,
} from '@shared/games';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import type { FullscreenControls } from '../hooks/useFullscreen';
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
  roomCode,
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

  const handleFirstPointerDown = () => {
    if (triedFirstTouchFullscreen.current) return;
    triedFirstTouchFullscreen.current = true;
    if (isCoarseTouchDevice() && !fullscreen.isFullscreen) {
      fullscreen.enterFullscreen(true);
    }
  };

  const sortedTopPlayers = [...players]
    .sort((a, b) => {
      const aScore =
        gameState === RoomLifecycleState.INTERMISSION || gameState === RoomLifecycleState.GAME_OVER
          ? tournamentState?.cumulativeScores[a.id] ?? a.cumulativeScore
          : a.cumulativeScore + a.score;
      const bScore =
        gameState === RoomLifecycleState.INTERMISSION || gameState === RoomLifecycleState.GAME_OVER
          ? tournamentState?.cumulativeScores[b.id] ?? b.cumulativeScore
          : b.cumulativeScore + b.score;
      return bScore - aScore;
    })
    .slice(0, 4);

  const totalGames = tournamentState?.totalGames ?? 0;
  const currentGameIdx = tournamentState?.currentGameIndex ?? 0;
  const formattedTime = `${Math.max(0, Math.ceil(stateTimer))}s`;

  return (
    <div
      onPointerDown={handleFirstPointerDown}
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen select-none flex-col overflow-hidden bg-[#090d16] text-slate-100"
      style={{ touchAction: 'none', WebkitTouchCallout: 'none' }}
    >
      {/* Dedicated Slim Single-Row Top HUD Bar */}
      <header
        className="flex h-10 max-h-10 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95"
        style={{
          paddingLeft: 'max(10px, env(safe-area-inset-left))',
          paddingRight: 'max(10px, env(safe-area-inset-right))',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-black tracking-wider text-cyan-300">
            {roomCode}
          </span>

          <span className="truncate text-xs font-bold text-white">{gameTitle}</span>

          {totalGames > 0 && (
            <span className="hidden shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-300 sm:inline-block">
              {currentGameIdx + 1}/{totalGames}
            </span>
          )}

          {tournamentState?.isDoublePoints && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-black uppercase text-amber-300">
              <Flame className="h-3 w-3" />
              <span>2x</span>
            </span>
          )}

          {(gameState === RoomLifecycleState.COUNTDOWN ||
            gameState === RoomLifecycleState.PLAYING ||
            gameState === RoomLifecycleState.INTERMISSION) && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-200">
              <Timer className="h-3 w-3 text-cyan-400" />
              <span>{formattedTime}</span>
            </span>
          )}
        </div>

        {/* Compact Top Scores */}
        <div className="hidden min-w-0 items-center gap-1.5 md:flex">
          {sortedTopPlayers.map((p) => {
            const palette = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
            const displayScore =
              gameState === RoomLifecycleState.INTERMISSION ||
              gameState === RoomLifecycleState.GAME_OVER
                ? tournamentState?.cumulativeScores[p.id] ?? p.cumulativeScore
                : p.cumulativeScore + p.score;
            const isSelf = p.id === playerId;
            return (
              <div
                key={p.id}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                  isSelf
                    ? 'border-cyan-500/40 bg-cyan-500/10 text-white'
                    : 'border-slate-800 bg-slate-900/80 text-slate-300'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: palette.fill }}
                />
                <span className="max-w-[72px] truncate font-semibold">{p.name}</span>
                <span className="font-mono font-bold text-cyan-300">{displayScore}</span>
              </div>
            );
          })}
        </div>

        {/* Telemetry + Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <PingBadge connectionState={connectionState} pingMs={pingMs} compact />

          {fullscreen.isSupported && (
            <button
              type="button"
              onClick={() => fullscreen.toggleFullscreen(true)}
              aria-label={fullscreen.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={fullscreen.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              {fullscreen.isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            aria-label="Leave room"
            title="Leave room"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-200 transition hover:bg-rose-500/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Leave</span>
          </button>
        </div>
      </header>

      {/* Full Remaining Viewport Area — never overlapped by top bar */}
      <main className="relative min-h-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
