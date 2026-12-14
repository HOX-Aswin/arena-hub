import type { ComponentType } from 'react';
import { ArenaDashCanvas, type GameCanvasProps } from './ArenaDashCanvas';

/**
 * Client-side Hub Game Registry.
 * Matches server GameRegistry: adding a new game only requires registering
 * its Canvas component here alongside its server BaseGameRoom subclass.
 */
const CLIENT_GAME_COMPONENTS: Record<string, ComponentType<GameCanvasProps>> = {
  'arena-dash': ArenaDashCanvas,
};

export function getGameComponent(gameId: string): ComponentType<GameCanvasProps> | null {
  return CLIENT_GAME_COMPONENTS[gameId] ?? null;
}
