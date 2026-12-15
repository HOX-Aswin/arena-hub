import { FlagSprintSub, type FlagSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { COUNTRIES, type CountryEntry } from '../data/countries.js';

interface FlagRoundItem {
  country: CountryEntry;
  promptType: 'flag-to-country' | 'country-to-capital';
  options: string[];
  correctIndex: number;
}

const REVEAL_PAUSE_SEC = 2.0;

export class FlagSprintRoom extends BaseGameRoom {
  private readonly totalRounds: number;
  private readonly questionDurationSec: number;

  private rounds: FlagRoundItem[] = [];
  private roundIndex = 0;
  private phase: 'question' | 'reveal' = 'question';
  private answers = new Map<number, { choiceIndex: number; timeLeft: number }>();
  private combos = new Map<number, number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    const qSec =
      overrides?.roundDurationSec && overrides.roundDurationSec > 0
        ? Math.max(7, Math.round(12 * (overrides.roundDurationSec / 45)))
        : 12;
    super({
      roomCode,
      gameId: 'flag-sprint',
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
    this.questionDurationSec = qSec;
    this.totalRounds = this.roundsPerGame === 1 ? 12 : Math.min(30, this.roundsPerGame * 6);
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.combos.has(player.id)) {
      this.combos.set(player.id, 0);
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.answers.delete(player.id);
    this.combos.delete(player.id);
    if (this.state === 2 && this.phase === 'question' && this.allAnswered()) {
      this.enterRevealPhase();
    }
  }

  protected onMatchPrepare(): void {
    this.roundIndex = 0;
    this.phase = 'question';
    this.answers.clear();
    this.combos.clear();
    for (const id of this.players.keys()) {
      this.combos.set(id, 0);
    }
    this.rounds = this.buildRoundSequence();
  }

  protected onMatchStart(): void {
    this.startRound(0);
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom stateTimer
  }

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'question') {
      this.enterRevealPhase();
      return;
    }

    const next = this.roundIndex + 1;
    if (next >= this.rounds.length) {
      this.endMatch();
    } else {
      this.startRound(next);
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */ || this.phase !== 'question') return;
    if (subType !== FlagSprintSub.C_SUBMIT_CHOICE) return;
    if (this.answers.has(player.id)) return;

    const msg = unpackMsg<{ roundIndex?: number; choiceIndex?: number }>(payload);
    if (Number(msg?.roundIndex) !== this.roundIndex) return;
    const choiceIndex = Number(msg?.choiceIndex);
    if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3) return;

    this.answers.set(player.id, { choiceIndex, timeLeft: Math.max(0, this.stateTimer) });
    this.sendGamePayload(
      player.ws,
      FlagSprintSub.S_ANSWER_ACK,
      player.id,
      packMsg({ roundIndex: this.roundIndex, choiceIndex })
    );
    this.broadcastStateSync();

    if (this.allAnswered()) {
      this.enterRevealPhase();
    }
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.answers.clear();
    this.combos.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const comboRecord: Record<string, number> = {};
    for (const [id, c] of this.combos.entries()) {
      comboRecord[String(id)] = c;
    }
    const sync: FlagSyncState = {
      roundIndex: this.roundIndex,
      totalRounds: this.rounds.length || this.totalRounds,
      phase: this.phase,
      answeredIds: Array.from(this.answers.keys()),
      combos: comboRecord,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private startRound(idx: number): void {
    this.roundIndex = idx;
    this.phase = 'question';
    this.answers.clear();
    this.stateTimer = this.questionDurationSec;

    const item = this.rounds[idx];
    if (!item) {
      this.endMatch();
      return;
    }

    this.broadcastGamePayload(
      FlagSprintSub.S_PROMPT,
      0,
      packMsg({
        roundIndex: idx,
        totalRounds: this.rounds.length,
        isoCode: item.country.isoCode,
        countryName: item.country.name,
        promptType: item.promptType,
        options: item.options,
      })
    );
    this.broadcastStateSync();
  }

  private enterRevealPhase(): void {
    if (this.phase === 'reveal') return;
    this.phase = 'reveal';
    this.stateTimer = REVEAL_PAUSE_SEC;

    const item = this.rounds[this.roundIndex];
    for (const p of this.players.values()) {
      const sub = this.answers.get(p.id);
      if (sub && item && sub.choiceIndex === item.correctIndex) {
        const nextCombo = (this.combos.get(p.id) ?? 0) + 1;
        this.combos.set(p.id, nextCombo);
        const ratio = Math.max(0, Math.min(1, sub.timeLeft / Math.max(1, this.questionDurationSec)));
        const speedPts = Math.round(250 + 350 * ratio);
        const comboBonus = Math.min(250, (nextCombo - 1) * 50);
        p.score += speedPts + comboBonus;
      } else {
        this.combos.set(p.id, 0);
      }
    }

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      FlagSprintSub.S_REVEAL,
      0,
      packMsg({
        roundIndex: this.roundIndex,
        correctIndex: item?.correctIndex ?? 0,
        fact: item ? `${item.country.name} — Capital: ${item.country.capital}` : '',
      })
    );
    this.broadcastStateSync();
  }

  private allAnswered(): boolean {
    if (this.players.size === 0) return false;
    for (const id of this.players.keys()) {
      if (!this.answers.has(id)) return false;
    }
    return true;
  }

  private buildRoundSequence(): FlagRoundItem[] {
    const pool = [...COUNTRIES];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const chosen = pool.slice(0, this.totalRounds);
    return chosen.map((country, idx) => {
      const promptType: 'flag-to-country' | 'country-to-capital' =
        idx % 2 === 0 ? 'flag-to-country' : 'country-to-capital';

      // Prefer same-region distractors for realistic geography challenge
      let sameRegion = COUNTRIES.filter(
        (c) => c.isoCode !== country.isoCode && c.region === country.region
      );
      if (sameRegion.length < 3) {
        sameRegion = COUNTRIES.filter((c) => c.isoCode !== country.isoCode);
      }
      for (let i = sameRegion.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [sameRegion[i], sameRegion[j]] = [sameRegion[j], sameRegion[i]];
      }
      const distractors = sameRegion.slice(0, 3);

      const getLabel = (c: CountryEntry) =>
        promptType === 'flag-to-country' ? c.name : c.capital;

      const labels = [getLabel(country), ...distractors.map(getLabel)];
      // Shuffle labels while tracking correctIndex
      const tagged = labels.map((label, i) => ({ label, isCorrect: i === 0 }));
      for (let i = tagged.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
      }

      return {
        country,
        promptType,
        options: tagged.map((t) => t.label),
        correctIndex: tagged.findIndex((t) => t.isCorrect),
      };
    });
  }
}
