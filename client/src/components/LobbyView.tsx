import { useEffect, useState } from 'react';
import { Gamepad2, Loader2, Lock, Plus, ArrowRight, Layers, Users } from 'lucide-react';
import type { GameMetadata } from '@shared/games';
import { fetchGamesCatalog, fetchServerHealth } from '../net/apiClient';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface LobbyViewProps {
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  selectedGameId: string;
  onSelectGame: (gameId: string) => void;
  onGamesLoaded?: (games: GameMetadata[]) => void;
  joinCode: string;
  onJoinCodeChange: (code: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: () => void;
  connectionState: ConnectionState;
  pingMs: number | null;
  errorMsg: string | null;
}

export function LobbyView({
  playerName,
  onPlayerNameChange,
  selectedGameId,
  onSelectGame,
  onGamesLoaded,
  joinCode,
  onJoinCodeChange,
  onCreateRoom,
  onJoinRoom,
  connectionState,
  pingMs,
  errorMsg,
}: LobbyViewProps) {
  const [games, setGames] = useState<GameMetadata[]>([]);
  const [gamesLoaded, setGamesLoaded] = useState<boolean>(false);
  const [activeRooms, setActiveRooms] = useState<number | null>(null);
  const [isWakingServer, setIsWakingServer] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    let retryTimer: number | null = null;

    const slowTimer = window.setTimeout(() => {
      if (!cancelled) {
        setIsWakingServer(true);
      }
    }, 500);

    const pingHealth = () => {
      const startedAt = performance.now();
      fetchServerHealth(controller.signal)
        .then((health) => {
          if (cancelled) return;
          window.clearTimeout(slowTimer);
          const elapsed = performance.now() - startedAt;
          setActiveRooms(health.activeRooms);
          if (elapsed > 500) {
            window.setTimeout(() => {
              if (!cancelled) setIsWakingServer(false);
            }, 600);
          } else {
            setIsWakingServer(false);
          }
        })
        .catch(() => {
          if (cancelled || controller.signal.aborted) return;
          setIsWakingServer(true);
          retryTimer = window.setTimeout(pingHealth, 2500);
        });
    };

    pingHealth();

    fetchGamesCatalog(controller.signal)
      .then((list) => {
        if (cancelled) return;
        setGames(list);
        setGamesLoaded(true);
        onGamesLoaded?.(list);
        const firstActive = list.find((g) => g.status === 'active');
        if (firstActive && !list.some((g) => g.id === selectedGameId && g.status === 'active')) {
          onSelectGame(firstActive.id);
        }
      })
      .catch(() => {
        if (!cancelled) setGamesLoaded(true);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      controller.abort();
    };
  }, []);

  const isConnected = connectionState === 'connected';
  const cleanJoinCode = joinCode.trim().toUpperCase();
  const canSubmitName = playerName.trim().length > 0;
  const hasActiveGame = games.some((g) => g.id === selectedGameId && g.status === 'active');

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-8 sm:px-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/10 text-cyan-300 shadow-lg shadow-cyan-500/10">
            <Gamepad2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">ArenaHub</h1>
            <p className="text-xs text-slate-400">
              Modular Hub-and-Spoke Multiplayer Platform · Binary WebSockets
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {isWakingServer && (
            <div
              data-testid="waking-server-badge"
              className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-semibold text-amber-200"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
              <span>Waking Singapore server...</span>
            </div>
          )}
          <PingBadge connectionState={connectionState} pingMs={pingMs} />
        </div>
      </header>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {/* Player Identity + Join/Create Controls */}
      <section className="grid grid-cols-1 gap-6 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-6 backdrop-blur lg:grid-cols-[1.1fr_1fr]">
        <div className="flex flex-col justify-between gap-5">
          <div>
            <label
              htmlFor="player-name-input"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              Display Name
            </label>
            <input
              id="player-name-input"
              type="text"
              maxLength={20}
              value={playerName}
              onChange={(e) => onPlayerNameChange(e.target.value)}
              placeholder="Enter callsign..."
              className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950/90 px-4 py-3 text-base font-medium text-white placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={onCreateRoom}
              disabled={!isConnected || !canSubmitName || !hasActiveGame}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-5 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="h-4 w-4" />
              Create Room
            </button>
          </div>
        </div>

        {/* Join Room by 4-char Code */}
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/75 p-5">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Join Existing Room
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Enter a 4-character room code or open a shared <code className="text-cyan-400">/#CODE</code> link.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isConnected && canSubmitName && cleanJoinCode.length === 4) {
                onJoinRoom();
              }
            }}
            className="flex gap-2.5"
          >
            <input
              type="text"
              maxLength={4}
              value={joinCode}
              onChange={(e) =>
                onJoinCodeChange(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
              }
              placeholder="ABCD"
              aria-label="Room Code"
              className="w-36 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-center font-mono text-lg font-bold tracking-[0.25em] text-white placeholder-slate-600 outline-none transition focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={!isConnected || !canSubmitName || cleanJoinCode.length !== 4}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-3 text-sm font-bold text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Join Room
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>

      {/* Dynamic Game Registry Selector */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Select Game Module</h2>
            <p className="text-xs text-slate-400">
              Plug-in architecture powered by <code className="text-slate-300">BaseGameRoom</code> &amp;{' '}
              <code className="text-slate-300">GameRegistry</code>
            </p>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs text-slate-400 sm:inline-flex">
            <Layers className="h-3.5 w-3.5 text-cyan-400" />
            {activeRooms !== null ? `${activeRooms} Active Rooms · ` : ''}
            {games.length} {games.length === 1 ? 'Module' : 'Modules'} Registered
          </span>
        </div>

        {games.length === 0 ? (
          <div
            data-testid="empty-game-registry"
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-800 bg-slate-950/60 px-6 py-12 text-center"
          >
            <Layers className="h-8 w-8 text-slate-500" />
            <div className="text-sm font-semibold text-slate-200">
              {gamesLoaded ? 'No games registered in GameRegistry yet' : 'Loading game registry...'}
            </div>
            <p className="max-w-md text-xs text-slate-500">
              Register a <code className="text-slate-400">BaseGameRoom</code> subclass on the server and a matching component in the client registry to make it playable here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {games.map((game) => {
              const isActive = game.status === 'active';
              const isSelected = selectedGameId === game.id;

              return (
                <button
                  key={game.id}
                  type="button"
                  disabled={!isActive}
                  onClick={() => isActive && onSelectGame(game.id)}
                  className={`group relative flex flex-col justify-between rounded-2xl border p-5 text-left transition ${
                    isActive
                      ? isSelected
                        ? 'border-cyan-400/70 bg-slate-900/90 shadow-xl shadow-cyan-500/10'
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                      : 'cursor-not-allowed border-slate-800/60 bg-slate-950/60 opacity-65'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                          isActive
                            ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                            : 'border border-slate-700 bg-slate-800 text-slate-400'
                        }`}
                      >
                        {!isActive && <Lock className="h-3 w-3" />}
                        {game.badge}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                        <Users className="h-3.5 w-3.5" />
                        {game.minPlayers}–{game.maxPlayers}
                      </span>
                    </div>

                    <h3 className="mt-4 text-xl font-bold text-white">{game.name}</h3>
                    <div className="mt-0.5 text-xs font-semibold" style={{ color: game.accentColor }}>
                      {game.tagline}
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-slate-400">{game.description}</p>
                  </div>

                  {game.controls.length > 0 && (
                    <div className="mt-5 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-3">
                      {game.controls.map((ctrl) => (
                        <span
                          key={ctrl}
                          className="rounded-md bg-slate-950/80 px-2 py-1 font-mono text-[10px] text-slate-300"
                        >
                          {ctrl}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
