// Shared Binary Protocol using ArrayBuffer + DataView
// Zero JSON serialization on the real-time game loop.

export const enum PacketType {
  // Client -> Server
  C_PING = 0x01,
  C_INPUT = 0x02,
  C_JOIN_ROOM = 0x03,
  C_CREATE_ROOM = 0x04,
  C_START_MATCH = 0x05,
  C_RETURN_TO_LOBBY = 0x06,
  C_LEAVE_ROOM = 0x07,

  // Server -> Client
  S_PONG = 0x81,
  S_WELCOME = 0x82,
  S_ROOM_PLAYERS = 0x83,
  S_SNAPSHOT = 0x84,
  S_GAME_EVENT = 0x85,
  S_ERROR = 0x86,
}

export const enum RoomLifecycleState {
  LOBBY = 0,
  COUNTDOWN = 1,
  PLAYING = 2,
  GAME_OVER = 3,
}

export const enum GameEventType {
  TAG_TRANSFER = 1,
  BUMPER_HIT = 2,
  ORB_PICKUP = 3,
  DASH_START = 4,
}

export const enum InputFlag {
  UP = 1 << 0,
  DOWN = 1 << 1,
  LEFT = 1 << 2,
  RIGHT = 1 << 3,
  DASH = 1 << 4,
}

export const enum PlayerSnapshotFlag {
  DASHING = 1 << 0,
  TAG_SHIELD = 1 << 1,
  ORB_CARRIER = 1 << 2,
}

export interface InputState {
  seq: number;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  dash: boolean;
}

export interface RoomPlayerInfo {
  id: number;
  name: string;
  colorIndex: number;
  connected: boolean;
  score: number;
  tags: number;
}

export interface SnapshotPlayer {
  id: number;
  lastProcessedInputSeq: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dashCooldown: number;
  flags: number;
  score: number;
}

/**
 * Compact quantized integer tuple:
 * [playerId, qx, qy, qvx, qvy, flags, score, lastProcessedInputSeq, qDashCooldown]
 */
export type QuantizedPlayerTuple = [
  id: number,
  qx: number,
  qy: number,
  qvx: number,
  qvy: number,
  flags: number,
  score: number,
  lastProcessedInputSeq: number,
  qDashCooldown: number,
];

export interface GameSnapshot {
  isKeyframe?: boolean;
  serverTick: number;
  serverTimeMs: number;
  gameState: RoomLifecycleState;
  stateTimeRemaining: number;
  orbHolderId: number; // 0 if unheld on arena floor
  orbX: number;
  orbY: number;
  players: SnapshotPlayer[];
}

function clampInt16(n: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(n)));
}

function clampUint16(n: number): number {
  return Math.max(0, Math.min(65535, Math.round(n)));
}

export function quantizePlayer(p: SnapshotPlayer): QuantizedPlayerTuple {
  return [
    p.id,
    clampInt16(p.x * 10),
    clampInt16(p.y * 10),
    clampInt16(p.vx * 10),
    clampInt16(p.vy * 10),
    p.flags & 0xff,
    clampUint16(p.score),
    p.lastProcessedInputSeq >>> 0,
    clampUint16(p.dashCooldown * 100),
  ];
}

export function dequantizePlayer(t: QuantizedPlayerTuple): SnapshotPlayer {
  return {
    id: t[0],
    x: t[1] / 10,
    y: t[2] / 10,
    vx: t[3] / 10,
    vy: t[4] / 10,
    flags: t[5],
    score: t[6],
    lastProcessedInputSeq: t[7],
    dashCooldown: t[8] / 100,
  };
}

export interface GameEvent {
  eventType: GameEventType;
  actorId: number;
  targetId: number;
  x: number;
  y: number;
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

export interface ErrorMessage {
  code: number;
  message: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function packInputFlags(input: Omit<InputState, 'seq'>): number {
  let flags = 0;
  if (input.up) flags |= InputFlag.UP;
  if (input.down) flags |= InputFlag.DOWN;
  if (input.left) flags |= InputFlag.LEFT;
  if (input.right) flags |= InputFlag.RIGHT;
  if (input.dash) flags |= InputFlag.DASH;
  return flags;
}

export function unpackInputFlags(flags: number): Omit<InputState, 'seq'> {
  return {
    up: (flags & InputFlag.UP) !== 0,
    down: (flags & InputFlag.DOWN) !== 0,
    left: (flags & InputFlag.LEFT) !== 0,
    right: (flags & InputFlag.RIGHT) !== 0,
    dash: (flags & InputFlag.DASH) !== 0,
  };
}

// --- Client -> Server Encoders ---

export function encodePing(clientTimestamp: number): ArrayBuffer {
  const buf = new ArrayBuffer(9);
  const view = new DataView(buf);
  view.setUint8(0, PacketType.C_PING);
  view.setFloat64(1, clientTimestamp, true);
  return buf;
}

export function encodeInput(input: InputState): ArrayBuffer {
  const buf = new ArrayBuffer(6);
  const view = new DataView(buf);
  view.setUint8(0, PacketType.C_INPUT);
  view.setUint32(1, input.seq >>> 0, true);
  view.setUint8(5, packInputFlags(input));
  return buf;
}

export function encodeCreateRoom(gameId: string, playerName: string): ArrayBuffer {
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
  // Header: 1(type) + 2(hostId) + 1(state) + 4(stateTimer) + 1(count) = 9
  // Per player: 2(id) + 1(colorIdx) + 1(connected) + 2(score) + 2(tags) + 1(nameLen) + nameBytes
  const buf = new ArrayBuffer(9 + msg.players.length * 9 + totalNameBytes);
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
    view.setUint16(offset, Math.min(65535, Math.max(0, p.tags)), true); offset += 2;
    view.setUint8(offset, nameBytes.length); offset += 1;
    bytes.set(nameBytes, offset); offset += nameBytes.length;
  }
  return buf;
}

const SNAPSHOT_HEADER_BYTES = 26;
const SNAPSHOT_PLAYER_BYTES = 19;

export function encodeSnapshot(snap: GameSnapshot): ArrayBuffer {
  const count = Math.min(255, snap.players.length);
  const buf = new ArrayBuffer(SNAPSHOT_HEADER_BYTES + count * SNAPSHOT_PLAYER_BYTES);
  const view = new DataView(buf);
  let offset = 0;

  view.setUint8(offset, PacketType.S_SNAPSHOT); offset += 1;
  view.setUint8(offset, snap.isKeyframe === false ? 0 : 1); offset += 1;
  view.setUint32(offset, snap.serverTick >>> 0, true); offset += 4;
  view.setFloat64(offset, snap.serverTimeMs, true); offset += 8;
  view.setUint8(offset, snap.gameState); offset += 1;
  view.setFloat32(offset, snap.stateTimeRemaining, true); offset += 4;
  view.setUint16(offset, snap.orbHolderId, true); offset += 2;
  view.setInt16(offset, clampInt16(snap.orbX * 10), true); offset += 2;
  view.setInt16(offset, clampInt16(snap.orbY * 10), true); offset += 2;
  view.setUint8(offset, count); offset += 1;

  for (let i = 0; i < count; i++) {
    const [id, qx, qy, qvx, qvy, flags, score, seq, qDash] = quantizePlayer(snap.players[i]);
    view.setUint16(offset, id, true); offset += 2;
    view.setUint32(offset, seq >>> 0, true); offset += 4;
    view.setInt16(offset, qx, true); offset += 2;
    view.setInt16(offset, qy, true); offset += 2;
    view.setInt16(offset, qvx, true); offset += 2;
    view.setInt16(offset, qvy, true); offset += 2;
    view.setUint16(offset, qDash, true); offset += 2;
    view.setUint8(offset, flags); offset += 1;
    view.setUint16(offset, score, true); offset += 2;
  }

  return buf;
}

export function encodeGameEvent(ev: GameEvent): ArrayBuffer {
  const buf = new ArrayBuffer(14);
  const view = new DataView(buf);
  view.setUint8(0, PacketType.S_GAME_EVENT);
  view.setUint8(1, ev.eventType);
  view.setUint16(2, ev.actorId, true);
  view.setUint16(4, ev.targetId, true);
  view.setFloat32(6, ev.x, true);
  view.setFloat32(10, ev.y, true);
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

export function decodeInput(buf: ArrayBuffer): InputState {
  const view = new DataView(buf);
  const seq = view.getUint32(1, true);
  const flags = view.getUint8(5);
  return { seq, ...unpackInputFlags(flags) };
}

export function decodeCreateRoom(buf: ArrayBuffer): { gameId: string; playerName: string } {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const gameLen = view.getUint8(1);
  const gameId = textDecoder.decode(bytes.subarray(2, 2 + gameLen));
  const nameOffset = 2 + gameLen;
  const nameLen = view.getUint8(nameOffset);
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
    const tags = view.getUint16(offset, true); offset += 2;
    const nameLen = view.getUint8(offset); offset += 1;
    const name = textDecoder.decode(bytes.subarray(offset, offset + nameLen)); offset += nameLen;
    players.push({ id, colorIndex, connected, score, tags, name });
  }
  return { hostId, state, stateTimer, players };
}

export function decodeSnapshot(buf: ArrayBuffer): GameSnapshot {
  if (buf.byteLength < SNAPSHOT_HEADER_BYTES) {
    return {
      isKeyframe: false,
      serverTick: 0,
      serverTimeMs: 0,
      gameState: RoomLifecycleState.LOBBY,
      stateTimeRemaining: 0,
      orbHolderId: 0,
      orbX: 0,
      orbY: 0,
      players: [],
    };
  }

  const view = new DataView(buf);
  let offset = 1;
  const snapFlags = view.getUint8(offset); offset += 1;
  const isKeyframe = (snapFlags & 1) !== 0;
  const serverTick = view.getUint32(offset, true); offset += 4;
  const serverTimeMs = view.getFloat64(offset, true); offset += 8;
  const gameState = view.getUint8(offset) as RoomLifecycleState; offset += 1;
  const stateTimeRemaining = view.getFloat32(offset, true); offset += 4;
  const orbHolderId = view.getUint16(offset, true); offset += 2;
  const rawOrbX = view.getInt16(offset, true) / 10; offset += 2;
  const rawOrbY = view.getInt16(offset, true) / 10; offset += 2;
  const count = view.getUint8(offset); offset += 1;

  const orbX = Number.isFinite(rawOrbX) ? rawOrbX : 0;
  const orbY = Number.isFinite(rawOrbY) ? rawOrbY : 0;

  const players: SnapshotPlayer[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + SNAPSHOT_PLAYER_BYTES > buf.byteLength) break;
    const id = view.getUint16(offset, true); offset += 2;
    const lastProcessedInputSeq = view.getUint32(offset, true); offset += 4;
    const qx = view.getInt16(offset, true); offset += 2;
    const qy = view.getInt16(offset, true); offset += 2;
    const qvx = view.getInt16(offset, true); offset += 2;
    const qvy = view.getInt16(offset, true); offset += 2;
    const qDash = view.getUint16(offset, true); offset += 2;
    const flags = view.getUint8(offset); offset += 1;
    const score = view.getUint16(offset, true); offset += 2;
    const p = dequantizePlayer([id, qx, qy, qvx, qvy, flags, score, lastProcessedInputSeq, qDash]);
    if (
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      Number.isFinite(p.vx) &&
      Number.isFinite(p.vy)
    ) {
      players.push(p);
    }
  }

  return {
    isKeyframe,
    serverTick,
    serverTimeMs,
    gameState,
    stateTimeRemaining: Number.isFinite(stateTimeRemaining) ? stateTimeRemaining : 0,
    orbHolderId,
    orbX,
    orbY,
    players,
  };
}

export function decodeGameEvent(buf: ArrayBuffer): GameEvent {
  const view = new DataView(buf);
  return {
    eventType: view.getUint8(1) as GameEventType,
    actorId: view.getUint16(2, true),
    targetId: view.getUint16(4, true),
    x: view.getFloat32(6, true),
    y: view.getFloat32(10, true),
  };
}

export function decodeError(buf: ArrayBuffer): ErrorMessage {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const code = view.getUint8(1);
  const msgLen = view.getUint8(2);
  const message = textDecoder.decode(bytes.subarray(3, 3 + msgLen));
  return { code, message };
}
