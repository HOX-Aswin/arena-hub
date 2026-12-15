import { useEffect, useRef, useState } from 'react';

export interface TouchVectorState {
  ix: number;
  iy: number;
  actionPressed: boolean;
}

interface ArenaTouchControlsProps {
  onChange: (state: TouchVectorState) => void;
  actionLabel?: string;
  actionCooldownRatio?: number; // 0 = ready, 1 = full cooldown
  forceShow?: boolean;
}

const JOY_RADIUS = 44;

export function ArenaTouchControls({
  onChange,
  actionLabel,
  actionCooldownRatio = 0,
  forceShow = false,
}: ArenaTouchControlsProps) {
  const [isTouch, setIsTouch] = useState(false);
  const [joyAnchor, setJoyAnchor] = useState<{ x: number; y: number } | null>(null);
  const [joyKnob, setJoyKnob] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [actionDown, setActionDown] = useState(false);

  const joyPtrRef = useRef<number | null>(null);
  const actionPtrRef = useRef<number | null>(null);
  const anchorRef = useRef<{ x: number; y: number } | null>(null);
  const stateRef = useRef<TouchVectorState>({ ix: 0, iy: 0, actionPressed: false });
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const coarse =
      navigator.maxTouchPoints > 0 ||
      window.matchMedia?.('(pointer: coarse)')?.matches === true;
    setIsTouch(coarse || forceShow);
  }, [forceShow]);

  if (!isTouch) return null;

  const emit = (next: Partial<TouchVectorState>) => {
    stateRef.current = { ...stateRef.current, ...next };
    onChangeRef.current(stateRef.current);
  };

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPtrRef.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPtrRef.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    const ax = e.clientX - rect.left;
    const ay = e.clientY - rect.top;
    anchorRef.current = { x: ax, y: ay };
    setJoyAnchor({ x: ax, y: ay });
    setJoyKnob({ dx: 0, dy: 0 });
    emit({ ix: 0, iy: 0 });
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPtrRef.current !== e.pointerId || !anchorRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const rawDx = px - anchorRef.current.x;
    const rawDy = py - anchorRef.current.y;
    const dist = Math.hypot(rawDx, rawDy);
    const clamped = Math.min(JOY_RADIUS, dist);
    const angle = Math.atan2(rawDy, rawDx);
    const dx = dist > 0.001 ? Math.cos(angle) * clamped : 0;
    const dy = dist > 0.001 ? Math.sin(angle) * clamped : 0;
    setJoyKnob({ dx, dy });

    const norm = clamped / JOY_RADIUS;
    if (norm < 0.14) {
      emit({ ix: 0, iy: 0 });
    } else {
      emit({ ix: Math.cos(angle) * norm, iy: Math.sin(angle) * norm });
    }
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPtrRef.current !== e.pointerId) return;
    joyPtrRef.current = null;
    anchorRef.current = null;
    setJoyAnchor(null);
    setJoyKnob({ dx: 0, dy: 0 });
    emit({ ix: 0, iy: 0 });
  };

  const handleActionDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    actionPtrRef.current = e.pointerId;
    setActionDown(true);
    emit({ actionPressed: true });
  };

  const handleActionUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (actionPtrRef.current !== e.pointerId) return;
    actionPtrRef.current = null;
    setActionDown(false);
    emit({ actionPressed: false });
  };

  const ready = actionCooldownRatio <= 0.02;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 select-none">
      {/* Left-Half Floating Virtual Joystick Zone */}
      <div
        onPointerDown={handleJoyDown}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyUp}
        onPointerCancel={handleJoyUp}
        className="pointer-events-auto absolute bottom-0 left-0 top-0 w-1/2"
        style={{ touchAction: 'none' }}
      >
        {joyAnchor ? (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cyan-400/50 bg-slate-900/55"
            style={{
              left: joyAnchor.x,
              top: joyAnchor.y,
              width: JOY_RADIUS * 2,
              height: JOY_RADIUS * 2,
            }}
          >
            <div
              className="absolute left-1/2 top-1/2 h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-400/85 shadow-lg shadow-cyan-400/30"
              style={{
                transform: `translate(calc(-50% + ${joyKnob.dx}px), calc(-50% + ${joyKnob.dy}px))`,
              }}
            />
          </div>
        ) : (
          <div className="pointer-events-none absolute bottom-4 left-4 flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-slate-900/35 text-[9px] font-bold uppercase tracking-wider text-white/45">
            Move
          </div>
        )}
      </div>

      {/* Single Right-Thumb Action Button */}
      {actionLabel && (
        <div className="pointer-events-none absolute bottom-4 right-4">
          <button
            type="button"
            onPointerDown={handleActionDown}
            onPointerUp={handleActionUp}
            onPointerCancel={handleActionUp}
            className={`pointer-events-auto relative flex h-16 w-16 items-center justify-center rounded-full border-2 text-xs font-black uppercase tracking-wider shadow-xl transition ${
              actionDown
                ? 'scale-95 border-cyan-300 bg-cyan-400 text-slate-950'
                : ready
                ? 'border-cyan-400/80 bg-cyan-500/30 text-white backdrop-blur-sm'
                : 'border-slate-600/70 bg-slate-900/60 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
          >
            <span>{actionLabel}</span>
            {!ready && (
              <span
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-amber-400/60"
                style={{
                  clipPath: `inset(${Math.round((1 - actionCooldownRatio) * 100)}% 0 0 0)`,
                }}
              />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
