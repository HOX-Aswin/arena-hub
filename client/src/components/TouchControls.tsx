import { useCallback, useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import type { DirectionalFlags } from '../net/inputManager';

export interface TouchActionButton {
  id: string;
  label: string;
  cooldownRemaining?: number;
  cooldownDuration?: number;
  onTrigger: () => void;
}

export interface TouchControlsProps {
  enabled: boolean;
  onDirectionChange: (dir: DirectionalFlags) => void;
  onDashTrigger: () => void;
  dashCooldown: number;
  dashCooldownMax: number;
  extraActions?: TouchActionButton[];
}

interface JoystickVisual {
  active: boolean;
  originX: number;
  originY: number;
  nubX: number;
  nubY: number;
}

const MAX_JOYSTICK_RADIUS = 52;
const DEADZONE_RATIO = 0.15;
// sin(22.5 deg) = 0.38268 -> exact 8-way sector split (45 deg per direction)
const SECTOR_THRESHOLD = 0.3827;

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const hasTouchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return hasTouchPoints || hasCoarsePointer;
}

function vectorToDirections(dx: number, dy: number): DirectionalFlags {
  const dist = Math.hypot(dx, dy);
  if (dist < MAX_JOYSTICK_RADIUS * DEADZONE_RATIO || dist < 0.001) {
    return { up: false, down: false, left: false, right: false };
  }
  const nx = dx / dist;
  const ny = dy / dist;
  return {
    right: nx > SECTOR_THRESHOLD,
    left: nx < -SECTOR_THRESHOLD,
    down: ny > SECTOR_THRESHOLD,
    up: ny < -SECTOR_THRESHOLD,
  };
}

export function TouchControls({
  enabled,
  onDirectionChange,
  onDashTrigger,
  dashCooldown,
  dashCooldownMax,
  extraActions,
}: TouchControlsProps) {
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const joystickPointerIdRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastDirRef = useRef<DirectionalFlags>({ up: false, down: false, left: false, right: false });

  const [joystick, setJoystick] = useState<JoystickVisual>({
    active: false,
    originX: 0,
    originY: 0,
    nubX: 0,
    nubY: 0,
  });

  const [dashPointerId, setDashPointerId] = useState<number | null>(null);

  const emitDirections = useCallback(
    (next: DirectionalFlags) => {
      const prev = lastDirRef.current;
      if (
        prev.up === next.up &&
        prev.down === next.down &&
        prev.left === next.left &&
        prev.right === next.right
      ) {
        return;
      }
      lastDirRef.current = next;
      onDirectionChange(next);
    },
    [onDirectionChange]
  );

  // Reset touch inputs cleanly if overlay is disabled mid-drag
  useEffect(() => {
    if (!enabled) {
      joystickPointerIdRef.current = null;
      setJoystick({ active: false, originX: 0, originY: 0, nubX: 0, nubY: 0 });
      setDashPointerId(null);
      emitDirections({ up: false, down: false, left: false, right: false });
    }
  }, [enabled, emitDirections]);

  if (!enabled) return null;

  const updateJoystickFromEvent = (clientX: number, clientY: number) => {
    const rect = zoneRef.current?.getBoundingClientRect();
    if (!rect) return;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    const rawDx = localX - originRef.current.x;
    const rawDy = localY - originRef.current.y;
    const dist = Math.hypot(rawDx, rawDy);
    const scale = dist > MAX_JOYSTICK_RADIUS ? MAX_JOYSTICK_RADIUS / dist : 1;
    const clampedDx = rawDx * scale;
    const clampedDy = rawDy * scale;

    setJoystick({
      active: true,
      originX: originRef.current.x,
      originY: originRef.current.y,
      nubX: originRef.current.x + clampedDx,
      nubY: originRef.current.y + clampedDy,
    });

    emitDirections(vectorToDirections(rawDx, rawDy));
  };

  const handleJoystickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerIdRef.current !== null) return;
    const rect = zoneRef.current?.getBoundingClientRect();
    if (!rect) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic pointers
    }

    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;
    joystickPointerIdRef.current = e.pointerId;
    originRef.current = { x: startX, y: startY };

    setJoystick({
      active: true,
      originX: startX,
      originY: startY,
      nubX: startX,
      nubY: startY,
    });
    emitDirections({ up: false, down: false, left: false, right: false });
  };

  const handleJoystickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateJoystickFromEvent(e.clientX, e.clientY);
  };

  const handleJoystickRelease = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    joystickPointerIdRef.current = null;
    setJoystick({ active: false, originX: 0, originY: 0, nubX: 0, nubY: 0 });
    emitDirections({ up: false, down: false, left: false, right: false });
  };

  const handleDashDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDashPointerId(e.pointerId);
    onDashTrigger();
  };

  const handleDashRelease = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dashPointerId !== e.pointerId) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setDashPointerId(null);
  };

  const isDashReady = dashCooldown <= 0.05;
  const safeMax = Math.max(0.1, dashCooldownMax);
  const progress = Math.max(0, Math.min(1, (safeMax - dashCooldown) / safeMax));
  const ringRadius = 35;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const strokeDashoffset = ringCircumference * (1 - progress);

  return (
    <div
      data-testid="touch-controls-overlay"
      className="pointer-events-none absolute inset-0 z-20 select-none"
      style={{
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
    >
      {/* Left Half: Floating Virtual Joystick Capture Zone */}
      <div
        ref={zoneRef}
        data-testid="touch-joystick-zone"
        onPointerDown={handleJoystickDown}
        onPointerMove={handleJoystickMove}
        onPointerUp={handleJoystickRelease}
        onPointerCancel={handleJoystickRelease}
        className="pointer-events-auto absolute inset-y-0 left-0 w-1/2"
        style={{ touchAction: 'none' }}
      >
        {/* Subtle bottom-left anchor hint when idle */}
        {!joystick.active && (
          <div
            className="pointer-events-none absolute flex h-20 w-20 items-center justify-center rounded-full border border-dashed border-cyan-400/50 bg-slate-950/35 backdrop-blur-[1px] sm:h-24 sm:w-24"
            style={{
              opacity: 0.55,
              bottom: 'max(0.75rem, calc(env(safe-area-inset-bottom) + 0.5rem))',
              left: 'max(0.75rem, calc(env(safe-area-inset-left) + 0.5rem))',
            }}
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-cyan-400/50 bg-cyan-400/15 text-[9px] font-bold tracking-widest text-cyan-300">
              MOVE
            </div>
          </div>
        )}

        {/* Active floating joystick anchored at touch point */}
        {joystick.active && (
          <div
            data-testid="touch-joystick-active"
            className="pointer-events-none"
            style={{ opacity: 0.85 }}
          >
            {/* Outer Base */}
            <div
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cyan-400/50 bg-slate-900/45 shadow-[0_0_24px_rgba(0,245,212,0.18)] backdrop-blur-sm"
              style={{
                left: joystick.originX,
                top: joystick.originY,
                width: MAX_JOYSTICK_RADIUS * 2,
                height: MAX_JOYSTICK_RADIUS * 2,
              }}
            />
            {/* Thumb Nub */}
            <div
              className="absolute h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/80 bg-cyan-400/75 shadow-[0_0_16px_rgba(0,245,212,0.65)]"
              style={{
                left: joystick.nubX,
                top: joystick.nubY,
              }}
            />
          </div>
        )}
      </div>

      {/* Right Side: Ergonomic Multi-Touch Action Buttons */}
      <div
        className="pointer-events-none absolute flex items-end gap-3"
        style={{
          bottom: 'max(0.75rem, calc(env(safe-area-inset-bottom) + 0.5rem))',
          right: 'max(0.75rem, calc(env(safe-area-inset-right) + 0.5rem))',
        }}
      >
        {extraActions?.map((action) => (
          <button
            key={action.id}
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              action.onTrigger();
            }}
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-pink-400/60 bg-slate-900/70 text-xs font-bold text-pink-200 shadow-lg backdrop-blur-sm active:scale-95"
            style={{ touchAction: 'none', opacity: 0.55 }}
          >
            {action.label}
          </button>
        ))}

        <button
          type="button"
          data-testid="touch-dash-button"
          onPointerDown={handleDashDown}
          onPointerUp={handleDashRelease}
          onPointerCancel={handleDashRelease}
          aria-label="Dash"
          className={`pointer-events-auto relative flex h-[72px] w-[72px] flex-col items-center justify-center rounded-full border shadow-xl backdrop-blur-sm transition-transform sm:h-20 sm:w-20 ${
            dashPointerId !== null ? 'scale-90' : 'scale-100'
          } ${
            isDashReady
              ? 'border-cyan-400/70 bg-cyan-500/25 text-white shadow-cyan-500/25'
              : 'border-slate-600/70 bg-slate-900/75 text-slate-300'
          }`}
          style={{ touchAction: 'none', opacity: dashPointerId !== null ? 0.85 : 0.55 }}
        >
          {/* Cooldown SVG Ring */}
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
            viewBox="0 0 80 80"
          >
            <circle
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              stroke="rgba(148, 163, 184, 0.2)"
              strokeWidth="4"
            />
            <circle
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              stroke={isDashReady ? '#00f5d4' : '#38bdf8'}
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={strokeDashoffset}
            />
          </svg>

          <Zap className={`h-5 w-5 ${isDashReady ? 'text-cyan-300' : 'text-slate-400'}`} />
          <span className="mt-0.5 font-mono text-[10px] font-bold tracking-wider">
            {isDashReady ? 'DASH' : `${dashCooldown.toFixed(1)}s`}
          </span>
        </button>
      </div>
    </div>
  );
}
