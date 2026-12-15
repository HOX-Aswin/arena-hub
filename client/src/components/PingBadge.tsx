import { Activity } from 'lucide-react';
import type { ConnectionState } from '../net/wsClient';

interface PingBadgeProps {
  connectionState: ConnectionState;
  pingMs: number | null;
  compact?: boolean;
}

export function PingBadge({ connectionState, pingMs, compact = false }: PingBadgeProps) {
  let colorClass = 'border-slate-700 bg-slate-900/80 text-slate-400';
  let dotClass = 'bg-slate-500';
  let label = 'Offline';

  if (connectionState === 'connecting') {
    colorClass = 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    dotClass = 'bg-amber-400 animate-pulse';
    label = 'Connecting';
  } else if (connectionState === 'connected') {
    if (pingMs === null) {
      colorClass = 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300';
      dotClass = 'bg-cyan-400';
      label = '-- ms';
    } else if (pingMs < 60) {
      colorClass = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
      dotClass = 'bg-emerald-400';
      label = `${pingMs} ms`;
    } else if (pingMs < 130) {
      colorClass = 'border-amber-500/30 bg-amber-500/10 text-amber-300';
      dotClass = 'bg-amber-400';
      label = `${pingMs} ms`;
    } else {
      colorClass = 'border-rose-500/30 bg-rose-500/10 text-rose-300';
      dotClass = 'bg-rose-400';
      label = `${pingMs} ms`;
    }
  }

  return (
    <div
      data-testid="ping-indicator"
      className={`inline-flex shrink-0 items-center rounded-full border font-mono font-semibold tracking-wide ${
        compact ? 'gap-1.5 px-2 py-0.5 text-[11px]' : 'gap-2 px-3 py-1 text-xs'
      } ${colorClass}`}
      title="Live WebSocket round-trip latency"
    >
      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
      {!compact && <Activity className="h-3.5 w-3.5 opacity-80" />}
      <span>{label}</span>
    </div>
  );
}
