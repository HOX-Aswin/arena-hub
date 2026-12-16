import {
  ChronicleQuestSub,
  type ChronicleChoiceOption,
  type ChronicleQuestSyncPayload,
} from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import {
  CHRONICLE_ARCS,
  CHRONICLE_ROLES,
  type StoryArcDef,
  type StoryRoleCard,
} from '../data/storyData.js';

const CHAPTER_VOTE_SEC = 20;
const OUTCOME_PAUSE_SEC = 4.5;

export class ChronicleQuestRoom extends BaseGameRoom {
  private readonly totalRounds: number;

  private round = 1;
  private arc: StoryArcDef = CHRONICLE_ARCS[0];
  private chapter = 1;
  private phase: 'vote' | 'outcome' = 'vote';
  private survivalPct = 100;
  private teamDiscovery = 0;
  private playerRoles = new Map<number, StoryRoleCard>();
  private votes = new Map<number, number>();
  private chosenIdx: number | null = null;
  private outcomeText = '';
  private synergyTriggered = '';

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'chronicle-quest',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: CHAPTER_VOTE_SEC,
      roundDurationSec: CHAPTER_VOTE_SEC,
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
    this.votes.delete(player.id);
    this.playerRoles.delete(player.id);
    if (this.state === 2 && this.phase === 'vote' && this.allVoted()) {
      this.resolveChapter();
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupRound(1);
  }

  protected onMatchStart(): void {
    this.stateTimer = CHAPTER_VOTE_SEC;
    this.sendAllPrivateRoles();
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'vote') {
      this.resolveChapter();
      return;
    }

    if (this.chapter < this.arc.chapters.length) {
      this.chapter += 1;
      this.phase = 'vote';
      this.votes.clear();
      this.chosenIdx = null;
      this.outcomeText = '';
      this.synergyTriggered = '';
      this.stateTimer = CHAPTER_VOTE_SEC;
      this.broadcastStateSync();
      return;
    }

    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.round += 1;
      this.setupRound(this.round);
      this.stateTimer = CHAPTER_VOTE_SEC;
      this.broadcastRoomPlayers();
      this.sendAllPrivateRoles();
      this.broadcastStateSync();
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase !== 'vote') return;
    if (subType !== ChronicleQuestSub.C_VOTE_CHOICE) return;

    const msg = unpackMsg<{ chapter?: number; choiceIdx?: number }>(payload);
    if (Number(msg?.chapter) !== this.chapter) return;
    const choiceIdx = Number(msg?.choiceIdx);
    if (!Number.isInteger(choiceIdx) || choiceIdx < 0 || choiceIdx > 2) return;

    this.votes.set(player.id, choiceIdx);
    this.broadcastStateSync();

    if (this.allVoted()) {
      this.resolveChapter();
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.votes.clear();
    this.playerRoles.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const ch = this.arc.chapters[this.chapter - 1] ?? this.arc.chapters[0];
    const counts = [0, 0, 0];
    for (const cIdx of this.votes.values()) {
      if (cIdx >= 0 && cIdx <= 2) counts[cIdx] += 1;
    }

    const choices: ChronicleChoiceOption[] = ch.choices.map((opt, idx) => ({
      idx,
      label: opt.label,
      detail: opt.detail,
      favoredRole: opt.favoredRole,
      voteCount: this.phase === 'outcome' ? counts[idx] : 0,
    }));

    const sync: ChronicleQuestSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      arcTitle: this.arc.title,
      chapter: this.chapter,
      totalChapters: this.arc.chapters.length,
      phase: this.phase,
      sceneTitle: ch.title,
      sceneText: ch.scene,
      survivalPct: this.survivalPct,
      teamDiscovery: this.teamDiscovery,
      choices,
      votedIds: Array.from(this.votes.keys()),
      chosenIdx: this.chosenIdx,
      outcomeText: this.outcomeText,
      synergyTriggered: this.synergyTriggered,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupRound(roundNum: number): void {
    this.arc = CHRONICLE_ARCS[(roundNum - 1 + Math.floor(Math.random() * CHRONICLE_ARCS.length)) % CHRONICLE_ARCS.length];
    this.chapter = 1;
    this.phase = 'vote';
    this.survivalPct = 100;
    this.teamDiscovery = 0;
    this.votes.clear();
    this.chosenIdx = null;
    this.outcomeText = '';
    this.synergyTriggered = '';

    // Assign unique shuffled private roles
    const shuffledRoles = [...CHRONICLE_ROLES];
    for (let i = shuffledRoles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffledRoles[i], shuffledRoles[j]] = [shuffledRoles[j], shuffledRoles[i]];
    }

    this.playerRoles.clear();
    let idx = 0;
    for (const p of this.players.values()) {
      this.playerRoles.set(p.id, shuffledRoles[idx % shuffledRoles.length]);
      idx += 1;
    }
  }

  private sendAllPrivateRoles(): void {
    for (const p of this.players.values()) {
      const role = this.playerRoles.get(p.id) ?? CHRONICLE_ROLES[0];
      this.sendGamePayload(
        p.ws,
        ChronicleQuestSub.S_PRIVATE_ROLE,
        p.id,
        packMsg({
          roleName: role.roleName,
          itemName: role.itemName,
          abilityHint: role.abilityHint,
        })
      );
    }
  }

  private resolveChapter(): void {
    if (this.phase === 'outcome') return;
    this.phase = 'outcome';
    this.stateTimer = OUTCOME_PAUSE_SEC;

    const counts = [0, 0, 0];
    for (const cIdx of this.votes.values()) {
      if (cIdx >= 0 && cIdx <= 2) counts[cIdx] += 1;
    }

    const maxVotes = Math.max(...counts);
    const tied = [0, 1, 2].filter((i) => counts[i] === maxVotes);
    const winningChoiceIdx = tied[Math.floor(Math.random() * tied.length)] ?? 0;
    this.chosenIdx = winningChoiceIdx;

    const ch = this.arc.chapters[this.chapter - 1] ?? this.arc.chapters[0];
    const choice = ch.choices[winningChoiceIdx];

    // Check if any player in the crew holds the favored role for synergy bonus
    let synergyHolder: ConnectedPlayer | null = null;
    for (const [pid, role] of this.playerRoles.entries()) {
      if (role.roleName === choice.favoredRole) {
        synergyHolder = this.players.get(pid) ?? null;
        break;
      }
    }

    const hasSynergy = synergyHolder !== null;
    const delta = choice.survivalDelta + (hasSynergy ? choice.synergyBonusDelta : 0);
    this.survivalPct = Math.max(0, Math.min(100, this.survivalPct + delta));

    const chapterDiscovery = choice.discoveryPts + (hasSynergy ? 100 : 0);
    this.teamDiscovery += chapterDiscovery;

    this.outcomeText = hasSynergy ? choice.synergyOutcome : choice.baseOutcome;
    this.synergyTriggered = hasSynergy
      ? `${synergyHolder!.name} (${choice.favoredRole}) triggered ${this.playerRoles.get(synergyHolder!.id)?.itemName ?? 'Role'} Synergy!`
      : '';

    for (const p of this.players.values()) {
      p.score += Math.round(chapterDiscovery * 0.5);
      if (this.votes.get(p.id) === winningChoiceIdx) {
        p.score += 50;
      }
      if (synergyHolder && p.id === synergyHolder.id) {
        p.score += 100;
      }
    }

    // Final chapter team survival bonus
    if (this.chapter >= this.arc.chapters.length) {
      const survivalBonus = Math.round(this.survivalPct * 2);
      for (const p of this.players.values()) {
        p.score += survivalBonus;
      }
    }

    this.broadcastRoomPlayers();
    this.broadcastStateSync();
  }

  private allVoted(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.votes.has(id));
  }
}
