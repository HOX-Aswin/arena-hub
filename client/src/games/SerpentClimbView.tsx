import { useEffect, useMemo, useRef, useState } from 'react';
import { Trophy } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import {
  SerpentClimbSub,
  type SerpentClimbSyncPayload,
  type SerpentMoveEvent,
} from '@shared/arenaProtocols';
import { unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { PerspectiveStage } from '../components/PerspectiveStage';
import { TabletopDiceButton } from '../components/TabletopDiceButton';
import { SerpentClimb3D } from '../three/scenes/SerpentClimb3D';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

function tileToSvgCenter(tile: number): [number, number] {
  if (tile <= 0) return [35, 965];
  const clamped = Math.min(100, Math.max(1, tile));
  const zero = clamped - 1;
  const rowFromBottom = Math.floor(zero / 10);
  const row = 9 - rowFromBottom;
  const colInRow = zero % 10;
  const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
  return [col * 100 + 50, row * 100 + 50];
}

function buildLadderGeometry(fromTile: number, toTile: number) {
  const [x1, y1] = tileToSvgCenter(fromTile);
  const [x2, y2] = tileToSvgCenter(toTile);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 14;
  const ny = (dx / len) * 14;
  const rungCount = Math.max(3, Math.floor(len / 42));
  const rungs: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (let i = 1; i < rungCount; i++) {
    const t = i / rungCount;
    const cx = x1 + dx * t;
    const cy = y1 + dy * t;
    rungs.push({ x1: cx - nx, y1: cy - ny, x2: cx + nx, y2: cy + ny });
  }
  return {
    railA: { x1: x1 - nx, y1: y1 - ny, x2: x2 - nx, y2: y2 - ny },
    railB: { x1: x1 + nx, y1: y1 + ny, x2: x2 + nx, y2: y2 + ny },
    rungs,
  };
}

function buildSnakePath(fromTile: number, toTile: number) {
  const [x1, y1] = tileToSvgCenter(fromTile);
  const [x2, y2] = tileToSvgCenter(toTile);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 44;
  const ny = (dx / len) * 44;
  const c1x = x1 + dx * 0.33 + nx;
  const c1y = y1 + dy * 0.33 + ny;
  const c2x = x1 + dx * 0.66 - nx;
  const c2y = y1 + dy * 0.66 - ny;
  return {
    head: [x1, y1] as [number, number],
    tail: [x2, y2] as [number, number],
    d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
  };
}

const SNAKE_PALETTES = [
  { body: '#f43f5e', stripe: '#fda4af' },
  { body: '#a855f7', stripe: '#d8b4fe' },
  { body: '#ec4899', stripe: '#f9a8d4' },
  { body: '#fb7185', stripe: '#fecdd3' },
];

export function SerpentClimbView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [sync, setSync] = useState<SerpentClimbSyncPayload>({
    round: 1,
    totalRounds: 1,
    phase: 'roll',
    currentPlayerId: 0,
    lastDice: 0,
    ladders: [],
    snakes: [],
    players: [],
    lastMove: null,
    lastEvent: 'Roll to climb to 100!',
    winnerId: 0,
  });

  // Animated board-unit [0..1000] override during step-by-step hops and slides
  const [animOverride, setAnimOverride] = useState<{
    playerId: number;
    x: number;
    y: number;
    durationMs: number;
  } | null>(null);
  const lastSeqRef = useRef(0);
  const animTimersRef = useRef<number[]>([]);

  const clearAnimTimers = () => {
    for (const id of animTimersRef.current) {
      window.clearTimeout(id);
    }
    animTimersRef.current = [];
  };

  const runMoveAnimation = (ev: SerpentMoveEvent) => {
    if (ev.seq <= lastSeqRef.current) return;
    lastSeqRef.current = ev.seq;
    clearAnimTimers();

    const coords = ev.pathCoords;
    if (!coords || coords.length < 2) return;

    const hasJump = ev.jumpType !== 'none' && coords.length >= 3;
    const hopCount = hasJump ? coords.length - 1 : coords.length;

    // Step 1..N: hop tile by tile
    let elapsed = 0;
    for (let i = 1; i < hopCount; i++) {
      const [bx, by] = coords[i];
      const tId = window.setTimeout(() => {
        setAnimOverride({
          playerId: ev.playerId,
          x: bx * 100,
          y: by * 100,
          durationMs: 130,
        });
      }, elapsed);
      animTimersRef.current.push(tId);
      elapsed += 155;
    }

    // Final jump: smooth climb up ladder or slide down snake
    if (hasJump) {
      const [jx, jy] = coords[coords.length - 1];
      const jumpId = window.setTimeout(() => {
        setAnimOverride({
          playerId: ev.playerId,
          x: jx * 100,
          y: jy * 100,
          durationMs: 480,
        });
      }, elapsed + 80);
      animTimersRef.current.push(jumpId);
      elapsed += 600;
    }

    const doneId = window.setTimeout(() => {
      setAnimOverride(null);
    }, elapsed + 60);
    animTimersRef.current.push(doneId);
  };

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<SerpentClimbSyncPayload>(payload);
      if (s && Array.isArray(s.players)) {
        setSync(s);
        if (s.lastMove && s.lastMove.seq > lastSeqRef.current) {
          runMoveAnimation(s.lastMove);
        }
      }
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    const unsub = wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === SerpentClimbSub.S_MOVE_EVENT) {
          const ev = unpackMsg<SerpentMoveEvent>(msg.payload);
          if (ev) runMoveAnimation(ev);
        }
      },
    });
    return () => {
      clearAnimTimers();
      unsub();
    };
  }, []);

  const isMyTurn =
    gameState === RoomLifecycleState.PLAYING &&
    sync.currentPlayerId === playerId &&
    sync.phase !== 'round_end';

  const handleRoll = () => {
    if (!isMyTurn) return;
    wsClient.sendGamePayload(SerpentClimbSub.C_ROLL_DICE, new Uint8Array(0));
  };

  // Precompute 100 grid tiles in visual row-major order
  const gridTiles = useMemo(() => {
    const tiles: { tile: number; col: number; row: number; bg: string }[] = [];
    for (let tile = 1; tile <= 100; tile++) {
      const zero = tile - 1;
      const rowFromBottom = Math.floor(zero / 10);
      const row = 9 - rowFromBottom;
      const colInRow = zero % 10;
      const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
      const checker = (row + col) % 2 === 0;
      let bg = checker ? '#0f172a' : '#1e293b';
      if (tile === 100) bg = '#78350f';
      else if (tile === 1) bg = '#064e3b';
      tiles.push({ tile, col, row, bg });
    }
    return tiles;
  }, []);

  const currentActor = players.find((p) => p.id === sync.currentPlayerId);
  const turnLabel =
    sync.phase === 'round_end'
      ? `${players.find((p) => p.id === sync.winnerId)?.name ?? 'Winner'} reached #100!`
      : isMyTurn
      ? 'Your turn — Roll!'
      : `${currentActor?.name ?? 'Player'}'s turn`;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-1.5 overflow-hidden bg-[radial-gradient(circle_at_center,_rgba(16,185,129,0.09),_transparent_65%)] p-1.5 sm:p-3">
      {/* Compact Player Position Pills + Event */}
      <div className="mx-auto flex w-full max-w-2xl shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-800/90 bg-slate-900/90 px-2.5 py-1 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {sync.players.map((sp) => {
            const meta = players.find((p) => p.id === sp.playerId);
            const pal = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
            const active = sp.playerId === sync.currentPlayerId && sync.phase !== 'round_end';
            return (
              <span
                key={sp.playerId}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  active
                    ? 'border-emerald-400 bg-emerald-500/20 text-white'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: pal.fill }} />
                <span className="max-w-[54px] truncate">{meta?.name ?? `P${sp.playerId}`}</span>
                <span className="text-emerald-300">#{sp.pos}</span>
              </span>
            );
          })}
        </div>
        <span className="truncate text-[10px] font-semibold text-slate-300">{sync.lastEvent}</span>
      </div>

      {/* 10x10 SVG Board Stage */}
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
                    viewBox="0 0 1000 1000"
                    className="h-full w-full rounded-2xl border-2 border-slate-700/80 bg-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.65)]"
                  >
                    {/* 100 Numbered Squares */}
                    {gridTiles.map(({ tile, col, row, bg }) => (
                      <g key={tile}>
                        <rect
                          x={col * 100}
                          y={row * 100}
                          width={100}
                          height={100}
                          fill={bg}
                          stroke="#334155"
                          strokeWidth={2}
                        />
                        <text
                          x={col * 100 + 10}
                          y={row * 100 + 26}
                          fill={tile === 100 ? '#fde047' : tile === 1 ? '#6ee7b7' : '#94a3b8'}
                          fontSize={tile === 100 ? 22 : 19}
                          fontWeight="800"
                          fontFamily="monospace"
                        >
                          {tile === 100 ? '100★' : tile}
                        </text>
                      </g>
                    ))}

                    {/* Ladders */}
                    {sync.ladders.map((l, idx) => {
                      const geom = buildLadderGeometry(l.from, l.to);
                      return (
                        <g key={`lad-${idx}`} opacity={0.92}>
                          <line
                            {...geom.railA}
                            stroke="#fbbf24"
                            strokeWidth={7}
                            strokeLinecap="round"
                          />
                          <line
                            {...geom.railB}
                            stroke="#fbbf24"
                            strokeWidth={7}
                            strokeLinecap="round"
                          />
                          {geom.rungs.map((r, rIdx) => (
                            <line
                              key={rIdx}
                              {...r}
                              stroke="#fef08a"
                              strokeWidth={5}
                              strokeLinecap="round"
                            />
                          ))}
                        </g>
                      );
                    })}

                    {/* Snakes */}
                    {sync.snakes.map((s, idx) => {
                      const path = buildSnakePath(s.from, s.to);
                      const pal = SNAKE_PALETTES[idx % SNAKE_PALETTES.length];
                      return (
                        <g key={`snk-${idx}`} opacity={0.9}>
                          <path
                            d={path.d}
                            fill="none"
                            stroke={pal.body}
                            strokeWidth={14}
                            strokeLinecap="round"
                          />
                          <path
                            d={path.d}
                            fill="none"
                            stroke={pal.stripe}
                            strokeWidth={5}
                            strokeDasharray="10 14"
                            strokeLinecap="round"
                          />
                          <circle
                            cx={path.head[0]}
                            cy={path.head[1]}
                            r={14}
                            fill={pal.body}
                            stroke="#0f172a"
                            strokeWidth={3}
                          />
                          <circle cx={path.head[0] - 4} cy={path.head[1] - 3} r={2.8} fill="#fff" />
                          <circle cx={path.head[0] + 4} cy={path.head[1] - 3} r={2.8} fill="#fff" />
                        </g>
                      );
                    })}

                    {/* Player Tokens */}
                    {sync.players.map((sp, idx) => {
                      const meta = players.find((p) => p.id === sp.playerId);
                      const pal = PLAYER_PALETTE[(meta?.colorIndex ?? idx) % PLAYER_PALETTE.length];
                      const isAnim = animOverride?.playerId === sp.playerId;

                      let [cx, cy] = isAnim
                        ? [animOverride.x, animOverride.y]
                        : tileToSvgCenter(sp.pos);

                      if (!isAnim) {
                        const sameTile = sync.players.filter((o) => o.pos === sp.pos);
                        if (sameTile.length > 1) {
                          const slot = sameTile.findIndex((o) => o.playerId === sp.playerId);
                          const angle = (slot / sameTile.length) * Math.PI * 2;
                          cx += Math.cos(angle) * 16;
                          cy += Math.sin(angle) * 16;
                        }
                      }

                      const isMe = sp.playerId === playerId;
                      const isTurn = sp.playerId === sync.currentPlayerId && sync.phase !== 'round_end';

                      return (
                        <g
                          key={sp.playerId}
                          transform={`translate(${cx}, ${cy})`}
                          style={{
                            transition: `transform ${isAnim ? animOverride.durationMs : 220}ms cubic-bezier(0.22, 1, 0.36, 1)`,
                          }}
                        >
                          {isTurn && (
                            <circle
                              r={29}
                              fill="none"
                              stroke="#ffffff"
                              strokeWidth={4}
                              className="animate-ping"
                            />
                          )}
                          <circle r={21} cy={4} fill="rgba(0,0,0,0.5)" />
                          <circle
                            r={20}
                            fill={pal.fill}
                            stroke="#ffffff"
                            strokeWidth={isMe ? 5 : 3}
                          />
                          <text
                            y={6}
                            textAnchor="middle"
                            fill="#020617"
                            fontSize={16}
                            fontWeight="900"
                          >
                            {(meta?.name ?? 'P').slice(0, 2).toUpperCase()}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            )}
            render3D={() => (
              <SerpentClimb3D
                playerId={playerId}
                players={players}
                sync={sync}
                animOverride={animOverride}
              />
            )}
            overlay={
              sync.phase === 'round_end' ? (
                <div className="pointer-events-none absolute inset-x-4 top-1/2 z-20 -translate-y-1/2 rounded-2xl border border-emerald-400/60 bg-slate-950/90 px-4 py-3 text-center shadow-2xl backdrop-blur">
                  <div className="inline-flex items-center gap-1.5 text-sm font-black text-emerald-300">
                    <Trophy className="h-4 w-4" />
                    <span>{sync.lastEvent}</span>
                  </div>
                </div>
              ) : null
            }
          />
        )}
      </div>

      {/* Thumb-Zone 3D Dice Roll Bar */}
      <div className="mx-auto flex w-full max-w-md shrink-0 items-center justify-center">
        <TabletopDiceButton
          value={sync.lastDice}
          canRoll={isMyTurn}
          onRoll={handleRoll}
          turnLabel={turnLabel}
          accentColor="#10b981"
          timerSec={gameState === RoomLifecycleState.PLAYING ? stateTimer : undefined}
        />
      </div>
    </div>
  );
}
