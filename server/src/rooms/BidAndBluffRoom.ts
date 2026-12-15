import { BidAndBluffSub, type BidSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const REVEAL_PAUSE_SEC = 4.0;

export class BidAndBluffRoom extends BaseGameRoom {
  private readonly roundSec: number;
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'bid' | 'reveal' = 'bid';
  private pot = 500;
  private bids = new Map<number, number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const qSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(7, Math.round(10 * (overrides.roundDurationSec / 45)))
        : 10;
    super({
      roomCode,
      gameId: 'bid-and-bluff',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: qSec,
      roundDurationSec: qSec,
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
    this.roundSec = qSec;
    this.totalRounds = this.roundsPerGame === 1 ? 6 : Math.min(12, this.roundsPerGame * 3);
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.bids.delete(player.id);
    if (this.state === 2 && this.phase === 'bid' && this.allLocked()) {
      this.resolveBids();
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.startRound(1);
  }

  protected onMatchStart(): void {
    this.startRound(1);
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'bid') {
      this.resolveBids();
      return;
    }
    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.startRound(this.round + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase !== 'bid') return;
    if (subType !== BidAndBluffSub.C_SUBMIT_BID) return;

    const msg = unpackMsg<{ round?: number; bid?: number }>(payload);
    if (Number(msg?.round) !== this.round) return;
    const bid = Number(msg?.bid);
    if (!Number.isInteger(bid) || bid < 1 || bid > 15) return;

    this.bids.set(player.id, bid);
    this.broadcastStateSync();
    if (this.allLocked()) {
      this.resolveBids();
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.bids.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const sync: BidSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      pot: this.pot,
      lockedIds: Array.from(this.bids.keys()),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'bid';
    this.bids.clear();
    this.pot = 400 + roundNum * 100;
    this.stateTimer = this.roundSec;
    this.broadcastStateSync();
  }

  private resolveBids(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_PAUSE_SEC;

    const counts = new Map<number, number[]>();
    const bidRecord: Record<string, number> = {};

    for (const p of this.players.values()) {
      const b = this.bids.get(p.id);
      if (b !== undefined) {
        bidRecord[String(p.id)] = b;
        const arr = counts.get(b) ?? [];
        arr.push(p.id);
        counts.set(b, arr);
      }
    }

    let winningBid: number | null = null;
    let winnerId: number | null = null;

    for (let num = 1; num <= 15; num++) {
      const list = counts.get(num);
      if (list && list.length === 1) {
        winningBid = num;
        winnerId = list[0];
        break;
      }
    }

    if (winningBid !== null && winnerId !== null) {
      const winner = this.players.get(winnerId);
      if (winner) {
        winner.score += Math.max(this.pot, winningBid * 100);
      }
      this.broadcastRoomPlayers();
    }

    this.broadcastGamePayload(
      BidAndBluffSub.S_ROUND_RESULT,
      0,
      packMsg({
        round: this.round,
        pot: winningBid !== null ? Math.max(this.pot, winningBid * 100) : this.pot,
        winningBid,
        winnerId,
        bids: bidRecord,
      })
    );
    this.broadcastStateSync();
  }

  private allLocked(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.bids.has(id));
  }
}
