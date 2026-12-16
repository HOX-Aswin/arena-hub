import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Gamepad2,
  Hash,
  Layers,
  Plus,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import {
  ALL_GAME_TAGS,
  GAME_TAG_META,
  type GameMetadata,
  type GameTag,
} from '@shared/games';
import { fetchServerHealth } from '../net/apiClient';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface LobbyViewProps {
  games: GameMetadata[];
  gamesLoaded: boolean;
  connectionState: ConnectionState;
  pingMs: number | null;
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  initialJoinCode: string;
  errorMessage: string | null;
  onCreateRoom: () => void;
  onJoinRoom: (roomCode: string) => void;
}

export function LobbyView({
  games,
  gamesLoaded,
  connectionState,
  pingMs,
  playerName,
  onPlayerNameChange,
  initialJoinCode,
  errorMessage,
  onCreateRoom,
  onJoinRoom,
}: LobbyViewProps) {
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [isWakingServer, setIsWakingServer] = useState(false);
  const [selectedTag, setSelectedTag] = useState<'all' | GameTag>('all');

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(initialJoinCode);
    }
  }, [initialJoinCode]);

  // Non-blocking warm-up ping on mount to detect cold-start spin-up latency
  useEffect(() => {
    const controller = new AbortController();
    const startedAt = performance.now();
    const slowTimer = window.setTimeout(() => {
      setIsWakingServer(true);
    }, 500);

    fetchServerHealth(controller.signal)
      .then(() => {
        const elapsed = performance.now() - startedAt;
        if (elapsed <= 500) {
          setIsWakingServer(false);
        } else {
          window.setTimeout(() => setIsWakingServer(false), 1200);
        }
      })
      .catch(() => {
        // Keep indicator subtle while WebSocket reconnect loop handles live state
        setIsWakingServer(connectionState !== 'connected');
      })
      .finally(() => {
        window.clearTimeout(slowTimer);
      });

    return () => {
      window.clearTimeout(slowTimer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (connectionState === 'connected' && pingMs !== null && pingMs <= 500) {
      setIsWakingServer(false);
    }
  }, [connectionState, pingMs]);

  const cleanName = playerName.trim();
  const canSubmitName = cleanName.length > 0;
  const cleanJoinCode = joinCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  const isConnected = connectionState === 'connected';
  const showWarmupBadge =
    isWakingServer || (connectionState !== 'connected' && pingMs === null) || (pingMs !== null && pingMs > 500);

  return (
    <div className="min-h-[100dvh] bg-[radial-gradient(ellipse_at_top,_rgba(34,211,238,0.12),_transparent_55%),_#070b14] px-4 py-6 text-slate-100 sm:px-6 sm:py-10">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {/* Top Brand + Live Telemetry */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 px-5 py-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/15 text-cyan-300 shadow-lg shadow-cyan-500/10">
              <Gamepad2 className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">
                  ARENA HUB
                </h1>
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                  Party Lobby
                </span>
              </div>
              <p className="text-xs text-slate-400 sm:text-sm">
                Configurable multiplayer rooms &middot; Playlists, custom timers &amp; live leaderboard
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {showWarmupBadge && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-200">
                <Zap className="h-3.5 w-3.5 animate-pulse text-amber-300" />
                <span>Waking Singapore server...</span>
              </div>
            )}
            <PingBadge connectionState={connectionState} pingMs={pingMs} />
          </div>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Main Identity + Room Actions */}
        <div className="grid gap-5 lg:grid-cols-12">
          <section className="flex flex-col justify-between gap-5 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-xl lg:col-span-5">
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="player-name-input"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-400"
                >
                  Display Name
                </label>
                <input
                  id="player-name-input"
                  type="text"
                  maxLength={20}
                  value={playerName}
                  onChange={(e) => onPlayerNameChange(e.target.value)}
                  placeholder="Enter your nickname..."
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 text-sm font-medium text-white placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
                />
              </div>

              <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3.5 text-xs text-slate-300">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-cyan-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Host a Configurable Room</span>
                </div>
                <p className="leading-relaxed text-slate-400">
                  Create a 4-character party room first, then pick your exact game playlist or random rotation, round timers, and scoring rules in the waiting room.
                </p>
              </div>

              <button
                type="button"
                disabled={!isConnected || !canSubmitName}
                onClick={onCreateRoom}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-teal-400 px-4 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" />
                <span>Create Party Room</span>
              </button>
            </div>

            <div className="border-t border-slate-800 pt-4">
              <label
                htmlFor="join-code-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-400"
              >
                Join With 4-Character Code
              </label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (isConnected && canSubmitName && cleanJoinCode.length === 4) {
                    onJoinRoom(cleanJoinCode);
                  }
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="join-code-input"
                    type="text"
                    maxLength={4}
                    value={cleanJoinCode}
                    onChange={(e) =>
                      setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))
                    }
                    placeholder="ABCD"
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 py-2.5 pl-9 pr-3 font-mono text-sm font-bold uppercase tracking-[0.2em] text-white placeholder-slate-600 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!isConnected || !canSubmitName || cleanJoinCode.length !== 4}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-bold text-white transition hover:border-cyan-400/60 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Join</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>
          </section>

          {/* Registered Games Catalog Preview */}
          <section className="flex flex-col gap-4 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-xl lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-cyan-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                  Registered Game Modules
                </h2>
              </div>
              <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-0.5 text-xs font-semibold text-slate-400">
                {selectedTag === 'all'
                  ? `${games.length} Available`
                  : `${games.filter((g) => g.tags?.includes(selectedTag)).length} / ${games.length}`}
              </span>
            </div>

            {gamesLoaded && games.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedTag('all')}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition ${
                    selectedTag === 'all'
                      ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                      : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  All ({games.length})
                </button>
                {ALL_GAME_TAGS.map((tag) => {
                  const meta = GAME_TAG_META[tag];
                  const active = selectedTag === tag;
                  const count = games.filter((g) => g.tags?.includes(tag)).length;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag(tag)}
                      className="shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition"
                      style={{
                        borderColor: active ? meta.color : 'rgba(51, 65, 85, 0.9)',
                        backgroundColor: active ? `${meta.color}28` : 'rgba(2, 6, 23, 0.7)',
                        color: active ? meta.color : '#cbd5e1',
                      }}
                    >
                      {meta.label} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {!gamesLoaded ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-8 text-sm text-slate-400">
                Loading game registry from server...
              </div>
            ) : games.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-8 text-center">
                <Gamepad2 className="mb-3 h-9 w-9 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-200">
                  No Game Plug-ins Registered Yet
                </h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                  The configurable party hub, playlist orchestrator, and networking core are online. You can still create and configure a waiting room now; registered games will automatically appear in both this catalog and the host playlist selector.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {games
                  .filter((g) => selectedTag === 'all' || g.tags?.includes(selectedTag))
                  .map((game) => (
                  <div
                    key={game.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-4 transition hover:border-slate-700"
                  >
                    <div>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                          style={{
                            backgroundColor: `${game.accentColor}22`,
                            color: game.accentColor,
                            border: `1px solid ${game.accentColor}44`,
                          }}
                        >
                          {game.badge}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                          <Users className="h-3.5 w-3.5" />
                          {game.minPlayers}–{game.maxPlayers}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-white">{game.name}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">{game.tagline}</p>

                      {Array.isArray(game.tags) && game.tags.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {game.tags.map((tag) => {
                            const tMeta = GAME_TAG_META[tag];
                            if (!tMeta) return null;
                            return (
                              <span
                                key={tag}
                                className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                                style={{
                                  backgroundColor: `${tMeta.color}1e`,
                                  color: tMeta.color,
                                  border: `1px solid ${tMeta.color}44`,
                                }}
                              >
                                {tMeta.label}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {game.controls.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {game.controls.slice(0, 3).map((ctrl) => (
                          <span
                            key={ctrl}
                            className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-400"
                          >
                            {ctrl}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
