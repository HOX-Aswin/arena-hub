import WebSocket from 'ws';
import {
  decodeCreateRoom,
  decodeInput,
  decodeJoinRoom,
  decodePing,
  encodeError,
  encodePong,
  getPacketType,
  PacketType,
} from '../../../shared/protocol.js';
import type { BaseGameRoom } from './BaseGameRoom.js';
import type { GameRegistry } from './GameRegistry.js';

interface ClientSession {
  ws: WebSocket;
  room: BaseGameRoom | null;
  playerId: number;
}

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CUSTOM_CODE_REGEX = /^[A-Z0-9]{3,8}$/;

export class RoomManager {
  private rooms = new Map<string, BaseGameRoom>();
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

  public getRoom(roomCode: string): BaseGameRoom | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public listRooms() {
    return Array.from(this.rooms.values()).map((room) => ({
      roomCode: room.roomCode,
      gameId: room.gameId,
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
        const { gameId, playerName, customCode } = decodeCreateRoom(buf);
        const game = this.registry.get(gameId);
        if (!game) {
          this.sendError(session.ws, 404, `Game "${gameId}" is not available yet.`);
          return;
        }

        const normalizedCustom = customCode?.trim().toUpperCase() ?? '';
        let code: string;
        if (normalizedCustom.length > 0) {
          if (!CUSTOM_CODE_REGEX.test(normalizedCustom)) {
            this.sendError(session.ws, 400, 'Room code must be 3–8 letters or numbers');
            return;
          }
          if (this.rooms.has(normalizedCustom)) {
            this.sendError(
              session.ws,
              409,
              'Room code already in use — pick another or leave blank'
            );
            return;
          }
          code = normalizedCustom;
        } else {
          code = this.generateUniqueCode();
        }

        this.detachFromRoom(session);
        const room = game.createRoom(code, (emptyCode) => {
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

      case PacketType.C_INPUT: {
        if (!session.room || session.playerId === 0 || buf.byteLength < 6) return;
        const input = decodeInput(buf);
        session.room.handleInput(session.playerId, input);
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
