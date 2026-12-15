import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { getGameById, GAME_CATALOG } from '../../shared/games.js';
import { GameRegistry } from './core/GameRegistry.js';
import { RoomManager } from './core/RoomManager.js';
import { ArenaDashRoom } from './games/ArenaDashRoom.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = '0.0.0.0';
const CLIENT_URL = process.env.CLIENT_URL?.trim();

const registry = new GameRegistry();
const arenaDashMeta = getGameById('arena-dash');
if (arenaDashMeta) {
  registry.register(arenaDashMeta, (roomCode, onEmpty) => new ArenaDashRoom(roomCode, onEmpty));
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
  res.json({ games: GAME_CATALOG });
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
    gameId: room.gameId,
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
