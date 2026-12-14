import type { GameMetadata } from '@shared/games';
import { getApiBaseUrl } from '../config/env';

export interface ServerHealthResponse {
  ok: boolean;
  uptimeSec: number;
  activeRooms: number;
  timestamp: number;
}

export async function fetchServerHealth(signal?: AbortSignal): Promise<ServerHealthResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/health`, { signal });
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return (await res.json()) as ServerHealthResponse;
}

export async function fetchGamesCatalog(signal?: AbortSignal): Promise<GameMetadata[]> {
  const res = await fetch(`${getApiBaseUrl()}/api/games`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch games (${res.status})`);
  }
  const data = (await res.json()) as { games: GameMetadata[] };
  return data.games;
}
