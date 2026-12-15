import { useEffect, useRef, useState } from 'react';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import { LobbyView } from './components/LobbyView';
import { WaitingRoom } from './components/WaitingRoom';
import { detectTouchDevice } from './components/TouchControls';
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
  return /^[A-Z0-9]{3,8}$/.test(clean) ? clean : '';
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
  const [selectedGameId, setSelectedGameId] = useState<string>('arena-dash');
  const [customCode, setCustomCode] = useState<string>('');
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
      onSnapshot: (snap) => {
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                state: snap.gameState,
                stateTimer: snap.stateTimeRemaining,
              }
            : null
        );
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
    setErrorMsg(null);
    const trimmedCustom = customCode.trim().toUpperCase();
    wsClient.createRoom(selectedGameId, playerName.trim() || 'Pilot', trimmedCustom || undefined);
  };

  const handleJoinRoom = () => {
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,8}$/.test(code)) {
      setErrorMsg('Please enter a valid 3–8 character room code.');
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
        customCode={customCode}
        onCustomCodeChange={setCustomCode}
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
    const GameCanvas = getGameComponent(room.gameId);
    if (!GameCanvas) {
      content = (
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <p className="text-rose-300">No client renderer registered for game "{room.gameId}".</p>
          <button
            onClick={handleLeaveRoom}
            className="mt-4 rounded-xl bg-slate-800 px-4 py-2 text-sm text-white"
          >
            Return to Hub
          </button>
        </div>
      );
    } else {
      content = (
        <GameCanvas
          roomCode={room.roomCode}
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
      );
    }
  }

  return (
    <div className="min-h-dvh w-full bg-[#050814]">
      {content}
    </div>
  );
}

export default App;
