import {
  LudoArenaSub,
  type LudoPlayerState,
  type LudoSyncPayload,
} from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const TURN_TIMER_SEC = 15;
const ROUND_END_PAUSE_SEC = 3.5;

// Seat clockwise start offsets on the 52-tile main track: Red(0), Green(13), Yellow(26), Blue(39)
const SEAT_START_OFFSETS = [0, 13, 26, 39] as const;
// Safe squares: 4 start squares + 4 star squares (8 steps after each start)
const SAFE_TRACK_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const MAX_PROGRESS = 56; // 0..50 main track (51 tiles), 51..55 home stretch, 56 finished home goal

interface InternalLudoSeat {
  playerId: number;
  seat: number;
  tokens: number[];
  captureBonus: number;
}

export class LudoArenaRoom extends BaseGameRoom {
  private readonly tokensPerPlayer: number;
  private readonly mode: 'quick' | 'classic';
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'roll' | 'move' | 'round_end' = 'roll';
  private turnOrder: number[] = [];
  private turnIdx = 0;
  private dice = 0;
  private consecutiveSixes = 0;
  private movableTokens: number[] = [];
  private seats = new Map<number, InternalLudoSeat>();
  private lastEvent = 'Roll the dice to begin!';
  private winnerId = 0;

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'ludo-arena',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 4,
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

    const isQuick =
      this.difficulty === 'easy' || (this.difficulty === 'mixed' && this.roundsPerGame > 1);
    this.mode = isQuick ? 'quick' : 'classic';
    this.tokensPerPlayer = isQuick ? 2 : 4;
    this.totalRounds = this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    const idx = this.turnOrder.indexOf(player.id);
    if (idx !== -1) {
      const wasCurrentTurn = this.turnOrder[this.turnIdx] === player.id;
      this.turnOrder.splice(idx, 1);
      this.seats.delete(player.id);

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
        if (wasCurrentTurn) {
          this.phase = 'roll';
          this.dice = 0;
          this.consecutiveSixes = 0;
          this.movableTokens = [];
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

    // 15s Turn Timer expired -> AFK fallback: auto-roll / auto-move so match never stalls
    const activeId = this.getCurrentPlayerId();
    const activePlayer = this.players.get(activeId);
    if (!activePlayer) {
      this.advanceTurn(false);
      return;
    }

    if (this.phase === 'roll') {
      this.executeRoll(activeId, true);
    } else if (this.phase === 'move') {
      const chosen = this.pickBestAutoToken(activeId);
      if (chosen !== null) {
        this.executeMove(activeId, chosen, true);
      } else {
        this.advanceTurn(false);
      }
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase === 'round_end') return;
    if (player.id !== this.getCurrentPlayerId()) return;

    if (subType === LudoArenaSub.C_ROLL_DICE && this.phase === 'roll') {
      this.executeRoll(player.id, false);
      return;
    }

    if (subType === LudoArenaSub.C_MOVE_TOKEN && this.phase === 'move') {
      const msg = unpackMsg<{ tokenIdx?: number }>(payload);
      const tokenIdx = Number(msg?.tokenIdx);
      if (!Number.isInteger(tokenIdx) || !this.movableTokens.includes(tokenIdx)) return;
      this.executeMove(player.id, tokenIdx, false);
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.seats.clear();
    this.turnOrder = [];
  }

  protected buildStatePayload(): Uint8Array {
    const publicPlayers: LudoPlayerState[] = this.turnOrder.map((pid) => {
      const seat = this.seats.get(pid);
      const p = this.players.get(pid);
      const tokens = seat ? [...seat.tokens] : [];
      return {
        playerId: pid,
        seat: seat?.seat ?? 0,
        tokens,
        finishedCount: tokens.filter((t) => t === MAX_PROGRESS).length,
        score: p?.score ?? 0,
      };
    });

    const sync: LudoSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      mode: this.mode,
      tokensPerPlayer: this.tokensPerPlayer,
      phase: this.phase,
      currentPlayerId: this.getCurrentPlayerId(),
      dice: this.dice,
      consecutiveSixes: this.consecutiveSixes,
      movableTokens: [...this.movableTokens],
      players: publicPlayers,
      lastEvent: this.lastEvent,
      winnerId: this.winnerId,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRoundState(): void {
    this.seats.clear();
    this.phase = 'roll';
    this.dice = 0;
    this.consecutiveSixes = 0;
    this.movableTokens = [];
    this.winnerId = 0;

    // Seat up to 4 players; for 2 players use opposite corners (0 Red & 2 Yellow)
    const activeIds = Array.from(this.players.keys()).slice(0, 4);
    this.turnOrder = activeIds;
    this.turnIdx = 0;

    const assignedSeats =
      activeIds.length === 2 ? [0, 2] : activeIds.length === 3 ? [0, 1, 2] : [0, 1, 2, 3];

    for (let i = 0; i < activeIds.length; i++) {
      const pid = activeIds[i];
      this.seats.set(pid, {
        playerId: pid,
        seat: assignedSeats[i] ?? i,
        tokens: new Array(this.tokensPerPlayer).fill(-1),
        captureBonus: 0,
      });
    }

    const first = this.players.get(this.getCurrentPlayerId());
    this.lastEvent = `${first?.name ?? 'Player'}'s turn — roll the dice!`;
  }

  private getCurrentPlayerId(): number {
    return this.turnOrder[this.turnIdx] ?? 0;
  }

  private executeRoll(playerId: number, isAuto: boolean): void {
    const seat = this.seats.get(playerId);
    const p = this.players.get(playerId);
    if (!seat || !p) return;

    const roll = 1 + Math.floor(Math.random() * 6);
    this.dice = roll;

    if (roll === 6) {
      this.consecutiveSixes += 1;
      if (this.consecutiveSixes >= 3) {
        this.lastEvent = `${p.name} rolled 3 sixes! Turn forfeited.`;
        this.movableTokens = [];
        this.advanceTurn(false);
        return;
      }
    } else {
      this.consecutiveSixes = 0;
    }

    const movable = this.computeMovableTokens(seat.tokens, roll);
    this.movableTokens = movable;

    if (movable.length === 0) {
      this.lastEvent = `${p.name} ${isAuto ? 'auto-' : ''}rolled ${roll} — no legal moves.`;
      this.advanceTurn(false);
      return;
    }

    if (isAuto) {
      // AFK player: auto-roll and immediately auto-move a legal token so turn doesn't double-stall
      const autoToken = this.pickBestAutoToken(playerId);
      if (autoToken !== null) {
        this.executeMove(playerId, autoToken, true);
        return;
      }
    }

    this.phase = 'move';
    this.stateTimer = TURN_TIMER_SEC;
    this.lastEvent = `${p.name} rolled ${roll}! Choose a highlighted token.`;
    this.broadcastStateSync();
  }

  private executeMove(playerId: number, tokenIdx: number, isAuto: boolean): void {
    const seat = this.seats.get(playerId);
    const p = this.players.get(playerId);
    if (!seat || !p) return;

    const fromProgress = seat.tokens[tokenIdx];
    const toProgress = fromProgress === -1 ? 0 : fromProgress + this.dice;
    seat.tokens[tokenIdx] = toProgress;

    const capturedIds: number[] = [];
    if (toProgress >= 0 && toProgress <= 50) {
      const globalTile = (SEAT_START_OFFSETS[seat.seat] + toProgress) % 52;
      if (!SAFE_TRACK_SQUARES.has(globalTile)) {
        for (const [otherId, otherSeat] of this.seats.entries()) {
          if (otherId === playerId) continue;
          const otherOffset = SEAT_START_OFFSETS[otherSeat.seat];
          for (let j = 0; j < otherSeat.tokens.length; j++) {
            const oProg = otherSeat.tokens[j];
            if (oProg >= 0 && oProg <= 50 && (otherOffset + oProg) % 52 === globalTile) {
              otherSeat.tokens[j] = -1;
              capturedIds.push(otherId);
            }
          }
        }
      }
    }

    if (capturedIds.length > 0) {
      seat.captureBonus += capturedIds.length * 100;
    }

    const reachedHome = toProgress === MAX_PROGRESS;
    const allFinished = seat.tokens.every((t) => t === MAX_PROGRESS);

    this.recomputeScores();

    let eventText = `${p.name} ${isAuto ? 'auto-' : ''}moved token`;
    if (fromProgress === -1) {
      eventText = `${p.name} deployed a token onto the board!`;
    } else if (capturedIds.length > 0) {
      const firstVictim = this.players.get(capturedIds[0]);
      eventText = `${p.name} captured ${firstVictim?.name ?? 'rival'}! Bonus roll!`;
    } else if (reachedHome) {
      eventText = `${p.name} reached Home! Bonus roll!`;
    } else if (this.dice === 6) {
      eventText = `${p.name} rolled 6 & moved — bonus roll!`;
    } else {
      eventText = `${p.name} moved +${this.dice}.`;
    }

    this.broadcastGamePayload(
      LudoArenaSub.S_MOVE_EVENT,
      playerId,
      packMsg({
        playerId,
        seat: seat.seat,
        tokenIdx,
        dice: this.dice,
        fromProgress,
        toProgress,
        capturedIds,
        eventText,
      })
    );

    if (allFinished) {
      this.finishRound(playerId, `${p.name} brought all tokens home!`);
      return;
    }

    const bonusTurn = this.dice === 6 || capturedIds.length > 0 || reachedHome;
    this.lastEvent = eventText;
    this.advanceTurn(bonusTurn);
  }

  private advanceTurn(keepSamePlayer: boolean): void {
    this.phase = 'roll';
    this.movableTokens = [];
    this.stateTimer = TURN_TIMER_SEC;

    if (!keepSamePlayer && this.turnOrder.length > 0) {
      this.consecutiveSixes = 0;
      this.turnIdx = (this.turnIdx + 1) % this.turnOrder.length;
      const next = this.players.get(this.getCurrentPlayerId());
      if (next) {
        this.lastEvent = `${this.lastEvent} Next: ${next.name}`;
      }
    }

    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private finishRound(winnerId: number, summary: string): void {
    this.phase = 'round_end';
    this.winnerId = winnerId;
    this.movableTokens = [];
    this.stateTimer = ROUND_END_PAUSE_SEC;

    const winner = this.players.get(winnerId);
    if (winner) {
      winner.score += 300;
    }

    this.lastEvent = summary;
    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private computeMovableTokens(tokens: number[], roll: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const prog = tokens[i];
      if (prog === -1) {
        if (roll === 6) out.push(i);
      } else if (prog < MAX_PROGRESS && prog + roll <= MAX_PROGRESS) {
        out.push(i);
      }
    }
    return out;
  }

  private pickBestAutoToken(playerId: number): number | null {
    const seat = this.seats.get(playerId);
    if (!seat || this.movableTokens.length === 0) return null;
    // Prefer finishing a token, else deploying from yard, else advancing furthest token
    let best = this.movableTokens[0];
    let bestScore = -999;
    for (const idx of this.movableTokens) {
      const prog = seat.tokens[idx];
      let score = prog;
      if (prog === -1) score = 200;
      else if (prog + this.dice === MAX_PROGRESS) score = 500;
      if (score > bestScore) {
        bestScore = score;
        best = idx;
      }
    }
    return best;
  }

  private recomputeScores(): void {
    for (const [pid, seat] of this.seats.entries()) {
      const p = this.players.get(pid);
      if (!p) continue;
      let pts = seat.captureBonus;
      for (const prog of seat.tokens) {
        if (prog === MAX_PROGRESS) {
          pts += 150;
        } else if (prog >= 0) {
          pts += prog * 2;
        }
      }
      p.score = pts;
    }
  }
}
