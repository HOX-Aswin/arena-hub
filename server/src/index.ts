import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { PARTY_GAMES_CATALOG } from '../../shared/gameCatalog.js';
import { GameRegistry, type GameRoomOverrides } from './core/GameRegistry.js';
import { RoomManager } from './core/RoomManager.js';
import { BombChainRoom } from './rooms/BombChainRoom.js';
import { CategoryDashRoom } from './rooms/CategoryDashRoom.js';
import { CodeSprintRoom } from './rooms/CodeSprintRoom.js';
import { FlagSprintRoom } from './rooms/FlagSprintRoom.js';
import { MathBlitzRoom } from './rooms/MathBlitzRoom.js';
import { MemoryMatrixRoom } from './rooms/MemoryMatrixRoom.js';
import { SketchRushRoom } from './rooms/SketchRushRoom.js';
import { StroopReflexRoom } from './rooms/StroopReflexRoom.js';
import { TriviaShowdownRoom } from './rooms/TriviaShowdownRoom.js';
import { WordClashRoom } from './rooms/WordClashRoom.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = '0.0.0.0';
const CLIENT_URL = process.env.CLIENT_URL?.trim();

const registry = new GameRegistry();

const ROOM_FACTORIES = {
  'sketch-rush': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new SketchRushRoom(code, onEmpty, o),
  'math-blitz': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new MathBlitzRoom(code, onEmpty, o),
  'word-clash': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new WordClashRoom(code, onEmpty, o),
  'bomb-chain': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new BombChainRoom(code, onEmpty, o),
  'code-sprint': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new CodeSprintRoom(code, onEmpty, o),
  'memory-matrix': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new MemoryMatrixRoom(code, onEmpty, o),
  'trivia-showdown': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new TriviaShowdownRoom(code, onEmpty, o),
  'category-dash': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new CategoryDashRoom(code, onEmpty, o),
  'flag-sprint': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new FlagSprintRoom(code, onEmpty, o),
  'stroop-reflex': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new StroopReflexRoom(code, onEmpty, o),
} as const;

for (const meta of PARTY_GAMES_CATALOG) {
  const factory = ROOM_FACTORIES[meta.id as keyof typeof ROOM_FACTORIES];
  if (factory) {
    registry.register(meta, factory);
  }
}

const roomManager = new RoomManager(registry);

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = CLIENT_URL
  ? CLIENT_URL.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  : null;

app.use(
  cors({
    origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : '*',
  })
);
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    activeRooms: roomManager.listRooms().length,
    timestamp: Date.now(),
  });
});

app.get('/api/games', (_req, res) => {
  res.json({ games: registry.list() });
});

app.get('/api/rooms', (_req, res) => {
  res.json({ rooms: roomManager.listRooms() });
});

app.get('/api/rooms/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  const room = roomManager.getRoom(code);
  if (!room) {
    res.status(404).json({ error: 'Room not found', roomCode: code });
    return;
  }
  res.json({
    roomCode: room.roomCode,
    gameId: room.currentGameId,
    playerCount: room.playerCount,
    maxPlayers: room.maxPlayers,
    state: room.currentState,
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  perMessageDeflate: false,
});

wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true);
  roomManager.handleConnection(ws);
});

server.listen(PORT, HOST, () => {
  console.log(`[ArenaHub Server] HTTP + WS listening on http://${HOST}:${PORT}`);
});
