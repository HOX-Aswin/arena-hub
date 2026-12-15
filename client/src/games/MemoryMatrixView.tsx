import { useEffect, useState } from 'react';
import { Eye, Grid3x3, Heart } from 'lucide-react';
import { MemoryMatrixSub, type MemoryMatrixSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

export function MemoryMatrixView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [sequence, setSequence] = useState<number[]>([]);
  const [step, setStep] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [eliminated, setEliminated] = useState(false);
  const [wrongFlashCell, setWrongFlashCell] = useState<number | null>(null);
  const [syncState, setSyncState] = useState<MemoryMatrixSyncState>({
    level: 1,
    maxLevels: 10,
    gridSize: 4,
    seqLength: 4,
    phase: 'memorize',
    players: [],
  });

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<MemoryMatrixSyncState>(payload);
      if (sync && Array.isArray(sync.players)) {
        setSyncState(sync);
        const me = sync.players.find((p) => p.id === playerId);
        if (me) {
          setStep(me.step);
          setStrikes(me.strikes);
          setCompleted(me.completed);
          setEliminated(me.eliminated);
        }
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === MemoryMatrixSub.S_LEVEL_START) {
          const data = unpackMsg<{ sequence?: number[] }>(msg.payload);
          if (Array.isArray(data?.sequence)) {
            setSequence(data.sequence);
            setStep(0);
            setCompleted(false);
            setWrongFlashCell(null);
          }
        } else if (msg.subType === MemoryMatrixSub.S_TAP_RESULT) {
          const res = unpackMsg<{
            ok?: boolean;
            cellIndex?: number;
            step?: number;
            strikes?: number;
            completed?: boolean;
            eliminated?: boolean;
          }>(msg.payload);
          if (!res) return;
          setStep(res.step ?? 0);
          setStrikes(res.strikes ?? 0);
          setCompleted(Boolean(res.completed));
          setEliminated(Boolean(res.eliminated));
          if (!res.ok && typeof res.cellIndex === 'number') {
            setWrongFlashCell(res.cellIndex);
            window.setTimeout(() => setWrongFlashCell(null), 320);
          }
        }
      },
    });
  }, [playerId]);

  const canTap =
    gameState === RoomLifecycleState.PLAYING &&
    syncState.phase === 'input' &&
    !completed &&
    !eliminated;

  const handleCellTap = (cellIdx: number) => {
    if (!canTap) return;
    wsClient.sendGamePayload(MemoryMatrixSub.C_TAP_CELL, packMsg({ cellIndex: cellIdx }));
  };

  const gridSize = syncState.gridSize || 4;
  const totalCells = gridSize * gridSize;
  const isMemorize = syncState.phase === 'memorize';

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-hidden p-2.5 sm:p-4 lg:flex-row">
      {/* Main Grid Column */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-between gap-2">
        {/* Level + Phase Strip */}
        <div className="flex w-full max-w-lg shrink-0 items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2">
            <Grid3x3 className="h-4 w-4 text-sky-400" />
            <span className="font-mono font-bold text-white">
              Level {syncState.level}/{syncState.maxLevels} ({gridSize}×{gridSize})
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold ${
              eliminated
                ? 'bg-rose-500/20 text-rose-300'
                : isMemorize
                ? 'bg-sky-500/20 text-sky-300'
                : completed
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-cyan-500/15 text-cyan-200'
            }`}
          >
            {isMemorize ? (
              <>
                <Eye className="h-3.5 w-3.5" />
                <span>MEMORIZE ({stateTimer.toFixed(1)}s)</span>
              </>
            ) : eliminated ? (
              'ELIMINATED'
            ) : completed ? (
              'LEVEL CLEARED!'
            ) : gameState === RoomLifecycleState.COUNTDOWN ? (
              `Starting in ${Math.max(1, Math.ceil(stateTimer))}s`
            ) : (
              `Tap ${step + 1} of ${syncState.seqLength}`
            )}
          </span>

          <div className="flex items-center gap-1">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Heart
                key={idx}
                className={`h-3.5 w-3.5 ${
                  idx < 3 - strikes ? 'fill-rose-500 text-rose-500' : 'text-slate-700'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Centered Aspect-Square Grid */}
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          <div
            className="grid aspect-square h-full max-h-[min(100%,440px)] w-auto max-w-full gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/80 p-2.5 sm:gap-2 sm:p-3"
            style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: totalCells }).map((_, cellIdx) => {
              const seqPos = sequence.indexOf(cellIdx);
              const isTarget = seqPos !== -1;
              const isSolvedTile = isTarget && seqPos < step;
              const showNumber = (isMemorize || syncState.phase === 'level_end') && isTarget;
              const isWrong = wrongFlashCell === cellIdx;

              return (
                <button
                  key={cellIdx}
                  type="button"
                  disabled={!canTap || isSolvedTile}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleCellTap(cellIdx);
                  }}
                  className={`flex items-center justify-center rounded-xl border-2 font-mono text-lg font-black transition active:scale-95 sm:text-xl ${
                    isWrong
                      ? 'border-rose-400 bg-rose-500 text-white'
                      : isSolvedTile
                      ? 'border-emerald-400 bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                      : showNumber
                      ? 'border-sky-300 bg-sky-400 text-slate-950 shadow-lg shadow-sky-400/25'
                      : 'border-slate-700/90 bg-slate-950/90 text-slate-600 hover:border-slate-500'
                  }`}
                >
                  {showNumber ? seqPos + 1 : isSolvedTile ? seqPos + 1 : ''}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Player Progress Strip */}
      <aside className="flex shrink-0 flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 lg:w-64">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Players Status
        </div>
        <div className="grid grid-cols-2 gap-1.5 overflow-y-auto lg:grid-cols-1">
          {players.map((p) => {
            const st = syncState.players.find((x) => x.id === p.id);
            const livesLeft = Math.max(0, 3 - (st?.strikes ?? 0));
            return (
              <div
                key={p.id}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                  st?.eliminated
                    ? 'border-slate-800 bg-slate-950/40 opacity-45'
                    : st?.completed
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-bold text-white">
                    {p.name}
                    {p.id === playerId ? ' (You)' : ''}
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {st?.eliminated
                      ? 'Out'
                      : `${st?.step ?? 0}/${syncState.seqLength} · ${p.score} pts`}
                  </div>
                </div>
                <div className="flex shrink-0 gap-0.5">
                  {Array.from({ length: 3 }).map((_, idx) => (
                    <Heart
                      key={idx}
                      className={`h-3 w-3 ${
                        idx < livesLeft ? 'fill-rose-500 text-rose-500' : 'text-slate-700'
                      }`}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
