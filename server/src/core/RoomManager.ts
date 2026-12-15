import WebSocket from 'ws';
import {
  decodeClientGamePayload,
  decodeCreateRoom,
  decodeJoinRoom,
  decodePing,
  decodeUpdateRoomConfig,
  encodeError,
  encodePong,
  getPacketType,
  PacketType,
} from '../../../shared/protocol.js';
import type { GameRegistry } from './GameRegistry.js';
import { RoomController } from './RoomController.js';

interface ClientSession {
  ws: WebSocket;
  room: RoomController | null;
  playerId: number;
}

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private rooms = new Map<string, RoomController>();
  private sessions = new Map<WebSocket, ClientSession>();

  constructor(private readonly registry: GameRegistry) {}

  public handleConnection(ws: WebSocket): void {
    const session: ClientSession = { ws, room: null, playerId: 0 };
    this.sessions.set(ws, session);

    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      const buf = this.toArrayBuffer(data);
      this.handlePacket(session, buf);
    });

    ws.on('close', () => {
      this.detachFromRoom(session);
      this.sessions.delete(ws);
    });

    ws.on('error', () => {
      this.detachFromRoom(session);
      this.sessions.delete(ws);
    });
  }

  public getRoom(roomCode: string): RoomController | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public listRooms() {
    return Array.from(this.rooms.values()).map((room) => ({
      roomCode: room.roomCode,
      gameId: room.currentGameId,
      playerCount: room.playerCount,
      maxPlayers: room.maxPlayers,
      state: room.currentState,
      createdAt: room.createdAt,
    }));
  }

  private handlePacket(session: ClientSession, buf: ArrayBuffer): void {
    if (buf.byteLength < 1) return;
    const type = getPacketType(buf);

    switch (type) {
      case PacketType.C_PING: {
        if (buf.byteLength < 9) return;
        const { clientTimestamp } = decodePing(buf);
        if (session.ws.readyState === WebSocket.OPEN) {
          session.ws.send(encodePong(clientTimestamp, Date.now()));
        }
        break;
      }

      case PacketType.C_CREATE_ROOM: {
        const { playerName } = decodeCreateRoom(buf);
        this.detachFromRoom(session);
        const code = this.generateUniqueCode();
        const room = new RoomController(code, this.registry, (emptyCode) => {
          this.rooms.delete(emptyCode);
        });
        this.rooms.set(code, room);
        const player = room.addPlayer(session.ws, playerName);
        if (player) {
          session.room = room;
          session.playerId = player.id;
        } else {
          this.rooms.delete(code);
          room.destroy();
        }
        break;
      }

      case PacketType.C_JOIN_ROOM: {
        const { roomCode, playerName } = decodeJoinRoom(buf);
        const room = this.rooms.get(roomCode);
        if (!room) {
          this.sendError(session.ws, 404, `Room "${roomCode}" not found.`);
          return;
        }
        this.detachFromRoom(session);
        const player = room.addPlayer(session.ws, playerName);
        if (player) {
          session.room = room;
          session.playerId = player.id;
        }
        break;
      }

      case PacketType.C_UPDATE_ROOM_CONFIG: {
        if (!session.room || session.playerId === 0 || buf.byteLength < 9) return;
        const nextConfig = decodeUpdateRoomConfig(buf);
        session.room.updateConfig(session.playerId, nextConfig);
        break;
      }

      case PacketType.C_GAME_PAYLOAD: {
        if (!session.room || session.playerId === 0 || buf.byteLength < 4) return;
        const { subType, payload } = decodeClientGamePayload(buf);
        session.room.handlePlayerPayload(session.playerId, subType, payload);
        break;
      }

      case PacketType.C_START_MATCH: {
        if (!session.room || session.playerId === 0) return;
        session.room.requestStartMatch(session.playerId);
        break;
      }

      case PacketType.C_RETURN_TO_LOBBY: {
        if (!session.room || session.playerId === 0) return;
        session.room.requestReturnToLobby(session.playerId);
        break;
      }

      case PacketType.C_LEAVE_ROOM: {
        this.detachFromRoom(session);
        break;
      }
    }
  }

  private detachFromRoom(session: ClientSession): void {
    if (session.room && session.playerId !== 0) {
      session.room.removePlayer(session.playerId);
    }
    session.room = null;
    session.playerId = 0;
  }

  private sendError(ws: WebSocket, code: number, message: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(encodeError(code, message));
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return Math.random().toString(36).substring(2, 6).toUpperCase();
  }

  private toArrayBuffer(data: WebSocket.RawData): ArrayBuffer {
    if (data instanceof ArrayBuffer) return data;
    const buf = Array.isArray(data) ? Buffer.concat(data) : data;
    const copy = new Uint8Array(buf.byteLength);
    copy.set(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    return copy.buffer;
  }
}
