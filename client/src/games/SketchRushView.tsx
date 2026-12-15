import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eraser, Palette, Send, Sparkles, Undo2 } from 'lucide-react';
import { SketchRushSub, type SketchSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

type StrokePoint = [number, number, number, number, number]; // [qx, qy, colorIdx, brushSize, isStart]

interface ChatEntry {
  id: number;
  sender: string;
  text: string;
  kind: 'guess' | 'correct' | 'system';
}

const BRUSH_COLORS = [
  '#0f172a', // black ink
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // yellow
  '#22c55e', // green
  '#06b6d4', // cyan
  '#3b82f6', // blue
  '#a855f7', // purple
  '#ec4899', // pink
  '#ffffff', // eraser white
];

const BRUSH_SIZES = [
  { label: 'S', size: 4 },
  { label: 'M', size: 10 },
  { label: 'L', size: 20 },
];

const LOGICAL_W = 960;
const LOGICAL_H = 540;

export function SketchRushView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<StrokePoint[]>([]);
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [syncState, setSyncState] = useState<SketchSyncState>({
    phase: 'choosing',
    drawerId: 0,
    turnIndex: 0,
    totalTurns: 1,
    maskedWord: '',
    solvedIds: [],
    revealedWord: '',
  });
  const [wordChoices, setWordChoices] = useState<string[]>([]);
  const [secretWord, setSecretWord] = useState<string>('');
  const [chatLog, setChatLog] = useState<ChatEntry[]>([]);
  const [guessText, setGuessText] = useState('');
  const [colorIdx, setColorIdx] = useState(0);
  const [brushSize, setBrushSize] = useState(10);

  const redrawAllStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    const pts = strokesRef.current;
    if (pts.length === 0) return;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let prevX = 0;
    let prevY = 0;

    for (let i = 0; i < pts.length; i++) {
      const [qx, qy, cIdx, size, isStart] = pts[i];
      const x = (qx / 10000) * LOGICAL_W;
      const y = (qy / 10000) * LOGICAL_H;
      const color = BRUSH_COLORS[cIdx] ?? '#0f172a';

      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = size;

      if (isStart === 1 || i === 0) {
        ctx.beginPath();
        ctx.arc(x, y, size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      prevX = x;
      prevY = y;
    }
  }, []);

  const drawSinglePoint = useCallback((pt: StrokePoint, prevPt: StrokePoint | undefined) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const [qx, qy, cIdx, size, isStart] = pt;
    const x = (qx / 10000) * LOGICAL_W;
    const y = (qy / 10000) * LOGICAL_H;
    const color = BRUSH_COLORS[cIdx] ?? '#0f172a';

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = size;

    if (isStart === 1 || !prevPt) {
      ctx.beginPath();
      ctx.arc(x, y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const px = (prevPt[0] / 10000) * LOGICAL_W;
      const py = (prevPt[1] / 10000) * LOGICAL_H;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    redrawAllStrokes();
  }, [redrawAllStrokes]);

  useEffect(() => {
    const applySyncPayload = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const decoded = unpackMsg<SketchSyncState>(payload);
      if (!decoded || !decoded.phase) return;
      setSyncState(decoded);
      if (decoded.phase !== 'choosing') {
        setWordChoices([]);
      }
      if (decoded.phase !== 'drawing') {
        setSecretWord('');
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial && initial.payload.byteLength > 0) {
      applySyncPayload(initial.payload);
    }

    return wsClient.subscribe({
      onStateSync: (msg) => {
        applySyncPayload(msg.payload);
      },
      onGamePayload: (msg) => {
        switch (msg.subType) {
          case SketchRushSub.S_WORD_CHOICES: {
            const data = unpackMsg<{ choices?: string[] }>(msg.payload);
            setWordChoices(Array.isArray(data?.choices) ? data.choices : []);
            break;
          }
          case SketchRushSub.S_SECRET_WORD: {
            const data = unpackMsg<{ word?: string }>(msg.payload);
            setSecretWord(data?.word ?? '');
            setWordChoices([]);
            break;
          }
          case SketchRushSub.S_STROKE: {
            const pt = unpackMsg<StrokePoint>(msg.payload);
            if (!Array.isArray(pt) || pt.length < 5) break;
            if (msg.actorId === playerId) break; // already applied locally
            const prev = strokesRef.current[strokesRef.current.length - 1];
            strokesRef.current.push(pt);
            drawSinglePoint(pt, prev);
            break;
          }
          case SketchRushSub.S_CLEAR: {
            strokesRef.current = [];
            redrawAllStrokes();
            break;
          }
          case SketchRushSub.S_UNDO: {
            const data = unpackMsg<{ strokes?: StrokePoint[] }>(msg.payload);
            if (Array.isArray(data?.strokes)) {
              strokesRef.current = data.strokes;
              redrawAllStrokes();
            }
            break;
          }
          case SketchRushSub.S_CHAT: {
            const entry = unpackMsg<ChatEntry>(msg.payload);
            if (entry && entry.text) {
              setChatLog((prev) => [...prev.slice(-45), entry]);
            }
            break;
          }
          default:
            break;
        }
      },
    });
  }, [drawSinglePoint, playerId, redrawAllStrokes]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog]);

  const isDrawer = syncState.drawerId === playerId;
  const hasSolved = syncState.solvedIds.includes(playerId);
  const canDraw =
    gameState === RoomLifecycleState.PLAYING && isDrawer && syncState.phase === 'drawing';
  const canGuess =
    gameState === RoomLifecycleState.PLAYING &&
    !isDrawer &&
    !hasSolved &&
    syncState.phase === 'drawing';

  const drawerPlayer = useMemo(
    () => players.find((p) => p.id === syncState.drawerId),
    [players, syncState.drawerId]
  );

  const emitStrokePoint = (clientX: number, clientY: number, isStart: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const pt: StrokePoint = [
      Math.round(normX * 10000),
      Math.round(normY * 10000),
      colorIdx,
      brushSize,
      isStart ? 1 : 0,
    ];
    const prev = strokesRef.current[strokesRef.current.length - 1];
    strokesRef.current.push(pt);
    drawSinglePoint(pt, prev);
    wsClient.sendGamePayload(SketchRushSub.C_STROKE, packMsg(pt));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    isDrawingRef.current = true;
    emitStrokePoint(e.clientX, e.clientY, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw || !isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    emitStrokePoint(e.clientX, e.clientY, false);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      isDrawingRef.current = false;
      activePointerIdRef.current = null;
    }
  };

  const handleGuessSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = guessText.trim();
    if (!clean || !canGuess) return;
    wsClient.sendGamePayload(SketchRushSub.C_GUESS, packMsg({ text: clean }));
    setGuessText('');
  };

  const promptBanner = useMemo(() => {
    if (gameState === RoomLifecycleState.COUNTDOWN) {
      return `Get Ready! Match starting in ${Math.max(1, Math.ceil(stateTimer))}s`;
    }
    if (syncState.phase === 'choosing') {
      return isDrawer
        ? 'Pick a word to draw!'
        : `${drawerPlayer?.name ?? 'Drawer'} is choosing a word...`;
    }
    if (syncState.phase === 'turn_end') {
      return `Word revealed: ${syncState.revealedWord.toUpperCase()}`;
    }
    if (isDrawer) {
      return `DRAW: ${secretWord.toUpperCase()}`;
    }
    return syncState.maskedWord || '_ _ _ _';
  }, [drawerPlayer?.name, gameState, isDrawer, secretWord, stateTimer, syncState]);

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-hidden p-2 sm:p-3 lg:flex-row">
      {/* Left / Main Canvas Column */}
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {/* Word Prompt Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className="rounded bg-pink-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-pink-300">
              Turn {Math.min(syncState.totalTurns, syncState.turnIndex + 1)}/{Math.max(1, syncState.totalTurns)}
            </span>
            <span className="truncate font-semibold">
              Drawer: <strong className="text-white">{drawerPlayer?.name ?? '...'}</strong>
            </span>
          </div>

          <div className="font-mono text-sm font-black tracking-[0.18em] text-cyan-300 sm:text-base">
            {promptBanner}
          </div>

          <div className="flex items-center gap-1">
            {syncState.solvedIds.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {syncState.solvedIds.length} solved
              </span>
            )}
          </div>
        </div>

        {/* Responsive 16:9 Canvas Stage */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-950/90 p-1">
          <canvas
            ref={canvasRef}
            width={LOGICAL_W}
            height={LOGICAL_H}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            className={`aspect-video max-h-full w-auto max-w-full rounded-lg bg-white shadow-xl ${
              canDraw ? 'cursor-crosshair' : 'cursor-default'
            }`}
            style={{ touchAction: 'none' }}
          />

          {/* Drawer Word Choice Overlay */}
          {isDrawer && syncState.phase === 'choosing' && wordChoices.length > 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/80 p-4 backdrop-blur-sm">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-pink-300">
                <Sparkles className="h-4 w-4" />
                <span>Choose a word to draw ({Math.max(0, Math.ceil(stateTimer))}s)</span>
              </div>
              <div className="flex flex-wrap justify-center gap-2.5">
                {wordChoices.map((w, idx) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() =>
                      wsClient.sendGamePayload(
                        SketchRushSub.C_SELECT_WORD,
                        packMsg({ wordIndex: idx })
                      )
                    }
                    className="rounded-xl border border-pink-400/50 bg-slate-900 px-4 py-2.5 text-sm font-extrabold uppercase tracking-wide text-white shadow-lg transition hover:border-pink-300 hover:bg-pink-500/20"
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Drawer Toolbar (disabled/hidden for guessers) */}
        {isDrawer && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Palette className="mr-1 h-4 w-4 text-slate-400" />
              {BRUSH_COLORS.map((hex, idx) => (
                <button
                  key={hex}
                  type="button"
                  disabled={!canDraw}
                  onClick={() => setColorIdx(idx)}
                  aria-label={`Brush color ${idx + 1}`}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    colorIdx === idx ? 'scale-110 border-cyan-300' : 'border-slate-700'
                  } disabled:opacity-40`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {BRUSH_SIZES.map((b) => (
                <button
                  key={b.label}
                  type="button"
                  disabled={!canDraw}
                  onClick={() => setBrushSize(b.size)}
                  className={`rounded-lg border px-2 py-1 text-xs font-bold transition ${
                    brushSize === b.size
                      ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  } disabled:opacity-40`}
                >
                  {b.label}
                </button>
              ))}
              <button
                type="button"
                disabled={!canDraw}
                onClick={() => wsClient.sendGamePayload(SketchRushSub.C_UNDO, packMsg(null))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-bold text-slate-200 hover:border-slate-500 disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                disabled={!canDraw}
                onClick={() => wsClient.sendGamePayload(SketchRushSub.C_CLEAR, packMsg(null))}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right / Bottom Guess Feed & Input */}
      <aside className="flex h-36 shrink-0 flex-col rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 lg:h-auto lg:w-72">
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-400">
          <span>Guesses &amp; Feed</span>
          <span className="font-mono text-slate-500">
            {players.map((p) => `${p.name}:${p.score}`).slice(0, 2).join(' · ')}
          </span>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto pr-1 text-xs">
          {chatLog.map((entry) => (
            <div
              key={entry.id}
              className={`rounded-lg px-2 py-1 ${
                entry.kind === 'correct'
                  ? 'bg-emerald-500/15 font-bold text-emerald-300'
                  : entry.kind === 'system'
                  ? 'bg-slate-800/70 italic text-cyan-300'
                  : 'bg-slate-950/70 text-slate-200'
              }`}
            >
              {entry.kind === 'guess' && (
                <span className="mr-1.5 font-bold text-slate-400">{entry.sender}:</span>
              )}
              <span>{entry.text}</span>
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleGuessSubmit} className="mt-2 flex gap-1.5">
          <input
            type="text"
            value={guessText}
            onChange={(e) => setGuessText(e.target.value)}
            disabled={!canGuess}
            maxLength={64}
            placeholder={
              isDrawer
                ? 'You are drawing...'
                : hasSolved
                ? 'Word guessed!'
                : 'Type your guess...'
            }
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-400 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canGuess || !guessText.trim()}
            className="inline-flex items-center justify-center rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </aside>
    </div>
  );
}
