import type { ComponentType } from 'react';
import type { RoomLifecycleState, RoomPlayerInfo } from '@shared/protocol';
import type { ConnectionState } from '../net/wsClient';
import type { FullscreenControls } from '../hooks/useFullscreen';

export interface GameComponentProps {
  roomCode: string;
  gameId: string;
  playerId: number;
  hostId: number;
  players: RoomPlayerInfo[];
  gameState: RoomLifecycleState;
  stateTimer: number;
  pingMs: number | null;
  connectionState: ConnectionState;
  onLeaveRoom: () => void;
  fullscreen: FullscreenControls;
}

/**
 * Client-side Hub Game Registry.
 * Matches server GameRegistry: adding a new game only requires registering
 * its React view/Canvas component here alongside its server BaseGameRoom subclass.
 */
const CLIENT_GAME_COMPONENTS: Record<string, ComponentType<GameComponentProps>> = {};

export function getGameComponent(gameId: string): ComponentType<GameComponentProps> | null {
  return CLIENT_GAME_COMPONENTS[gameId] ?? null;
}
