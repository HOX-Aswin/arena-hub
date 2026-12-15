import { SpyAmongPixelsSub, type SpySyncPayload } from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { SPY_WORDS, type SpyWordPair } from '../data/spyWords.js';

const REVEAL_DURATION_SEC = 4.5;

export class SpyAmongPixelsRoom extends BaseGameRoom {
  private readonly clueSec: number;
  private readonly voteSec: number;
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'clue' | 'vote' | 'reveal' = 'clue';
  private pair: SpyWordPair = SPY_WORDS[0];
  private chameleonId = 0;
  private clues = new Map<number, string>();
  private votes = new Map<number, number>();
  private usedWords = new Set<string>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const scale =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? overrides.roundDurationSec / 45
        : 1;
    const clueSec = Math.max(10, Math.round(20 * scale));
    const voteSec = Math.max(8, Math.round(15 * scale));
    super({
      roomCode,
      gameId: 'spy-among-pixels',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: clueSec,
      roundDurationSec: clueSec,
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
    this.clueSec = clueSec;
    this.voteSec = voteSec;
    this.totalRounds = this.roundsPerGame === 1 ? 3 : this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(_player: ConnectedPlayer): void {}

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.clues.delete(player.id);
    this.votes.delete(player.id);
    if (this.state !== 2) return;
    if (player.id === this.chameleonId && this.phase !== 'reveal') {
      this.enterRevealPhase();
      return;
    }
    if (this.phase === 'clue' && this.allCluesIn()) this.enterVotePhase();
    else if (this.phase === 'vote' && this.allVotesIn()) this.enterRevealPhase();
  }

  protected onMatchPrepare(): void {
    this.usedWords.clear();
    this.round = 1;
  }

  protected onMatchStart(): void {
    this.startRound(1);
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'clue') {
      this.enterVotePhase();
      return;
    }
    if (this.phase === 'vote') {
      this.enterRevealPhase();
      return;
    }
    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.startRound(this.round + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2) return;

    if (subType === SpyAmongPixelsSub.C_SUBMIT_CLUE && this.phase === 'clue') {
      if (this.clues.has(player.id)) return;
      const msg = unpackMsg<{ round?: number; clue?: string }>(payload);
      if (Number(msg?.round) !== this.round) return;
      const firstWord = typeof msg?.clue === 'string' ? msg.clue.trim().split(/\s+/)[0] ?? '' : '';
      const clean = firstWord.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 20);
      if (!clean) return;
      if (player.id !== this.chameleonId && clean.toLowerCase() === this.pair.word.toLowerCase()) {
        return; // Prevent crew from typing the exact secret word
      }
      this.clues.set(player.id, clean);
      this.broadcastStateSync();
      if (this.allCluesIn()) this.enterVotePhase();
      return;
    }

    if (subType === SpyAmongPixelsSub.C_SUBMIT_VOTE && this.phase === 'vote') {
      const msg = unpackMsg<{ round?: number; targetId?: number }>(payload);
      if (Number(msg?.round) !== this.round) return;
      const targetId = Number(msg?.targetId);
      if (!this.players.has(targetId)) return;
      if (this.players.size >= 3 && targetId === player.id) return;
      this.votes.set(player.id, targetId);
      this.broadcastStateSync();
      if (this.allVotesIn()) this.enterRevealPhase();
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.clues.clear();
    this.votes.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const publicClues: Record<string, string> = {};
    for (const [id, c] of this.clues.entries()) {
      // Reveal all clue words once in vote/reveal; during clue show locked placeholder
      publicClues[String(id)] = this.phase === 'clue' ? '✓' : c;
    }
    const sync: SpySyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      category: this.pair.category,
      clues: publicClues,
      votedIds: Array.from(this.votes.keys()),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'clue';
    this.clues.clear();
    this.votes.clear();
    this.stateTimer = this.clueSec;

    let pool = SPY_WORDS.filter((w) => !this.usedWords.has(w.word));
    if (pool.length === 0) {
      this.usedWords.clear();
      pool = SPY_WORDS;
    }
    this.pair = pool[Math.floor(Math.random() * pool.length)];
    this.usedWords.add(this.pair.word);

    const ids = Array.from(this.players.keys());
    this.chameleonId = ids[Math.floor(Math.random() * ids.length)] ?? 0;

    for (const p of this.players.values()) {
      const isCham = p.id === this.chameleonId;
      this.sendGamePayload(
        p.ws,
        SpyAmongPixelsSub.S_SECRET_ROLE,
        p.id,
        packMsg({
          round: this.round,
          category: this.pair.category,
          secretWord: isCham ? null : this.pair.word,
          isChameleon: isCham,
        })
      );
    }

    this.broadcastStateSync();
  }

  private enterVotePhase(): void {
    if (this.phase !== 'clue') return;
    this.phase = 'vote';
    this.stateTimer = this.voteSec;
    this.broadcastStateSync();
  }

  private enterRevealPhase(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_DURATION_SEC;

    const counts = new Map<number, number>();
    for (const target of this.votes.values()) {
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }

    let topVotes = 0;
    let topIds: number[] = [];
    for (const [id, c] of counts.entries()) {
      if (c > topVotes) {
        topVotes = c;
        topIds = [id];
      } else if (c === topVotes) {
        topIds.push(id);
      }
    }

    const caught = topIds.length === 1 && topIds[0] === this.chameleonId;
    const cham = this.players.get(this.chameleonId);

    if (caught) {
      for (const p of this.players.values()) {
        if (p.id === this.chameleonId) continue;
        p.score += 100;
        if (this.votes.get(p.id) === this.chameleonId) {
          p.score += 150;
        }
      }
    } else if (cham) {
      cham.score += 350;
    }

    const voteCountsObj: Record<string, number> = {};
    for (const [id, c] of counts.entries()) voteCountsObj[String(id)] = c;

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      SpyAmongPixelsSub.S_ROUND_REVEAL,
      0,
      packMsg({
        round: this.round,
        chameleonId: this.chameleonId,
        secretWord: this.pair.word,
        caught,
        voteCounts: voteCountsObj,
        summary: caught
          ? `Caught! ${cham?.name ?? 'Chameleon'} was exposed!`
          : `${cham?.name ?? 'Chameleon'} escaped undetected!`,
      })
    );
    this.broadcastStateSync();
  }

  private allCluesIn(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.clues.has(id));
  }

  private allVotesIn(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.votes.has(id));
  }
}
