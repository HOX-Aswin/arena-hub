import { useEffect, useRef, useState } from 'react';
import { getGameById, type GameMetadata } from '@shared/games';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import { GameShell, detectTouchDevice } from './components/GameShell';
import { LobbyView } from './components/LobbyView';
import { WaitingRoom } from './components/WaitingRoom';
import { getGameComponent } from './games/registry';
import { useFullscreen } from './hooks/useFullscreen';
import { wsClient, type ConnectionState } from './net/wsClient';

interface ActiveRoomState {
  roomCode: string;
  gameId: string;
  playerId: number;
  hostId: number;
  state: RoomLifecycleState;
  stateTimer: number;
  players: RoomPlayerInfo[];
}

function parseHashRoomCode(): string {
  const clean = window.location.hash.replace(/^#/, '').trim().toUpperCase();
  return /^[A-Z0-9]{4}$/.test(clean) ? clean : '';
}

function getInitialPlayerName(): string {
  try {
    const saved = localStorage.getItem('arena_hub_name');
    if (saved && saved.trim().length > 0) return saved;
  } catch {
    // ignore storage errors
  }
  const suffix = Math.floor(10 + Math.random() * 90);
  return `Pilot${suffix}`;
}

export function App() {
  const initialHashCode = parseHashRoomCode();

  const [playerName, setPlayerName] = useState<string>(getInitialPlayerName);
  const [gamesCatalog, setGamesCatalog] = useState<GameMetadata[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [joinCode, setJoinCode] = useState<string>(initialHashCode);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [room, setRoom] = useState<ActiveRoomState | null>(null);

  const fullscreen = useFullscreen();

  const pendingAutoJoinRef = useRef<string>(initialHashCode);
  const playerNameRef = useRef<string>(playerName);
  playerNameRef.current = playerName;

  const handlePlayerNameChange = (name: string) => {
    setPlayerName(name);
    try {
      localStorage.setItem('arena_hub_name', name);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    wsClient.connect();

    const unsubscribe = wsClient.subscribe({
      onConnectionChange: (state) => {
        setConnectionState(state);
        if (state === 'connected' && pendingAutoJoinRef.current) {
          const code = pendingAutoJoinRef.current;
          pendingAutoJoinRef.current = '';
          wsClient.joinRoom(code, playerNameRef.current.trim() || 'Pilot');
        }
      },
      onPingUpdate: (ms) => {
        setPingMs(ms);
      },
      onWelcome: (msg) => {
        setErrorMsg(null);
        window.location.hash = msg.roomCode;
        setRoom({
          roomCode: msg.roomCode,
          gameId: msg.gameId,
          playerId: msg.playerId,
          hostId: msg.hostId,
          state: msg.state,
          stateTimer: msg.stateTimer,
          players: [],
        });
      },
      onRoomPlayers: (msg) => {
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                hostId: msg.hostId,
                state: msg.state,
                stateTimer: msg.stateTimer,
                players: msg.players,
              }
            : null
        );
      },
      onStateSync: (sync) => {
        setRoom((prev) => {
          if (!prev) return null;
          if (prev.state === sync.gameState && Math.abs(prev.stateTimer - sync.stateTimeRemaining) < 0.5) {
            return prev;
          }
          return {
            ...prev,
            state: sync.gameState,
            stateTimer: sync.stateTimeRemaining,
          };
        });
      },
      onError: (err) => {
        setErrorMsg(err.message);
      },
    });

    const handleHashChange = () => {
      const hashCode = parseHashRoomCode();
      if (!hashCode) return;
      setJoinCode(hashCode);
      setRoom((curr) => {
        if (curr && curr.roomCode === hashCode) return curr;
        if (wsClient.getConnectionState() === 'connected') {
          wsClient.joinRoom(hashCode, playerNameRef.current.trim() || 'Pilot');
        } else {
          pendingAutoJoinRef.current = hashCode;
        }
        return curr;
      });
    };

    window.addEventListener('hashchange', handleHashChange);

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      unsubscribe();
    };
  }, []);

  const handleCreateRoom = () => {
    if (!selectedGameId) return;
    setErrorMsg(null);
    wsClient.createRoom(selectedGameId, playerName.trim() || 'Pilot');
  };

  const handleJoinRoom = () => {
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 4) {
      setErrorMsg('Please enter a valid 4-character room code.');
      return;
    }
    setErrorMsg(null);
    if (detectTouchDevice()) {
      fullscreen.enterFullscreen(true);
    }
    wsClient.joinRoom(code, playerName.trim() || 'Pilot');
  };

  const handleLeaveRoom = () => {
    fullscreen.exitFullscreen();
    wsClient.leaveRoom();
    setRoom(null);
    setErrorMsg(null);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  let content = null;

  if (!room) {
    content = (
      <LobbyView
        playerName={playerName}
        onPlayerNameChange={handlePlayerNameChange}
        selectedGameId={selectedGameId}
        onSelectGame={setSelectedGameId}
        onGamesLoaded={setGamesCatalog}
        joinCode={joinCode}
        onJoinCodeChange={setJoinCode}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        connectionState={connectionState}
        pingMs={pingMs}
        errorMsg={errorMsg}
      />
    );
  } else if (room.state === RoomLifecycleState.LOBBY) {
    content = (
      <WaitingRoom
        roomCode={room.roomCode}
        gameId={room.gameId}
        game={getGameById(room.gameId, gamesCatalog)}
        playerId={room.playerId}
        hostId={room.hostId}
        players={room.players}
        connectionState={connectionState}
        pingMs={pingMs}
        errorMsg={errorMsg}
        onStartMatch={() => {
          setErrorMsg(null);
          if (detectTouchDevice()) {
            fullscreen.enterFullscreen(true);
          }
          wsClient.startMatch();
        }}
        onLeaveRoom={handleLeaveRoom}
      />
    );
  } else {
    const GameView = getGameComponent(room.gameId);
    const gameMeta = getGameById(room.gameId, gamesCatalog);
    content = (
      <GameShell
        roomCode={room.roomCode}
        gameTitle={gameMeta?.name ?? room.gameId}
        players={room.players}
        gameState={room.state}
        stateTimer={room.stateTimer}
        pingMs={pingMs}
        connectionState={connectionState}
        fullscreen={fullscreen}
        onLeaveRoom={handleLeaveRoom}
      >
        {GameView ? (
          <GameView
            roomCode={room.roomCode}
            gameId={room.gameId}
            playerId={room.playerId}
            hostId={room.hostId}
            players={room.players}
            gameState={room.state}
            stateTimer={room.stateTimer}
            pingMs={pingMs}
            connectionState={connectionState}
            onLeaveRoom={handleLeaveRoom}
            fullscreen={fullscreen}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm text-rose-300">
              No client renderer registered for game &ldquo;{room.gameId}&rdquo;.
            </p>
            <button
              onClick={handleLeaveRoom}
              className="mt-4 rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
            >
              Return to Hub
            </button>
          </div>
        )}
      </GameShell>
    );
  }

  return <div className="min-h-dvh w-full bg-[#050814]">{content}</div>;
}

export default App;
