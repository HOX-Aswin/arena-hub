import { useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Crown,
  Dice5,
  Gamepad2,
  ListChecks,
  LogOut,
  Play,
  SlidersHorizontal,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import {
  ALL_GAME_TAGS,
  ALLOWED_ROUNDS_PER_GAME,
  ALLOWED_ROUND_DURATIONS,
  GAME_TAG_META,
  PLAYER_PALETTE,
  type GameDifficulty,
  type GameMetadata,
  type GameTag,
  type RoomMatchConfig,
  type ScoringMode,
  type SelectionMode,
} from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';
import type { ConnectionState } from '../net/wsClient';
import { PingBadge } from './PingBadge';

interface WaitingRoomProps {
  roomCode: string;
  playerId: number;
  hostId: number;
  players: RoomPlayerInfo[];
  config: RoomMatchConfig;
  gamesCatalog: GameMetadata[];
  pingMs: number | null;
  connectionState: ConnectionState;
  errorMessage: string | null;
  onUpdateConfig: (next: RoomMatchConfig) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
}

export function WaitingRoom({
  roomCode,
  playerId,
  hostId,
  players,
  config,
  gamesCatalog,
  pingMs,
  connectionState,
  errorMessage,
  onUpdateConfig,
  onStartMatch,
  onLeaveRoom,
}: WaitingRoomProps) {
  const [copied, setCopied] = useState(false);
  const [customTagFilter, setCustomTagFilter] = useState<'all' | GameTag>('all');

  const isHost = playerId === hostId;
  const activeGames = gamesCatalog.filter((g) => g.status === 'active');

  const patchConfig = (patch: Partial<RoomMatchConfig>) => {
    if (!isHost) return;
    onUpdateConfig({ ...config, ...patch });
  };

  const toggleAllowedTag = (tag: GameTag) => {
    if (!isHost) return;
    const current = config.allowedTags ?? [...ALL_GAME_TAGS];
    const exists = current.includes(tag);
    const nextTags = exists ? current.filter((t) => t !== tag) : [...current, tag];
    patchConfig({ allowedTags: nextTags });
  };

  const toggleGameId = (gameId: string) => {
    if (!isHost) return;
    const exists = config.selectedGameIds.includes(gameId);
    const nextIds = exists
      ? config.selectedGameIds.filter((id) => id !== gameId)
      : [...config.selectedGameIds, gameId];
    patchConfig({ selectedGameIds: nextIds, selectionMode: 'custom' });
  };

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/#${roomCode}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const minNeededToStart =
    config.selectionMode === 'custom' && config.selectedGameIds.length > 0
      ? config.selectedGameIds.reduce((acc, gid) => {
          const meta = activeGames.find((g) => g.id === gid);
          return Math.max(acc, meta?.minPlayers ?? 2);
        }, 2)
      : 2;

  const allowedTagsSet = new Set(config.allowedTags ?? ALL_GAME_TAGS);
  const matchingRandomGames = activeGames.filter((g) =>
    (g.tags ?? []).some((t) => allowedTagsSet.has(t))
  );

  const hasValidPlaylist =
    activeGames.length > 0 &&
    (config.selectionMode === 'random'
      ? matchingRandomGames.length > 0
      : config.selectedGameIds.length > 0);
  const canHostStart = isHost && hasValidPlaylist && players.length >= minNeededToStart;

  const minAllowedMaxPlayers = Math.max(2, players.length);

  return (
    <div className="min-h-[100dvh] bg-[radial-gradient(ellipse_at_top,_rgba(34,211,238,0.1),_transparent_55%),_#070b14] px-3 py-4 text-slate-100 sm:px-6 sm:py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        {/* Waiting Room Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 px-4 py-3.5 backdrop-blur">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                Room
              </span>
              <span className="font-mono text-lg font-black tracking-[0.2em] text-white">
                {roomCode}
              </span>
            </div>

            <button
              type="button"
              onClick={handleCopyInvite}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-2 text-xs font-bold text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Link Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-cyan-300" />
                  <span>Copy Invite Link</span>
                </>
              )}
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-slate-300">
              <Users className="h-3.5 w-3.5 text-cyan-400" />
              <span>
                {players.length} / {config.maxPlayers} Players
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <PingBadge connectionState={connectionState} pingMs={pingMs} />
            <button
              type="button"
              onClick={onLeaveRoom}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Leave</span>
            </button>
          </div>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Player Roster */}
          <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Users className="h-4 w-4 text-cyan-400" />
                <span>Player Roster</span>
              </h2>
              <span className="text-xs text-slate-400">
                {players.length}/{config.maxPlayers}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {players.map((p) => {
                const palette = PLAYER_PALETTE[p.colorIndex % PLAYER_PALETTE.length];
                const isRoomHost = p.id === hostId;
                const isSelf = p.id === playerId;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 ${
                      isSelf
                        ? 'border-cyan-500/40 bg-cyan-500/10'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{
                          backgroundColor: palette.fill,
                          boxShadow: `0 0 10px ${palette.glow}`,
                        }}
                      />
                      <span className="truncate text-sm font-bold text-white">{p.name}</span>
                      {isSelf && (
                        <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-cyan-200">
                          You
                        </span>
                      )}
                      {isRoomHost && (
                        <span
                          title="Room Host"
                          className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300"
                        >
                          <Crown className="h-3 w-3" />
                          Host
                        </span>
                      )}
                    </div>

                    <span className="shrink-0 font-mono text-xs font-semibold text-slate-300">
                      {p.cumulativeScore} pts
                    </span>
                  </div>
                );
              })}

              {Array.from({ length: Math.max(0, config.maxPlayers - players.length) }).map((_, idx) => (
                <div
                  key={`empty-${idx}`}
                  className="flex items-center rounded-xl border border-dashed border-slate-800/80 bg-slate-950/25 px-3 py-2 text-xs text-slate-600"
                >
                  Waiting for player...
                </div>
              ))}
            </div>
          </section>

          {/* Match Settings Panel */}
          <section className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-8">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                  <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
                  <span>Match Settings</span>
                </h2>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    isHost
                      ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {isHost ? 'Host Controls Active' : 'Host-Controlled (Live View)'}
                </span>
              </div>

              {/* Playlist Selection Mode */}
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Game Playlist Mode
                  </span>
                  <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                    {(
                      [
                        { id: 'random', label: 'Random X Games', Icon: Dice5 },
                        { id: 'custom', label: 'Pick Games', Icon: ListChecks },
                      ] as { id: SelectionMode; label: string; Icon: typeof Dice5 }[]
                    ).map(({ id, label, Icon }) => {
                      const active = config.selectionMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={!isHost}
                          onClick={() => patchConfig({ selectionMode: id })}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition ${
                            active
                              ? 'bg-cyan-400 text-slate-950'
                              : 'text-slate-400 hover:text-white disabled:hover:text-slate-400'
                          } disabled:cursor-default`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeGames.length === 0 && (
                  <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-800 bg-slate-900/50 px-3 py-2.5 text-xs text-slate-400">
                    <Gamepad2 className="h-4 w-4 shrink-0 text-slate-500" />
                    <span>No game modules registered yet — ready for upcoming games</span>
                  </div>
                )}

                {config.selectionMode === 'random' ? (
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-300">
                        Number of shuffled games in playlist:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[1, 2, 3, 5, 7, 10].map((count) => (
                          <button
                            key={count}
                            type="button"
                            disabled={!isHost}
                            onClick={() => patchConfig({ randomGameCount: count })}
                            className={`h-8 min-w-[2.2rem] rounded-lg border px-2 text-xs font-bold transition ${
                              config.randomGameCount === count
                                ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                            } disabled:cursor-default`}
                          >
                            {count}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5 border-t border-slate-800/80 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                          Included Categories
                        </span>
                        <span className="font-mono text-[11px] text-cyan-300">
                          {matchingRandomGames.length} games in pool
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_GAME_TAGS.map((tag) => {
                          const meta = GAME_TAG_META[tag];
                          const enabled = allowedTagsSet.has(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              disabled={!isHost}
                              onClick={() => toggleAllowedTag(tag)}
                              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition disabled:cursor-default"
                              style={{
                                borderColor: enabled ? meta.color : 'rgba(51, 65, 85, 0.8)',
                                backgroundColor: enabled ? `${meta.color}24` : 'rgba(15, 23, 42, 0.7)',
                                color: enabled ? meta.color : '#64748b',
                              }}
                            >
                              {enabled && <Check className="h-3 w-3 stroke-[3]" />}
                              <span>{meta.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : activeGames.length > 0 ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setCustomTagFilter('all')}
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                          customTagFilter === 'all'
                            ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                            : 'border-slate-700 bg-slate-900 text-slate-300'
                        }`}
                      >
                        All ({activeGames.length})
                      </button>
                      {ALL_GAME_TAGS.map((tag) => {
                        const meta = GAME_TAG_META[tag];
                        const active = customTagFilter === tag;
                        const count = activeGames.filter((g) => (g.tags ?? []).includes(tag)).length;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setCustomTagFilter(tag)}
                            className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition"
                            style={{
                              borderColor: active ? meta.color : 'rgba(51, 65, 85, 0.8)',
                              backgroundColor: active ? `${meta.color}24` : 'rgba(15, 23, 42, 0.7)',
                              color: active ? meta.color : '#94a3b8',
                            }}
                          >
                            {meta.label} ({count})
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                        {activeGames
                          .filter(
                            (g) => customTagFilter === 'all' || (g.tags ?? []).includes(customTagFilter)
                          )
                          .map((game) => {
                          const selected = config.selectedGameIds.includes(game.id);
                          return (
                            <button
                              key={game.id}
                              type="button"
                              disabled={!isHost}
                              onClick={() => toggleGameId(game.id)}
                              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                                selected
                                  ? 'border-cyan-400/70 bg-cyan-400/15 text-white'
                                  : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700'
                              } disabled:cursor-default`}
                            >
                              <div className="min-w-0">
                                <div className="truncate text-xs font-bold">{game.name}</div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <span className="text-[10px] text-slate-400">
                                    {game.minPlayers}–{game.maxPlayers}p
                                  </span>
                                  {(game.tags ?? []).map((tag) => {
                                    const tm = GAME_TAG_META[tag];
                                    if (!tm) return null;
                                    return (
                                      <span
                                        key={tag}
                                        className="rounded px-1 py-0.5 text-[9px] font-bold"
                                        style={{
                                          backgroundColor: `${tm.color}1e`,
                                          color: tm.color,
                                        }}
                                      >
                                        {tm.shortLabel}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                              <div
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                  selected
                                    ? 'border-cyan-300 bg-cyan-400 text-slate-950'
                                    : 'border-slate-700 bg-slate-950'
                                }`}
                              >
                                {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Numeric / Enum Configuration Grid */}
              <div className="grid gap-3 sm:grid-cols-2">
                {/* Seconds per Round */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                    <Timer className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Seconds per Round</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLOWED_ROUND_DURATIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        disabled={!isHost}
                        onClick={() => patchConfig({ roundDurationSec: sec })}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                          config.roundDurationSec === sec
                            ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                        } disabled:cursor-default`}
                      >
                        {sec === 0 ? 'Native' : `${sec}s`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Rounds per Game */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                    <ListChecks className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Rounds per Game</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLOWED_ROUNDS_PER_GAME.map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled={!isHost}
                        onClick={() => patchConfig({ roundsPerGame: r })}
                        className={`min-w-[2.4rem] rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                          config.roundsPerGame === r
                            ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                        } disabled:cursor-default`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Difficulty */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                    Difficulty
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['easy', 'mixed', 'hard'] as GameDifficulty[]).map((diff) => (
                      <button
                        key={diff}
                        type="button"
                        disabled={!isHost}
                        onClick={() => patchConfig({ difficulty: diff })}
                        className={`rounded-lg border py-1.5 text-xs font-bold capitalize transition ${
                          config.difficulty === diff
                            ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                        } disabled:cursor-default`}
                      >
                        {diff}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scoring Mode */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                    <Trophy className="h-3.5 w-3.5 text-amber-400" />
                    <span>Scoring Mode</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'standard', label: 'Standard' },
                        { id: 'double-final', label: '2x Final Game' },
                      ] as { id: ScoringMode; label: string }[]
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        disabled={!isHost}
                        onClick={() => patchConfig({ scoringMode: mode.id })}
                        className={`rounded-lg border px-2 py-1.5 text-xs font-bold transition ${
                          config.scoringMode === mode.id
                            ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                        } disabled:cursor-default`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Max Players */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Users className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Max Players</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[2, 3, 4, 5, 6, 7, 8].map((cap) => {
                    const lockedLow = cap < minAllowedMaxPlayers;
                    return (
                      <button
                        key={cap}
                        type="button"
                        disabled={!isHost || lockedLow}
                        onClick={() => patchConfig({ maxPlayers: cap })}
                        className={`h-8 w-8 rounded-lg border text-xs font-bold transition ${
                          config.maxPlayers === cap
                            ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700'
                        } disabled:cursor-default disabled:opacity-35`}
                      >
                        {cap}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Start Match Footer */}
            <div className="border-t border-slate-800 pt-3">
              {isHost ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-400">
                    {activeGames.length === 0
                      ? 'Waiting for at least one registered game module on the server.'
                      : players.length < minNeededToStart
                      ? `Need at least ${minNeededToStart} players in the room to start.`
                      : config.selectionMode === 'random' && matchingRandomGames.length === 0
                      ? 'Select at least 1 category tag with active games above.'
                      : config.selectionMode === 'custom' && config.selectedGameIds.length === 0
                      ? 'Select at least 1 game from the checklist above.'
                      : `Ready to launch ${
                          config.selectionMode === 'random'
                            ? `${config.randomGameCount} random game${config.randomGameCount > 1 ? 's' : ''}`
                            : `${config.selectedGameIds.length} selected game${config.selectedGameIds.length > 1 ? 's' : ''}`
                        }.`}
                  </p>
                  <button
                    type="button"
                    disabled={!canHostStart}
                    onClick={onStartMatch}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-teal-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Start Match</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span>Waiting for the room host to configure settings and start the match...</span>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
