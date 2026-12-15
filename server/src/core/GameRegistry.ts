import type { GameDifficulty, GameMetadata } from '../../../shared/games.js';
import type { BaseGameRoom } from './BaseGameRoom.js';

export interface GameRoomOverrides {
  roundDurationSec?: number;
  roundsPerGame?: number;
  difficulty?: GameDifficulty;
  maxPlayers?: number;
  currentGameIndex?: number;
  totalGames?: number;
  onMatchComplete?: (roundScores: Map<number, number>) => void;
  onRosterDirty?: () => void;
}

export type RoomFactory = (
  roomCode: string,
  onEmpty: (roomCode: string) => void,
  overrides?: GameRoomOverrides
) => BaseGameRoom;

export interface RegisteredGame {
  metadata: GameMetadata;
  createRoom: RoomFactory;
}

/**
 * Registry / Factory for pluggable game rooms.
 * Adding a new game only requires subclassing BaseGameRoom and calling register().
 */
export class GameRegistry {
  private games = new Map<string, RegisteredGame>();

  public register(metadata: GameMetadata, createRoom: RoomFactory): void {
    this.games.set(metadata.id, { metadata, createRoom });
  }

  public has(gameId: string): boolean {
    return this.games.has(gameId);
  }

  public get(gameId: string): RegisteredGame | undefined {
    return this.games.get(gameId);
  }

  public list(): GameMetadata[] {
    return Array.from(this.games.values()).map((entry) => entry.metadata);
  }

  public listActive(): GameMetadata[] {
    return this.list().filter((g) => g.status === 'active');
  }
}
