import { useCallback, useEffect, useRef } from 'react';
import { PLAYER_PALETTE } from '@shared/games';
import { GravityWellsSub, type GravitySyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { ArenaTouchControls, type TouchVectorState } from '../components/ArenaTouchControls';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { useViewPerspective } from '../hooks/useViewPerspective';
import { GravityWells3D, type GravityRenderPlayer } from '../three/scenes/GravityWells3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

interface NetPlayerState {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  alive: boolean;
  overcharged: boolean;
}

interface SnapshotEntry {
  timeMs: number;
  players: Map<number, NetPlayerState>;
}

interface PendingInput {
  seq: number;
  ix: number;
  iy: number;
  dt: number;
}

interface BurstEffect {
  x: number;
  y: number;
  color: string;
  life: number;
  maxLife: number;
}

const ARENA_RADIUS = 440;
const PLAYER_RADIUS = 18;
const THRUST_ACCEL = 880;
const INTERP_DELAY_MS = 80;

export function GravityWellsView({ playerId, players, gameState }: GameComponentProps) {
  const { effectivePerspective } = useViewPerspective();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });

  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const keysRef = useRef<Set<string>>(new Set());
  const touchRef = useRef<TouchVectorState>({ ix: 0, iy: 0, actionPressed: false });
  const seqRef = useRef(0);
  const pendingInputsRef = useRef<PendingInput[]>([]);

  const wellsRef = useRef<[number, number, number][]>([]);
  const overchargedIdRef = useRef(0);
  const bombTimerRef = useRef(15);
  const persistentNetRef = useRef<Map<number, NetPlayerState>>(new Map());
  const snapshotsRef = useRef<SnapshotEntry[]>([]);
  const localPredRef = useRef<{ x: number; y: number; vx: number; vy: number; alive: boolean; init: boolean }>({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    alive: true,
    init: false,
  });
  const burstsRef = useRef<BurstEffect[]>([]);
  const burstSignalRef = useRef(0);

  const stepBody = useCallback((b: { x: number; y: number; vx: number; vy: number }, ix: number, iy: number, dt: number) => {
    let ax = ix * THRUST_ACCEL;
    let ay = iy * THRUST_ACCEL;
    for (const [wx, wy, wmass] of wellsRef.current) {
      const dx = wx - b.x;
      const dy = wy - b.y;
      const distSq = Math.max(2600, dx * dx + dy * dy);
      const dist = Math.sqrt(distSq);
      const pull = (wmass * 24000) / distSq;
      ax += (dx / dist) * pull;
      ay += (dy / dist) * pull;
    }
    const dragFactor = Math.pow(0.96, dt * 25);
    b.vx = (b.vx + ax * dt) * dragFactor;
    b.vy = (b.vy + ay * dt) * dragFactor;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > 460) {
      b.vx = (b.vx / speed) * 460;
      b.vy = (b.vy / speed) * 460;
    }
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const maxR = ARENA_RADIUS - PLAYER_RADIUS;
    const r = Math.hypot(b.x, b.y);
    if (r > maxR && r > 0.001) {
      const nx = b.x / r;
      const ny = b.y / r;
      b.x = nx * maxR;
      b.y = ny * maxR;
      const dot = b.vx * nx + b.vy * ny;
      if (dot > 0) {
        b.vx -= 1.65 * dot * nx;
        b.vy -= 1.65 * dot * ny;
      }
    }
  }, []);

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<GravitySyncPayload>(payload);
      if (!sync || !Array.isArray(sync.players)) return;

      wellsRef.current = (sync.wells ?? []).map(([qx, qy, qm]) => [qx / 10, qy / 10, qm / 10]);
      overchargedIdRef.current = sync.overchargedId ?? 0;
      bombTimerRef.current = (sync.bombTimer ?? 150) / 10;

      const map = persistentNetRef.current;
      if (sync.kf) {
        const present = new Set(sync.players.map((p) => p[0]));
        for (const id of map.keys()) {
          if (!present.has(id)) map.delete(id);
        }
      }

      let myLastSeq = 0;
      for (const tuple of sync.players) {
        const [id, qx, qy, qvx, qvy, lastSeq, flags] = tuple;
        const x = qx / 10;
        const y = qy / 10;
        const vx = qvx / 10;
        const vy = qvy / 10;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        map.set(id, {
          id,
          x,
          y,
          vx,
          vy,
          alive: (flags & 1) !== 0,
          overcharged: (flags & 2) !== 0,
        });
        if (id === playerId) myLastSeq = lastSeq;
      }

      const snapMap = new Map<number, NetPlayerState>();
      for (const [id, st] of map.entries()) snapMap.set(id, { ...st });
      snapshotsRef.current.push({ timeMs: performance.now(), players: snapMap });
      if (snapshotsRef.current.length > 24) snapshotsRef.current.shift();

      const authMe = map.get(playerId);
      if (authMe) {
        localPredRef.current.alive = authMe.alive;
        pendingInputsRef.current = pendingInputsRef.current.filter((i) => i.seq > myLastSeq);
        if (!localPredRef.current.init || !authMe.alive) {
          localPredRef.current = { x: authMe.x, y: authMe.y, vx: authMe.vx, vy: authMe.vy, alive: authMe.alive, init: true };
        } else {
          const replay = { x: authMe.x, y: authMe.y, vx: authMe.vx, vy: authMe.vy };
          for (const inp of pendingInputsRef.current) {
            stepBody(replay, inp.ix, inp.iy, inp.dt);
          }
          const err = Math.hypot(replay.x - localPredRef.current.x, replay.y - localPredRef.current.y);
          if (err > 18) {
            localPredRef.current.x = replay.x;
            localPredRef.current.y = replay.y;
            localPredRef.current.vx = replay.vx;
            localPredRef.current.vy = replay.vy;
          }
        }
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === GravityWellsSub.S_EVENT) {
          const ev = unpackMsg<{ kind?: 'tag' | 'boom'; targetId?: number }>(msg.payload);
          const target = ev?.targetId ? persistentNetRef.current.get(ev.targetId) : undefined;
          if (target) {
            burstSignalRef.current += 1;
            burstsRef.current.push({
              x: target.x,
              y: target.y,
              color: ev?.kind === 'boom' ? '#f43f5e' : '#fbbf24',
              life: 0.45,
              maxLife: 0.45,
            });
          }
        }
      },
    });
  }, [playerId, stepBody]);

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

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const nextW = Math.max(1, Math.floor(rect.width * dpr));
      const nextH = Math.max(1, Math.floor(rect.height * dpr));
      if (canvasSizeRef.current.w !== nextW || canvasSizeRef.current.h !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
        canvasSizeRef.current = { w: nextW, h: nextH, dpr };
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [effectivePerspective]);

  const getInterpolatedPlayers = useCallback(
    (now: number): GravityRenderPlayer[] => {
      const renderTs = now - INTERP_DELAY_MS;
      const snaps = snapshotsRef.current;
      let s0 = snaps[0];
      let s1 = snaps[snaps.length - 1];
      for (let i = 0; i < snaps.length - 1; i++) {
        if (snaps[i].timeMs <= renderTs && snaps[i + 1].timeMs >= renderTs) {
          s0 = snaps[i];
          s1 = snaps[i + 1];
          break;
        }
      }
      const span = s0 && s1 ? s1.timeMs - s0.timeMs : 0;
      const alpha = span > 1 ? Math.max(0, Math.min(1, (renderTs - s0.timeMs) / span)) : 1;

      const out: GravityRenderPlayer[] = [];
      for (const meta of playersMetaRef.current) {
        const isSelf = meta.id === playerId;
        if (isSelf && localPredRef.current.init) {
          out.push({
            id: meta.id,
            x: localPredRef.current.x,
            y: localPredRef.current.y,
            vx: localPredRef.current.vx,
            vy: localPredRef.current.vy,
            alive: localPredRef.current.alive,
            overcharged: meta.id === overchargedIdRef.current,
          });
        } else if (s1) {
          const p1 = s1.players.get(meta.id);
          const p0 = s0?.players.get(meta.id);
          if (!p1) continue;
          out.push({
            id: meta.id,
            x: p0 ? p0.x + (p1.x - p0.x) * alpha : p1.x,
            y: p0 ? p0.y + (p1.y - p0.y) * alpha : p1.y,
            vx: p1.vx,
            vy: p1.vy,
            alive: p1.alive,
            overcharged: meta.id === overchargedIdRef.current,
          });
        }
      }
      return out;
    },
    [playerId]
  );

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let inputAccum = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Read combined keyboard + touch vector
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

      if (gameStateRef.current === RoomLifecycleState.PLAYING && localPredRef.current.init && localPredRef.current.alive) {
        stepBody(localPredRef.current, ix, iy, dt);
        inputAccum += dt;
        if (inputAccum >= 0.04) {
          inputAccum = 0;
          const seq = ++seqRef.current;
          pendingInputsRef.current.push({ seq, ix, iy, dt: 0.04 });
          if (pendingInputsRef.current.length > 40) pendingInputsRef.current.shift();
          wsClient.sendGamePayload(
            GravityWellsSub.C_INPUT,
            packMsg([seq, Math.round(ix * 100), Math.round(iy * 100)])
          );
        }
      }

      // Render canvas
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const { w, h } = canvasSizeRef.current;
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        const scale = Math.min(w, h) / (ARENA_RADIUS * 2.22);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(scale, scale);

        // Arena circle
        ctx.beginPath();
        ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = '#0c1324';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
        ctx.stroke();

        // Gravity wells
        for (const [wx, wy, mass] of wellsRef.current) {
          const grad = ctx.createRadialGradient(wx, wy, 4, wx, wy, 70 + mass * 3);
          grad.addColorStop(0, 'rgba(168, 85, 247, 0.9)');
          grad.addColorStop(0.35, 'rgba(56, 189, 248, 0.35)');
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(wx, wy, 70 + mass * 3, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(wx, wy, 13, 0, Math.PI * 2);
          ctx.fillStyle = '#020617';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = '#c084fc';
          ctx.stroke();
        }

        // Interpolated remote positions (~80ms behind)
        const renderTs = now - INTERP_DELAY_MS;
        const snaps = snapshotsRef.current;
        let s0 = snaps[0];
        let s1 = snaps[snaps.length - 1];
        for (let i = 0; i < snaps.length - 1; i++) {
          if (snaps[i].timeMs <= renderTs && snaps[i + 1].timeMs >= renderTs) {
            s0 = snaps[i];
            s1 = snaps[i + 1];
            break;
          }
        }
        const span = s0 && s1 ? s1.timeMs - s0.timeMs : 0;
        const alpha = span > 1 ? Math.max(0, Math.min(1, (renderTs - s0.timeMs) / span)) : 1;

        for (const meta of playersMetaRef.current) {
          let px = 0;
          let py = 0;
          let alive = true;
          const isSelf = meta.id === playerId;
          if (isSelf && localPredRef.current.init) {
            px = localPredRef.current.x;
            py = localPredRef.current.y;
            alive = localPredRef.current.alive;
          } else if (s1) {
            const p1 = s1.players.get(meta.id);
            const p0 = s0?.players.get(meta.id);
            if (!p1) continue;
            px = p0 ? p0.x + (p1.x - p0.x) * alpha : p1.x;
            py = p0 ? p0.y + (p1.y - p0.y) * alpha : p1.y;
            alive = p1.alive;
          }
          if (!alive) continue;

          const pal = PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length];
          const isBomb = meta.id === overchargedIdRef.current;

          if (isBomb) {
            const pulse = 26 + Math.sin(now * 0.015) * 4;
            ctx.beginPath();
            ctx.arc(px, py, pulse, 0, Math.PI * 2);
            ctx.strokeStyle = '#f43f5e';
            ctx.lineWidth = 3.5;
            ctx.stroke();

            // Bomb timer arc
            ctx.beginPath();
            ctx.arc(px, py, pulse + 6, -Math.PI / 2, -Math.PI / 2 + (bombTimerRef.current / 15) * Math.PI * 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 3;
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.arc(px, py, PLAYER_RADIUS, 0, Math.PI * 2);
          ctx.fillStyle = pal.fill;
          ctx.fill();
          ctx.lineWidth = isSelf ? 3 : 2;
          ctx.strokeStyle = isSelf ? '#ffffff' : '#0f172a';
          ctx.stroke();

          ctx.font = 'bold 12px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(meta.name, px, py - PLAYER_RADIUS - 8);
        }

        // Bursts
        burstsRef.current = burstsRef.current.filter((b) => {
          b.life -= dt;
          if (b.life <= 0) return false;
          const t = 1 - b.life / b.maxLife;
          ctx.beginPath();
          ctx.arc(b.x, b.y, 20 + t * 55, 0, Math.PI * 2);
          ctx.strokeStyle = b.color;
          ctx.globalAlpha = 1 - t;
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.globalAlpha = 1;
          return true;
        });

        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playerId, stepBody]);

  return (
    <PerspectiveStage
      className="relative h-full w-full overflow-hidden bg-[#060a14]"
      render2D={() => (
        <div ref={containerRef} className="h-full w-full">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
      )}
      render3D={() => (
        <GravityWells3D
          playerId={playerId}
          players={players}
          wellsRef={wellsRef}
          overchargedIdRef={overchargedIdRef}
          bombTimerRef={bombTimerRef}
          getPlayers={getInterpolatedPlayers}
          burstSignalRef={burstSignalRef}
        />
      )}
      overlay={<ArenaTouchControls onChange={(s) => { touchRef.current = s; }} />}
    />
  );
}
