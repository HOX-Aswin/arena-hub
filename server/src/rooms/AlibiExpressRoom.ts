import {
  AlibiExpressSub,
  type AlibiExpressSyncPayload,
  type AlibiFinaleReveal,
  type AlibiPrivateDossier,
  type AlibiPublicSuspect,
} from '../../../shared/arenaProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';
import { ALIBI_CASES, type CaseFileDef } from '../data/storyData.js';

const ACT_DURATION_SEC = 25;
const FINALE_PAUSE_SEC = 5.0;

const ALIBI_WINDOWS = [
  '22:05–22:20 (Lounge)',
  '22:10–22:25 (Corridor)',
  '22:12–22:24 (Library)',
  '22:08–22:22 (Observation)',
  '22:15–22:30 (Gallery)',
  '22:00–22:18 (Conservatory)',
  '22:11–22:26 (Dining Hall)',
  '22:07–22:21 (Upper Deck)',
];

export class AlibiExpressRoom extends BaseGameRoom {
  private readonly totalRounds: number;

  private round = 1;
  private caseFile: CaseFileDef = ALIBI_CASES[0];
  private act = 1;
  private phase: 'investigate' | 'accuse' | 'finale' = 'investigate';
  private culpritPlayerId = 0;
  private culpritMotive = '';
  private dossiers = new Map<number, AlibiPrivateDossier>();
  private flags = new Map<number, Set<number>>(); // targetId -> set of flagger playerIds
  private flaggedNotes: { authorName: string; targetName: string; note: string }[] = [];
  private readyIds = new Set<number>();
  private votes = new Map<number, number>();

  constructor(
    roomCode: string,
    onEmpty: (roomCode: string) => void,
    overrides?: GameRoomOverrides
  ) {
    super({
      roomCode,
      gameId: 'alibi-express',
      minPlayers: 2,
      maxPlayers: overrides?.maxPlayers ?? 8,
      matchDurationSeconds: ACT_DURATION_SEC,
      roundDurationSec: ACT_DURATION_SEC,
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
    this.dossiers.delete(player.id);
    this.readyIds.delete(player.id);
    this.votes.delete(player.id);
    if (this.state !== 2) return;

    if (player.id === this.culpritPlayerId && this.phase !== 'finale') {
      this.enterFinale();
      return;
    }
    if (this.phase === 'investigate' && this.allReady()) {
      this.advanceAct();
    } else if (this.phase === 'accuse' && this.allVoted()) {
      this.enterFinale();
    }
  }

  protected onMatchPrepare(): void {
    this.round = 1;
    this.setupCase(1);
  }

  protected onMatchStart(): void {
    this.stateTimer = ACT_DURATION_SEC;
    this.sendAllDossiers();
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {}

  protected override advanceRoundOrEnd(): void {
    if (this.phase === 'investigate') {
      this.advanceAct();
      return;
    }
    if (this.phase === 'accuse') {
      this.enterFinale();
      return;
    }

    if (this.round >= this.totalRounds) {
      this.endMatch();
    } else {
      this.round += 1;
      this.setupCase(this.round);
      this.stateTimer = ACT_DURATION_SEC;
      this.broadcastRoomPlayers();
      this.sendAllDossiers();
      this.broadcastStateSync();
    }
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 || this.phase === 'finale') return;

    if (subType === AlibiExpressSub.C_FLAG_CLUE) {
      const msg = unpackMsg<{ targetId?: number; note?: string }>(payload);
      const targetId = Number(msg?.targetId);
      if (!this.dossiers.has(targetId)) return;

      const set = this.flags.get(targetId) ?? new Set<number>();
      set.add(player.id);
      this.flags.set(targetId, set);

      const targetSuspect = this.dossiers.get(targetId)?.suspectName ?? 'Suspect';
      const cleanNote =
        typeof msg?.note === 'string' && msg.note.trim()
          ? msg.note.trim().slice(0, 48)
          : 'Alibi mismatch flagged';

      // Cap log length cleanly
      this.flaggedNotes = [
        { authorName: player.name, targetName: targetSuspect, note: cleanNote },
        ...this.flaggedNotes,
      ].slice(0, 6);

      this.broadcastStateSync();
      return;
    }

    if (subType === AlibiExpressSub.C_READY_NEXT && this.phase === 'investigate') {
      this.readyIds.add(player.id);
      this.broadcastStateSync();
      if (this.allReady()) {
        this.advanceAct();
      }
      return;
    }

    if (subType === AlibiExpressSub.C_VOTE_CULPRIT && this.phase === 'accuse') {
      const msg = unpackMsg<{ targetId?: number }>(payload);
      const targetId = Number(msg?.targetId);
      if (!this.players.has(targetId)) return;
      if (this.players.size >= 3 && targetId === player.id) return;
      this.votes.set(player.id, targetId);
      this.broadcastStateSync();
      if (this.allVoted()) {
        this.enterFinale();
      }
    }
  }

  protected onMatchEnd(): void {}

  protected onReturnToLobby(): void {
    this.dossiers.clear();
    this.flags.clear();
    this.flaggedNotes = [];
    this.readyIds.clear();
    this.votes.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const suspects: AlibiPublicSuspect[] = Array.from(this.players.values()).map((p) => {
      const dossier = this.dossiers.get(p.id);
      return {
        playerId: p.id,
        suspectName: dossier?.suspectName ?? p.name,
        alibiWindow: dossier?.alibiWindow ?? ALIBI_WINDOWS[0],
        flagCount: this.flags.get(p.id)?.size ?? 0,
        ready: this.readyIds.has(p.id),
        voted: this.votes.has(p.id),
      };
    });

    const sync: AlibiExpressSyncPayload = {
      round: this.round,
      totalRounds: this.totalRounds,
      caseTitle: this.caseFile.title,
      caseSetting: this.caseFile.setting,
      act: this.act,
      totalActs: 3,
      phase: this.phase,
      evidenceLog: this.caseFile.acts.slice(0, this.act),
      suspects,
      flaggedNotes: this.flaggedNotes,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private setupCase(roundNum: number): void {
    this.caseFile =
      ALIBI_CASES[(roundNum - 1 + Math.floor(Math.random() * ALIBI_CASES.length)) % ALIBI_CASES.length];
    this.act = 1;
    this.phase = 'investigate';
    this.dossiers.clear();
    this.flags.clear();
    this.flaggedNotes = [];
    this.readyIds.clear();
    this.votes.clear();

    const ids = Array.from(this.players.keys());
    this.culpritPlayerId = ids[Math.floor(Math.random() * ids.length)] ?? 0;
    this.culpritMotive =
      this.caseFile.motives[Math.floor(Math.random() * this.caseFile.motives.length)] ??
      this.caseFile.motives[0];

    let innocentIdx = 0;
    for (let i = 0; i < ids.length; i++) {
      const pid = ids[i];
      const isCulprit = pid === this.culpritPlayerId;
      const suspectName = this.caseFile.suspectNames[i % this.caseFile.suspectNames.length];
      // Culprit shares the prime crime-scene window (22:10–22:25)
      const alibiWindow = isCulprit
        ? ALIBI_WINDOWS[1]
        : ALIBI_WINDOWS[(i % (ALIBI_WINDOWS.length - 1)) + 2] ?? ALIBI_WINDOWS[0];
      const secretClue = isCulprit
        ? this.caseFile.culpritClues[0]
        : this.caseFile.innocentClues[innocentIdx++ % this.caseFile.innocentClues.length];

      this.dossiers.set(pid, {
        suspectName,
        alibiWindow,
        secretClue,
        isCulprit,
        motive: isCulprit ? this.culpritMotive : 'Clear your name and unmask the true culprit.',
      });
    }
  }

  private sendAllDossiers(): void {
    for (const p of this.players.values()) {
      const dossier = this.dossiers.get(p.id);
      if (!dossier) continue;
      this.sendGamePayload(
        p.ws,
        AlibiExpressSub.S_PRIVATE_DOSSIER,
        p.id,
        packMsg(dossier as unknown as Record<string, never>)
      );
    }
  }

  private advanceAct(): void {
    this.readyIds.clear();
    if (this.act < 2) {
      this.act += 1;
      this.phase = 'investigate';
      this.stateTimer = ACT_DURATION_SEC;
      this.broadcastStateSync();
      return;
    }

    this.act = 3;
    this.phase = 'accuse';
    this.stateTimer = ACT_DURATION_SEC;
    this.broadcastStateSync();
  }

  private enterFinale(): void {
    if (this.phase === 'finale') return;
    this.phase = 'finale';
    this.stateTimer = FINALE_PAUSE_SEC;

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

    const caught = topIds.length === 1 && topIds[0] === this.culpritPlayerId;
    const culpritPlayer = this.players.get(this.culpritPlayerId);
    const culpritDossier = this.dossiers.get(this.culpritPlayerId);
    const culpritSuspectName = culpritDossier?.suspectName ?? culpritPlayer?.name ?? 'Culprit';

    const flaggersOnCulprit = this.flags.get(this.culpritPlayerId) ?? new Set<number>();

    if (caught) {
      for (const p of this.players.values()) {
        if (p.id === this.culpritPlayerId) continue;
        p.score += 150;
        if (this.votes.get(p.id) === this.culpritPlayerId) {
          p.score += 200;
        }
        if (flaggersOnCulprit.has(p.id)) {
          p.score += 50;
        }
      }
    } else {
      if (culpritPlayer) {
        culpritPlayer.score += 450;
      }
      for (const p of this.players.values()) {
        if (p.id !== this.culpritPlayerId && this.votes.get(p.id) === this.culpritPlayerId) {
          p.score += 100;
        }
      }
    }

    const voteCounts: Record<string, number> = {};
    for (const [id, c] of counts.entries()) voteCounts[String(id)] = c;

    const reveal: AlibiFinaleReveal = {
      culpritPlayerId: this.culpritPlayerId,
      culpritSuspectName,
      motive: this.culpritMotive,
      caught,
      voteCounts,
      summary: caught
        ? `Case Solved! ${culpritPlayer?.name ?? 'Culprit'} (${culpritSuspectName}) was unmasked!`
        : `${culpritPlayer?.name ?? 'Culprit'} (${culpritSuspectName}) escaped justice!`,
    };

    this.broadcastRoomPlayers();
    this.broadcastGamePayload(
      AlibiExpressSub.S_FINALE_REVEAL,
      0,
      packMsg(reveal as unknown as Record<string, never>)
    );
    this.broadcastStateSync();
  }

  private allReady(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.readyIds.has(id));
  }

  private allVoted(): boolean {
    return this.players.size > 0 && Array.from(this.players.keys()).every((id) => this.votes.has(id));
  }
}
