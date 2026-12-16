import { useEffect, useMemo, useState } from 'react';
import { Trophy } from 'lucide-react';
import { LudoArenaSub, type LudoSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { TabletopDiceButton } from '../components/TabletopDiceButton';
import { LudoArena3D } from '../three/scenes/LudoArena3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

const SEAT_COLORS = [
  { name: 'Red', fill: '#ef4444', light: '#fca5a5', dark: '#991b1b', glow: 'rgba(239,68,68,0.55)' },
  { name: 'Green', fill: '#22c55e', light: '#86efac', dark: '#166534', glow: 'rgba(34,197,94,0.55)' },
  { name: 'Yellow', fill: '#eab308', light: '#fde047', dark: '#854d0e', glow: 'rgba(234,179,8,0.55)' },
  { name: 'Blue', fill: '#3b82f6', light: '#93c5fd', dark: '#1e40af', glow: 'rgba(59,130,246,0.55)' },
] as const;

const SEAT_START_OFFSETS = [0, 13, 26, 39] as const;
const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const STAR_SQUARES = new Set([8, 21, 34, 47]);

// 52 main track coordinates [col, row] in 15x15 grid
const MAIN_TRACK: [number, number][] = [
  [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0], [8, 0],
  [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7], [14, 8],
  [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14], [6, 14],
  [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7], [0, 6],
];

const HOME_COLUMNS: [number, number][][] = [
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
];

const GOAL_CENTERS: [number, number][] = [
  [645, 750],
  [750, 645],
  [855, 750],
  [750, 855],
];

const YARD_BASES: [number, number][] = [
  [0, 0],
  [900, 0],
  [900, 900],
  [0, 900],
];

const YARD_SLOTS: [number, number][] = [
  [195, 195],
  [405, 195],
  [195, 405],
  [405, 405],
];

function getTokenCenter(seat: number, tokenIdx: number, progress: number): [number, number] {
  if (progress === -1) {
    const [bx, by] = YARD_BASES[seat] ?? [0, 0];
    const [sx, sy] = YARD_SLOTS[tokenIdx % 4];
    return [bx + sx, by + sy];
  }
  if (progress >= 0 && progress <= 50) {
    const globalIdx = (SEAT_START_OFFSETS[seat] + progress) % 52;
    const [col, row] = MAIN_TRACK[globalIdx];
    return [col * 100 + 50, row * 100 + 50];
  }
  if (progress >= 51 && progress <= 55) {
    const [col, row] = HOME_COLUMNS[seat][progress - 51];
    return [col * 100 + 50, row * 100 + 50];
  }
  return GOAL_CENTERS[seat] ?? [750, 750];
}

export function LudoArenaView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [sync, setSync] = useState<LudoSyncPayload>({
    round: 1,
    totalRounds: 1,
    mode: 'classic',
    tokensPerPlayer: 4,
    phase: 'roll',
    currentPlayerId: 0,
    dice: 0,
    consecutiveSixes: 0,
    movableTokens: [],
    players: [],
    lastEvent: 'Preparing board...',
    winnerId: 0,
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<LudoSyncPayload>(payload);
      if (s && Array.isArray(s.players)) setSync(s);
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);
    return wsClient.subscribe({ onStateSync: (m) => apply(m.payload) });
  }, []);

  const isMyTurn =
    gameState === RoomLifecycleState.PLAYING &&
    sync.currentPlayerId === playerId &&
    sync.phase !== 'round_end';

  const canRoll = isMyTurn && sync.phase === 'roll';
  const canMove = isMyTurn && sync.phase === 'move';
  const currentActor = players.find((p) => p.id === sync.currentPlayerId);

  const handleRoll = () => {
    if (!canRoll) return;
    wsClient.sendGamePayload(LudoArenaSub.C_ROLL_DICE, new Uint8Array(0));
  };

  const handleMoveToken = (tokenIdx: number) => {
    if (!canMove || !sync.movableTokens.includes(tokenIdx)) return;
    wsClient.sendGamePayload(LudoArenaSub.C_MOVE_TOKEN, packMsg({ tokenIdx }));
  };

  // Compute token positions with slight cluster offsets when multiple tokens share a square
  const renderedTokens = useMemo(() => {
    const raw: {
      playerId: number;
      seat: number;
      tokenIdx: number;
      progress: number;
      cx: number;
      cy: number;
      key: string;
    }[] = [];

    for (const lp of sync.players) {
      for (let idx = 0; idx < lp.tokens.length; idx++) {
        const prog = lp.tokens[idx];
        const [cx, cy] = getTokenCenter(lp.seat, idx, prog);
        const key = prog === -1 ? `yard-${lp.seat}-${idx}` : `${Math.round(cx)}-${Math.round(cy)}`;
        raw.push({
          playerId: lp.playerId,
          seat: lp.seat,
          tokenIdx: idx,
          progress: prog,
          cx,
          cy,
          key,
        });
      }
    }

    const groups = new Map<string, typeof raw>();
    for (const t of raw) {
      const list = groups.get(t.key) ?? [];
      list.push(t);
      groups.set(t.key, list);
    }

    const CLUSTER_OFFSETS: [number, number][] = [
      [-14, -14],
      [14, -14],
      [-14, 14],
      [14, 14],
      [0, -18],
      [0, 18],
    ];

    return raw.map((t) => {
      const group = groups.get(t.key) ?? [t];
      if (group.length <= 1 || t.progress === -1) return t;
      const gIdx = group.indexOf(t);
      const [ox, oy] = CLUSTER_OFFSETS[gIdx % CLUSTER_OFFSETS.length];
      return { ...t, cx: t.cx + ox, cy: t.cy + oy };
    });
  }, [sync.players]);

  const seatPlayerMap = useMemo(() => {
    const m = new Map<number, { name: string; playerId: number; finished: number }>();
    for (const lp of sync.players) {
      const meta = players.find((p) => p.id === lp.playerId);
      m.set(lp.seat, {
        name: meta?.name ?? `P${lp.playerId}`,
        playerId: lp.playerId,
        finished: lp.finishedCount,
      });
    }
    return m;
  }, [players, sync.players]);

  const turnLabel =
    sync.phase === 'round_end'
      ? `${players.find((p) => p.id === sync.winnerId)?.name ?? 'Winner'} wins!`
      : isMyTurn
      ? sync.phase === 'roll'
        ? 'Your turn — Roll!'
        : `Rolled ${sync.dice} — Tap token!`
      : `${currentActor?.name ?? 'Player'}'s turn`;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-1.5 overflow-hidden bg-[radial-gradient(circle_at_center,_rgba(245,158,11,0.08),_transparent_65%)] p-1.5 sm:p-3">
      {/* Top Status & Corner Seat Badges */}
      <div className="mx-auto flex w-full max-w-2xl shrink-0 items-center justify-between gap-1.5 rounded-xl border border-slate-800/90 bg-slate-900/90 px-2.5 py-1 text-[11px]">
        <div className="flex items-center gap-1.5 truncate">
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-amber-300">
            {sync.mode === 'quick' ? 'Quick 2T' : 'Classic 4T'}
          </span>
          <span className="truncate font-semibold text-slate-200">{sync.lastEvent}</span>
        </div>
        {sync.consecutiveSixes > 0 && (
          <span className="shrink-0 rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-300">
            6x{sync.consecutiveSixes}
          </span>
        )}
      </div>

      {/* Main Board Stage + Compact Corner Avatars */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/85 px-10 py-8 text-center font-mono text-5xl font-black text-white shadow-2xl">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : (
          <PerspectiveStage
            className="relative h-full w-full overflow-hidden rounded-2xl"
            render2D={() => (
              <div className="flex h-full w-full items-center justify-center">
                <div className="relative flex aspect-square h-full max-h-full w-auto max-w-full items-center justify-center">
                  <svg
                    viewBox="0 0 1500 1500"
                    className="h-full w-full rounded-2xl border-2 border-slate-700/80 bg-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.65)]"
                  >
                    {/* 52 Main Track Squares */}
                    {MAIN_TRACK.map(([col, row], idx) => {
                      const startSeat = SEAT_START_OFFSETS.indexOf(idx as 0 | 13 | 26 | 39);
                      const isStart = startSeat !== -1;
                      const isStar = STAR_SQUARES.has(idx);
                      const fill = isStart
                        ? SEAT_COLORS[startSeat].fill
                        : SAFE_SQUARES.has(idx)
                        ? '#1e293b'
                        : '#f8fafc';
                      return (
                        <g key={`track-${idx}`}>
                          <rect
                            x={col * 100}
                            y={row * 100}
                            width={100}
                            height={100}
                            fill={fill}
                            stroke="#334155"
                            strokeWidth={3}
                          />
                          {(isStar || isStart) && (
                            <polygon
                              points="50,18 59,39 82,41 64,56 70,79 50,66 30,79 36,56 18,41 41,39"
                              transform={`translate(${col * 100}, ${row * 100})`}
                              fill={isStart ? 'rgba(255,255,255,0.85)' : '#94a3b8'}
                            />
                          )}
                        </g>
                      );
                    })}

                    {/* 4 Colored 5-tile Home Columns */}
                    {HOME_COLUMNS.map((cells, seatIdx) =>
                      cells.map(([col, row], stepIdx) => (
                        <rect
                          key={`hc-${seatIdx}-${stepIdx}`}
                          x={col * 100}
                          y={row * 100}
                          width={100}
                          height={100}
                          fill={SEAT_COLORS[seatIdx].fill}
                          fillOpacity={0.85}
                          stroke="#1e293b"
                          strokeWidth={3}
                        />
                      ))
                    )}

                    {/* Center 3x3 Home Goal Triangles */}
                    <polygon points="600,600 750,750 600,900" fill={SEAT_COLORS[0].fill} stroke="#0f172a" strokeWidth={4} />
                    <polygon points="600,600 900,600 750,750" fill={SEAT_COLORS[1].fill} stroke="#0f172a" strokeWidth={4} />
                    <polygon points="900,600 900,900 750,750" fill={SEAT_COLORS[2].fill} stroke="#0f172a" strokeWidth={4} />
                    <polygon points="600,900 750,750 900,900" fill={SEAT_COLORS[3].fill} stroke="#0f172a" strokeWidth={4} />
                    <circle cx={750} cy={750} r={46} fill="#0f172a" stroke="#f8fafc" strokeWidth={4} />
                    <text
                      x={750}
                      y={762}
                      textAnchor="middle"
                      fill="#fbbf24"
                      fontSize={36}
                      fontWeight="900"
                    >
                      ★
                    </text>

                    {/* 4 Corner Yards */}
                    {YARD_BASES.map(([bx, by], seatIdx) => {
                      const col = SEAT_COLORS[seatIdx];
                      const seatInfo = seatPlayerMap.get(seatIdx);
                      const isTurn = seatInfo?.playerId === sync.currentPlayerId && sync.phase !== 'round_end';
                      return (
                        <g key={`yard-${seatIdx}`}>
                          <rect
                            x={bx}
                            y={by}
                            width={600}
                            height={600}
                            fill={col.fill}
                            stroke={isTurn ? '#ffffff' : '#0f172a'}
                            strokeWidth={isTurn ? 12 : 4}
                          />
                          <rect
                            x={bx + 85}
                            y={by + 85}
                            width={430}
                            height={430}
                            rx={44}
                            fill="#0f172a"
                            fillOpacity={0.92}
                            stroke={col.light}
                            strokeOpacity={0.45}
                            strokeWidth={4}
                          />
                          {YARD_SLOTS.slice(0, sync.tokensPerPlayer).map(([sx, sy], slotIdx) => (
                            <circle
                              key={`slot-${seatIdx}-${slotIdx}`}
                              cx={bx + sx}
                              cy={by + sy}
                              r={54}
                              fill="#1e293b"
                              stroke={col.fill}
                              strokeWidth={5}
                            />
                          ))}
                        </g>
                      );
                    })}

                    {/* Tokens */}
                    {renderedTokens.map((t) => {
                      const col = SEAT_COLORS[t.seat] ?? SEAT_COLORS[0];
                      const isMine = t.playerId === playerId;
                      const isMovable = canMove && isMine && sync.movableTokens.includes(t.tokenIdx);

                      return (
                        <g
                          key={`tok-${t.playerId}-${t.tokenIdx}`}
                          transform={`translate(${t.cx}, ${t.cy})`}
                          onPointerDown={(e) => {
                            if (!isMovable) return;
                            e.preventDefault();
                            handleMoveToken(t.tokenIdx);
                          }}
                          style={{
                            cursor: isMovable ? 'pointer' : 'default',
                            transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                          }}
                        >
                          {isMovable && (
                            <>
                              <circle r={54} fill="transparent" />
                              <circle
                                r={44}
                                fill="none"
                                stroke="#ffffff"
                                strokeWidth={7}
                                className="animate-ping"
                              />
                              <circle
                                r={40}
                                fill={col.glow}
                                stroke="#ffffff"
                                strokeWidth={5}
                              />
                            </>
                          )}
                          <circle
                            r={30}
                            cy={5}
                            fill="rgba(0,0,0,0.45)"
                          />
                          <circle
                            r={30}
                            fill={col.fill}
                            stroke="#ffffff"
                            strokeWidth={isMine ? 6 : 4}
                          />
                          <circle
                            r={14}
                            fill={col.light}
                            fillOpacity={0.9}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            )}
            render3D={() => (
              <LudoArena3D
                playerId={playerId}
                players={players}
                sync={sync}
                canMove={canMove}
                onMoveToken={handleMoveToken}
              />
            )}
            overlay={
              <>
                {[
                  { seat: 0, pos: 'top-1.5 left-1.5' },
                  { seat: 1, pos: 'top-1.5 right-1.5' },
                  { seat: 2, pos: 'bottom-1.5 right-1.5' },
                  { seat: 3, pos: 'bottom-1.5 left-1.5' },
                ].map(({ seat, pos }) => {
                  const info = seatPlayerMap.get(seat);
                  if (!info) return null;
                  const isActive = info.playerId === sync.currentPlayerId && sync.phase !== 'round_end';
                  const isSelf = info.playerId === playerId;
                  const col = SEAT_COLORS[seat];
                  return (
                    <div
                      key={`corner-${seat}`}
                      className={`pointer-events-none absolute ${pos} z-10 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-extrabold shadow-lg backdrop-blur ${
                        isActive
                          ? 'border-white bg-slate-950/95 text-white ring-2 ring-amber-400/70'
                          : 'border-slate-700/80 bg-slate-950/85 text-slate-300'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: col.fill }}
                      />
                      <span className="max-w-[64px] truncate">
                        {info.name}
                        {isSelf ? '★' : ''}
                      </span>
                      <span className="font-mono text-amber-300">
                        {info.finished}/{sync.tokensPerPlayer}
                      </span>
                    </div>
                  );
                })}

                {sync.phase === 'round_end' && (
                  <div className="pointer-events-none absolute inset-x-4 top-1/2 z-20 -translate-y-1/2 rounded-2xl border border-amber-400/60 bg-slate-950/90 px-4 py-3 text-center shadow-2xl backdrop-blur">
                    <div className="inline-flex items-center gap-1.5 text-sm font-black text-amber-300">
                      <Trophy className="h-4 w-4" />
                      <span>{sync.lastEvent}</span>
                    </div>
                  </div>
                )}
              </>
            }
          />
        )}
      </div>

      {/* Thumb-Zone 3D Dice Roll Bar */}
      <div className="mx-auto flex w-full max-w-md shrink-0 items-center justify-center">
        <TabletopDiceButton
          value={sync.dice}
          canRoll={canRoll}
          onRoll={handleRoll}
          turnLabel={turnLabel}
          accentColor="#f59e0b"
          timerSec={gameState === RoomLifecycleState.PLAYING ? stateTimer : undefined}
        />
      </div>
    </div>
  );
}
