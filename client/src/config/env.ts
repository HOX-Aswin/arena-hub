function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

const DEFAULT_API_URL = 'http://localhost:3001';
const DEFAULT_WS_URL = 'ws://localhost:3001';

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  return configured ? stripTrailingSlashes(configured) : DEFAULT_API_URL;
}

export function getWsUrl(): string {
  const configuredWs = import.meta.env.VITE_WS_URL?.trim();
  if (configuredWs) {
    const clean = stripTrailingSlashes(configuredWs);
    return clean.endsWith('/ws') ? clean : `${clean}/ws`;
  }

  const configuredApi = import.meta.env.VITE_API_URL?.trim();
  if (configuredApi) {
    const cleanApi = stripTrailingSlashes(configuredApi);
    const derived = cleanApi
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');
    return derived.endsWith('/ws') ? derived : `${derived}/ws`;
  }

  return `${DEFAULT_WS_URL}/ws`;
}
