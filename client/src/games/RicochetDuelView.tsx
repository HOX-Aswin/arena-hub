import { useEffect, useRef, useState } from 'react';
import { PLAYER_PALETTE } from '@shared/games';
import { RicochetDuelSub, type RicochetSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { ArenaTouchControls, type TouchVectorState } from '../components/ArenaTouchControls';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { RicochetDuel3D } from '../three/scenes/RicochetDuel3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const ARENA_W = 900;
const ARENA_H = 600;
const WALLS = [
  { x: 185, y: 135, w: 85, h: 115 },
  { x: 630, y: 135, w: 85, h: 115 },
  { x: 185, y: 350, w: 85, h: 115 },
  { x: 630, y: 350, w: 85, h: 115 },
  { x: 415, y: 245, w: 70, h: 110 },
];

export function RicochetDuelView({ playerId, players, gameState }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [reloadRatio, setReloadRatio] = useState(0);

  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const keysRef = useRef<Set<string>>(new Set());
  const touchRef = useRef<TouchVectorState>({ ix: 0, iy: 0, actionPressed: false });
  const fireQueuedRef = useRef(false);
  const aimAngleRef = useRef(0);
  const seqRef = useRef(0);

  const netRef = useRef<RicochetSyncPayload>({
    tick: 0,
    round: 1,
    totalRounds: 3,
    players: [],
    bullets: [],
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<RicochetSyncPayload>(payload);
      if (!sync || !Array.isArray(sync.players)) return;
      netRef.current = sync;
      const me = sync.players.find((p) => p[0] === playerId);
      if (me) {
        setReloadRatio(Math.min(1, Math.max(0, me[6] / 20)));
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);
    return wsClient.subscribe({ onStateSync: (m) => applySync(m.payload) });
  }, [playerId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      keysRef.current.add(k);
      if (k === ' ') fireQueuedRef.current = true;
    };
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

  const handleMouseMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== 'mouse') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / ARENA_W, rect.height / ARENA_H);
    const offX = (rect.width - ARENA_W * scale) / 2;
    const offY = (rect.height - ARENA_H * scale) / 2;
    const wx = (e.clientX - rect.left - offX) / scale;
    const wy = (e.clientY - rect.top - offY) / scale;
    const me = netRef.current.players.find((p) => p[0] === playerId);
    if (me) {
      aimAngleRef.current = Math.atan2(wy - me[2] / 10, wx - me[1] / 10);
    }
  };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accum = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (gameStateRef.current === RoomLifecycleState.PLAYING) {
        accum += dt;
        if (accum >= 0.033) {
          accum = 0;
          const keys = keysRef.current;
          let ix = touchRef.current.ix;
          let iy = touchRef.current.iy;
          if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
          if (keys.has('d') || keys.has('arrowright')) ix += 1;
          if (keys.has('w') || keys.has('arrowup')) iy -= 1;
          if (keys.has('s') || keys.has('arrowdown')) iy += 1;
          const mag = Math.hypot(ix, iy);
          if (mag > 0.15) {
            if (mag > 1) {
              ix /= mag;
              iy /= mag;
            }
            if (touchRef.current.ix !== 0 || touchRef.current.iy !== 0) {
              aimAngleRef.current = Math.atan2(iy, ix);
            }
          }
          const fire = fireQueuedRef.current || touchRef.current.actionPressed ? 1 : 0;
          fireQueuedRef.current = false;
          wsClient.sendGamePayload(
            RicochetDuelSub.C_INPUT,
            packMsg([
              ++seqRef.current,
              Math.round(ix * 100),
              Math.round(iy * 100),
              Math.round(aimAngleRef.current * 1000),
              fire,
              Date.now(),
            ])
          );
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const { w, h } = sizeRef.current;
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        const scale = Math.min(w / ARENA_W, h / ARENA_H);
        const offX = (w - ARENA_W * scale) / 2;
        const offY = (h - ARENA_H * scale) / 2;

        ctx.save();
        ctx.translate(offX, offY);
        ctx.scale(scale, scale);

        ctx.fillStyle = '#0d1527';
        ctx.fillRect(0, 0, ARENA_W, ARENA_H);
        ctx.strokeStyle = '#f472b6';
        ctx.lineWidth = 4;
        ctx.strokeRect(0, 0, ARENA_W, ARENA_H);

        // Obstacles
        for (const wall of WALLS) {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(wall.x, wall.y, wall.w, wall.h);
        }

        // Bullets
        for (const [ownerId, qx, qy] of netRef.current.bullets) {
          const meta = playersMetaRef.current.find((p) => p.id === ownerId);
          const pal = meta ? PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length] : PLAYER_PALETTE[0];
          ctx.beginPath();
          ctx.arc(qx / 10, qy / 10, 7, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = pal.fill;
          ctx.stroke();
        }

        // Players
        for (const [id, qx, qy, qAngle, , alive, reloadTenths] of netRef.current.players) {
          if (!alive) continue;
          const meta = playersMetaRef.current.find((p) => p.id === id);
          const pal = meta ? PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length] : PLAYER_PALETTE[0];
          const px = qx / 10;
          const py = qy / 10;
          const ang = id === playerId ? aimAngleRef.current : qAngle / 1000;

          // Barrel / laser sight
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(ang) * 28, py + Math.sin(ang) * 28);
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(px, py, 17, 0, Math.PI * 2);
          ctx.fillStyle = pal.fill;
          ctx.fill();
          ctx.lineWidth = id === playerId ? 3 : 2;
          ctx.strokeStyle = id === playerId ? '#ffffff' : '#020617';
          ctx.stroke();

          if (reloadTenths > 0) {
            ctx.beginPath();
            ctx.arc(px, py, 23, -Math.PI / 2, -Math.PI / 2 + (1 - reloadTenths / 20) * Math.PI * 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2.5;
            ctx.stroke();
          }

          if (meta) {
            ctx.font = 'bold 12px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#e2e8f0';
            ctx.fillText(meta.name, px, py - 24);
          }
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playerId]);

  const handleWorldAim = (wx: number, wy: number, fire: boolean) => {
    const me = netRef.current.players.find((p) => p[0] === playerId);
    if (me) {
      aimAngleRef.current = Math.atan2(wy - me[2] / 10, wx - me[1] / 10);
    }
    if (fire) fireQueuedRef.current = true;
  };

  return (
    <PerspectiveStage
      className="relative h-full w-full overflow-hidden bg-[#060a14]"
      render2D={() => (
        <div ref={containerRef} className="h-full w-full">
          <canvas
            ref={canvasRef}
            onPointerMove={handleMouseMove}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse') {
                handleMouseMove(e);
                fireQueuedRef.current = true;
              }
            }}
            className="block h-full w-full"
          />
        </div>
      )}
      render3D={() => (
        <RicochetDuel3D
          playerId={playerId}
          players={players}
          arenaW={ARENA_W}
          arenaH={ARENA_H}
          walls={WALLS}
          netRef={netRef}
          aimAngleRef={aimAngleRef}
          onMouseAim={handleWorldAim}
        />
      )}
      overlay={
        <ArenaTouchControls
          actionLabel="FIRE"
          actionCooldownRatio={reloadRatio}
          onChange={(s) => {
            if (s.actionPressed && !touchRef.current.actionPressed) fireQueuedRef.current = true;
            touchRef.current = s;
          }}
        />
      }
    />
  );
}
