import { useEffect, useRef } from 'react';
import { PLAYER_PALETTE } from '@shared/games';
import { PathfinderSub, type PathfinderSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { ArenaTouchControls, type TouchVectorState } from '../components/ArenaTouchControls';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { Pathfinder3D } from '../three/scenes/Pathfinder3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

interface MazeData {
  cols: number;
  rows: number;
  walls: number[];
  start: [number, number];
  exit: [number, number];
}

const CELL_SIZE = 48;
const FLASHLIGHT_R = CELL_SIZE * 3.1;

export function PathfinderView({ playerId, players, gameState }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });

  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const keysRef = useRef<Set<string>>(new Set());
  const touchRef = useRef<TouchVectorState>({ ix: 0, iy: 0, actionPressed: false });
  const seqRef = useRef(0);

  const mazeRef = useRef<MazeData | null>(null);
  const netPlayersRef = useRef<Map<number, { x: number; y: number; finished: boolean }>>(new Map());

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<PathfinderSyncPayload>(payload);
      if (!sync || !Array.isArray(sync.players)) return;
      const next = new Map<number, { x: number; y: number; finished: boolean }>();
      for (const [id, qx, qy, , finished] of sync.players) {
        next.set(id, { x: qx / 10, y: qy / 10, finished: finished === 1 });
      }
      netPlayersRef.current = next;
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => applySync(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === PathfinderSub.S_MAZE) {
          const m = unpackMsg<MazeData>(msg.payload);
          if (m && Array.isArray(m.walls)) {
            mazeRef.current = m;
          }
        }
      },
    });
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
    let lastTime = performance.now();
    let accum = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (gameStateRef.current === RoomLifecycleState.PLAYING) {
        accum += dt;
        if (accum >= 0.04) {
          accum = 0;
          const keys = keysRef.current;
          let ix = touchRef.current.ix;
          let iy = touchRef.current.iy;
          if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
          if (keys.has('d') || keys.has('arrowright')) ix += 1;
          if (keys.has('w') || keys.has('arrowup')) iy -= 1;
          if (keys.has('s') || keys.has('arrowdown')) iy += 1;
          const mag = Math.hypot(ix, iy);
          if (mag > 1) {
            ix /= mag;
            iy /= mag;
          }
          const sprint =
            keys.has('shift') || keys.has(' ') || touchRef.current.actionPressed ? 1 : 0;
          wsClient.sendGamePayload(
            PathfinderSub.C_INPUT,
            packMsg([++seqRef.current, Math.round(ix * 100), Math.round(iy * 100), sprint])
          );
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const maze = mazeRef.current;
      if (canvas && ctx) {
        const { w, h } = sizeRef.current;
        ctx.fillStyle = '#03060c';
        ctx.fillRect(0, 0, w, h);

        if (maze) {
          const mazeW = maze.cols * CELL_SIZE;
          const mazeH = maze.rows * CELL_SIZE;
          const scale = Math.min(w / (mazeW * 1.05), h / (mazeH * 1.05));
          const offX = (w - mazeW * scale) / 2;
          const offY = (h - mazeH * scale) / 2;

          const me = netPlayersRef.current.get(playerId) ?? {
            x: CELL_SIZE / 2,
            y: CELL_SIZE / 2,
            finished: false,
          };

          ctx.save();
          ctx.translate(offX, offY);
          ctx.scale(scale, scale);

          // Clip strictly to the local player's tight Fog-of-War flashlight radius
          ctx.save();
          ctx.beginPath();
          ctx.arc(me.x, me.y, FLASHLIGHT_R, 0, Math.PI * 2);
          ctx.clip();

          // Illuminated floor
          const glow = ctx.createRadialGradient(me.x, me.y, 10, me.x, me.y, FLASHLIGHT_R);
          glow.addColorStop(0, '#13243f');
          glow.addColorStop(0.75, '#0b1526');
          glow.addColorStop(1, '#03060c');
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, mazeW, mazeH);

          // Exit Beacon inside illuminated region
          const ex = (maze.exit[0] + 0.5) * CELL_SIZE;
          const ey = (maze.exit[1] + 0.5) * CELL_SIZE;
          ctx.beginPath();
          ctx.arc(ex, ey, 14 + Math.sin(now * 0.008) * 3, 0, Math.PI * 2);
          ctx.fillStyle = '#10b981';
          ctx.fill();

          // Maze walls
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 3.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let r = 0; r < maze.rows; r++) {
            for (let c = 0; c < maze.cols; c++) {
              const bits = maze.walls[r * maze.cols + c];
              const x0 = c * CELL_SIZE;
              const y0 = r * CELL_SIZE;
              const x1 = x0 + CELL_SIZE;
              const y1 = y0 + CELL_SIZE;
              if (bits & 1) {
                ctx.moveTo(x0, y0);
                ctx.lineTo(x1, y0);
              }
              if (bits & 2) {
                ctx.moveTo(x1, y0);
                ctx.lineTo(x1, y1);
              }
              if (bits & 4) {
                ctx.moveTo(x0, y1);
                ctx.lineTo(x1, y1);
              }
              if (bits & 8) {
                ctx.moveTo(x0, y0);
                ctx.lineTo(x0, y1);
              }
            }
          }
          ctx.stroke();

          // Players visible inside flashlight
          for (const meta of playersMetaRef.current) {
            const p = netPlayersRef.current.get(meta.id);
            if (!p) continue;
            const pal = PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length];
            ctx.beginPath();
            ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
            ctx.fillStyle = pal.fill;
            ctx.fill();
            ctx.lineWidth = meta.id === playerId ? 2.5 : 1.5;
            ctx.strokeStyle = meta.id === playerId ? '#ffffff' : '#020617';
            ctx.stroke();
          }

          ctx.restore();

          // Outer maze perimeter silhouette & subtle direction dot toward exit
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.25)';
          ctx.lineWidth = 2;
          ctx.strokeRect(0, 0, mazeW, mazeH);

          // Tiny compass pip on edge of flashlight showing direction of Exit Beacon
          const dx = ex - me.x;
          const dy = ey - me.y;
          const distToExit = Math.hypot(dx, dy);
          if (distToExit > FLASHLIGHT_R * 0.85) {
            const ang = Math.atan2(dy, dx);
            const cx = me.x + Math.cos(ang) * (FLASHLIGHT_R - 8);
            const cy = me.y + Math.sin(ang) * (FLASHLIGHT_R - 8);
            ctx.beginPath();
            ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = '#34d399';
            ctx.fill();
          }

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playerId]);

  return (
    <PerspectiveStage
      className="relative h-full w-full overflow-hidden bg-[#03060c]"
      render2D={() => (
        <div ref={containerRef} className="h-full w-full">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
      )}
      render3D={() => (
        <Pathfinder3D
          playerId={playerId}
          players={players}
          cellSize={CELL_SIZE}
          mazeRef={mazeRef}
          netPlayersRef={netPlayersRef}
        />
      )}
      overlay={
        <ArenaTouchControls
          actionLabel="SPRINT"
          onChange={(s) => {
            touchRef.current = s;
          }}
        />
      }
    />
  );
}
