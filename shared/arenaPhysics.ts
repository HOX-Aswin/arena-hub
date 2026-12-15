// Deterministic physics constants & step function shared 1:1 between
// the authoritative server (30 Hz) and client-side prediction.

import type { InputState } from './protocol.js';

export const SERVER_TICK_HZ = 30;
export const FIXED_DT = 1 / SERVER_TICK_HZ; // 0.033333...s
export const SNAPSHOT_HZ = 25;
export const INTERP_DELAY_MS = 80;

export const ARENA_WIDTH = 1200;
export const ARENA_HEIGHT = 760;
export const PLAYER_RADIUS = 22;
export const ORB_RADIUS = 16;

export const MATCH_DURATION_SEC = 90;
export const COUNTDOWN_DURATION_SEC = 3;

export const PLAYER_ACCEL = 1850;
export const PLAYER_FRICTION = 5.8;
export const PLAYER_MAX_SPEED = 420;
export const DASH_SPEED = 860;
export const DASH_DURATION_SEC = 0.16;
export const DASH_COOLDOWN_SEC = 1.6;
export const TAG_SHIELD_SEC = 0.85;

export interface ArenaObstacle {
  id: string;
  shape: 'circle' | 'rect';
  x: number;
  y: number;
  r?: number; // for circle
  w?: number; // for rect
  h?: number; // for rect
  isBumper?: boolean;
}

export const ARENA_OBSTACLES: ArenaObstacle[] = [
  // Four corner neon bumper pillars
  { id: 'bumper-nw', shape: 'circle', x: 260, y: 200, r: 42, isBumper: true },
  { id: 'bumper-ne', shape: 'circle', x: 940, y: 200, r: 42, isBumper: true },
  { id: 'bumper-sw', shape: 'circle', x: 260, y: 560, r: 42, isBumper: true },
  { id: 'bumper-se', shape: 'circle', x: 940, y: 560, r: 42, isBumper: true },
  // Side tactical barriers
  { id: 'wall-top', shape: 'rect', x: 530, y: 120, w: 140, h: 28 },
  { id: 'wall-bot', shape: 'rect', x: 530, y: 612, w: 140, h: 28 },
  { id: 'wall-left', shape: 'rect', x: 110, y: 325, w: 28, h: 110 },
  { id: 'wall-right', shape: 'rect', x: 1062, y: 325, w: 28, h: 110 },
];

export const SPAWN_POINTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 180, y: 120 },
  { x: 1020, y: 640 },
  { x: 1020, y: 120 },
  { x: 180, y: 640 },
  { x: 600, y: 240 },
  { x: 600, y: 520 },
];

export const PLAYER_PALETTE = [
  { name: 'Cyan', fill: '#00f5d4', glow: 'rgba(0, 245, 212, 0.55)' },
  { name: 'Magenta', fill: '#f72585', glow: 'rgba(247, 37, 133, 0.55)' },
  { name: 'Amber', fill: '#ffd166', glow: 'rgba(255, 209, 102, 0.55)' },
  { name: 'Violet', fill: '#9b5de5', glow: 'rgba(155, 93, 229, 0.55)' },
  { name: 'Lime', fill: '#80ed99', glow: 'rgba(128, 237, 153, 0.55)' },
  { name: 'Coral', fill: '#ff6b6b', glow: 'rgba(255, 107, 107, 0.55)' },
];

export interface PhysicsBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dashTimer: number;
  dashCooldown: number;
  lastMoveX: number;
  lastMoveY: number;
}

export interface StepResult {
  dashed: boolean;
  bumperHit: ArenaObstacle | null;
}

export function stepPlayerPhysics(
  body: PhysicsBody,
  input: Pick<InputState, 'up' | 'down' | 'left' | 'right' | 'dash'>,
  dt: number = FIXED_DT
): StepResult {
  let ax = 0;
  let ay = 0;
  if (input.left) ax -= 1;
  if (input.right) ax += 1;
  if (input.up) ay -= 1;
  if (input.down) ay += 1;

  if (ax !== 0 || ay !== 0) {
    const len = Math.hypot(ax, ay);
    ax /= len;
    ay /= len;
    body.lastMoveX = ax;
    body.lastMoveY = ay;
  }

  // Cooldown & active dash timers
  if (body.dashCooldown > 0) {
    body.dashCooldown = Math.max(0, body.dashCooldown - dt);
  }
  if (body.dashTimer > 0) {
    body.dashTimer = Math.max(0, body.dashTimer - dt);
  }

  let dashed = false;
  if (input.dash && body.dashCooldown <= 0 && body.dashTimer <= 0) {
    const dirX = ax !== 0 || ay !== 0 ? ax : body.lastMoveX;
    const dirY = ax !== 0 || ay !== 0 ? ay : body.lastMoveY;
    const len = Math.hypot(dirX, dirY) || 1;
    body.vx = (dirX / len) * DASH_SPEED;
    body.vy = (dirY / len) * DASH_SPEED;
    body.dashTimer = DASH_DURATION_SEC;
    body.dashCooldown = DASH_COOLDOWN_SEC;
    dashed = true;
  }

  if (body.dashTimer <= 0) {
    body.vx += ax * PLAYER_ACCEL * dt;
    body.vy += ay * PLAYER_ACCEL * dt;

    // Exponential-style linear damping for crisp control
    const damping = Math.max(0, 1 - PLAYER_FRICTION * dt);
    body.vx *= damping;
    body.vy *= damping;

    const speed = Math.hypot(body.vx, body.vy);
    if (speed > PLAYER_MAX_SPEED) {
      const scale = PLAYER_MAX_SPEED / speed;
      body.vx *= scale;
      body.vy *= scale;
    }
  } else {
    // Slight drag during dash
    const dashDrag = Math.max(0, 1 - 1.2 * dt);
    body.vx *= dashDrag;
    body.vy *= dashDrag;
  }

  body.x += body.vx * dt;
  body.y += body.vy * dt;

  // Arena wall collisions
  if (body.x < PLAYER_RADIUS) {
    body.x = PLAYER_RADIUS;
    body.vx = Math.abs(body.vx) * 0.5;
  } else if (body.x > ARENA_WIDTH - PLAYER_RADIUS) {
    body.x = ARENA_WIDTH - PLAYER_RADIUS;
    body.vx = -Math.abs(body.vx) * 0.5;
  }

  if (body.y < PLAYER_RADIUS) {
    body.y = PLAYER_RADIUS;
    body.vy = Math.abs(body.vy) * 0.5;
  } else if (body.y > ARENA_HEIGHT - PLAYER_RADIUS) {
    body.y = ARENA_HEIGHT - PLAYER_RADIUS;
    body.vy = -Math.abs(body.vy) * 0.5;
  }

  // Obstacle collisions
  let bumperHit: ArenaObstacle | null = null;
  for (const obs of ARENA_OBSTACLES) {
    if (obs.shape === 'circle' && obs.r !== undefined) {
      const dx = body.x - obs.x;
      const dy = body.y - obs.y;
      const dist = Math.hypot(dx, dy);
      const minDist = PLAYER_RADIUS + obs.r;
      if (dist < minDist) {
        const nx = dist > 0.0001 ? dx / dist : 1;
        const ny = dist > 0.0001 ? dy / dist : 0;
        body.x = obs.x + nx * minDist;
        body.y = obs.y + ny * minDist;

        const vn = body.vx * nx + body.vy * ny;
        if (vn < 0) {
          const restitution = obs.isBumper ? 1.25 : 0.45;
          body.vx -= (1 + restitution) * vn * nx;
          body.vy -= (1 + restitution) * vn * ny;
          if (obs.isBumper && Math.abs(vn) > 120) {
            bumperHit = obs;
          }
        }
      }
    } else if (obs.shape === 'rect' && obs.w !== undefined && obs.h !== undefined) {
      const closestX = Math.max(obs.x, Math.min(body.x, obs.x + obs.w));
      const closestY = Math.max(obs.y, Math.min(body.y, obs.y + obs.h));
      const dx = body.x - closestX;
      const dy = body.y - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        const dist = Math.sqrt(distSq);
        let nx = 0;
        let ny = 0;
        let overlap = 0;

        if (dist > 0.0001) {
          nx = dx / dist;
          ny = dy / dist;
          overlap = PLAYER_RADIUS - dist;
        } else {
          // Center inside rect: push out along nearest edge
          const leftPen = body.x - obs.x;
          const rightPen = obs.x + obs.w - body.x;
          const topPen = body.y - obs.y;
          const botPen = obs.y + obs.h - body.y;
          const minPen = Math.min(leftPen, rightPen, topPen, botPen);
          if (minPen === leftPen) { nx = -1; overlap = leftPen + PLAYER_RADIUS; }
          else if (minPen === rightPen) { nx = 1; overlap = rightPen + PLAYER_RADIUS; }
          else if (minPen === topPen) { ny = -1; overlap = topPen + PLAYER_RADIUS; }
          else { ny = 1; overlap = botPen + PLAYER_RADIUS; }
        }

        body.x += nx * overlap;
        body.y += ny * overlap;

        const vn = body.vx * nx + body.vy * ny;
        if (vn < 0) {
          body.vx -= 1.35 * vn * nx;
          body.vy -= 1.35 * vn * ny;
        }
      }
    }
  }

  return { dashed, bumperHit };
}

/**
 * Ensures all spawn bodies have at least PLAYER_RADIUS * 2 clearance from arena walls,
 * obstacles, and other players so no player is pinned at spawn on tick 0.
 */
export function depenetrateSpawns(bodies: Array<Pick<PhysicsBody, 'x' | 'y'>>): void {
  const minClearance = PLAYER_RADIUS * 2;
  const minPairDist = PLAYER_RADIUS * 2 + 8;

  for (let pass = 0; pass < 4; pass++) {
    for (const b of bodies) {
      b.x = Math.max(minClearance, Math.min(ARENA_WIDTH - minClearance, b.x));
      b.y = Math.max(minClearance, Math.min(ARENA_HEIGHT - minClearance, b.y));

      for (const obs of ARENA_OBSTACLES) {
        if (obs.shape === 'circle' && obs.r !== undefined) {
          const dx = b.x - obs.x;
          const dy = b.y - obs.y;
          const dist = Math.hypot(dx, dy);
          const requiredDist = obs.r + minClearance;
          if (dist < requiredDist) {
            const nx = dist > 0.0001 ? dx / dist : 1;
            const ny = dist > 0.0001 ? dy / dist : 0;
            b.x = obs.x + nx * requiredDist;
            b.y = obs.y + ny * requiredDist;
          }
        } else if (obs.shape === 'rect' && obs.w !== undefined && obs.h !== undefined) {
          const closestX = Math.max(obs.x, Math.min(b.x, obs.x + obs.w));
          const closestY = Math.max(obs.y, Math.min(b.y, obs.y + obs.h));
          const dx = b.x - closestX;
          const dy = b.y - closestY;
          const dist = Math.hypot(dx, dy);
          if (dist < minClearance) {
            let nx = 0;
            let ny = 0;
            if (dist > 0.0001) {
              nx = dx / dist;
              ny = dy / dist;
            } else {
              const leftPen = b.x - obs.x;
              const rightPen = obs.x + obs.w - b.x;
              const topPen = b.y - obs.y;
              const botPen = obs.y + obs.h - b.y;
              const minPen = Math.min(leftPen, rightPen, topPen, botPen);
              if (minPen === leftPen) nx = -1;
              else if (minPen === rightPen) nx = 1;
              else if (minPen === topPen) ny = -1;
              else ny = 1;
            }
            const push = minClearance - dist;
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }
    }

    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist < minPairDist) {
          const nx = dist > 0.0001 ? dx / dist : 1;
          const ny = dist > 0.0001 ? dy / dist : 0;
          const push = (minPairDist - dist) * 0.5;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
  }
}
