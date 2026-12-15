import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { LogOut, Maximize2, Minimize2 } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import type { FullscreenControls } from '../hooks/useFullscreen';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface GameShellProps {
  roomCode: string;
  gameTitle: string;
  players: RoomPlayerInfo[];
  gameState: RoomLifecycleState;
  stateTimer: number;
  pingMs: number | null;
  connectionState: ConnectionState;
  fullscreen: FullscreenControls;
  onLeaveRoom: () => void;
  children: ReactNode;
}

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const hasTouchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return hasTouchPoints || hasCoarsePointer;
}

/**
 * Edge-to-edge 100dvh game wrapper with an unobstructed slim single-row top HUD bar
 * (room code, timer, compact scores, ping, fullscreen toggle, and leave button).
 */
export function GameShell({
  roomCode,
  gameTitle,
  players,
  gameState,
  stateTimer,
  pingMs,
  connectionState,
  fullscreen,
  onLeaveRoom,
  children,
}: GameShellProps) {
  const firstTouchAttemptedRef = useRef(false);

  const handleFirstTouchFullscreen = useCallback(() => {
    if (firstTouchAttemptedRef.current) return;
    if (!detectTouchDevice()) return;
    firstTouchAttemptedRef.current = true;
    if (!fullscreen.isFullscreen) {
      fullscreen.enterFullscreen(true);
    }
  }, [fullscreen]);

  useEffect(() => {
    document.documentElement.classList.add('arena-touch-lock');
    document.body.classList.add('arena-touch-lock');
    return () => {
      document.documentElement.classList.remove('arena-touch-lock');
      document.body.classList.remove('arena-touch-lock');
    };
  }, []);

  useEffect(() => {
    if (
      (gameState === RoomLifecycleState.COUNTDOWN || gameState === RoomLifecycleState.PLAYING) &&
      document.activeElement instanceof HTMLElement
    ) {
      document.activeElement.blur();
    }
  }, [gameState]);

  const timeSeconds = Math.ceil(Math.max(0, stateTimer));
  const mins = Math.floor(timeSeconds / 60);
  const secs = timeSeconds % 60;
  const formattedClock = `${mins}:${secs.toString().padStart(2, '0')}`;
  const sortedScores = [...players].sort((a, b) => b.score - a.score);

  return (
    <div
      onPointerDownCapture={handleFirstTouchFullscreen}
      className="arena-touch-lock fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-[#090d16]"
    >
      {/* Dedicated Slim Single-Row Top HUD Strip (unobstructed game stage below) */}
      <header
        className="flex h-10 max-h-[40px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-slate-800/80 bg-slate-950/95 whitespace-nowrap"
        style={{
          padding:
            '4px max(10px, env(safe-area-inset-right)) 4px max(10px, env(safe-area-inset-left))',
        }}
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
            #{roomCode}
          </span>
          <span className="hidden text-xs font-semibold text-slate-300 sm:inline">
            {gameTitle}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
              gameState === RoomLifecycleState.PLAYING && timeSeconds <= 10
                ? 'animate-pulse bg-rose-500/20 text-rose-300'
                : 'bg-slate-900 text-white'
            }`}
          >
            {formattedClock}
          </span>
        </div>

        {/* Compact Score Pills */}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {sortedScores.map((p) => {
            const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
            return (
              <div
                key={p.id}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-800 bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-200"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                <span className="max-w-[64px] truncate font-medium">{p.name}</span>
                <span className="font-mono font-bold text-cyan-300">{p.score}</span>
              </div>
            );
          })}
        </div>

        {/* Ping + Fullscreen Toggle + Leave */}
        <div className="flex shrink-0 items-center gap-1.5">
          <PingBadge connectionState={connectionState} pingMs={pingMs} compact />

          {fullscreen.isSupported && (
            <button
              type="button"
              data-testid="fullscreen-toggle"
              onClick={(e) => {
                e.currentTarget.blur();
                fullscreen.toggleFullscreen(true);
              }}
              aria-pressed={fullscreen.isFullscreen}
              aria-label={fullscreen.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title={fullscreen.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
                fullscreen.isFullscreen
                  ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-800/80 text-slate-300'
              }`}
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
            onClick={() => {
              fullscreen.exitFullscreen();
              onLeaveRoom();
            }}
            aria-label="Leave Room"
            title="Leave Room"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Full-Height Remaining Game Stage */}
      <main className="relative min-h-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
