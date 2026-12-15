import { BombChainSub, type BombChainSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { CANDIDATE_SYLLABLE_PROMPTS, ENGLISH_DICTIONARY } from '../data/englishWords.js';

const MAX_LIVES = 3;

export class BombChainRoom extends BaseGameRoom {
  private readonly dictionaryList: string[];
  private readonly verifiedPrompts: string[];

  private lives = new Map<number, number>();
  private turnOrder: number[] = [];
  private activeTurnIdx = 0;
  private activePlayerId = 0;
  private prompt = 'ING';
  private fuseTotal = 11;
  private usedWords = new Set<string>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const baseDuration =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? overrides.roundDurationSec
        : 90;
    super({
      roomCode,
      gameId: 'bomb-chain',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: baseDuration,
      roundDurationSec: baseDuration,
      roundsPerGame: overrides?.roundsPerGame ?? 1,
      difficulty: overrides?.difficulty ?? 'mixed',
      currentGameIndex: overrides?.currentGameIndex,
      totalGames: overrides?.totalGames,
      tickHz: 20,
      snapshotHz: 10,
      onEmpty,
      onMatchComplete: overrides?.onMatchComplete,
      onRosterDirty: overrides?.onRosterDirty,
    });

    this.dictionaryList = Array.from(ENGLISH_DICTIONARY);
    this.verifiedPrompts = CANDIDATE_SYLLABLE_PROMPTS.filter((p) => {
      const lower = p.toLowerCase();
      let matches = 0;
      for (const word of this.dictionaryList) {
        if (word.includes(lower)) {
          matches++;
          if (matches >= 12) return true;
        }
      }
      return false;
    });
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.lives.has(player.id)) {
      this.lives.set(player.id, MAX_LIVES);
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.lives.delete(player.id);
    this.turnOrder = this.turnOrder.filter((id) => id !== player.id);

    if (this.state !== 2 /* PLAYING */) return;
    const alive = this.getAliveIds();
    if (alive.length <= 1) {
      if (alive[0]) {
        const survivor = this.players.get(alive[0]);
        if (survivor) survivor.score += 300;
      }
      this.endMatch();
      return;
    }

    if (player.id === this.activePlayerId) {
      this.passBombToNextAlive();
    }
  }

  protected onMatchPrepare(): void {
    this.usedWords.clear();
    this.turnOrder = Array.from(this.players.keys());
    this.lives.clear();
    for (const id of this.turnOrder) {
      this.lives.set(id, MAX_LIVES);
    }
    this.activeTurnIdx = 0;
    this.activePlayerId = this.turnOrder[0] ?? 0;
  }

  protected onMatchStart(): void {
    this.activeTurnIdx = 0;
    this.activePlayerId = this.turnOrder[0] ?? 0;
    this.startFuseTurn();
  }

  protected onTick(_dt: number): void {
    // BaseGameRoom ticks stateTimer down -> triggers advanceRoundOrEnd() on 0
  }

  protected override advanceRoundOrEnd(): void {
    // Fuse exploded on activePlayerId
    const holder = this.players.get(this.activePlayerId);
    if (holder) {
      const nextLives = Math.max(0, (this.lives.get(holder.id) ?? MAX_LIVES) - 1);
      this.lives.set(holder.id, nextLives);
      this.broadcastGamePayload(
        BombChainSub.S_EVENT,
        holder.id,
        packMsg({ kind: 'boom', playerId: holder.id })
      );
    }

    const alive = this.getAliveIds();
    if (alive.length <= 1) {
      if (alive[0]) {
        const winner = this.players.get(alive[0]);
        if (winner) winner.score += 300;
      }
      this.broadcastRoomPlayers();
      this.endMatch();
      return;
    }

    this.passBombToNextAlive();
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */) return;
    if (player.id !== this.activePlayerId) return;

    if (subType === BombChainSub.C_TYPE_PREVIEW) {
      const msg = unpackMsg<{ text?: string }>(payload);
      const preview = typeof msg?.text === 'string' ? msg.text.slice(0, 32) : '';
      this.broadcastGamePayload(
        BombChainSub.S_TYPE_PREVIEW,
        player.id,
        packMsg({ playerId: player.id, text: preview })
      );
      return;
    }

    if (subType === BombChainSub.C_SUBMIT_WORD) {
      const msg = unpackMsg<{ word?: string }>(payload);
      const clean = typeof msg?.word === 'string' ? msg.word.trim().toLowerCase() : '';
      if (!/^[a-z]{3,22}$/.test(clean)) {
        this.sendInvalid(player, 'Type a valid English word (3+ letters).');
        return;
      }

      if (!clean.includes(this.prompt.toLowerCase())) {
        this.sendInvalid(player, `Must contain "${this.prompt}"!`);
        return;
      }

      if (this.usedWords.has(clean)) {
        this.sendInvalid(player, `"${clean.toUpperCase()}" was already used!`);
        return;
      }

      if (!ENGLISH_DICTIONARY.has(clean)) {
        this.sendInvalid(player, `"${clean.toUpperCase()}" is not in dictionary.`);
        return;
      }

      // Valid defuse!
      this.usedWords.add(clean);
      const bonus = Math.min(80, clean.length * 6);
      player.score += 100 + bonus;

      this.broadcastGamePayload(
        BombChainSub.S_EVENT,
        player.id,
        packMsg({ kind: 'defuse', playerId: player.id, word: clean.toUpperCase() })
      );
      this.broadcastRoomPlayers();
      this.passBombToNextAlive();
    }
  }

  protected onMatchEnd(): void {
    this.activePlayerId = 0;
  }

  protected onReturnToLobby(): void {
    this.lives.clear();
    this.usedWords.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersState = Array.from(this.players.values()).map((p) => {
      const l = this.lives.get(p.id) ?? 0;
      return {
        id: p.id,
        lives: l,
        eliminated: l <= 0,
        score: p.score,
      };
    });

    const sync: BombChainSyncState = {
      activePlayerId: this.activePlayerId,
      prompt: this.prompt,
      fuseTotal: this.fuseTotal,
      usedCount: this.usedWords.size,
      players: playersState,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private getAliveIds(): number[] {
    return this.turnOrder.filter((id) => this.players.has(id) && (this.lives.get(id) ?? 0) > 0);
  }

  private passBombToNextAlive(): void {
    const n = this.turnOrder.length;
    if (n === 0) return;

    for (let step = 1; step <= n; step++) {
      const idx = (this.activeTurnIdx + step) % n;
      const candId = this.turnOrder[idx];
      if (this.players.has(candId) && (this.lives.get(candId) ?? 0) > 0) {
        this.activeTurnIdx = idx;
        this.activePlayerId = candId;
        this.startFuseTurn();
        return;
      }
    }
  }

  private startFuseTurn(): void {
    // Pick prompt weighted by difficulty
    const twoLetter = this.verifiedPrompts.filter((p) => p.length === 2);
    const threeLetter = this.verifiedPrompts.filter((p) => p.length === 3);
    const pool =
      this.difficulty === 'easy' && twoLetter.length > 0
        ? twoLetter
        : this.difficulty === 'hard' && threeLetter.length > 0
        ? threeLetter
        : this.verifiedPrompts;

    this.prompt = pool[Math.floor(Math.random() * pool.length)] ?? 'ING';
    const minFuse = this.difficulty === 'hard' ? 7 : 8;
    const maxFuse = this.difficulty === 'easy' ? 15 : 14;
    this.fuseTotal = Number((minFuse + Math.random() * (maxFuse - minFuse)).toFixed(1));
    this.stateTimer = this.fuseTotal;

    this.broadcastGamePayload(
      BombChainSub.S_TYPE_PREVIEW,
      this.activePlayerId,
      packMsg({ playerId: this.activePlayerId, text: '' })
    );
    this.broadcastStateSync();
  }

  private sendInvalid(player: ConnectedPlayer, reason: string): void {
    this.sendGamePayload(
      player.ws,
      BombChainSub.S_EVENT,
      player.id,
      packMsg({ kind: 'invalid', playerId: player.id, reason })
    );
  }
}
