export type GameStatus = 'active' | 'coming_soon';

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
  controls: string[];
}

export const DEFAULT_COUNTDOWN_SEC = 3;
export const DEFAULT_MATCH_DURATION_SEC = 90;

export const PLAYER_PALETTE = [
  { name: 'Cyan', fill: '#00f5d4', glow: 'rgba(0, 245, 212, 0.55)' },
  { name: 'Magenta', fill: '#f72585', glow: 'rgba(247, 37, 133, 0.55)' },
  { name: 'Amber', fill: '#ffd166', glow: 'rgba(255, 209, 102, 0.55)' },
  { name: 'Violet', fill: '#9b5de5', glow: 'rgba(155, 93, 229, 0.55)' },
  { name: 'Lime', fill: '#80ed99', glow: 'rgba(128, 237, 153, 0.55)' },
  { name: 'Coral', fill: '#ff6b6b', glow: 'rgba(255, 107, 107, 0.55)' },
];

/**
 * Dynamic catalog populated by registered game plug-ins.
 */
export const GAME_CATALOG: GameMetadata[] = [];

export function getGameById(id: string, catalog: GameMetadata[] = GAME_CATALOG): GameMetadata | undefined {
  return catalog.find((g) => g.id === id);
}
