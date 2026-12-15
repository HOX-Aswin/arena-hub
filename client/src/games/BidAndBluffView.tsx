import { useEffect, useState } from 'react';
import { Award, Check, Sparkles } from 'lucide-react';
import { BidAndBluffSub, type BidSyncPayload } from '@shared/arenaProtocols';
import { packMsg, unpackMsg } from '@shared/msgpack';
import { RoomLifecycleState } from '@shared/protocol';
import { wsClient } from '../net/wsClient';
import type { GameComponentProps } from './registry';

interface BidRevealPayload {
  round: number;
  pot: number;
  winningBid: number | null;
  winnerId: number | null;
  bids: Record<string, number>;
}

const NUMBERS = Array.from({ length: 15 }, (_, i) => i + 1);

export function BidAndBluffView({ playerId, players, gameState, stateTimer }: GameComponentProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const [reveal, setReveal] = useState<BidRevealPayload | null>(null);
  const [sync, setSync] = useState<BidSyncPayload>({
    round: 1,
    totalRounds: 6,
    phase: 'bid',
    pot: 500,
    lockedIds: [],
  });

  useEffect(() => {
    const apply = (payload: Uint8Array) => {
      if (payload.byteLength === 0) return;
      const s = unpackMsg<BidSyncPayload>(payload);
      if (s && typeof s.round === 'number') {
        setSync((prev) => {
          if (s.round !== prev.round) {
            setPicked(null);
            setReveal(null);
          }
          return s;
        });
      }
    };
    const initial = wsClient.getLastStateSync();
    if (initial) apply(initial.payload);

    return wsClient.subscribe({
      onStateSync: (m) => apply(m.payload),
      onGamePayload: (msg) => {
        if (msg.subType === BidAndBluffSub.S_ROUND_RESULT) {
          const rev = unpackMsg<BidRevealPayload>(msg.payload);
          if (rev) setReveal(rev);
        }
      },
    });
  }, []);

  const canPick = gameState === RoomLifecycleState.PLAYING && sync.phase === 'bid';

  const sendBid = (num: number) => {
    if (!canPick) return;
    setPicked(num);
    wsClient.sendGamePayload(
      BidAndBluffSub.C_SUBMIT_BID,
      packMsg({ round: sync.round, bid: num })
    );
  };

  const winnerPlayer = reveal?.winnerId ? players.find((p) => p.id === reveal.winnerId) : undefined;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden p-2.5 sm:p-4">
      <div className="mx-auto flex w-full max-w-2xl shrink-0 items-center justify-between rounded-xl border border-orange-500/30 bg-slate-900/90 px-4 py-2">
        <div>
          <div className="font-mono text-[11px] font-bold text-slate-400">
            Round {sync.round}/{sync.totalRounds} &middot; Lowest Unique Wins
          </div>
          <div className="flex items-center gap-1.5 text-base font-black text-orange-300 sm:text-xl">
            <Sparkles className="h-4 w-4" />
            <span>Pot {sync.pot}+ pts</span>
          </div>
        </div>
        <div className="text-right font-mono text-xs text-slate-300">
          <div>Locked: {sync.lockedIds.length}/{players.length}</div>
          <div className="text-slate-400">{Math.max(0, Math.ceil(stateTimer))}s</div>
        </div>
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col justify-center overflow-y-auto">
        {gameState === RoomLifecycleState.COUNTDOWN ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center font-mono text-5xl font-black text-white">
            {Math.max(1, Math.ceil(stateTimer))}
          </div>
        ) : sync.phase === 'reveal' && reveal ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="flex items-center justify-center gap-2 text-center text-base font-black text-orange-300 sm:text-xl">
              <Award className="h-5 w-5" />
              <span>
                {reveal.winningBid !== null && winnerPlayer
                  ? `${winnerPlayer.name} won with unique #${reveal.winningBid} (+${reveal.pot})!`
                  : 'No unique number picked — nobody wins!'}
              </span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {players.map((p) => {
                const bid = reveal.bids[String(p.id)];
                const isWinner = p.id === reveal.winnerId;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs sm:text-sm ${
                      isWinner
                        ? 'border-emerald-400 bg-emerald-500/20 text-white'
                        : p.id === playerId
                        ? 'border-cyan-400/40 bg-cyan-500/10 text-slate-200'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300'
                    }`}
                  >
                    <span className="font-bold">{p.name}</span>
                    <span className="font-mono font-black">
                      {bid !== undefined ? `#${bid}` : 'No Bid'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 sm:gap-2.5">
            {NUMBERS.map((n) => {
              const selected = picked === n;
              return (
                <button
                  key={n}
                  type="button"
                  disabled={!canPick}
                  onClick={() => sendBid(n)}
                  className={`relative flex h-14 items-center justify-center rounded-2xl border-2 font-mono text-xl font-black transition active:scale-95 sm:h-16 sm:text-2xl ${
                    selected
                      ? 'border-cyan-300 bg-cyan-400 text-slate-950 shadow-lg shadow-cyan-400/25'
                      : 'border-slate-700 bg-slate-900/90 text-white hover:border-orange-400/70'
                  }`}
                >
                  <span>{n}</span>
                  {selected && (
                    <Check className="absolute right-2 top-2 h-4 w-4 stroke-[3]" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-2xl shrink-0 flex-wrap justify-center gap-1.5">
        {players.map((p) => {
          const ok = sync.lockedIds.includes(p.id);
          return (
            <span
              key={p.id}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                ok
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-900 text-slate-500'
              }`}
            >
              {p.name} {ok ? '✓' : '...'}
            </span>
          );
        })}
      </div>
    </div>
  );
}
