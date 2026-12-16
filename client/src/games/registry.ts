import type { ComponentType } from 'react';
import type { RoomLifecycleState, RoomPlayerInfo } from '@shared/protocol';
import type { ConnectionState } from '../net/wsClient';
import type { FullscreenControls } from '../hooks/useFullscreen';
import { AlibiExpressView } from './AlibiExpressView';
import { BidAndBluffView } from './BidAndBluffView';
import { ChronicleQuestView } from './ChronicleQuestView';
import { ColorFloodView } from './ColorFloodView';
import { GravityWellsView } from './GravityWellsView';
import { LudoArenaView } from './LudoArenaView';
import { MirrorTraceView } from './MirrorTraceView';
import { PathfinderView } from './PathfinderView';
import { RicochetDuelView } from './RicochetDuelView';
import { SerpentClimbView } from './SerpentClimbView';
import { SplitOrStealView } from './SplitOrStealView';
import { SpyAmongPixelsView } from './SpyAmongPixelsView';
import { ThirtyOneView } from './ThirtyOneView';
import { TileCollapseView } from './TileCollapseView';
import { WildCardsView } from './WildCardsView';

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
const CLIENT_GAME_COMPONENTS: Record<string, ComponentType<GameComponentProps>> = {
  'gravity-wells': GravityWellsView,
  'tile-collapse': TileCollapseView,
  'ricochet-duel': RicochetDuelView,
  'split-or-steal': SplitOrStealView,
  'spy-among-pixels': SpyAmongPixelsView,
  'bid-and-bluff': BidAndBluffView,
  pathfinder: PathfinderView,
  'color-flood': ColorFloodView,
  'mirror-trace': MirrorTraceView,
  'ludo-arena': LudoArenaView,
  'serpent-climb': SerpentClimbView,
  'wild-cards': WildCardsView,
  'thirty-one': ThirtyOneView,
  'chronicle-quest': ChronicleQuestView,
  'alibi-express': AlibiExpressView,
};

export const GAME_COMPONENTS = CLIENT_GAME_COMPONENTS;

export function getGameComponent(gameId: string): ComponentType<GameComponentProps> | null {
  return CLIENT_GAME_COMPONENTS[gameId] ?? null;
}
