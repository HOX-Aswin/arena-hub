import { CategoryDashSub, type CategorySyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

const PLAYABLE_LETTERS = 'ABCDEFGHIJKLMNOPRSTUVW'.split(''); // excludes Q, X, Y, Z

const CATEGORY_POOL = [
  'Country',
  'Tech Brand',
  'Animal',
  'Food or Dish',
  'Sport',
  'Movie Title',
  'Science Term',
  'Capital City',
  'Musical Instrument',
  'Profession or Job',
  'Fruit or Vegetable',
  'River or Ocean',
  'Historical Figure',
  'Clothing Item',
  'Book or Author',
  'Video Game',
  'Superpower',
  'Board Game',
  'Car Brand',
  'Candy or Dessert',
  'Tree or Plant',
  'Beverage',
  'Household Appliance',
  'Fictional Character',
  'Famous Landmark',
  'Hobby',
  'School Subject',
  'Insect or Bug',
  'Gemstone or Metal',
  'Music Genre',
  'Mountain or Peak',
  'Programming Language',
];

const RESULTS_PAUSE_SEC = 6;

export class CategoryDashRoom extends BaseGameRoom {
  private readonly roundDurationSec: number;
  private readonly totalRounds: number;

  private round = 1;
  private phase: 'writing' | 'results' = 'writing';
  private letter = 'A';
  private categories: string[] = [];
  private usedLetters = new Set<string>();
  private submissions = new Map<number, string[]>();
  private lockedIds = new Set<number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const duration =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? overrides.roundDurationSec
        : 45;
    super({
      roomCode,
      gameId: 'category-dash',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: duration,
      roundDurationSec: duration,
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
    this.roundDurationSec = duration;
    this.totalRounds = this.roundsPerGame === 1 ? 3 : this.roundsPerGame;
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.submissions.has(player.id)) {
      this.submissions.set(player.id, ['', '', '', '', '']);
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.submissions.delete(player.id);
    this.lockedIds.delete(player.id);
    if (this.state === 2 && this.phase === 'writing' && this.allLockedIn()) {
      this.scoreAndEnterResults();
    }
  }

  protected onMatchPrepare(): void {
    this.usedLetters.clear();
    this.round = 1;
    this.phase = 'writing';
    this.submissions.clear();
    this.lockedIds.clear();
    for (const id of this.players.keys()) {
      this.submissions.set(id, ['', '', '', '', '']);
    }
  }

  protected onMatchStart(): void {
    this.startRound(1);
  }

  protected onTick(_dt: number): void {
    // BaseGameRoom stateTimer drives round deadline
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'writing') {
      this.scoreAndEnterResults();
      return;
    }

    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.startRound(this.round + 1);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'writing') return;
    if (subType !== CategoryDashSub.C_UPDATE_DRAFTS) return;

    const msg = unpackMsg<{ answers?: string[]; lockIn?: boolean }>(payload);
    const cleanAnswers = Array.from({ length: 5 }, (_, idx) => {
      const raw = Array.isArray(msg?.answers) ? msg.answers[idx] : '';
      return typeof raw === 'string' ? raw.trim().slice(0, 36) : '';
    });

    this.submissions.set(player.id, cleanAnswers);

    if (msg?.lockIn) {
      this.lockedIds.add(player.id);
      this.broadcastStateSync();
      if (this.allLockedIn()) {
        this.scoreAndEnterResults();
      }
    }
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.submissions.clear();
    this.lockedIds.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const sync: CategorySyncState = {
      round: this.round,
      totalRounds: this.totalRounds,
      phase: this.phase,
      letter: this.letter,
      categories: this.categories,
      lockedIds: Array.from(this.lockedIds),
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'writing';
    this.stateTimer = this.roundDurationSec;
    this.lockedIds.clear();
    for (const id of this.players.keys()) {
      this.submissions.set(id, ['', '', '', '', '']);
    }

    let letterPool = PLAYABLE_LETTERS.filter((l) => !this.usedLetters.has(l));
    if (letterPool.length === 0) {
      this.usedLetters.clear();
      letterPool = PLAYABLE_LETTERS;
    }
    this.letter = letterPool[Math.floor(Math.random() * letterPool.length)] ?? 'S';
    this.usedLetters.add(this.letter);

    const catPool = [...CATEGORY_POOL];
    for (let i = catPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [catPool[i], catPool[j]] = [catPool[j], catPool[i]];
    }
    this.categories = catPool.slice(0, 5);

    this.broadcastGamePayload(
      CategoryDashSub.S_ROUND_PROMPT,
      0,
      packMsg({
        round: this.round,
        totalRounds: this.totalRounds,
        letter: this.letter,
        categories: this.categories,
      })
    );
    this.broadcastStateSync();
  }

  private scoreAndEnterResults(): void {
    if (this.phase === 'results') return;
    this.phase = 'results';
    this.stateTimer = RESULTS_PAUSE_SEC;

    const target = this.letter.toLowerCase();
    // Normalize & count duplicates per category slot
    const slotCounts: Array<Map<string, number>> = Array.from({ length: 5 }, () => new Map());
    const playerNormalized = new Map<number, Array<{ display: string; norm: string; valid: boolean }>>();

    for (const p of this.players.values()) {
      const answers = this.submissions.get(p.id) ?? ['', '', '', '', ''];
      const parsed = answers.map((raw, idx) => {
        const display = raw.trim();
        const norm = display.toLowerCase().replace(/[^a-z0-9]/g, '');
        const valid = norm.length >= 2 && norm.startsWith(target);
        if (valid) {
          slotCounts[idx].set(norm, (slotCounts[idx].get(norm) ?? 0) + 1);
        }
        return { display, norm, valid };
      });
      playerNormalized.set(p.id, parsed);
    }

    const rows = Array.from(this.players.values()).map((p) => {
      const parsed = playerNormalized.get(p.id) ?? [];
      let roundTotal = 0;
      const entries = parsed.map((item, idx) => {
        if (!item.valid) {
          return { word: item.display, valid: false, unique: false, points: 0 };
        }
        const count = slotCounts[idx].get(item.norm) ?? 1;
        const unique = count === 1;
        const points = unique ? 100 : 50;
        roundTotal += points;
        return { word: item.display, valid: true, unique, points };
      });
      p.score += roundTotal;
      return {
        playerId: p.id,
        name: p.name,
        entries,
        roundTotal,
      };
    });

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      CategoryDashSub.S_ROUND_RESULTS,
      0,
      packMsg({
        round: this.round,
        letter: this.letter,
        categories: this.categories,
        rows,
      })
    );
    this.broadcastStateSync();
  }

  private allLockedIn(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      if (!this.lockedIds.has(id)) return false;
    }
    return true;
  }
}
