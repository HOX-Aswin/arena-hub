import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crown,
  Gamepad2,
  LogOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  Trophy,
  Zap,
} from 'lucide-react';
import {
  ARENA_HEIGHT,
  ARENA_OBSTACLES,
  ARENA_WIDTH,
  DASH_COOLDOWN_SEC,
  FIXED_DT,
  ORB_RADIUS,
  PLAYER_PALETTE,
  PLAYER_RADIUS,
  SNAPSHOT_HZ,
} from '@shared/arenaPhysics';
import {
  GameEventType,
  PlayerSnapshotFlag,
  RoomLifecycleState,
  type GameEvent,
  type GameSnapshot,
  type RoomPlayerInfo,
} from '@shared/protocol';
import { NetcodeEngine, type InterpolatedWorldState } from '../net/netcodeEngine';
import { UnifiedInputManager, type DirectionalFlags } from '../net/inputManager';
import { wsClient, type ConnectionState } from '../net/wsClient';
import { PingBadge } from '../components/PingBadge';
import { TouchControls, detectTouchDevice } from '../components/TouchControls';
import { useFullscreen, type FullscreenControls } from '../hooks/useFullscreen';

export interface GameCanvasProps {
  roomCode: string;
  playerId: number;
  hostId: number;
  players: RoomPlayerInfo[];
  gameState: RoomLifecycleState;
  stateTimer: number;
  pingMs: number | null;
  connectionState: ConnectionState;
  onLeaveRoom: () => void;
  fullscreen?: FullscreenControls;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
  color: string;
}

interface ShockRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

export function ArenaDashCanvas({
  roomCode,
  playerId,
  hostId,
  players,
  gameState,
  stateTimer,
  pingMs,
  connectionState,
  onLeaveRoom,
  fullscreen: parentFullscreen,
}: GameCanvasProps) {
  const arenaWrapperRef = useRef<HTMLDivElement | null>(null);
  const arenaStageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const localFullscreen = useFullscreen();
  const fullscreen = parentFullscreen ?? localFullscreen;
  const netcodeRef = useRef<NetcodeEngine>(new NetcodeEngine());
  const inputManagerRef = useRef<UnifiedInputManager>(new UnifiedInputManager());
  const playersRef = useRef<RoomPlayerInfo[]>(players);
  playersRef.current = players;
  const latestWorldRef = useRef<InterpolatedWorldState | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const ringsRef = useRef<ShockRing[]>([]);
  const shakePowerRef = useRef<number>(0);

  const [isTouchDevice] = useState<boolean>(() => detectTouchDevice());
  const [touchEnabled, setTouchEnabled] = useState<boolean>(() => detectTouchDevice());
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : false
  );
  const firstTouchAttemptedRef = useRef(false);

  const isEdgeToEdge = isTouchDevice || isMobileViewport || fullscreen.isFullscreen;

  const handleFirstTouchFullscreen = useCallback(() => {
    if (firstTouchAttemptedRef.current) return;
    if (!detectTouchDevice()) return;
    firstTouchAttemptedRef.current = true;
    if (!fullscreen.isFullscreen) {
      fullscreen.enterFullscreen(true);
    }
  }, [fullscreen]);

  const handleTouchDirection = useCallback((dir: DirectionalFlags) => {
    inputManagerRef.current.setTouchDirection(dir);
  }, []);

  const handleTouchDash = useCallback(() => {
    inputManagerRef.current.triggerDash();
  }, []);

  // Lock page gestures / pull-to-refresh while Arena is active & track orientation
  useEffect(() => {
    document.documentElement.classList.add('arena-touch-lock');
    document.body.classList.add('arena-touch-lock');

    const updateOrientation = () => {
      setIsMobileViewport(window.innerWidth <= 900);
    };
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);

    return () => {
      document.documentElement.classList.remove('arena-touch-lock');
      document.body.classList.remove('arena-touch-lock');
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  // Resize canvas backing buffer ONLY inside ResizeObserver when integer pixel dimensions change
  useEffect(() => {
    const stage = arenaStageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    const updateCanvasSize = (availW: number, availH: number) => {
      if (availW <= 0 || availH <= 0) return;
      const aspect = ARENA_WIDTH / ARENA_HEIGHT;
      let displayW = availW;
      let displayH = availW / aspect;
      if (displayH > availH) {
        displayH = availH;
        displayW = availH * aspect;
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(1, Math.floor(displayW));
      const cssH = Math.max(1, Math.floor(displayH));
      const pixelW = Math.max(1, Math.floor(cssW * dpr));
      const pixelH = Math.max(1, Math.floor(cssH * dpr));

      const cssWStr = `${cssW}px`;
      const cssHStr = `${cssH}px`;
      if (canvas.style.width !== cssWStr) {
        canvas.style.width = cssWStr;
      }
      if (canvas.style.height !== cssHStr) {
        canvas.style.height = cssHStr;
      }

      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawArena(
            ctx,
            canvas,
            latestWorldRef.current,
            playersRef.current,
            particlesRef.current,
            ringsRef.current,
            shakePowerRef.current,
            performance.now()
          );
        }
      }
    };

    const rect = stage.getBoundingClientRect();
    updateCanvasSize(rect.width, rect.height);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateCanvasSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(stage);

    return () => observer.disconnect();
  }, [isEdgeToEdge]);

  const [hudWorld, setHudWorld] = useState<{
    timeLeft: number;
    orbHolderId: number;
    dashCooldown: number;
    scores: Array<{ id: number; name: string; colorIndex: number; score: number; tags: number }>;
    pendingInputs: number;
  }>({
    timeLeft: stateTimer,
    orbHolderId: 0,
    dashCooldown: 0,
    scores: [],
    pendingInputs: 0,
  });

  // Release focus from any lobby/HUD button whenever active match phases start
  useEffect(() => {
    if (
      (gameState === RoomLifecycleState.COUNTDOWN || gameState === RoomLifecycleState.PLAYING) &&
      document.activeElement instanceof HTMLElement
    ) {
      document.activeElement.blur();
    }
  }, [gameState]);

  // Subscribe to snapshots & events directly for minimal React overhead
  useEffect(() => {
    const netcode = netcodeRef.current;
    netcode.reset();

    const particles = particlesRef.current;
    const rings = ringsRef.current;
    particles.length = 0;
    rings.length = 0;
    shakePowerRef.current = 0;

    const spawnParticles = (x: number, y: number, color: string, count: number, speed: number) => {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.6;
        const spd = speed * (0.45 + Math.random() * 0.85);
        const life = 0.25 + Math.random() * 0.35;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          life,
          maxLife: life,
          radius: 2.5 + Math.random() * 3.5,
          color,
        });
      }
    };

    const spawnRing = (x: number, y: number, color: string, maxRadius: number) => {
      rings.push({
        x,
        y,
        radius: 14,
        maxRadius,
        life: 0.36,
        maxLife: 0.36,
        color,
      });
    };

    const unsubscribe = wsClient.subscribe({
      onSnapshot: (snap: GameSnapshot) => {
        netcode.pushSnapshot(snap, playerId);
      },
      onGameEvent: (ev: GameEvent) => {
        const actorInfo = playersRef.current.find((p) => p.id === ev.actorId);
        const color = actorInfo
          ? PLAYER_PALETTE[actorInfo.colorIndex % PLAYER_PALETTE.length].fill
          : '#00f5d4';

        switch (ev.eventType) {
          case GameEventType.TAG_TRANSFER:
            shakePowerRef.current = Math.max(shakePowerRef.current, 13);
            spawnParticles(ev.x, ev.y, '#ff3b5c', 24, 340);
            spawnRing(ev.x, ev.y, '#ff3b5c', 120);
            break;
          case GameEventType.BUMPER_HIT:
            shakePowerRef.current = Math.max(shakePowerRef.current, 6);
            spawnParticles(ev.x, ev.y, '#ffd166', 12, 240);
            spawnRing(ev.x, ev.y, '#ffd166', 70);
            break;
          case GameEventType.ORB_PICKUP:
            shakePowerRef.current = Math.max(shakePowerRef.current, 8);
            spawnParticles(ev.x, ev.y, '#ffd166', 18, 280);
            spawnRing(ev.x, ev.y, color, 95);
            break;
          case GameEventType.DASH_START:
            spawnParticles(ev.x, ev.y, color, 10, 170);
            break;
        }
      },
    });

    // Ensure no unmounted lobby/waiting-room button keeps focus and swallows WASD/Space
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const inputManager = inputManagerRef.current;
    inputManager.reset();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        e.preventDefault();
      }
      inputManager.handleKeyDown(e.code, e.repeat);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      inputManager.handleKeyUp(e.code);
    };

    const handleWindowBlur = () => {
      inputManager.reset();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    let rafId = 0;
    let lastTime = performance.now();
    let physicsAccum = 0;
    let hudSyncAccum = 0;

    const renderFrame = (now: number) => {
      const frameDt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const world = netcode.getWorldState(playerId, now);
      latestWorldRef.current = world;
      const phase = world?.gameState;

      // Fixed-timestep 30Hz input + client-side prediction loop
      // Keeps sending C_INPUT during COUNTDOWN (dash gated) so held keys apply on tick 0 of PLAYING.
      physicsAccum += frameDt;
      while (physicsAccum >= FIXED_DT) {
        physicsAccum -= FIXED_DT;
        if (phase === RoomLifecycleState.PLAYING) {
          const tickInput = inputManager.consumeTickInput();
          const input = netcode.applyLocalInput(tickInput, true);
          wsClient.sendInput(input);
        } else if (phase === RoomLifecycleState.COUNTDOWN) {
          const tickInput = inputManager.consumeTickInput();
          const input = netcode.applyLocalInput({ ...tickInput, dash: false }, false);
          wsClient.sendInput(input);
        } else {
          inputManager.clearQueuedDash();
        }
      }

      // Update particles, rings, and screen shake
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx * frameDt;
        p.y += p.vy * frameDt;
        p.vx *= Math.max(0, 1 - 4 * frameDt);
        p.vy *= Math.max(0, 1 - 4 * frameDt);
        p.life -= frameDt;
        if (p.life <= 0) particles.splice(i, 1);
      }

      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.life -= frameDt;
        if (r.life <= 0) rings.splice(i, 1);
      }

      shakePowerRef.current = Math.max(0, shakePowerRef.current - 36 * frameDt);

      // Draw Canvas (never resizes canvas buffer inside rAF)
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawArena(
            ctx,
            canvas,
            world,
            playersRef.current,
            particles,
            rings,
            shakePowerRef.current,
            now
          );
        }
      }

      // Sync React HUD at ~10Hz to keep DOM light
      hudSyncAccum += frameDt;
      if (hudSyncAccum >= 0.1 && world) {
        hudSyncAccum = 0;
        const local = world.players.find((p) => p.isLocal);
        const scoreRows = world.players
          .map((wp) => {
            const meta = playersRef.current.find((p) => p.id === wp.id);
            return {
              id: wp.id,
              name: meta?.name ?? `Player ${wp.id}`,
              colorIndex: meta?.colorIndex ?? 0,
              score: wp.score,
              tags: meta?.tags ?? 0,
            };
          })
          .sort((a, b) => b.score - a.score);

        setHudWorld({
          timeLeft: world.stateTimeRemaining,
          orbHolderId: world.orbHolderId,
          dashCooldown: local?.dashCooldown ?? 0,
          scores: scoreRows,
          pendingInputs: world.pendingInputCount,
        });
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      inputManager.reset();
      unsubscribe();
    };
  }, [playerId]);

  const sortedPodium = useMemo(() => {
    const scoreById = new Map(hudWorld.scores.map((s) => [s.id, s.score]));
    return [...players]
      .map((p) => ({ ...p, finalScore: Math.max(p.score, scoreById.get(p.id) ?? 0) }))
      .sort((a, b) => b.finalScore - a.finalScore);
  }, [players, hudWorld.scores]);

  const timeSeconds = Math.ceil(
    gameState === RoomLifecycleState.PLAYING ? hudWorld.timeLeft : stateTimer
  );
  const mins = Math.floor(Math.max(0, timeSeconds) / 60);
  const secs = Math.max(0, timeSeconds) % 60;
  const formattedClock = `${mins}:${secs.toString().padStart(2, '0')}`;
  const dashReadyPct = Math.max(
    0,
    Math.min(100, ((DASH_COOLDOWN_SEC - hudWorld.dashCooldown) / DASH_COOLDOWN_SEC) * 100)
  );
  const isHost = playerId === hostId;
  const carrierName = players.find((p) => p.id === hudWorld.orbHolderId)?.name;

  const showTouchOverlay = touchEnabled && gameState !== RoomLifecycleState.GAME_OVER;
  const scoreboardRows = hudWorld.scores.length > 0 ? hudWorld.scores : players;

  const hudControls = (
    <div
      className={`flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/75 px-2.5 py-1.5 backdrop-blur-md sm:rounded-2xl sm:px-4 sm:py-2 ${
        isEdgeToEdge ? 'pointer-events-auto shadow-lg shadow-slate-950/60' : ''
      }`}
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <div className="shrink-0 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-xs font-bold text-cyan-300 sm:px-3 sm:py-1 sm:text-sm">
          #{roomCode}
        </div>
        <div className="min-w-0">
          <div className="truncate text-xs font-bold text-white sm:text-sm">Arena Dash</div>
          {!isEdgeToEdge && (
            <div className="hidden truncate text-xs text-slate-400 sm:block">
              {carrierName ? (
                <span>
                  Orb Carrier: <strong className="text-rose-400">{carrierName}</strong>
                </span>
              ) : (
                'Grab the center Energy Orb!'
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Match Clock + Compact Edge Scoreboard Pills */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <div
          className={`shrink-0 rounded-lg border px-2.5 py-0.5 font-mono text-base font-bold tracking-wider sm:rounded-xl sm:px-3.5 sm:py-1 sm:text-xl ${
            gameState === RoomLifecycleState.PLAYING && timeSeconds <= 10
              ? 'animate-pulse border-rose-500/50 bg-rose-500/15 text-rose-300'
              : 'border-slate-700 bg-slate-950/80 text-white'
          }`}
        >
          {formattedClock}
        </div>

        {/* Inline compact scoreboard pills when floating over edge-to-edge arena */}
        {isEdgeToEdge && (
          <div
            data-testid="mobile-scoreboard"
            className="hidden items-center gap-1.5 overflow-x-auto sm:flex"
          >
            {scoreboardRows.map((p) => {
              const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
              const isCarrier = p.id === hudWorld.orbHolderId;
              return (
                <div
                  key={p.id}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                    isCarrier
                      ? 'border-rose-500/50 bg-rose-500/15 text-white'
                      : 'border-slate-800 bg-slate-950/80 text-slate-200'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                  <span className="max-w-[70px] truncate font-medium">{p.name}</span>
                  {isCarrier && <Crown className="h-2.5 w-2.5 text-amber-400" />}
                  <span className="font-mono font-bold text-cyan-300">{p.score}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Dash Meter (Desktop non-floating HUD) */}
        {!isEdgeToEdge && (
          <div className="hidden w-36 flex-col gap-1 md:flex">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
              <span className="flex items-center gap-1">
                <Zap className="h-3 w-3 text-cyan-400" />
                DASH
              </span>
              <span className="font-mono text-cyan-300">
                {hudWorld.dashCooldown <= 0.05 ? 'READY' : `${hudWorld.dashCooldown.toFixed(1)}s`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-75"
                style={{ width: `${dashReadyPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          data-testid="touch-controls-toggle"
          onClick={(e) => { e.currentTarget.blur(); setTouchEnabled((prev) => !prev); }}
          aria-pressed={touchEnabled}
          aria-label="Toggle Touch Controls"
          title={touchEnabled ? 'Hide Touch Controls' : 'Show Touch Controls'}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 ${
            touchEnabled
              ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
              : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-slate-600'
          }`}
        >
          <Gamepad2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Touch</span>
        </button>

        {fullscreen.isSupported && (
          <button
            type="button"
            data-testid="fullscreen-toggle"
            onClick={(e) => { e.currentTarget.blur(); fullscreen.toggleFullscreen(true); }}
            aria-pressed={fullscreen.isFullscreen}
            aria-label={fullscreen.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            title={fullscreen.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 ${
              fullscreen.isFullscreen
                ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-slate-600'
            }`}
          >
            {fullscreen.isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">
              {fullscreen.isFullscreen ? 'Exit' : 'Full'}
            </span>
          </button>
        )}

        <PingBadge connectionState={connectionState} pingMs={pingMs} />

        <button
          type="button"
          onClick={() => {
            fullscreen.exitFullscreen();
            onLeaveRoom();
          }}
          aria-label="Leave Room"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1 text-xs font-semibold text-slate-200 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200 sm:px-3 sm:py-1.5"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    </div>
  );

  const arenaStage = (
    <div
      ref={arenaStageRef}
      className={
        isEdgeToEdge
          ? 'relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#090d16]'
          : 'relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl shadow-cyan-950/20'
      }
    >
      <canvas ref={canvasRef} className="block bg-[#060a18]" />

      {/* Virtual Joystick & Multi-Touch Action Overlay strictly inside canvas container */}
      <TouchControls
        enabled={showTouchOverlay}
        onDirectionChange={handleTouchDirection}
        onDashTrigger={handleTouchDash}
        dashCooldown={hudWorld.dashCooldown}
        dashCooldownMax={DASH_COOLDOWN_SEC}
      />

      {/* COUNTDOWN OVERLAY */}
      {gameState === RoomLifecycleState.COUNTDOWN && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/55 backdrop-blur-[2px]">
          <div className="text-xs font-semibold uppercase tracking-[0.28em] text-cyan-300">
            Match Starting
          </div>
          <div className="mt-2 font-mono text-7xl font-black text-white drop-shadow-[0_0_25px_rgba(0,245,212,0.75)] sm:text-8xl">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
          <p className="mt-3 px-4 text-center text-xs text-slate-300 sm:text-sm">
            {touchEnabled
              ? 'Left thumb to steer · Right button to dash'
              : 'WASD / Arrows to move · Space / Shift to dash'}
          </p>
        </div>
      )}

      {/* GAME OVER PODIUM OVERLAY */}
      {gameState === RoomLifecycleState.GAME_OVER && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md">
          <div className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-900/95 p-5 shadow-2xl sm:p-6">
            <div className="flex items-center justify-center gap-2 text-amber-300">
              <Trophy className="h-6 w-6 sm:h-7 sm:w-7" />
              <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                Match Complete
              </h2>
            </div>
            <p className="mt-1 text-center text-xs text-slate-400">
              Final Standings — Room #{roomCode}
            </p>

            <div className="mt-4 space-y-2 sm:mt-5 sm:space-y-2.5">
              {sortedPodium.map((p, idx) => {
                const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
                const rankBadge = idx === 0 ? '1ST' : idx === 1 ? '2ND' : idx === 2 ? '3RD' : `${idx + 1}TH`;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2 ${
                      idx === 0
                        ? 'border-amber-400/50 bg-amber-400/10'
                        : 'border-slate-800 bg-slate-950/70'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-8 font-mono text-xs font-bold ${
                          idx === 0 ? 'text-amber-300' : 'text-slate-400'
                        }`}
                      >
                        {rankBadge}
                      </span>
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: color, boxShadow: `0 0 10px ${color}` }}
                      />
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {p.name}
                          {p.id === playerId && (
                            <span className="ml-1.5 text-xs text-cyan-400">(You)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{p.tags} tags</div>
                      </div>
                    </div>
                    <div className="font-mono text-base font-bold text-white">
                      {p.finalScore} <span className="text-xs font-normal text-slate-400">pts</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex flex-col gap-2 sm:mt-6 sm:gap-2.5">
              {isHost ? (
                <button
                  onClick={() => wsClient.returnToLobby()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110"
                >
                  <RotateCcw className="h-4 w-4" />
                  Play Again (Return to Lobby)
                </button>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-center text-xs text-slate-400">
                  Waiting for host to start another round...
                </div>
              )}
              <button
                onClick={() => {
                  fullscreen.exitFullscreen();
                  onLeaveRoom();
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
              >
                Exit to Hub
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isEdgeToEdge) {
    return (
      <div
        ref={arenaWrapperRef}
        onPointerDownCapture={handleFirstTouchFullscreen}
        className="arena-touch-lock fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-[#090d16]"
      >
        {/* Dedicated Slim Single-Row Top HUD Strip (never covers arena canvas) */}
        <header
          className="flex h-10 max-h-[40px] shrink-0 items-center justify-between gap-1.5 overflow-hidden border-b border-slate-800/80 bg-slate-950/95 whitespace-nowrap"
          style={{
            padding:
              '4px max(10px, env(safe-area-inset-right)) 4px max(10px, env(safe-area-inset-left))',
          }}
        >
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
              #{roomCode}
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

          {/* Compact Top Player Scores */}
          <div
            data-testid="mobile-scoreboard"
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          >
            {scoreboardRows.map((p) => {
              const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
              const isCarrier = p.id === hudWorld.orbHolderId;
              return (
                <div
                  key={p.id}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] ${
                    isCarrier
                      ? 'border-rose-500/50 bg-rose-500/20 text-white'
                      : 'border-slate-800 bg-slate-900/90 text-slate-200'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                  <span className="max-w-[52px] truncate font-medium">{p.name}</span>
                  {isCarrier && <Crown className="h-2.5 w-2.5 text-amber-400" />}
                  <span className="font-mono font-bold text-cyan-300">{p.score}</span>
                </div>
              );
            })}
          </div>

          {/* Live Ping + Icon-Only Controls */}
          <div className="flex shrink-0 items-center gap-1">
            <PingBadge connectionState={connectionState} pingMs={pingMs} compact />

            <button
              type="button"
              data-testid="touch-controls-toggle"
              onClick={(e) => { e.currentTarget.blur(); setTouchEnabled((prev) => !prev); }}
              aria-pressed={touchEnabled}
              aria-label="Toggle Touch Controls"
              title={touchEnabled ? 'Hide Touch Controls' : 'Show Touch Controls'}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
                touchEnabled
                  ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-800/80 text-slate-300'
              }`}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
            </button>

            {fullscreen.isSupported && (
              <button
                type="button"
                data-testid="fullscreen-toggle"
                onClick={(e) => { e.currentTarget.blur(); fullscreen.toggleFullscreen(true); }}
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

        {/* Full-Height Remaining Canvas Container */}
        {arenaStage}
      </div>
    );
  }

  return (
    <div
      ref={arenaWrapperRef}
      onPointerDownCapture={handleFirstTouchFullscreen}
      className="arena-touch-lock mx-auto flex h-dvh w-full max-w-7xl flex-col gap-3 overflow-hidden px-4 py-3"
    >
      {hudControls}

      {/* Main Arena + Desktop Live Scoreboard */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_260px]">
        {arenaStage}

        {/* Desktop Side Scoreboard & Netcode Panel */}
        <aside className="hidden flex-col gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 lg:flex">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Live Scoreboard
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              {players.length} Players
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {scoreboardRows.map((p, i) => {
              const color = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length].fill;
              const isCarrier = p.id === hudWorld.orbHolderId;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
                    isCarrier
                      ? 'border-rose-500/50 bg-rose-500/10'
                      : 'border-slate-800/90 bg-slate-950/70'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono text-xs text-slate-500">{i + 1}</span>
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
                    />
                    <span className="truncate text-sm font-semibold text-slate-100">
                      {p.name}
                    </span>
                    {isCarrier && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                  </div>
                  <span className="font-mono text-sm font-bold text-white">{p.score}</span>
                </div>
              );
            })}
          </div>

          <div className="mt-auto space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/70 p-3 text-xs text-slate-400">
            <div className="font-semibold text-slate-200">How to Win</div>
            <p>
              Grab the golden <span className="text-amber-300">Energy Orb</span> to earn{' '}
              <strong className="text-slate-200">+12 pts/sec</strong>.
            </p>
            <p>
              Bump or <strong className="text-cyan-300">Dash</strong> into the glowing{' '}
              <span className="text-rose-400">IT</span> carrier to steal the orb for{' '}
              <strong className="text-slate-200">+25 pts</strong>!
            </p>
            <div className="border-t border-slate-800 pt-2 font-mono text-[10px] text-slate-500">
              30Hz Auth · {SNAPSHOT_HZ}Hz Binary Snap · CSP + 80ms Interp
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function drawArena(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  world: InterpolatedWorldState | null,
  playerMeta: RoomPlayerInfo[],
  particles: Particle[],
  rings: ShockRing[],
  shakePower: number,
  now: number
): void {
  if (canvas.width <= 0 || canvas.height <= 0) return;

  ctx.save();
  ctx.scale(canvas.width / ARENA_WIDTH, canvas.height / ARENA_HEIGHT);

  // Apply decaying screen shake
  if (shakePower > 0.2) {
    const sx = (Math.random() - 0.5) * shakePower * 2;
    const sy = (Math.random() - 0.5) * shakePower * 2;
    ctx.translate(sx, sy);
  }

  // Background
  ctx.fillStyle = '#060a18';
  ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

  // Subtle tactical cyber-grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.07)';
  ctx.lineWidth = 1;
  const gridStep = 60;
  ctx.beginPath();
  for (let x = gridStep; x < ARENA_WIDTH; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, ARENA_HEIGHT);
  }
  for (let y = gridStep; y < ARENA_HEIGHT; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(ARENA_WIDTH, y);
  }
  ctx.stroke();

  // Center Orb Pedestal Zone
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.16)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.arc(ARENA_WIDTH / 2, ARENA_HEIGHT / 2, 64, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Arena Border Glow
  ctx.strokeStyle = 'rgba(0, 245, 212, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, ARENA_WIDTH - 4, ARENA_HEIGHT - 4);

  // Obstacles (Neon Bumpers & Walls)
  for (const obs of ARENA_OBSTACLES) {
    if (obs.shape === 'circle' && obs.r !== undefined) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.r, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = obs.isBumper ? '#f72585' : '#38bdf8';
      ctx.shadowColor = obs.isBumper ? '#f72585' : '#38bdf8';
      ctx.shadowBlur = 16;
      ctx.stroke();

      // Inner bumper ring
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.r * 0.55, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(247, 37, 133, 0.45)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else if (obs.shape === 'rect' && obs.w !== undefined && obs.h !== undefined) {
      ctx.save();
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 8);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // Shockwave rings
  for (const r of rings) {
    const t = 1 - r.life / r.maxLife;
    const currR = r.radius + (r.maxRadius - r.radius) * t;
    ctx.save();
    ctx.globalAlpha = Math.max(0, r.life / r.maxLife) * 0.85;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(r.x, r.y, currR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Unheld Energy Orb on floor
  if (
    world &&
    world.orbHolderId === 0 &&
    Number.isFinite(world.orbX) &&
    Number.isFinite(world.orbY)
  ) {
    const pulse = 1 + Math.sin(now * 0.008) * 0.14;
    ctx.save();
    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(world.orbX, world.orbY, ORB_RADIUS * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(world.orbX, world.orbY, ORB_RADIUS * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Players
  if (world) {
    for (const p of world.players) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const meta = playerMeta.find((m) => m.id === p.id);
      const palette = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
      const isCarrier = (p.flags & PlayerSnapshotFlag.ORB_CARRIER) !== 0;
      const isDashing = (p.flags & PlayerSnapshotFlag.DASHING) !== 0;
      const hasShield = (p.flags & PlayerSnapshotFlag.TAG_SHIELD) !== 0;

      // Glowing red "IT" ring on orb carrier
      if (isCarrier) {
        const carrierPulse = 1 + Math.sin(now * 0.012) * 0.1;
        ctx.save();
        ctx.strokeStyle = '#ff3b5c';
        ctx.shadowColor = '#ff3b5c';
        ctx.shadowBlur = 22;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (PLAYER_RADIUS + 11) * carrierPulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Brief tag shield ring
      if (hasShield) {
        ctx.save();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, PLAYER_RADIUS + 16, now * 0.004, now * 0.004 + Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Dash motion trail
      if (isDashing) {
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = palette.fill;
        ctx.beginPath();
        ctx.arc(p.x - p.vx * 0.025, p.y - p.vy * 0.025, PLAYER_RADIUS * 0.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Bumper disc body
      ctx.save();
      ctx.shadowColor = palette.fill;
      ctx.shadowBlur = isDashing ? 24 : 14;
      ctx.fillStyle = palette.fill;
      ctx.beginPath();
      ctx.arc(p.x, p.y, PLAYER_RADIUS, 0, Math.PI * 2);
      ctx.fill();

      // Inner dark core for crisp bumper look
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#0b1224';
      ctx.beginPath();
      ctx.arc(p.x, p.y, PLAYER_RADIUS * 0.56, 0, Math.PI * 2);
      ctx.fill();

      // Carrier golden orb center
      if (isCarrier) {
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // Local player ring & dash cooldown arc
      if (p.isLocal) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, PLAYER_RADIUS + 4, 0, Math.PI * 2);
        ctx.stroke();

        if (p.dashCooldown > 0) {
          const pct = Math.max(0, 1 - p.dashCooldown / DASH_COOLDOWN_SEC);
          ctx.strokeStyle = '#00f5d4';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(
            p.x,
            p.y,
            PLAYER_RADIUS + 8,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * pct
          );
          ctx.stroke();
        }
      }
      ctx.restore();

      // Nameplate
      ctx.save();
      ctx.font = '600 12px "Space Grotesk", sans-serif';
      ctx.textAlign = 'center';
      const label = meta?.name ?? `P${p.id}`;
      const textWidth = ctx.measureText(label).width;
      const boxW = textWidth + 14;
      const boxY = p.y - PLAYER_RADIUS - 26;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
      ctx.beginPath();
      ctx.roundRect(p.x - boxW / 2, boxY, boxW, 18, 6);
      ctx.fill();
      ctx.fillStyle = p.isLocal ? '#00f5d4' : '#f1f5f9';
      ctx.fillText(label, p.x, boxY + 13);
      ctx.restore();
    }
  }

  // Particles
  for (const pt of particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}
