import { StroopReflexSub, type StroopSyncState } from '../../../shared/gameProtocols.js';
import { packMsg, unpackMsg } from '../../../shared/msgpack.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';
import type { GameRoomOverrides } from '../core/GameRegistry.js';

// [wordColor (0..3), inkColor (0..3), ruleMode (0=INK, 1=WORD)]
export type StroopPromptTuple = [number, number, number];

const STREAM_LENGTH = 40;
const LOCKOUT_MS = 300;

export class StroopReflexRoom extends BaseGameRoom {
  private prompts: StroopPromptTuple[] = [];
  private progress = new Map<number, { idx: number; lockedUntilMs: number }>();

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
      gameId: 'stroop-reflex',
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
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    if (!this.progress.has(player.id)) {
      this.progress.set(player.id, { idx: 0, lockedUntilMs: 0 });
    }
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.progress.delete(player.id);
  }

  protected onMatchPrepare(): void {
    this.prompts = this.generatePromptStream();
    this.progress.clear();
    for (const id of this.players.keys()) {
      this.progress.set(id, { idx: 0, lockedUntilMs: 0 });
    }
  }

  protected onMatchStart(): void {
    this.broadcastGamePayload(
      StroopReflexSub.S_PROMPTS,
      0,
      packMsg({ prompts: this.prompts })
    );
    this.broadcastStateSync();
  }

  protected onTick(_dt: number): void {
    // Handled via BaseGameRoom timer
  }

  protected onPlayerPayload(player: ConnectedPlayer, subType: number, payload: Uint8Array): void {
    if (this.state !== 2 /* PLAYING */) return;
    if (subType !== StroopReflexSub.C_TAP_COLOR) return;

    const st = this.progress.get(player.id);
    if (!st) return;

    const now = Date.now();
    if (now < st.lockedUntilMs) return;

    const msg = unpackMsg<{ promptIndex?: number; chosenColor?: number }>(payload);
    if (Number(msg?.promptIndex) !== st.idx) return;
    const chosenColor = Number(msg?.chosenColor);
    if (!Number.isInteger(chosenColor) || chosenColor < 0 || chosenColor > 3) return;

    const tuple = this.prompts[st.idx % this.prompts.length];
    if (!tuple) return;

    const [wordColor, inkColor, ruleMode] = tuple;
    const expectedColor = ruleMode === 0 ? inkColor : wordColor;

    if (chosenColor === expectedColor) {
      player.score += 100;
      st.idx += 1;
      this.sendGamePayload(
        player.ws,
        StroopReflexSub.S_TAP_RESULT,
        player.id,
        packMsg({ ok: true, promptIndex: st.idx, score: player.score, lockedUntilMs: 0 })
      );
      this.broadcastRoomPlayers();
      this.broadcastStateSync();
    } else {
      player.score = Math.max(0, player.score - 50);
      st.lockedUntilMs = now + LOCKOUT_MS;
      this.sendGamePayload(
        player.ws,
        StroopReflexSub.S_TAP_RESULT,
        player.id,
        packMsg({
          ok: false,
          promptIndex: st.idx,
          score: player.score,
          lockedUntilMs: LOCKOUT_MS,
        })
      );
      this.broadcastRoomPlayers();
    }
  }

  protected onMatchEnd(): void {
    // Done
  }

  protected onReturnToLobby(): void {
    this.progress.clear();
  }

  protected buildStatePayload(): Uint8Array {
    const playersState = Array.from(this.players.values()).map((p) => {
      const st = this.progress.get(p.id) ?? { idx: 0, lockedUntilMs: 0 };
      return {
        id: p.id,
        idx: st.idx,
        score: p.score,
      };
    });
    const sync: StroopSyncState = {
      totalPrompts: this.prompts.length || STREAM_LENGTH,
      players: playersState,
    };
    return packMsg(sync as unknown as Record<string, never>);
  }

  private generatePromptStream(): StroopPromptTuple[] {
    const out: StroopPromptTuple[] = [];
    for (let i = 0; i < STREAM_LENGTH; i++) {
      const wordColor = Math.floor(Math.random() * 4);
      // ~85% mismatch for real Stroop interference
      let inkColor = Math.floor(Math.random() * 4);
      if (inkColor === wordColor && Math.random() < 0.85) {
        inkColor = (wordColor + 1 + Math.floor(Math.random() * 3)) % 4;
      }
      const ruleMode =
        this.difficulty === 'easy'
          ? 0
          : this.difficulty === 'hard'
          ? Math.random() < 0.55
            ? 1
            : 0
          : Math.random() < 0.45
          ? 1
          : 0;
      out.push([wordColor, inkColor, ruleMode]);
    }
    return out;
  }
}
