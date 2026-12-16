import { useEffect, useRef, useState } from 'react';
import { PLAYER_PALETTE } from '@shared/games';
import { TileCollapseSub, type TileCollapseSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { ArenaTouchControls, type TouchVectorState } from '../components/ArenaTouchControls';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { TileCollapse3D } from '../three/scenes/TileCollapse3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const HEX_RADIUS_BOARD = 5;
const HEX_SIZE = 38;
const SQRT3 = Math.sqrt(3);

interface HexGeom {
  x: number;
  y: number;
}

const BOARD_GEOM: HexGeom[] = [];
for (let r = -HEX_RADIUS_BOARD; r <= HEX_RADIUS_BOARD; r++) {
  const q1 = Math.max(-HEX_RADIUS_BOARD, -r - HEX_RADIUS_BOARD);
  const q2 = Math.min(HEX_RADIUS_BOARD, -r + HEX_RADIUS_BOARD);
  for (let q = q1; q <= q2; q++) {
    BOARD_GEOM.push({
      x: HEX_SIZE * SQRT3 * (q + r / 2),
      y: HEX_SIZE * 1.5 * r,
    });
  }
}

export function TileCollapseView({ playerId, players, gameState }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [dashRatio, setDashRatio] = useState(0);

  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const keysRef = useRef<Set<string>>(new Set());
  const touchRef = useRef<TouchVectorState>({ ix: 0, iy: 0, actionPressed: false });
  const dashQueuedRef = useRef(false);
  const seqRef = useRef(0);

  const tileStatesRef = useRef<number[]>(new Array(BOARD_GEOM.length).fill(0));
  const netPlayersRef = useRef<Map<number, { x: number; y: number; alive: boolean; dashing: boolean }>>(new Map());

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<TileCollapseSyncPayload>(payload);
      if (!sync || !Array.isArray(sync.players)) return;
      if (Array.isArray(sync.tiles) && sync.tiles.length === BOARD_GEOM.length) {
        tileStatesRef.current = sync.tiles;
      }
      const nextMap = new Map<number, { x: number; y: number; alive: boolean; dashing: boolean }>();
      for (const [id, qx, qy, , flags, dashCdTenths] of sync.players) {
        nextMap.set(id, {
          x: qx / 10,
          y: qy / 10,
          alive: (flags & 1) !== 0,
          dashing: (flags & 2) !== 0,
        });
        if (id === playerId) {
          setDashRatio(Math.min(1, Math.max(0, dashCdTenths / 20)));
        }
      }
      netPlayersRef.current = nextMap;
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);
    return wsClient.subscribe({ onStateSync: (m) => applySync(m.payload) });
  }, [playerId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      keysRef.current.add(k);
      if (k === ' ' || k === 'shift') dashQueuedRef.current = true;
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

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accum = 0;

    const drawHex = (ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 180) * (60 * i - 30);
        const hx = cx + size * Math.cos(ang);
        const hy = cy + size * Math.sin(ang);
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
    };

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
          const dash = dashQueuedRef.current || touchRef.current.actionPressed ? 1 : 0;
          dashQueuedRef.current = false;
          wsClient.sendGamePayload(
            TileCollapseSub.C_INPUT,
            packMsg([++seqRef.current, Math.round(ix * 100), Math.round(iy * 100), dash])
          );
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const { w, h } = sizeRef.current;
        ctx.fillStyle = '#070b14';
        ctx.fillRect(0, 0, w, h);

        const boardPx = HEX_SIZE * SQRT3 * (HEX_RADIUS_BOARD * 2 + 1.6);
        const scale = Math.min(w, h) / boardPx;
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(scale, scale);

        const states = tileStatesRef.current;
        for (let i = 0; i < BOARD_GEOM.length; i++) {
          const st = states[i] ?? 0;
          if (st === 3) continue;
          const g = BOARD_GEOM[i];
          const jitter = st === 2 ? (Math.sin(now * 0.08 + i) * 2.5) : 0;
          const drawSize = st === 2 ? HEX_SIZE * 0.84 : HEX_SIZE * 0.94;
          drawHex(ctx, g.x + jitter, g.y, drawSize);
          ctx.fillStyle = st === 0 ? '#0f2744' : st === 1 ? '#78350f' : '#7f1d1d';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = st === 0 ? '#22d3ee' : st === 1 ? '#fbbf24' : '#f43f5e';
          ctx.stroke();
        }

        for (const meta of playersMetaRef.current) {
          const p = netPlayersRef.current.get(meta.id);
          if (!p || !p.alive) continue;
          const pal = PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length];
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.dashing ? 21 : 16, 0, Math.PI * 2);
          ctx.fillStyle = pal.fill;
          ctx.fill();
          ctx.lineWidth = meta.id === playerId ? 3 : 2;
          ctx.strokeStyle = meta.id === playerId ? '#ffffff' : '#020617';
          ctx.stroke();

          ctx.font = 'bold 12px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(meta.name, p.x, p.y - 22);
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playerId]);

  return (
    <PerspectiveStage
      className="relative h-full w-full overflow-hidden bg-[#070b14]"
      render2D={() => (
        <div ref={containerRef} className="h-full w-full">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
      )}
      render3D={() => (
        <TileCollapse3D
          playerId={playerId}
          players={players}
          boardGeom={BOARD_GEOM}
          tileStatesRef={tileStatesRef}
          netPlayersRef={netPlayersRef}
        />
      )}
      overlay={
        <ArenaTouchControls
          actionLabel="DASH"
          actionCooldownRatio={dashRatio}
          onChange={(s) => {
            if (s.actionPressed && !touchRef.current.actionPressed) dashQueuedRef.current = true;
            touchRef.current = s;
          }}
        />
      }
    />
  );
}
