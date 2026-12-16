import { useEffect, useState } from 'react';

interface TabletopDiceButtonProps {
  value: number;
  canRoll: boolean;
  onRoll: () => void;
  turnLabel: string;
  accentColor?: string;
  timerSec?: number;
}

const PIP_POSITIONS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

/**
 * Tactile 3D-styled dice face & thumb-zone roll trigger shared across board games.
 */
export function TabletopDiceButton({
  value,
  canRoll,
  onRoll,
  turnLabel,
  accentColor = '#22d3ee',
  timerSec,
}: TabletopDiceButtonProps) {
  const [rollingAnim, setRollingAnim] = useState(false);

  useEffect(() => {
    if (value <= 0) return;
    setRollingAnim(true);
    const t = window.setTimeout(() => setRollingAnim(false), 360);
    return () => window.clearTimeout(t);
  }, [value, turnLabel]);

  const displayVal = value >= 1 && value <= 6 ? value : 6;
  const pips = PIP_POSITIONS[displayVal] ?? PIP_POSITIONS[1];

  return (
    <div className="flex w-full max-w-md items-center justify-between gap-2.5 rounded-2xl border border-slate-800/90 bg-slate-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${canRoll ? 'animate-ping' : ''}`}
            style={{ backgroundColor: canRoll ? accentColor : '#64748b' }}
          />
          <span className="truncate text-xs font-extrabold text-white sm:text-sm">
            {turnLabel}
          </span>
        </div>
        {timerSec !== undefined && (
          <div className="mt-0.5 font-mono text-[10px] font-bold text-slate-400">
            Turn timer: {Math.max(0, Math.ceil(timerSec))}s
          </div>
        )}
      </div>

      <button
        type="button"
        disabled={!canRoll}
        onPointerDown={(e) => {
          if (!canRoll) return;
          e.preventDefault();
          setRollingAnim(true);
          onRoll();
        }}
        className={`group relative flex items-center gap-2.5 rounded-xl px-3.5 py-2 font-extrabold transition-all active:scale-95 ${
          canRoll
            ? 'cursor-pointer bg-gradient-to-br from-amber-300 via-amber-400 to-orange-500 text-slate-950 shadow-[0_6px_0_#b45309,0_10px_22px_rgba(245,158,11,0.35)] hover:brightness-105'
            : 'cursor-default border border-slate-700/80 bg-slate-800/80 text-slate-400'
        }`}
      >
        {/* 3D Beveled Die */}
        <div
          className={`relative flex h-10 w-10 items-center justify-center rounded-lg border-2 transition-transform duration-300 ${
            rollingAnim ? 'rotate-[360deg] scale-110' : 'rotate-0 scale-100'
          } ${
            canRoll
              ? 'border-white/80 bg-gradient-to-br from-white via-slate-100 to-slate-300 shadow-[inset_0_-3px_0_rgba(0,0,0,0.2)]'
              : 'border-slate-600 bg-slate-900'
          }`}
        >
          <svg viewBox="0 0 100 100" className="h-8 w-8">
            {pips.map(([cx, cy], idx) => (
              <circle
                key={idx}
                cx={cx}
                cy={cy}
                r={10.5}
                fill={canRoll ? (displayVal === 6 ? '#dc2626' : '#0f172a') : '#94a3b8'}
              />
            ))}
          </svg>
        </div>

        <span className="text-xs uppercase tracking-wider sm:text-sm">
          {canRoll ? 'Roll' : value > 0 ? `Rolled ${value}` : 'Wait'}
        </span>
      </button>
    </div>
  );
}
