import {
  SerpentClimbSub,
  type SerpentClimbSyncPayload,
  type SerpentJumpLink,
  type SerpentMoveEvent,
  type SerpentPlayerState,
} from '../../../shared/arenaProtocols.js';
import { packMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const TURN_TIMER_SEC = 15;
const ROUND_END_PAUSE_SEC = 3.5;

const LADDERS: SerpentJumpLink[] = [
  { from: 4, to: 25 },
  { from: 9, to: 31 },
  { from: 20, to: 38 },
  { from: 28, to: 84 },
  { from: 40, to: 59 },
  { from: 51, to: 67 },
  { from: 63, to: 81 },
  { from: 71, to: 91 },
];

const SNAKES: SerpentJumpLink[] = [
  { from: 17, to: 7 },
  { from: 34, to: 14 },
  { from: 47, to: 26 },
  { from: 62, to: 19 },
  { from: 64, to: 60 },
  { from: 87, to: 36 },
  { from: 93, to: 73 },
  { from: 98, to: 79 },
];

const LADDER_MAP = new Map<number, number>(LADDERS.map((l) => [l.from, l.to]));
const SNAKE_MAP = new Map<number, number>(SNAKES.map((s) => [s.from, s.to]));

function tileToBoardCoord(tile: number): [number, number] {
  if (tile <= 0) return [0.35, 9.65];
  const clamped = Math.min(100, Math.max(1, tile));
  const zero = clamped - 1;
  const rowFromBottom = Math.floor(zero / 10);
  const row = 9 - rowFromBottom;
  const colInRow = zero % 10;
  const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
  return [col + 0.5, row + 0.5];
}

export class SerpentClimbRoom extends BaseGameRoom {
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'roll' | 'round_end' = 'roll';
  private turnOrder: number[] = [];
  private turnIdx = 0;
  private positions = new Map<number, number>();
  private lastDice = 0;
  private moveSeq = 0;
  private lastMove: SerpentMoveEvent | null = null;
  private lastEvent = 'Roll the dice to climb to 100!';
  private winnerId = 0;

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'serpent-climb',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: TURN_TIMER_SEC,
      roundDurationSec: TURN_TIMER_SEC,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 10,
      snapshotHz: 10,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });
    this.totalRounds = this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    const idx = this.turnOrder.indexOf(player.id);
    if (idx !== -1) {
      const wasCurrent = this.turnOrder[this.turnIdx] === player.id;
      this.turnOrder.splice(idx, 1);
      this.positions.delete(player.id);

      if (this.state === 2 && this.phase !== 'round_end') {
        if (this.turnOrder.length <= 1) {
          this.finishRound(this.turnOrder[0] ?? 0, 'Opponent left — round awarded!');
          return;
        }
        if (idx < this.turnIdx) {
          this.turnIdx = Math.max(0, this.turnIdx - 1);
        } else if (this.turnIdx >= this.turnOrder.length) {
          this.turnIdx = 0;
        }
        if (wasCurrent) {
          this.stateTimer = TURN_TIMER_SEC;
          this.lastEvent = `${player.name} left. Next player's turn.`;
        }
        this.broadcastStateSync();
      }
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupRoundState();
  }

  protected onMatchStart(): void {
    this.stateTimer = TURN_TIMER_SEC;
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'round_end') {
      if (this.round >= this.totalRounds) {
        this.endMatch();
      } else {
        this.round += 1;
        this.setupRoundState();
        this.stateTimer = TURN_TIMER_SEC;
        this.broadcastRoomPlayers();
        this.broadcastStateSync();
      }
      return;
    }

    // 15s turn timer expired -> auto-roll for AFK player
    const activeId = this.getCurrentPlayerId();
    if (!this.players.has(activeId)) {
      this.advanceTurn(false);
      return;
    }
    this.executeRoll(activeId, true);
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, _payload: Uint8Array): void {
    if (this.state !== 2 || this.phase !== 'roll') return;
    if (player.id !== this.getCurrentPlayerId()) return;

    if (subType === SerpentClimbSub.C_ROLL_DICE) {
      this.executeRoll(player.id, false);
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.positions.clear();
    this.turnOrder = [];
  }

  protected buildStatePayload(): Uint8Array {
    const publicPlayers: SerpentPlayerState[] = this.turnOrder.map((pid) => ({
      playerId: pid,
      pos: this.positions.get(pid) ?? 0,
      score: this.players.get(pid)?.score ?? 0,
    }));

    const sync: SerpentClimbSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      currentPlayerId: this.getCurrentPlayerId(),
      lastDice: this.lastDice,
      ladders: LADDERS,
      snakes: SNAKES,
      players: publicPlayers,
      lastMove: this.lastMove,
      lastEvent: this.lastEvent,
      winnerId: this.winnerId,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRoundState(): void {
    this.positions.clear();
    this.phase = 'roll';
    this.lastDice = 0;
    this.lastMove = null;
    this.winnerId = 0;

    this.turnOrder = Array.from(this.players.keys());
    this.turnIdx = 0;
    for (const pid of this.turnOrder) {
      this.positions.set(pid, 0);
    }
    const first = this.players.get(this.getCurrentPlayerId());
    this.lastEvent = `${first?.name ?? 'Player'}'s turn — roll to start!`;
  }

  private getCurrentPlayerId(): number {
    return this.turnOrder[this.turnIdx] ?? 0;
  }

  private executeRoll(playerId: number, isAuto: boolean): void {
    const p = this.players.get(playerId);
    if (!p) return;

    const dice = 1 + Math.floor(Math.random() * 6);
    this.lastDice = dice;

    const fromPos = this.positions.get(playerId) ?? 0;
    const steps: number[] = [];

    // Step forward up to 100, then bounce back if > 100
    const rawTarget = fromPos + dice;
    if (rawTarget <= 100) {
      for (let tile = fromPos + 1; tile <= rawTarget; tile++) {
        steps.push(tile);
      }
    } else {
      for (let tile = fromPos + 1; tile <= 100; tile++) {
        steps.push(tile);
      }
      const excess = rawTarget - 100;
      for (let b = 1; b <= excess; b++) {
        steps.push(100 - b);
      }
    }

    const landedTile = steps[steps.length - 1] ?? fromPos;
    let finalTile = landedTile;
    let jumpType: 'none' | 'ladder' | 'snake' = 'none';
    let jumpFrom = 0;
    let jumpTo = 0;

    const ladderDest = LADDER_MAP.get(landedTile);
    const snakeDest = SNAKE_MAP.get(landedTile);
    if (ladderDest !== undefined) {
      jumpType = 'ladder';
      jumpFrom = landedTile;
      jumpTo = ladderDest;
      finalTile = ladderDest;
    } else if (snakeDest !== undefined) {
      jumpType = 'snake';
      jumpFrom = landedTile;
      jumpTo = snakeDest;
      finalTile = snakeDest;
    }

    this.positions.set(playerId, finalTile);
    this.recomputeScores();

    const pathCoords: [number, number][] = [
      tileToBoardCoord(fromPos),
      ...steps.map((t) => tileToBoardCoord(t)),
    ];
    if (jumpType !== 'none') {
      pathCoords.push(tileToBoardCoord(finalTile));
    }

    const wonRound = finalTile === 100;
    const bonusRoll = dice === 6 && !wonRound;
    const prefix = isAuto ? `${p.name} auto-rolled ${dice}` : `${p.name} rolled ${dice}`;

    let eventText = `${prefix} -> #${finalTile}`;
    if (rawTarget > 100 && jumpType === 'none') {
      eventText = `${prefix} — bounced back to #${finalTile}!`;
    } else if (jumpType === 'ladder') {
      eventText = `${prefix} & climbed ladder ${jumpFrom} -> ${jumpTo}!`;
    } else if (jumpType === 'snake') {
      eventText = `${prefix} & slid down snake ${jumpFrom} -> ${jumpTo}!`;
    } else if (wonRound) {
      eventText = `${prefix} and reached #100! Victory!`;
    }
    if (bonusRoll) {
      eventText += ' Bonus roll!';
    }

    this.moveSeq += 1;
    const moveEvent: SerpentMoveEvent = {
      seq: this.moveSeq,
      playerId,
      dice,
      fromPos,
      toPos: finalTile,
      steps,
      jumpType,
      jumpFrom,
      jumpTo,
      pathCoords,
      bonusRoll,
      eventText,
    };
    this.lastMove = moveEvent;
    this.lastEvent = eventText;

    this.broadcastGamePayload(
      SerpentClimbSub.S_MOVE_EVENT,
      playerId,
      packMsg(moveEvent as unknown as Record<string, never>)
    );

    if (wonRound) {
      this.finishRound(playerId, eventText);
      return;
    }

    this.advanceTurn(bonusRoll);
  }

  private advanceTurn(keepSamePlayer: boolean): void {
    this.stateTimer = TURN_TIMER_SEC;
    if (!keepSamePlayer && this.turnOrder.length > 0) {
      this.turnIdx = (this.turnIdx + 1) % this.turnOrder.length;
    }
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private finishRound(winnerId: number, summary: string): void {
    this.phase = 'round_end';
    this.winnerId = winnerId;
    this.stateTimer = ROUND_END_PAUSE_SEC;

    const winner = this.players.get(winnerId);
    if (winner) {
      winner.score += 500;
    }
    this.lastEvent = summary;
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private recomputeScores(): void {
    for (const [pid, pos] of this.positions.entries()) {
      const p = this.players.get(pid);
      if (p) {
        p.score = pos * 5;
      }
    }
  }
}
