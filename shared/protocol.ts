// Shared Binary Protocol using ArrayBuffer + DataView
// Generic Hub-and-Spoke framing for configurable party lobbies, playlists, and games.

import {
  ALL_GAME_TAGS,
  sanitizeRoomConfig,
  type GameDifficulty,
  type GameTag,
  type RoomMatchConfig,
  type ScoringMode,
  type SelectionMode,
  type TournamentState,
} from './games.js';

export const enum PacketType {
  // Client -> Server
  C_PING = 0x01,
  C_JOIN_ROOM = 0x03,
  C_CREATE_ROOM = 0x04,
  C_START_MATCH = 0x05,
  C_RETURN_TO_LOBBY = 0x06,
  C_LEAVE_ROOM = 0x07,
  C_GAME_PAYLOAD = 0x08,
  C_UPDATE_ROOM_CONFIG = 0x09,

  // Server -> Client
  S_PONG = 0x81,
  S_WELCOME = 0x82,
  S_ROOM_PLAYERS = 0x83,
  S_STATE_SYNC = 0x84,
  S_GAME_PAYLOAD = 0x85,
  S_ERROR = 0x86,
  S_ROOM_CONFIG_UPDATED = 0x87,
  S_TOURNAMENT_STATE = 0x88,
}

export const enum RoomLifecycleState {
  LOBBY = 0,
  COUNTDOWN = 1,
  PLAYING = 2,
  INTERMISSION = 3,
  GAME_OVER = 4,
}

export interface RoomPlayerInfo {
  id: number;
  name: string;
  colorIndex: number;
  connected: boolean;
  score: number;
  cumulativeScore: number;
  tags: number;
}

export interface WelcomeMessage {
  playerId: number;
  hostId: number;
  roomCode: string;
  gameId: string;
  state: RoomLifecycleState;
  stateTimer: number;
}

export interface RoomPlayersMessage {
  hostId: number;
  state: RoomLifecycleState;
  stateTimer: number;
  players: RoomPlayerInfo[];
}

export interface StateSyncMessage {
  serverTick: number;
  serverTimeMs: number;
  gameState: RoomLifecycleState;
  stateTimeRemaining: number;
  currentGameIndex: number;
  totalGames: number;
  payload: Uint8Array;
}

export interface GamePayloadMessage {
  subType: number;
  actorId: number;
  payload: Uint8Array;
}

export interface ErrorMessage {
  code: number;
  message: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// --- Client -> Server Encoders ---

export function encodePing(clientTimestamp: number): ArrayBuffer {
  const buf = new ArrayBuffer(9);
  const view = new DataView(buf);
  view.setUint8(0, PacketType.C_PING);
  view.setFloat64(1, clientTimestamp, true);
  return buf;
}

export function encodeCreateRoom(playerName: string, gameId: string = ''): ArrayBuffer {
  const gameBytes = textEncoder.encode(gameId.slice(0, 64));
  const nameBytes = textEncoder.encode(playerName.slice(0, 24));
  const buf = new ArrayBuffer(3 + gameBytes.length + nameBytes.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint8(0, PacketType.C_CREATE_ROOM);
  view.setUint8(1, gameBytes.length);
  bytes.set(gameBytes, 2);
  const nameOffset = 2 + gameBytes.length;
  view.setUint8(nameOffset, nameBytes.length);
  bytes.set(nameBytes, nameOffset + 1);
  return buf;
}

export function encodeJoinRoom(roomCode: string, playerName: string): ArrayBuffer {
  const cleanCode = roomCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, ' ');
  const codeBytes = textEncoder.encode(cleanCode);
  const nameBytes = textEncoder.encode(playerName.slice(0, 24));
  const buf = new ArrayBuffer(6 + nameBytes.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint8(0, PacketType.C_JOIN_ROOM);
  bytes.set(codeBytes.subarray(0, 4), 1);
  view.setUint8(5, nameBytes.length);
  bytes.set(nameBytes, 6);
  return buf;
}

export function encodeSimpleCommand(
  type: PacketType.C_START_MATCH | PacketType.C_RETURN_TO_LOBBY | PacketType.C_LEAVE_ROOM
): ArrayBuffer {
  const buf = new ArrayBuffer(1);
  new DataView(buf).setUint8(0, type);
  return buf;
}

export function encodeClientGamePayload(subType: number, payload: Uint8Array): ArrayBuffer {
  const len = Math.min(65535, payload.byteLength);
  const buf = new ArrayBuffer(4 + len);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint8(0, PacketType.C_GAME_PAYLOAD);
  view.setUint8(1, subType & 0xff);
  view.setUint16(2, len, true);
  bytes.set(payload.subarray(0, len), 4);
  return buf;
}

function encodeConfigBytes(packetType: number, config: RoomMatchConfig): ArrayBuffer {
  const encodedIds = config.selectedGameIds.map((id) => textEncoder.encode(id.slice(0, 64)));
  const totalIdBytes = encodedIds.reduce((acc, b) => acc + 1 + b.length, 0);
  let tagMask = 0;
  ALL_GAME_TAGS.forEach((tag, bit) => {
    if (config.allowedTags.includes(tag)) {
      tagMask |= 1 << bit;
    }
  });
  // Header: 1(type) + 1(selMode) + 1(randomCount) + 1(roundDuration) + 1(roundsPerGame) + 1(difficulty) + 1(scoring) + 1(maxPlayers) + 1(tagMask) + 1(idCount) = 10
  const buf = new ArrayBuffer(10 + totalIdBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, packetType); offset += 1;
  view.setUint8(offset, config.selectionMode === 'custom' ? 1 : 0); offset += 1;
  view.setUint8(offset, config.randomGameCount); offset += 1;
  view.setUint8(offset, config.roundDurationSec); offset += 1;
  view.setUint8(offset, config.roundsPerGame); offset += 1;
  const diffCode = config.difficulty === 'easy' ? 0 : config.difficulty === 'hard' ? 2 : 1;
  view.setUint8(offset, diffCode); offset += 1;
  view.setUint8(offset, config.scoringMode === 'double-final' ? 1 : 0); offset += 1;
  view.setUint8(offset, config.maxPlayers); offset += 1;
  view.setUint8(offset, tagMask); offset += 1;
  view.setUint8(offset, encodedIds.length); offset += 1;

  for (const idBytes of encodedIds) {
    view.setUint8(offset, idBytes.length); offset += 1;
    bytes.set(idBytes, offset); offset += idBytes.length;
  }
  return buf;
}

function decodeConfigBytes(buf: ArrayBuffer): RoomMatchConfig {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 1;
  const selectionMode: SelectionMode = view.getUint8(offset) === 1 ? 'custom' : 'random'; offset += 1;
  const randomGameCount = view.getUint8(offset); offset += 1;
  const roundDurationSec = view.getUint8(offset); offset += 1;
  const roundsPerGame = view.getUint8(offset); offset += 1;
  const diffCode = view.getUint8(offset); offset += 1;
  const difficulty: GameDifficulty = diffCode === 0 ? 'easy' : diffCode === 2 ? 'hard' : 'mixed';
  const scoringMode: ScoringMode = view.getUint8(offset) === 1 ? 'double-final' : 'standard'; offset += 1;
  const maxPlayers = view.getUint8(offset); offset += 1;
  const tagMask = view.getUint8(offset); offset += 1;
  const allowedTags: GameTag[] = [];
  ALL_GAME_TAGS.forEach((tag, bit) => {
    if ((tagMask & (1 << bit)) !== 0) {
      allowedTags.push(tag);
    }
  });
  const idCount = view.getUint8(offset); offset += 1;

  const selectedGameIds: string[] = [];
  for (let i = 0; i < idCount; i++) {
    if (offset >= buf.byteLength) break;
    const len = view.getUint8(offset); offset += 1;
    if (offset + len > buf.byteLength) break;
    selectedGameIds.push(textDecoder.decode(bytes.subarray(offset, offset + len)));
    offset += len;
  }

  return sanitizeRoomConfig({
    selectionMode,
    selectedGameIds,
    allowedTags,
    randomGameCount,
    roundDurationSec,
    roundsPerGame,
    difficulty,
    scoringMode,
    maxPlayers,
  });
}

export function encodeUpdateRoomConfig(config: RoomMatchConfig): ArrayBuffer {
  return encodeConfigBytes(PacketType.C_UPDATE_ROOM_CONFIG, config);
}

export function encodeRoomConfigUpdated(config: RoomMatchConfig): ArrayBuffer {
  return encodeConfigBytes(PacketType.S_ROOM_CONFIG_UPDATED, config);
}

// --- Server -> Client Encoders ---

export function encodePong(clientTimestamp: number, serverTimestamp: number): ArrayBuffer {
  const buf = new ArrayBuffer(17);
  const view = new DataView(buf);
  view.setUint8(0, PacketType.S_PONG);
  view.setFloat64(1, clientTimestamp, true);
  view.setFloat64(9, serverTimestamp, true);
  return buf;
}

export function encodeWelcome(msg: WelcomeMessage): ArrayBuffer {
  const gameBytes = textEncoder.encode(msg.gameId.slice(0, 64));
  const codeBytes = textEncoder.encode(msg.roomCode.slice(0, 4).padEnd(4, ' '));
  const buf = new ArrayBuffer(15 + gameBytes.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, PacketType.S_WELCOME); offset += 1;
  view.setUint16(offset, msg.playerId, true); offset += 2;
  view.setUint16(offset, msg.hostId, true); offset += 2;
  bytes.set(codeBytes.subarray(0, 4), offset); offset += 4;
  view.setUint8(offset, msg.state); offset += 1;
  view.setFloat32(offset, msg.stateTimer, true); offset += 4;
  view.setUint8(offset, gameBytes.length); offset += 1;
  bytes.set(gameBytes, offset);
  return buf;
}

export function encodeRoomPlayers(msg: RoomPlayersMessage): ArrayBuffer {
  const encodedNames = msg.players.map((p) => textEncoder.encode(p.name.slice(0, 24)));
  const totalNameBytes = encodedNames.reduce((acc, b) => acc + b.length, 0);
  // Header: 9 bytes
  // Per player: 2(id) + 1(color) + 1(conn) + 2(score) + 4(cumulativeScore) + 2(tags) + 1(nameLen) = 13 + nameBytes
  const buf = new ArrayBuffer(9 + msg.players.length * 13 + totalNameBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, PacketType.S_ROOM_PLAYERS); offset += 1;
  view.setUint16(offset, msg.hostId, true); offset += 2;
  view.setUint8(offset, msg.state); offset += 1;
  view.setFloat32(offset, msg.stateTimer, true); offset += 4;
  view.setUint8(offset, msg.players.length); offset += 1;

  for (let i = 0; i < msg.players.length; i++) {
    const p = msg.players[i];
    const nameBytes = encodedNames[i];
    view.setUint16(offset, p.id, true); offset += 2;
    view.setUint8(offset, p.colorIndex); offset += 1;
    view.setUint8(offset, p.connected ? 1 : 0); offset += 1;
    view.setUint16(offset, Math.min(65535, Math.max(0, p.score)), true); offset += 2;
    view.setInt32(offset, Math.round(p.cumulativeScore), true); offset += 4;
    view.setUint16(offset, Math.min(65535, Math.max(0, p.tags)), true); offset += 2;
    view.setUint8(offset, nameBytes.length); offset += 1;
    bytes.set(nameBytes, offset); offset += nameBytes.length;
  }
  return buf;
}

export function encodeStateSync(msg: StateSyncMessage): ArrayBuffer {
  const len = Math.min(65535, msg.payload.byteLength);
  const buf = new ArrayBuffer(24 + len);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, PacketType.S_STATE_SYNC); offset += 1;
  view.setUint32(offset, msg.serverTick >>> 0, true); offset += 4;
  view.setFloat64(offset, msg.serverTimeMs, true); offset += 8;
  view.setUint8(offset, msg.gameState); offset += 1;
  view.setFloat32(offset, msg.stateTimeRemaining, true); offset += 4;
  view.setUint16(offset, msg.currentGameIndex, true); offset += 2;
  view.setUint16(offset, msg.totalGames, true); offset += 2;
  view.setUint16(offset, len, true); offset += 2;
  bytes.set(msg.payload.subarray(0, len), offset);
  return buf;
}

export function encodeTournamentState(state: TournamentState): ArrayBuffer {
  const curBytes = textEncoder.encode(state.currentGameId.slice(0, 64));
  const nextBytes = textEncoder.encode(state.nextGameId.slice(0, 64));
  const scoreEntries = Object.entries(state.cumulativeScores);
  // Header: 1(type) + 2(curIdx) + 2(totalGames) + 2(curRound) + 2(totalRounds) + 1(double) + 1(curLen) + cur + 1(nextLen) + next + 1(scoreCount)
  const buf = new ArrayBuffer(
    13 + curBytes.length + nextBytes.length + scoreEntries.length * 6
  );
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, PacketType.S_TOURNAMENT_STATE); offset += 1;
  view.setUint16(offset, state.currentGameIndex, true); offset += 2;
  view.setUint16(offset, state.totalGames, true); offset += 2;
  view.setUint16(offset, state.currentRound, true); offset += 2;
  view.setUint16(offset, state.totalRounds, true); offset += 2;
  view.setUint8(offset, state.isDoublePoints ? 1 : 0); offset += 1;
  view.setUint8(offset, curBytes.length); offset += 1;
  bytes.set(curBytes, offset); offset += curBytes.length;
  view.setUint8(offset, nextBytes.length); offset += 1;
  bytes.set(nextBytes, offset); offset += nextBytes.length;
  view.setUint8(offset, Math.min(255, scoreEntries.length)); offset += 1;

  for (let i = 0; i < Math.min(255, scoreEntries.length); i++) {
    const [pidStr, score] = scoreEntries[i];
    view.setUint16(offset, Number(pidStr), true); offset += 2;
    view.setInt32(offset, Math.round(score), true); offset += 4;
  }
  return buf;
}

export function encodeServerGamePayload(msg: GamePayloadMessage): ArrayBuffer {
  const len = Math.min(65535, msg.payload.byteLength);
  const buf = new ArrayBuffer(6 + len);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint8(0, PacketType.S_GAME_PAYLOAD);
  view.setUint8(1, msg.subType & 0xff);
  view.setUint16(2, msg.actorId, true);
  view.setUint16(4, len, true);
  bytes.set(msg.payload.subarray(0, len), 6);
  return buf;
}

export function encodeError(code: number, message: string): ArrayBuffer {
  const msgBytes = textEncoder.encode(message.slice(0, 200));
  const buf = new ArrayBuffer(3 + msgBytes.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint8(0, PacketType.S_ERROR);
  view.setUint8(1, code);
  view.setUint8(2, msgBytes.length);
  bytes.set(msgBytes, 3);
  return buf;
}

// --- Decoders ---

export function getPacketType(buf: ArrayBuffer): number {
  if (buf.byteLength < 1) return 0;
  return new DataView(buf).getUint8(0);
}

export function decodePing(buf: ArrayBuffer): { clientTimestamp: number } {
  const view = new DataView(buf);
  return { clientTimestamp: view.getFloat64(1, true) };
}

export function decodeCreateRoom(buf: ArrayBuffer): { gameId: string; playerName: string } {
  if (buf.byteLength < 3) {
    return { gameId: '', playerName: '' };
  }
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const gameLen = Math.min(view.getUint8(1), Math.max(0, buf.byteLength - 3));
  const gameId = textDecoder.decode(bytes.subarray(2, 2 + gameLen));
  const nameOffset = 2 + gameLen;
  if (nameOffset >= buf.byteLength) {
    return { gameId, playerName: '' };
  }
  const nameLen = Math.min(view.getUint8(nameOffset), Math.max(0, buf.byteLength - nameOffset - 1));
  const playerName = textDecoder.decode(bytes.subarray(nameOffset + 1, nameOffset + 1 + nameLen));
  return { gameId, playerName };
}

export function decodeJoinRoom(buf: ArrayBuffer): { roomCode: string; playerName: string } {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const roomCode = textDecoder.decode(bytes.subarray(1, 5)).trim().toUpperCase();
  const nameLen = view.getUint8(5);
  const playerName = textDecoder.decode(bytes.subarray(6, 6 + nameLen));
  return { roomCode, playerName };
}

export function decodeClientGamePayload(buf: ArrayBuffer): { subType: number; payload: Uint8Array } {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const subType = view.getUint8(1);
  const len = view.getUint16(2, true);
  return { subType, payload: bytes.slice(4, 4 + len) };
}

export function decodeUpdateRoomConfig(buf: ArrayBuffer): RoomMatchConfig {
  return decodeConfigBytes(buf);
}

export function decodeRoomConfigUpdated(buf: ArrayBuffer): RoomMatchConfig {
  return decodeConfigBytes(buf);
}

export function decodePong(buf: ArrayBuffer): { clientTimestamp: number; serverTimestamp: number } {
  const view = new DataView(buf);
  return {
    clientTimestamp: view.getFloat64(1, true),
    serverTimestamp: view.getFloat64(9, true),
  };
}

export function decodeWelcome(buf: ArrayBuffer): WelcomeMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 1;
  const playerId = view.getUint16(offset, true); offset += 2;
  const hostId = view.getUint16(offset, true); offset += 2;
  const roomCode = textDecoder.decode(bytes.subarray(offset, offset + 4)).trim(); offset += 4;
  const state = view.getUint8(offset) as RoomLifecycleState; offset += 1;
  const stateTimer = view.getFloat32(offset, true); offset += 4;
  const gameIdLen = view.getUint8(offset); offset += 1;
  const gameId = textDecoder.decode(bytes.subarray(offset, offset + gameIdLen));
  return { playerId, hostId, roomCode, gameId, state, stateTimer };
}

export function decodeRoomPlayers(buf: ArrayBuffer): RoomPlayersMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 1;
  const hostId = view.getUint16(offset, true); offset += 2;
  const state = view.getUint8(offset) as RoomLifecycleState; offset += 1;
  const stateTimer = view.getFloat32(offset, true); offset += 4;
  const count = view.getUint8(offset); offset += 1;

  const players: RoomPlayerInfo[] = [];
  for (let i = 0; i < count; i++) {
    const id = view.getUint16(offset, true); offset += 2;
    const colorIndex = view.getUint8(offset); offset += 1;
    const connected = view.getUint8(offset) !== 0; offset += 1;
    const score = view.getUint16(offset, true); offset += 2;
    const cumulativeScore = view.getInt32(offset, true); offset += 4;
    const tags = view.getUint16(offset, true); offset += 2;
    const nameLen = view.getUint8(offset); offset += 1;
    const name = textDecoder.decode(bytes.subarray(offset, offset + nameLen)); offset += nameLen;
    players.push({ id, colorIndex, connected, score, cumulativeScore, tags, name });
  }
  return { hostId, state, stateTimer, players };
}

export function decodeStateSync(buf: ArrayBuffer): StateSyncMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 1;
  const serverTick = view.getUint32(offset, true); offset += 4;
  const serverTimeMs = view.getFloat64(offset, true); offset += 8;
  const gameState = view.getUint8(offset) as RoomLifecycleState; offset += 1;
  const stateTimeRemaining = view.getFloat32(offset, true); offset += 4;
  const currentGameIndex = view.getUint16(offset, true); offset += 2;
  const totalGames = view.getUint16(offset, true); offset += 2;
  const len = view.getUint16(offset, true); offset += 2;
  const payload = bytes.slice(offset, offset + len);
  return {
    serverTick,
    serverTimeMs,
    gameState,
    stateTimeRemaining: Number.isFinite(stateTimeRemaining) ? stateTimeRemaining : 0,
    currentGameIndex,
    totalGames,
    payload,
  };
}

export function decodeTournamentState(buf: ArrayBuffer): TournamentState {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 1;
  const currentGameIndex = view.getUint16(offset, true); offset += 2;
  const totalGames = view.getUint16(offset, true); offset += 2;
  const currentRound = view.getUint16(offset, true); offset += 2;
  const totalRounds = view.getUint16(offset, true); offset += 2;
  const isDoublePoints = view.getUint8(offset) !== 0; offset += 1;
  const curLen = view.getUint8(offset); offset += 1;
  const currentGameId = textDecoder.decode(bytes.subarray(offset, offset + curLen)); offset += curLen;
  const nextLen = view.getUint8(offset); offset += 1;
  const nextGameId = textDecoder.decode(bytes.subarray(offset, offset + nextLen)); offset += nextLen;
  const scoreCount = view.getUint8(offset); offset += 1;

  const cumulativeScores: Record<number, number> = {};
  for (let i = 0; i < scoreCount; i++) {
    if (offset + 6 > buf.byteLength) break;
    const pid = view.getUint16(offset, true); offset += 2;
    const score = view.getInt32(offset, true); offset += 4;
    cumulativeScores[pid] = score;
  }

  return {
    currentGameIndex,
    totalGames,
    currentGameId,
    nextGameId,
    currentRound,
    totalRounds,
    isDoublePoints,
    cumulativeScores,
  };
}

export function decodeServerGamePayload(buf: ArrayBuffer): GamePayloadMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const subType = view.getUint8(1);
  const actorId = view.getUint16(2, true);
  const len = view.getUint16(4, true);
  return { subType, actorId, payload: bytes.slice(6, 6 + len) };
}

export function decodeError(buf: ArrayBuffer): ErrorMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const code = view.getUint8(1);
  const msgLen = view.getUint8(2);
  const message = textDecoder.decode(bytes.subarray(3, 3 + msgLen));
  return { code, message };
}
