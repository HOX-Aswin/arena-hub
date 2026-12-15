import { SplitOrStealSub, type SplitOrStealSyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

type ActionChoice = 'split' | 'steal' | 'shield';
const REVEAL_PAUSE_SEC = 4.0;

export class SplitOrStealRoom extends BaseGameRoom {
  private readonly roundSec: number;
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'choose' | 'reveal' = 'choose';
  private pot = 600;
  private choices = new Map<number, ActionChoice>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const qSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(8, Math.round(12 * (overrides.roundDurationSec / 45)))
        : 12;
    super({
      roomCode,
      gameId: 'split-or-steal',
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
    this.totalRounds = this.roundsPerGame === 1 ? 5 : Math.min(10, this.roundsPerGame * 3);
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.choices.delete(player.id);
    if (this.state === 2 && this.phase === 'choose' && this.allLocked()) {
      this.resolveRound();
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
    if (this.phase === 'choose') {
      this.resolveRound();
      return;
    }
    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.startRound(this.round + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase !== 'choose') return;
    if (subType !== SplitOrStealSub.C_PICK_ACTION) return;
    const msg = unpackMsg<{ round?: number; action?: string }>(payload);
    if (Number(msg?.round) !== this.round) return;
    const act = msg?.action;
    if (act !== 'split' && act !== 'steal' && act !== 'shield') return;

    this.choices.set(player.id, act);
    this.broadcastStateSync();
    if (this.allLocked()) {
      this.resolveRound();
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.choices.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const sync: SplitOrStealSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      pot: this.pot,
      lockedIds: Array.from(this.choices.keys()),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'choose';
    this.choices.clear();
    const basePot = 400 + Math.floor(Math.random() * 5) * 150 + this.players.size * 50;
    this.pot = roundNum === this.totalRounds ? Math.round(basePot * 1.5) : basePot;
    this.stateTimer = this.roundSec;
    this.broadcastStateSync();
  }

  private resolveRound(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_PAUSE_SEC;

    const finalChoices: Record<string, string> = {};
    const payouts: Record<string, number> = {};

    const shields: ConnectedPlayer[] = [];
    const splits: ConnectedPlayer[] = [];
    const steals: ConnectedPlayer[] = [];

    for (const p of this.players.values()) {
      const ch = this.choices.get(p.id) ?? 'split';
      finalChoices[String(p.id)] = ch;
      if (ch === 'shield') shields.push(p);
      else if (ch === 'steal') steals.push(p);
      else splits.push(p);
    }

    const shieldCutEach = Math.round(this.pot * 0.3);
    let totalShieldCut = 0;
    for (const p of shields) {
      payouts[String(p.id)] = shieldCutEach;
      p.score += shieldCutEach;
      totalShieldCut += shieldCutEach;
    }

    const remainingPot = Math.max(0, this.pot - totalShieldCut);
    let summary = '';

    if (steals.length === 0) {
      const share = splits.length > 0 ? Math.round(remainingPot / splits.length) : 0;
      for (const p of splits) {
        payouts[String(p.id)] = share;
        p.score += share;
      }
      summary = splits.length > 0 ? `Clean Split! ${share} pts each` : 'Everyone shielded!';
    } else if (steals.length === 1) {
      const thief = steals[0];
      payouts[String(thief.id)] = remainingPot;
      thief.score += remainingPot;
      for (const p of splits) payouts[String(p.id)] = 0;
      summary = `${thief.name} STOLE ${remainingPot} pts!`;
    } else {
      for (const p of steals) payouts[String(p.id)] = 0;
      for (const p of splits) payouts[String(p.id)] = 0;
      summary = `${steals.length} Stealers clashed — 0 pts for thieves & splitters!`;
    }

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      SplitOrStealSub.S_ROUND_RESULT,
      0,
      packMsg({
        round: this.round,
        pot: this.pot,
        choices: finalChoices,
        payouts,
        summary,
      })
    );
    this.broadcastStateSync();
  }

  private allLocked(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      if (!this.choices.has(id)) return false;
    }
    return true;
  }
}
