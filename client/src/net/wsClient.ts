import type { RoomMatchConfig, TournamentState } from '@shared/games';
import {
  decodeError,
  decodePong,
  decodeRoomConfigUpdated,
  decodeRoomPlayers,
  decodeServerGamePayload,
  decodeStateSync,
  decodeTournamentState,
  decodeWelcome,
  encodeClientGamePayload,
  encodeCreateRoom,
  encodeJoinRoom,
  encodePing,
  encodeSimpleCommand,
  encodeUpdateRoomConfig,
  getPacketType,
  PacketType,
  type ErrorMessage,
  type GamePayloadMessage,
  type RoomPlayersMessage,
  type StateSyncMessage,
  type WelcomeMessage,
} from '@shared/protocol';
import { getWsUrl } from '../config/env';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface WsClientListeners {
  onConnectionChange?: (state: ConnectionState) => void;
  onPingUpdate?: (pingMs: number | null) => void;
  onWelcome?: (msg: WelcomeMessage) => void;
  onRoomPlayers?: (msg: RoomPlayersMessage) => void;
  onStateSync?: (msg: StateSyncMessage) => void;
  onGamePayload?: (msg: GamePayloadMessage) => void;
  onRoomConfigUpdated?: (config: RoomMatchConfig) => void;
  onTournamentState?: (state: TournamentState) => void;
  onError?: (msg: ErrorMessage) => void;
}

const PING_INTERVAL_MS = 2000;
const RECONNECT_DELAY_MS = 2000;
const PING_EMA_ALPHA = 2 / (5 + 1); // 5-sample exponential moving average

class WsClient {
  private ws: WebSocket | null = null;
  private connectionState: ConnectionState = 'disconnected';
  private pingMs: number | null = null;
  private pingEma: number | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private manualDisconnect = false;
  private lastStateSync: StateSyncMessage | null = null;
  private listeners = new Set<WsClientListeners>();

  public subscribe(listener: WsClientListeners): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getLastStateSync(): StateSyncMessage | null {
    return this.lastStateSync;
  }

  public getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  public getPingMs(): number | null {
    return this.pingMs;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.setConnectionState('connecting');

    const socket = new WebSocket(getWsUrl());
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.pingEma = null;
      this.setConnectionState('connected');
      this.sendPing();
      this.startPingLoop();
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      if (event.data instanceof ArrayBuffer) {
        this.handleBinaryPacket(event.data);
      } else if (event.data instanceof Blob) {
        event.data.arrayBuffer().then((buf) => {
          this.handleBinaryPacket(buf);
        });
      }
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPingLoop();
      this.pingEma = null;
      this.setPingMs(null);
      this.setConnectionState('disconnected');

      if (!this.manualDisconnect) {
        this.reconnectTimer = window.setTimeout(() => {
          this.connect();
        }, RECONNECT_DELAY_MS);
      }
    };

    socket.onerror = () => {
      // onclose handles state transition and reconnect scheduling
    };
  }

  public disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.stopPingLoop();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.pingEma = null;
    this.setPingMs(null);
    this.setConnectionState('disconnected');
  }

  public createRoom(playerName: string, gameId: string = ''): void {
    this.sendBinary(encodeCreateRoom(playerName, gameId));
  }

  public joinRoom(roomCode: string, playerName: string): void {
    this.sendBinary(encodeJoinRoom(roomCode, playerName));
  }

  public updateRoomConfig(config: RoomMatchConfig): void {
    this.sendBinary(encodeUpdateRoomConfig(config));
  }

  public startMatch(): void {
    this.sendBinary(encodeSimpleCommand(PacketType.C_START_MATCH));
  }

  public returnToLobby(): void {
    this.sendBinary(encodeSimpleCommand(PacketType.C_RETURN_TO_LOBBY));
  }

  public leaveRoom(): void {
    this.lastStateSync = null;
    this.sendBinary(encodeSimpleCommand(PacketType.C_LEAVE_ROOM));
  }

  public sendGamePayload(subType: number, payload: Uint8Array): void {
    this.sendBinary(encodeClientGamePayload(subType, payload));
  }

  private sendBinary(buf: ArrayBuffer): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(buf);
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendBinary(encodePing(performance.now()));
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.sendPing();
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.connectionState === state) return;
    this.connectionState = state;
    for (const listener of this.listeners) {
      listener.onConnectionChange?.(state);
    }
  }

  private setPingMs(ping: number | null): void {
    this.pingMs = ping;
    for (const listener of this.listeners) {
      listener.onPingUpdate?.(ping);
    }
  }

  private handleBinaryPacket(buf: ArrayBuffer): void {
    const type = getPacketType(buf);
    switch (type) {
      case PacketType.S_PONG: {
        const { clientTimestamp } = decodePong(buf);
        const rawRtt = Math.max(0, performance.now() - clientTimestamp);
        if (this.pingEma === null) {
          this.pingEma = rawRtt;
        } else {
          this.pingEma = this.pingEma + PING_EMA_ALPHA * (rawRtt - this.pingEma);
        }
        this.setPingMs(Math.round(this.pingEma));
        break;
      }
      case PacketType.S_WELCOME: {
        this.lastStateSync = null;
        const msg = decodeWelcome(buf);
        for (const listener of this.listeners) {
          listener.onWelcome?.(msg);
        }
        break;
      }
      case PacketType.S_ROOM_PLAYERS: {
        const msg = decodeRoomPlayers(buf);
        for (const listener of this.listeners) {
          listener.onRoomPlayers?.(msg);
        }
        break;
      }
      case PacketType.S_STATE_SYNC: {
        const msg = decodeStateSync(buf);
        this.lastStateSync = msg;
        for (const listener of this.listeners) {
          listener.onStateSync?.(msg);
        }
        break;
      }
      case PacketType.S_GAME_PAYLOAD: {
        const msg = decodeServerGamePayload(buf);
        for (const listener of this.listeners) {
          listener.onGamePayload?.(msg);
        }
        break;
      }
      case PacketType.S_ROOM_CONFIG_UPDATED: {
        const config = decodeRoomConfigUpdated(buf);
        for (const listener of this.listeners) {
          listener.onRoomConfigUpdated?.(config);
        }
        break;
      }
      case PacketType.S_TOURNAMENT_STATE: {
        const state = decodeTournamentState(buf);
        for (const listener of this.listeners) {
          listener.onTournamentState?.(state);
        }
        break;
      }
      case PacketType.S_ERROR: {
        const msg = decodeError(buf);
        for (const listener of this.listeners) {
          listener.onError?.(msg);
        }
        break;
      }
      default:
        break;
    }
  }
}

export const wsClient = new WsClient();
