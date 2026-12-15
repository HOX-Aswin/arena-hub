import {
  decodeError,
  decodeGameEvent,
  decodePong,
  decodeRoomPlayers,
  decodeSnapshot,
  decodeWelcome,
  encodeCreateRoom,
  encodeInput,
  encodeJoinRoom,
  encodePing,
  encodeSimpleCommand,
  getPacketType,
  PacketType,
  type ErrorMessage,
  type GameEvent,
  type GameSnapshot,
  type InputState,
  type RoomPlayersMessage,
  type SnapshotPlayer,
  type WelcomeMessage,
} from '@shared/protocol';
import { getWsUrl } from '../config/env';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected';

export interface WsClientListeners {
  onConnectionChange?: (state: ConnectionState) => void;
  onPingUpdate?: (pingMs: number) => void;
  onWelcome?: (msg: WelcomeMessage) => void;
  onRoomPlayers?: (msg: RoomPlayersMessage) => void;
  onSnapshot?: (snap: GameSnapshot) => void;
  onGameEvent?: (ev: GameEvent) => void;
  onError?: (err: ErrorMessage) => void;
}

const PING_EMA_WINDOW = 5;
const PING_EMA_ALPHA = 2 / (PING_EMA_WINDOW + 1);

class WsClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private connectionState: ConnectionState = 'disconnected';
  private pingSamples: number[] = [];
  private smoothedPingMs: number | null = null;
  private lastSnapshotPlayers = new Map<number, SnapshotPlayer>();
  private lastFullSnapshot: GameSnapshot | null = null;
  private listeners = new Set<WsClientListeners>();
  private intentionallyClosed = false;

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.intentionallyClosed = false;
    this.setConnectionState('connecting');

    const wsUrl = getWsUrl();

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.pingSamples = [];
      this.smoothedPingMs = null;
      this.lastSnapshotPlayers.clear();
      this.lastFullSnapshot = null;
      this.setConnectionState('connected');
      this.sendPing();
      this.startPingLoop();
    };

    ws.onmessage = (event) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      const buf = event.data;
      if (getPacketType(buf) === PacketType.S_PONG) {
        const { clientTimestamp: echoedT } = decodePong(buf);
        const rtt = Math.max(0, Math.round(performance.now() - echoedT));
        this.pingSamples.push(rtt);
        if (this.pingSamples.length > PING_EMA_WINDOW) {
          this.pingSamples.shift();
        }
        let ema = this.pingSamples[0];
        for (let i = 1; i < this.pingSamples.length; i++) {
          ema = this.pingSamples[i] * PING_EMA_ALPHA + ema * (1 - PING_EMA_ALPHA);
        }
        const rounded = Math.round(ema);
        this.smoothedPingMs = rounded;
        for (const l of this.listeners) l.onPingUpdate?.(rounded);
        return;
      }
      this.handleBinaryPacket(buf);
    };

    ws.onclose = () => {
      this.stopPingLoop();
      this.ws = null;
      this.setConnectionState('disconnected');
      if (!this.intentionallyClosed) {
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose fires right after onerror
    };
  }

  public disconnect(): void {
    this.intentionallyClosed = true;
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setConnectionState('disconnected');
  }

  public subscribe(listener: WsClientListeners): () => void {
    this.listeners.add(listener);
    listener.onConnectionChange?.(this.connectionState);
    if (this.smoothedPingMs !== null) {
      listener.onPingUpdate?.(Math.round(this.smoothedPingMs));
    }
    if (this.lastFullSnapshot) {
      listener.onSnapshot?.(this.lastFullSnapshot);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  public getPingMs(): number | null {
    return this.smoothedPingMs !== null ? Math.round(this.smoothedPingMs) : null;
  }

  public createRoom(gameId: string, playerName: string): void {
    this.sendBinary(encodeCreateRoom(gameId, playerName));
  }

  public joinRoom(roomCode: string, playerName: string): void {
    this.sendBinary(encodeJoinRoom(roomCode, playerName));
  }

  public sendInput(input: InputState): void {
    this.sendBinary(encodeInput(input));
  }

  public startMatch(): void {
    this.sendBinary(encodeSimpleCommand(PacketType.C_START_MATCH));
  }

  public returnToLobby(): void {
    this.sendBinary(encodeSimpleCommand(PacketType.C_RETURN_TO_LOBBY));
  }

  public leaveRoom(): void {
    this.lastSnapshotPlayers.clear();
    this.lastFullSnapshot = null;
    this.sendBinary(encodeSimpleCommand(PacketType.C_LEAVE_ROOM));
  }

  private sendPing(): void {
    this.sendBinary(encodePing(performance.now()));
  }

  private sendBinary(buf: ArrayBuffer): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(buf);
    }
  }

  private handleBinaryPacket(buf: ArrayBuffer): void {
    const type = getPacketType(buf);
    switch (type) {
      case PacketType.S_WELCOME: {
        this.lastSnapshotPlayers.clear();
        this.lastFullSnapshot = null;
        const msg = decodeWelcome(buf);
        for (const l of this.listeners) l.onWelcome?.(msg);
        break;
      }
      case PacketType.S_ROOM_PLAYERS: {
        const msg = decodeRoomPlayers(buf);
        const activeIds = new Set(msg.players.map((p) => p.id));
        for (const existingId of this.lastSnapshotPlayers.keys()) {
          if (!activeIds.has(existingId)) {
            this.lastSnapshotPlayers.delete(existingId);
          }
        }
        for (const l of this.listeners) l.onRoomPlayers?.(msg);
        break;
      }
      case PacketType.S_SNAPSHOT: {
        const deltaSnap = decodeSnapshot(buf);
        if (deltaSnap.serverTick === 0 && deltaSnap.players.length === 0) {
          break;
        }

        // Merge incoming quantized tuples onto persistent player map
        for (const p of deltaSnap.players) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
          const prev = this.lastSnapshotPlayers.get(p.id);
          this.lastSnapshotPlayers.set(p.id, prev ? { ...prev, ...p } : { ...p });
        }

        // Only prune missing players on explicit keyframe sync
        if (deltaSnap.isKeyframe && deltaSnap.players.length > 0) {
          const keyframeIds = new Set(deltaSnap.players.map((p) => p.id));
          for (const existingId of this.lastSnapshotPlayers.keys()) {
            if (!keyframeIds.has(existingId)) {
              this.lastSnapshotPlayers.delete(existingId);
            }
          }
        }

        const fullSnap: GameSnapshot = {
          ...deltaSnap,
          players: Array.from(this.lastSnapshotPlayers.values(), (p) => ({ ...p })),
        };
        this.lastFullSnapshot = fullSnap;
        for (const l of this.listeners) l.onSnapshot?.(fullSnap);
        break;
      }
      case PacketType.S_GAME_EVENT: {
        const ev = decodeGameEvent(buf);
        for (const l of this.listeners) l.onGameEvent?.(ev);
        break;
      }
      case PacketType.S_ERROR: {
        const err = decodeError(buf);
        for (const l of this.listeners) l.onError?.(err);
        break;
      }
    }
  }

  private setConnectionState(next: ConnectionState): void {
    if (this.connectionState === next) return;
    this.connectionState = next;
    for (const l of this.listeners) l.onConnectionChange?.(next);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.sendPing();
    }, 1500);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1500);
  }
}

export const wsClient = new WsClient();
