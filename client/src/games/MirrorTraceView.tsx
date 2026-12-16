import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import { MirrorTraceSub, type MirrorTraceSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { MirrorTrace3D } from '../three/scenes/MirrorTrace3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const TRACK_W = 1000;

function sampleTrackCenter(y: number): number {
  const c =
    500 +
    195 * Math.sin(y * 0.0041) +
    95 * Math.sin(y * 0.0105 + 1.2) +
    45 * Math.cos(y * 0.0022);
  return Math.max(170, Math.min(TRACK_W - 170, c));
}

export function MirrorTraceView({ playerId, players, gameState }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [bannerState, setBannerState] = useState<{
    warning: boolean;
    inverted: boolean;
    mirrored: boolean;
    label: string;
  }>({ warning: false, inverted: false, mirrored: false, label: '' });

  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const keysRef = useRef<Set<string>>(new Set());
  const touchSideRef = useRef<-1 | 0 | 1>(0);
  const lastSentSteerRef = useRef<number>(99);

  const netRef = useRef<MirrorTraceSyncPayload>({
    scrollY: 0,
    halfWidth: 135,
    controlsInverted: false,
    trackMirrored: false,
    glitchWarning: false,
    glitchLabel: '',
    players: [],
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<MirrorTraceSyncPayload>(payload);
      if (!sync || !Array.isArray(sync.players)) return;
      netRef.current = sync;
      setBannerState({
        warning: sync.glitchWarning,
        inverted: sync.controlsInverted,
        mirrored: sync.trackMirrored,
        label: sync.glitchLabel,
      });
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);
    return wsClient.subscribe({ onStateSync: (m) => applySync(m.payload) });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keysRef.current.add(e.key.toLowerCase());
    const onKeyUp = (e: KeyboardEvent) => keysRef.current.delete(e.key.toLowerCase());
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (sizeRef.current.w !== w || sizeRef.current.h !== h) {
        canvas.width = w;
        canvas.height = h;
        sizeRef.current = { w, h };
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [effectivePerspective]);

  useEffect(() => {
    let rafId = 0;

    const tick = () => {
      if (gameStateRef.current === RoomLifecycleState.PLAYING) {
        const keys = keysRef.current;
        let steer = touchSideRef.current;
        if (keys.has('a') || keys.has('arrowleft')) steer = -1;
        else if (keys.has('d') || keys.has('arrowright')) steer = 1;
        if (steer !== lastSentSteerRef.current) {
          lastSentSteerRef.current = steer;
          wsClient.sendGamePayload(MirrorTraceSub.C_STEER, packMsg([steer]));
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const { w, h } = sizeRef.current;
        const { scrollY, halfWidth, trackMirrored, players: netPlayers } = netRef.current;

        ctx.fillStyle = '#060913';
        ctx.fillRect(0, 0, w, h);

        const scaleX = w / TRACK_W;
        const playerScreenY = h * 0.78;

        ctx.save();
        if (trackMirrored) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }

        // Draw scrolling corridor walls
        const stepPx = 12;
        const leftPts: [number, number][] = [];
        const rightPts: [number, number][] = [];

        for (let sy = h + stepPx; sy >= -stepPx; sy -= stepPx) {
          const wy = scrollY + (playerScreenY - sy);
          const center = sampleTrackCenter(wy);
          leftPts.push([(center - halfWidth) * scaleX, sy]);
          rightPts.push([(center + halfWidth) * scaleX, sy]);
        }

        // Safe corridor fill
        ctx.beginPath();
        leftPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        for (let i = rightPts.length - 1; i >= 0; i--) {
          ctx.lineTo(rightPts[i][0], rightPts[i][1]);
        }
        ctx.closePath();
        ctx.fillStyle = '#0f172a';
        ctx.fill();

        // Neon rails
        ctx.lineWidth = 4;
        ctx.strokeStyle = trackMirrored ? '#f472b6' : '#facc15';
        ctx.beginPath();
        leftPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.stroke();
        ctx.beginPath();
        rightPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.stroke();

        // Players
        for (const [id, qx, alive] of netPlayers) {
          if (!alive) continue;
          const meta = playersMetaRef.current.find((p) => p.id === id);
          const pal = meta ? PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length] : PLAYER_PALETTE[0];
          const px = (qx / 10) * scaleX;
          ctx.beginPath();
          ctx.arc(px, playerScreenY, 13, 0, Math.PI * 2);
          ctx.fillStyle = pal.fill;
          ctx.fill();
          ctx.lineWidth = id === playerId ? 3 : 2;
          ctx.strokeStyle = id === playerId ? '#ffffff' : '#020617';
          ctx.stroke();
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playerId]);

  const handleTouchSide = (side: -1 | 1, e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    touchSideRef.current = side;
  };

  return (
    <PerspectiveStage
      className="relative h-full w-full overflow-hidden bg-[#060913]"
      render2D={() => (
        <div ref={containerRef} className="h-full w-full">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
      )}
      render3D={() => (
        <MirrorTrace3D
          playerId={playerId}
          players={players}
          netRef={netRef}
          sampleTrackCenter={sampleTrackCenter}
        />
      )}
      overlay={
        <>
          {(bannerState.warning || bannerState.inverted || bannerState.mirrored) && (
            <div
              className={`pointer-events-none absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black uppercase tracking-wider shadow-lg ${
                bannerState.warning
                  ? 'animate-pulse border-rose-400 bg-rose-500/25 text-rose-200'
                  : 'border-amber-400 bg-amber-500/20 text-amber-200'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{bannerState.label || 'GLITCH ACTIVE'}</span>
            </div>
          )}

          <div className="absolute inset-0 z-10 flex">
            <div
              onPointerDown={(e) => handleTouchSide(-1, e)}
              onPointerUp={() => {
                if (touchSideRef.current === -1) touchSideRef.current = 0;
              }}
              onPointerCancel={() => {
                if (touchSideRef.current === -1) touchSideRef.current = 0;
              }}
              className="flex h-full w-1/2 items-end justify-start p-3"
              style={{ touchAction: 'none' }}
            >
              <span className="pointer-events-none rounded-lg border border-white/10 bg-slate-900/35 px-2.5 py-1 text-[10px] font-bold uppercase text-white/45">
                &larr; Left
              </span>
            </div>
            <div
              onPointerDown={(e) => handleTouchSide(1, e)}
              onPointerUp={() => {
                if (touchSideRef.current === 1) touchSideRef.current = 0;
              }}
              onPointerCancel={() => {
                if (touchSideRef.current === 1) touchSideRef.current = 0;
              }}
              className="flex h-full w-1/2 items-end justify-end p-3"
              style={{ touchAction: 'none' }}
            >
              <span className="pointer-events-none rounded-lg border border-white/10 bg-slate-900/35 px-2.5 py-1 text-[10px] font-bold uppercase text-white/45">
                Right &rarr;
              </span>
            </div>
          </div>
        </>
      }
    />
  );
}
