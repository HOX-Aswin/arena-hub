import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ARENA_GAMES_CATALOG } from '../../shared/arenaCatalog.js';
import { GameRegistry, type GameRoomOverrides } from './core/GameRegistry.js';
import { RoomManager } from './core/RoomManager.js';
import { AlibiExpressRoom } from './rooms/AlibiExpressRoom.js';
import { BidAndBluffRoom } from './rooms/BidAndBluffRoom.js';
import { ChronicleQuestRoom } from './rooms/ChronicleQuestRoom.js';
import { ColorFloodRoom } from './rooms/ColorFloodRoom.js';
import { GravityWellsRoom } from './rooms/GravityWellsRoom.js';
import { LudoArenaRoom } from './rooms/LudoArenaRoom.js';
import { MirrorTraceRoom } from './rooms/MirrorTraceRoom.js';
import { PathfinderRoom } from './rooms/PathfinderRoom.js';
import { RicochetDuelRoom } from './rooms/RicochetDuelRoom.js';
import { SerpentClimbRoom } from './rooms/SerpentClimbRoom.js';
import { SplitOrStealRoom } from './rooms/SplitOrStealRoom.js';
import { SpyAmongPixelsRoom } from './rooms/SpyAmongPixelsRoom.js';
import { ThirtyOneRoom } from './rooms/ThirtyOneRoom.js';
import { TileCollapseRoom } from './rooms/TileCollapseRoom.js';
import { WildCardsRoom } from './rooms/WildCardsRoom.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = '0.0.0.0';
const CLIENT_URL = process.env.CLIENT_URL?.trim();

const registry = new GameRegistry();

const ROOM_FACTORIES = {
  'gravity-wells': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new GravityWellsRoom(code, onEmpty, o),
  'tile-collapse': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new TileCollapseRoom(code, onEmpty, o),
  'ricochet-duel': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new RicochetDuelRoom(code, onEmpty, o),
  'split-or-steal': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new SplitOrStealRoom(code, onEmpty, o),
  'spy-among-pixels': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new SpyAmongPixelsRoom(code, onEmpty, o),
  'bid-and-bluff': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new BidAndBluffRoom(code, onEmpty, o),
  pathfinder: (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new PathfinderRoom(code, onEmpty, o),
  'color-flood': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new ColorFloodRoom(code, onEmpty, o),
  'mirror-trace': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new MirrorTraceRoom(code, onEmpty, o),
  'ludo-arena': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new LudoArenaRoom(code, onEmpty, o),
  'serpent-climb': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new SerpentClimbRoom(code, onEmpty, o),
  'wild-cards': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new WildCardsRoom(code, onEmpty, o),
  'thirty-one': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new ThirtyOneRoom(code, onEmpty, o),
  'chronicle-quest': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new ChronicleQuestRoom(code, onEmpty, o),
  'alibi-express': (code: string, onEmpty: (c: string) => void, o?: GameRoomOverrides) =>
    new AlibiExpressRoom(code, onEmpty, o),
} as const;

for (const meta of ARENA_GAMES_CATALOG) {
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
