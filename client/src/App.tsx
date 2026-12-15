import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ROOM_CONFIG,
  getGameById,
  type GameMetadata,
  type RoomMatchConfig,
  type TournamentState,
} from '@shared/games';
import { RoomLifecycleState, type RoomPlayerInfo } from '@shared/protocol';
import { GameShell } from './components/GameShell';
import { IntermissionView } from './components/IntermissionView';
import { LobbyView } from './components/LobbyView';
import { PodiumView } from './components/PodiumView';
import { WaitingRoom } from './components/WaitingRoom';
import { getGameComponent } from './games/registry';
import { useFullscreen } from './hooks/useFullscreen';
import { fetchGamesCatalog } from './net/apiClient';
import { wsClient, type ConnectionState } from './net/wsClient';

const PLAYER_NAME_STORAGE_KEY = 'arena_hub_player_name';

function readInitialHashCode(): string {
  if (typeof window === 'undefined') return '';
  return window.location.hash.replace(/^#/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

function readStoredPlayerName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function isTouchCapable(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)')?.matches === true
  );
}

export default function App() {
  const fullscreen = useFullscreen();
  const [gamesCatalog, setGamesCatalog] = useState<GameMetadata[]>([]);
  const [gamesLoaded, setGamesLoaded] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>(() =>
    wsClient.getConnectionState()
  );
  const [pingMs, setPingMs] = useState<number | null>(() => wsClient.getPingMs());

  const [playerName, setPlayerName] = useState<string>(() => readStoredPlayerName());
  const [initialHashCode] = useState<string>(() => readInitialHashCode());
  const autoJoinedHashRef = useRef(false);

  const [roomCode, setRoomCode] = useState<string>('');
  const [playerId, setPlayerId] = useState<number>(0);
  const [hostId, setHostId] = useState<number>(0);
  const [gameId, setGameId] = useState<string>('');
  const [players, setPlayers] = useState<RoomPlayerInfo[]>([]);
  const [roomState, setRoomState] = useState<RoomLifecycleState>(RoomLifecycleState.LOBBY);
  const [stateTimer, setStateTimer] = useState<number>(0);
  const [roomConfig, setRoomConfig] = useState<RoomMatchConfig>(DEFAULT_ROOM_CONFIG);
  const [tournamentState, setTournamentState] = useState<TournamentState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handlePlayerNameChange = useCallback((name: string) => {
    setPlayerName(name);
    try {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, name);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Load dynamic GameRegistry catalog from server
  useEffect(() => {
    const controller = new AbortController();
    fetchGamesCatalog(controller.signal)
      .then((games) => {
        setGamesCatalog(games);
      })
      .catch(() => {
        setGamesCatalog([]);
      })
      .finally(() => {
        setGamesLoaded(true);
      });
    return () => controller.abort();
  }, []);

  // Connect WebSocket and listen for room/tournament packets
  useEffect(() => {
    const unsubscribe = wsClient.subscribe({
      onConnectionChange: (state) => setConnectionState(state),
      onPingUpdate: (ping) => setPingMs(ping),
      onWelcome: (msg) => {
        setRoomCode(msg.roomCode);
        setPlayerId(msg.playerId);
        setHostId(msg.hostId);
        setGameId(msg.gameId);
        setRoomState(msg.state);
        setStateTimer(msg.stateTimer);
        setErrorMessage(null);
        if (typeof window !== 'undefined' && msg.roomCode) {
          window.location.hash = msg.roomCode;
        }
        (document.activeElement as HTMLElement | null)?.blur?.();
      },
      onRoomPlayers: (msg) => {
        setHostId(msg.hostId);
        setRoomState(msg.state);
        setStateTimer(msg.stateTimer);
        setPlayers(msg.players);
      },
      onRoomConfigUpdated: (config) => {
        setRoomConfig(config);
      },
      onTournamentState: (state) => {
        setTournamentState(state);
        if (state.currentGameId) {
          setGameId(state.currentGameId);
        }
      },
      onStateSync: (msg) => {
        setRoomState(msg.gameState);
        setStateTimer(msg.stateTimeRemaining);
      },
      onError: (msg) => {
        setErrorMessage(msg.message);
      },
    });

    wsClient.connect();
    return () => {
      unsubscribe();
    };
  }, []);

  // Auto-join from /#CODE invite link if nickname is already saved
  useEffect(() => {
    if (
      !autoJoinedHashRef.current &&
      !roomCode &&
      connectionState === 'connected' &&
      initialHashCode.length === 4 &&
      playerName.trim().length > 0
    ) {
      autoJoinedHashRef.current = true;
      wsClient.joinRoom(initialHashCode, playerName.trim());
    }
  }, [connectionState, initialHashCode, playerName, roomCode]);

  const handleCreateRoom = useCallback(() => {
    const clean = playerName.trim();
    if (!clean) return;
    setErrorMessage(null);
    wsClient.createRoom(clean);
  }, [playerName]);

  const handleJoinRoom = useCallback(
    (code: string) => {
      const cleanName = playerName.trim();
      const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (!cleanName || cleanCode.length !== 4) return;
      setErrorMessage(null);
      if (isTouchCapable()) {
        fullscreen.enterFullscreen(true);
      }
      wsClient.joinRoom(cleanCode, cleanName);
    },
    [fullscreen, playerName]
  );

  const handleUpdateConfig = useCallback((nextConfig: RoomMatchConfig) => {
    setErrorMessage(null);
    wsClient.updateRoomConfig(nextConfig);
  }, []);

  const handleStartMatch = useCallback(() => {
    setErrorMessage(null);
    if (isTouchCapable()) {
      fullscreen.enterFullscreen(true);
    }
    (document.activeElement as HTMLElement | null)?.blur?.();
    wsClient.startMatch();
  }, [fullscreen]);

  const handleReturnToLobby = useCallback(() => {
    setErrorMessage(null);
    wsClient.returnToLobby();
  }, []);

  const handleLeaveRoom = useCallback(() => {
    wsClient.leaveRoom();
    fullscreen.exitFullscreen();
    setRoomCode('');
    setPlayerId(0);
    setHostId(0);
    setGameId('');
    setPlayers([]);
    setRoomState(RoomLifecycleState.LOBBY);
    setStateTimer(0);
    setRoomConfig(DEFAULT_ROOM_CONFIG);
    setTournamentState(null);
    setErrorMessage(null);
    if (typeof window !== 'undefined' && window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [fullscreen]);

  const activeGameId = tournamentState?.currentGameId || gameId;
  const activeGameMeta = useMemo(
    () => (activeGameId ? getGameById(activeGameId, gamesCatalog) : undefined),
    [activeGameId, gamesCatalog]
  );

  if (!roomCode) {
    return (
      <LobbyView
        games={gamesCatalog}
        gamesLoaded={gamesLoaded}
        connectionState={connectionState}
        pingMs={pingMs}
        playerName={playerName}
        onPlayerNameChange={handlePlayerNameChange}
        initialJoinCode={initialHashCode}
        errorMessage={errorMessage}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
      />
    );
  }

  if (roomState === RoomLifecycleState.LOBBY) {
    return (
      <WaitingRoom
        roomCode={roomCode}
        playerId={playerId}
        hostId={hostId}
        players={players}
        config={roomConfig}
        gamesCatalog={gamesCatalog}
        pingMs={pingMs}
        connectionState={connectionState}
        errorMessage={errorMessage}
        onUpdateConfig={handleUpdateConfig}
        onStartMatch={handleStartMatch}
        onLeaveRoom={handleLeaveRoom}
      />
    );
  }

  const shellTitle =
    roomState === RoomLifecycleState.INTERMISSION
      ? 'Intermission'
      : roomState === RoomLifecycleState.GAME_OVER
      ? 'Final Podium'
      : activeGameMeta?.name ?? (activeGameId || 'Arena Match');

  const GameComponent = activeGameId ? getGameComponent(activeGameId) : null;

  return (
    <GameShell
      roomCode={roomCode}
      gameTitle={shellTitle}
      gameMeta={activeGameMeta}
      players={players}
      playerId={playerId}
      gameState={roomState}
      stateTimer={stateTimer}
      tournamentState={tournamentState}
      pingMs={pingMs}
      connectionState={connectionState}
      fullscreen={fullscreen}
      onLeaveRoom={handleLeaveRoom}
    >
      {roomState === RoomLifecycleState.INTERMISSION ? (
        <IntermissionView
          players={players}
          playerId={playerId}
          hostId={hostId}
          stateTimer={stateTimer}
          tournamentState={tournamentState}
          roomConfig={roomConfig}
          gamesCatalog={gamesCatalog}
        />
      ) : roomState === RoomLifecycleState.GAME_OVER ? (
        <PodiumView
          players={players}
          playerId={playerId}
          hostId={hostId}
          tournamentState={tournamentState}
          onReturnToLobby={handleReturnToLobby}
          onLeaveRoom={handleLeaveRoom}
        />
      ) : GameComponent ? (
        <GameComponent
          key={`${activeGameId}-${tournamentState?.currentGameIndex ?? 0}`}
          roomCode={roomCode}
          gameId={activeGameId}
          playerId={playerId}
          hostId={hostId}
          players={players}
          gameState={roomState}
          stateTimer={stateTimer}
          pingMs={pingMs}
          connectionState={connectionState}
          onLeaveRoom={handleLeaveRoom}
          fullscreen={fullscreen}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center">
          <div className="text-lg font-extrabold text-white">
            {activeGameMeta?.name ?? (activeGameId || 'Active Game')}
          </div>
          <p className="max-w-md text-xs text-slate-400">
            No client canvas module is registered for game ID &ldquo;{activeGameId}&rdquo;.
          </p>
        </div>
      )}
    </GameShell>
  );
}
