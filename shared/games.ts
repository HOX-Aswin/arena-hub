export type GameStatus = 'active' | 'coming_soon';

export type GameTag = 'quick-competitive' | 'casual' | 'coop' | 'story';

export const ALL_GAME_TAGS: readonly GameTag[] = [
  'quick-competitive',
  'casual',
  'coop',
  'story',
] as const;

export const GAME_TAG_META: Record<
  GameTag,
  { id: GameTag; label: string; shortLabel: string; color: string }
> = {
  'quick-competitive': {
    id: 'quick-competitive',
    label: 'Quick Competitive',
    shortLabel: 'Quick Comp',
    color: '#22d3ee',
  },
  casual: {
    id: 'casual',
    label: 'Casual',
    shortLabel: 'Casual',
    color: '#f59e0b',
  },
  coop: {
    id: 'coop',
    label: 'Co-Op',
    shortLabel: 'Co-Op',
    color: '#10b981',
  },
  story: {
    id: 'story',
    label: 'Story Games',
    shortLabel: 'Story',
    color: '#a855f7',
  },
};

export interface GameMetadata {
  id: string;
  name: string;
  tagline: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  status: GameStatus;
  accentColor: string;
  badge: string;
  tags: GameTag[];
  controls: string[];
}

export type GameDefinition = GameMetadata;

export type SelectionMode = 'custom' | 'random';
export type GameDifficulty = 'easy' | 'mixed' | 'hard';
export type ScoringMode = 'standard' | 'double-final';

export const ALLOWED_ROUND_DURATIONS = [0, 15, 30, 45, 60, 90] as const;
export const ALLOWED_ROUNDS_PER_GAME = [1, 2, 3, 5] as const;

export interface RoomMatchConfig {
  selectionMode: SelectionMode;
  selectedGameIds: string[];
  allowedTags: GameTag[];
  randomGameCount: number;
  roundDurationSec: number;
  roundsPerGame: number;
  difficulty: GameDifficulty;
  scoringMode: ScoringMode;
  maxPlayers: number;
}

export const DEFAULT_ROOM_CONFIG: RoomMatchConfig = {
  selectionMode: 'random',
  selectedGameIds: [],
  allowedTags: [...ALL_GAME_TAGS],
  randomGameCount: 3,
  roundDurationSec: 45,
  roundsPerGame: 1,
  difficulty: 'mixed',
  scoringMode: 'standard',
  maxPlayers: 8,
};

export interface TournamentState {
  currentGameIndex: number;
  totalGames: number;
  currentGameId: string;
  nextGameId: string;
  currentRound: number;
  totalRounds: number;
  isDoublePoints: boolean;
  cumulativeScores: Record<number, number>;
}

export const DEFAULT_COUNTDOWN_SEC = 3;
export const DEFAULT_MATCH_DURATION_SEC = 45;
export const INTERMISSION_DURATION_SEC = 5;

export const PLAYER_PALETTE = [
  { name: 'Cyan', fill: '#00f5d4', glow: 'rgba(0, 245, 212, 0.55)' },
  { name: 'Magenta', fill: '#f72585', glow: 'rgba(247, 37, 133, 0.55)' },
  { name: 'Amber', fill: '#ffd166', glow: 'rgba(255, 209, 102, 0.55)' },
  { name: 'Violet', fill: '#9b5de5', glow: 'rgba(155, 93, 229, 0.55)' },
  { name: 'Lime', fill: '#80ed99', glow: 'rgba(128, 237, 153, 0.55)' },
  { name: 'Coral', fill: '#ff6b6b', glow: 'rgba(255, 107, 107, 0.55)' },
  { name: 'Sky', fill: '#38bdf8', glow: 'rgba(56, 189, 248, 0.55)' },
  { name: 'Gold', fill: '#fbbf24', glow: 'rgba(251, 191, 36, 0.55)' },
];

/**
 * Dynamic catalog populated by registered game plug-ins.
 */
export const GAME_CATALOG: GameMetadata[] = [];

export function getGameById(
  id: string,
  catalog: GameMetadata[] = GAME_CATALOG
): GameMetadata | undefined {
  return catalog.find((g) => g.id === id);
}

export function sanitizeRoomConfig(
  raw: Partial<RoomMatchConfig>,
  minPlayersBound = 2
): RoomMatchConfig {
  const selectionMode: SelectionMode = raw.selectionMode === 'custom' ? 'custom' : 'random';
  const selectedGameIds = Array.isArray(raw.selectedGameIds)
    ? Array.from(
        new Set(
          raw.selectedGameIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim().slice(0, 64))
            .filter(Boolean)
        )
      ).slice(0, 20)
    : [];

  const randomGameCount = Math.max(
    1,
    Math.min(10, Math.round(Number(raw.randomGameCount) || DEFAULT_ROOM_CONFIG.randomGameCount))
  );

  const rawDuration = Number(raw.roundDurationSec);
  const roundDurationSec = (ALLOWED_ROUND_DURATIONS as readonly number[]).includes(rawDuration)
    ? rawDuration
    : DEFAULT_ROOM_CONFIG.roundDurationSec;

  const rawRounds = Number(raw.roundsPerGame);
  const roundsPerGame = (ALLOWED_ROUNDS_PER_GAME as readonly number[]).includes(rawRounds)
    ? rawRounds
    : DEFAULT_ROOM_CONFIG.roundsPerGame;

  const difficulty: GameDifficulty =
    raw.difficulty === 'easy' || raw.difficulty === 'hard' || raw.difficulty === 'mixed'
      ? raw.difficulty
      : DEFAULT_ROOM_CONFIG.difficulty;

  const scoringMode: ScoringMode =
    raw.scoringMode === 'double-final' ? 'double-final' : 'standard';

  const floorPlayers = Math.max(2, Math.min(8, minPlayersBound));
  const maxPlayers = Math.max(
    floorPlayers,
    Math.min(8, Math.round(Number(raw.maxPlayers) || DEFAULT_ROOM_CONFIG.maxPlayers))
  );

  const allowedTags: GameTag[] = Array.isArray(raw.allowedTags)
    ? Array.from(
        new Set(
          raw.allowedTags.filter((t): t is GameTag =>
            (ALL_GAME_TAGS as readonly string[]).includes(String(t))
          )
        )
      )
    : [...ALL_GAME_TAGS];

  return {
    selectionMode,
    selectedGameIds,
    allowedTags,
    randomGameCount,
    roundDurationSec,
    roundsPerGame,
    difficulty,
    scoringMode,
    maxPlayers,
  };
}
