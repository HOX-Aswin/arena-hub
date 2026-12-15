import { useEffect, useRef, useState } from 'react';
import { Bomb, Flame, Heart, Send } from 'lucide-react';
import { PLAYER_PALETTE } from '@shared/games';
import { BombChainSub, type BombChainSyncState } from '@shared/gameProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import type { GameComponentProps } from './registry';
import { wsClient } from '../net/wsClient';

export function BombChainView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [syncState, setSyncState] = useState<BombChainSyncState>({
    activePlayerId: 0,
    prompt: 'ING',
    fuseTotal: 10,
    usedCount: 0,
    players: [],
  });
  const [typingText, setTypingText] = useState('');
  const [livePreview, setLivePreview] = useState<{ playerId: number; text: string }>({
    playerId: 0,
    text: '',
  });
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'boom' | 'warn' } | null>(null);

  useEffect(() => {
    const applySync = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const sync = unpackMsg<BombChainSyncState>(payload);
      if (sync && Array.isArray(sync.players)) {
        setSyncState(sync);
      }
    };

    const initial = wsClient.getLastStateSync();
    if (initial) applySync(initial.payload);

    return wsClient.subscribe({
      onStateSync: (msg) => applySync(msg.payload),
      onGamePayload: (msg) => {
        if (msg.subType === BombChainSub.S_TYPE_PREVIEW) {
          const p = unpackMsg<{ playerId?: number; text?: string }>(msg.payload);
          setLivePreview({ playerId: p?.playerId ?? 0, text: p?.text ?? '' });
        } else if (msg.subType === BombChainSub.S_EVENT) {
          const ev = unpackMsg<{
            kind?: 'defuse' | 'boom' | 'invalid';
            playerId?: number;
            word?: string;
            reason?: string;
          }>(msg.payload);
          const actor = players.find((x) => x.id === ev?.playerId);
          if (ev?.kind === 'defuse') {
            setTypingText('');
            setBanner({
              text: `${actor?.name ?? 'Player'} played ${ev.word ?? ''}!`,
              tone: 'ok',
            });
          } else if (ev?.kind === 'boom') {
            setTypingText('');
            setBanner({
              text: `BOOM! ${actor?.name ?? 'Player'} lost a life!`,
              tone: 'boom',
            });
          } else if (ev?.kind === 'invalid') {
            setBanner({ text: ev.reason ?? 'Invalid word!', tone: 'warn' });
          }
        }
      },
    });
  }, [players]);

  const isMyTurn =
    gameState === RoomLifecycleState.PLAYING && syncState.activePlayerId === playerId;

  // Auto-focus text box whenever it becomes our turn
  useEffect(() => {
    if (isMyTurn) {
      setTypingText('');
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
  }, [isMyTurn, syncState.prompt]);

  const handleInputChange = (val: string) => {
    const clean = val.replace(/[^a-zA-Z]/g, '').slice(0, 22);
    setTypingText(clean);
    if (isMyTurn) {
      wsClient.sendGamePayload(
        BombChainSub.C_TYPE_PREVIEW,
        packMsg({ text: clean.toUpperCase() })
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMyTurn || !typingText.trim()) return;
    wsClient.sendGamePayload(
      BombChainSub.C_SUBMIT_WORD,
      packMsg({ word: typingText.trim() })
    );
  };

  const fuseRatio = Math.max(
    0,
    Math.min(1, stateTimer / Math.max(1, syncState.fuseTotal || 10))
  );

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2.5 sm:p-4">
      {/* Top Status + Syllable Prompt */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Bomb
            className={`h-4 w-4 ${
              fuseRatio < 0.35 ? 'animate-bounce text-rose-400' : 'text-amber-400'
            }`}
          />
          <span>Used words: {syncState.usedCount}</span>
        </div>

        {banner ? (
          <span
            className={`rounded-full px-3 py-0.5 text-xs font-bold ${
              banner.tone === 'ok'
                ? 'bg-emerald-500/15 text-emerald-300'
                : banner.tone === 'boom'
                ? 'bg-rose-500/20 text-rose-300'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {banner.text}
          </span>
        ) : (
          <span className="text-xs text-slate-400">
            {gameState === RoomLifecycleState.COUNTDOWN
              ? `Bomb arming in ${Math.max(1, Math.ceil(stateTimer))}s...`
              : isMyTurn
              ? 'YOUR TURN! Type a word containing the syllable!'
              : `${
                  players.find((p) => p.id === syncState.activePlayerId)?.name ?? 'Player'
                } has the bomb`}
          </span>
        )}

        <div className="w-24">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all duration-100 ${
                fuseRatio < 0.35 ? 'bg-rose-500' : 'bg-amber-400'
              }`}
              style={{ width: `${Math.round(fuseRatio * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Circular Player Ring + Center Bomb Syllable */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto py-1">
        {/* Center Bomb Core */}
        <div
          className={`flex flex-col items-center justify-center rounded-2xl border-2 px-6 py-4 text-center shadow-2xl transition ${
            isMyTurn
              ? 'border-rose-400 bg-rose-500/15 shadow-rose-500/20'
              : 'border-amber-500/40 bg-slate-900/90'
          }`}
        >
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-amber-300">
            <Flame className="h-3.5 w-3.5 animate-pulse" />
            <span>Required Syllable</span>
          </div>
          <div className="font-mono text-4xl font-black tracking-[0.25em] text-white sm:text-5xl">
            {syncState.prompt}
          </div>
          {livePreview.playerId === syncState.activePlayerId && livePreview.text && (
            <div className="mt-2 rounded-lg border border-slate-700 bg-slate-950/90 px-3 py-1 font-mono text-sm font-bold tracking-wider text-cyan-300">
              {livePreview.text}
            </div>
          )}
        </div>

        {/* Player Ring Cards */}
        <div className="flex w-full max-w-4xl flex-wrap items-center justify-center gap-2.5">
          {players.map((p) => {
            const state = syncState.players.find((s) => s.id === p.id);
            const livesLeft = state?.lives ?? 3;
            const eliminated = state?.eliminated ?? false;
            const hasBomb = p.id === syncState.activePlayerId && !eliminated;
            const palette = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];

            return (
              <div
                key={p.id}
                className={`flex min-w-[140px] items-center justify-between gap-2.5 rounded-xl border px-3 py-2 transition ${
                  eliminated
                    ? 'border-slate-800/60 bg-slate-950/40 opacity-45'
                    : hasBomb
                    ? 'scale-[1.03] border-rose-400 bg-rose-500/15 shadow-lg shadow-rose-500/15'
                    : 'border-slate-800 bg-slate-900/80'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: palette.fill }}
                    />
                    <span className="truncate text-xs font-bold text-white">
                      {p.name}
                      {p.id === playerId ? ' (You)' : ''}
                    </span>
                    {hasBomb && <Bomb className="h-3.5 w-3.5 shrink-0 animate-bounce text-rose-400" />}
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    {Array.from({ length: 3 }).map((_, idx) => (
                      <Heart
                        key={idx}
                        className={`h-3.5 w-3.5 ${
                          idx < livesLeft
                            ? 'fill-rose-500 text-rose-500'
                            : 'text-slate-700'
                        }`}
                      />
                    ))}
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      {p.score} pts
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Auto-focused Turn Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="mx-auto flex w-full max-w-lg shrink-0 gap-2 rounded-xl border border-slate-800 bg-slate-900/95 p-2"
      >
        <input
          ref={inputRef}
          type="text"
          value={typingText}
          disabled={!isMyTurn}
          onChange={(e) => handleInputChange(e.target.value)}
          placeholder={
            isMyTurn
              ? `Type a word with "${syncState.prompt}"...`
              : 'Wait for your turn...'
          }
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold uppercase tracking-wider text-white placeholder-slate-500 outline-none focus:border-cyan-400 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!isMyTurn || typingText.trim().length < 3}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-500 to-amber-500 px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
          <span>Defuse</span>
        </button>
      </form>
    </div>
  );
}
