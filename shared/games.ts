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

export const GAME_CATALOG: GameMetadata[] = [
  {
    id: 'arena-dash',
    name: 'Arena Dash',
    tagline: 'Top-Down Bumper Battle & Tag',
    description:
      'Seize the central Energy Orb and hold it to rack up points, or dash-slam into the carrier to steal the crown before the 90s clock expires.',
    minPlayers: 2,
    maxPlayers: 6,
    status: 'active',
    accentColor: '#00f5d4',
    badge: 'PLAYABLE',
    controls: ['WASD / Arrows: Move', 'Space / Shift: Dash'],
  },
  {
    id: 'neon-tanks',
    name: 'Neon Tanks',
    tagline: 'Ricochet Laser Combat',
    description:
      'Tactical top-down tank skirmishes with bank-shot plasma shells, destructible cover, and shield pickups.',
    minPlayers: 2,
    maxPlayers: 4,
    status: 'coming_soon',
    accentColor: '#f72585',
    badge: 'COMING SOON',
    controls: ['WASD: Drive', 'Mouse: Aim & Fire'],
  },
  {
    id: 'quick-draw',
    name: 'Quick Draw',
    tagline: 'Zero-Ping Reaction Duels',
    description:
      'High-noon cybernetic reflex showdown. Wait for the signal flash and fire within milliseconds.',
    minPlayers: 2,
    maxPlayers: 8,
    status: 'coming_soon',
    accentColor: '#ffd166',
    badge: 'COMING SOON',
    controls: ['Space / Click: Draw'],
  },
];

export function getGameById(id: string): GameMetadata | undefined {
  return GAME_CATALOG.find((g) => g.id === id);
}
