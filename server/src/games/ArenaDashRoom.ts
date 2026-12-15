import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  depenetrateSpawns,
  ORB_RADIUS,
  PLAYER_RADIUS,
  SPAWN_POINTS,
  stepPlayerPhysics,
  TAG_SHIELD_SEC,
  type PhysicsBody,
} from '../../../shared/arenaPhysics.js';
import {
  GameEventType,
  PlayerSnapshotFlag,
  type GameSnapshot,
  type SnapshotPlayer,
} from '../../../shared/protocol.js';
import { BaseGameRoom, type ConnectedPlayer } from '../core/BaseGameRoom.js';

interface ArenaPlayerState extends PhysicsBody {
  tagShieldTimer: number;
  scoreAccumulator: number;
}

export class ArenaDashRoom extends BaseGameRoom {
  private entities = new Map<number, ArenaPlayerState>();
  private orbHolderId = 0;
  private orbX = ARENA_WIDTH / 2;
  private orbY = ARENA_HEIGHT / 2;
  private pairBounceCooldown = new Map<string, number>();

  constructor(roomCode: string, onEmpty: (code: string) => void) {
    super({
      roomCode,
      gameId: 'arena-dash',
      minPlayers: 2,
      maxPlayers: 6,
      onEmpty,
    });
  }

  protected onPlayerJoinedRoom(player: ConnectedPlayer): void {
    const idx = (this.players.size - 1) % SPAWN_POINTS.length;
    const spawn = SPAWN_POINTS[idx];
    this.entities.set(player.id, {
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      dashTimer: 0,
      dashCooldown: 0,
      lastMoveX: 1,
      lastMoveY: 0,
      tagShieldTimer: 0,
      scoreAccumulator: 0,
    });
  }

  protected onPlayerLeftRoom(player: ConnectedPlayer): void {
    this.entities.delete(player.id);
    if (this.orbHolderId === player.id) {
      // Drop the orb at the player's last location (clamped inside arena)
      this.orbHolderId = 0;
      this.orbX = Math.max(80, Math.min(ARENA_WIDTH - 80, this.orbX));
      this.orbY = Math.max(80, Math.min(ARENA_HEIGHT - 80, this.orbY));
    }
  }

  protected onMatchPrepare(): void {
    this.resetArenaPositions();
  }

  protected onMatchStart(): void {
    this.orbHolderId = 0;
    this.orbX = ARENA_WIDTH / 2;
    this.orbY = ARENA_HEIGHT / 2;
    this.pairBounceCooldown.clear();
  }

  protected onMatchEnd(): void {
    this.broadcastRoomPlayers();
  }

  protected onReturnToLobby(): void {
    this.resetArenaPositions();
  }

  private resetArenaPositions(): void {
    this.orbHolderId = 0;
    this.orbX = ARENA_WIDTH / 2;
    this.orbY = ARENA_HEIGHT / 2;
    this.pairBounceCooldown.clear();

    let idx = 0;
    const spawnedBodies: ArenaPlayerState[] = [];
    for (const player of this.players.values()) {
      const spawn = SPAWN_POINTS[idx % SPAWN_POINTS.length];
      idx++;
      const body: ArenaPlayerState = {
        x: spawn.x,
        y: spawn.y,
        vx: 0,
        vy: 0,
        dashTimer: 0,
        dashCooldown: 0,
        lastMoveX: spawn.x < ARENA_WIDTH / 2 ? 1 : -1,
        lastMoveY: 0,
        tagShieldTimer: 0,
        scoreAccumulator: 0,
      };
      this.entities.set(player.id, body);
      spawnedBodies.push(body);
    }

    depenetrateSpawns(spawnedBodies);
  }

  protected onTick(dt: number): void {
    // Decay collision event cooldowns
    for (const [key, remaining] of this.pairBounceCooldown.entries()) {
      if (remaining - dt <= 0) {
        this.pairBounceCooldown.delete(key);
      } else {
        this.pairBounceCooldown.set(key, remaining - dt);
      }
    }

    // 1. Step each player's authoritative physics
    for (const player of this.players.values()) {
      const entity = this.entities.get(player.id);
      if (!entity) continue;

      if (entity.tagShieldTimer > 0) {
        entity.tagShieldTimer = Math.max(0, entity.tagShieldTimer - dt);
      }

      // If input buffer grows too deep due to bursty packets, trim oldest while preserving dash
      while (player.inputQueue.length > 4) {
        const dropped = player.inputQueue.shift()!;
        if (dropped.dash && player.inputQueue[0]) {
          player.inputQueue[0].dash = true;
        }
        player.lastProcessedInputSeq = dropped.seq;
      }

      let activeInput = player.latestInput;
      if (player.inputQueue.length > 0) {
        activeInput = player.inputQueue.shift()!;
        player.lastProcessedInputSeq = activeInput.seq;
        player.latestInput = { ...activeInput, dash: false };
      }

      const result = stepPlayerPhysics(entity, activeInput, dt);

      if (result.dashed) {
        this.emitGameEvent({
          eventType: GameEventType.DASH_START,
          actorId: player.id,
          targetId: 0,
          x: entity.x,
          y: entity.y,
        });
      }

      if (result.bumperHit) {
        this.emitGameEvent({
          eventType: GameEventType.BUMPER_HIT,
          actorId: player.id,
          targetId: 0,
          x: entity.x,
          y: entity.y,
        });
      }
    }

    // 2. Player-to-player bumper physics & Tag transfers
    const playerList = Array.from(this.players.values());
    for (let i = 0; i < playerList.length; i++) {
      for (let j = i + 1; j < playerList.length; j++) {
        const pA = playerList[i];
        const pB = playerList[j];
        const eA = this.entities.get(pA.id);
        const eB = this.entities.get(pB.id);
        if (!eA || !eB) continue;

        const dx = eB.x - eA.x;
        const dy = eB.y - eA.y;
        const dist = Math.hypot(dx, dy);
        const minDist = PLAYER_RADIUS * 2;

        if (dist < minDist) {
          const nx = dist > 0.0001 ? dx / dist : 1;
          const ny = dist > 0.0001 ? dy / dist : 0;
          const overlap = minDist - dist;

          eA.x -= nx * (overlap * 0.5);
          eA.y -= ny * (overlap * 0.5);
          eB.x += nx * (overlap * 0.5);
          eB.y += ny * (overlap * 0.5);

          // Elastic bumper impulse
          const rvx = eB.vx - eA.vx;
          const rvy = eB.vy - eA.vy;
          const velAlongNormal = rvx * nx + rvy * ny;

          if (velAlongNormal < 0) {
            const aDashing = eA.dashTimer > 0;
            const bDashing = eB.dashTimer > 0;
            const restitution = aDashing || bDashing ? 1.45 : 1.05;
            const impulse = Math.max(-(1 + restitution) * velAlongNormal * 0.5, aDashing || bDashing ? 340 : 120);

            eA.vx -= impulse * nx;
            eA.vy -= impulse * ny;
            eB.vx += impulse * nx;
            eB.vy += impulse * ny;

            const pairKey = `${pA.id}-${pB.id}`;
            if (!this.pairBounceCooldown.has(pairKey)) {
              this.pairBounceCooldown.set(pairKey, 0.16);
              this.emitGameEvent({
                eventType: GameEventType.BUMPER_HIT,
                actorId: pA.id,
                targetId: pB.id,
                x: (eA.x + eB.x) * 0.5,
                y: (eA.y + eB.y) * 0.5,
              });
            }
          }

          // Check Tag transfer if one of them is holding the Energy Orb
          if (this.orbHolderId === pA.id && eA.tagShieldTimer <= 0) {
            this.transferOrb(pB, eB, pA);
          } else if (this.orbHolderId === pB.id && eB.tagShieldTimer <= 0) {
            this.transferOrb(pA, eA, pB);
          }
        }
      }
    }

    // 3. Orb pickup & carrier scoring
    if (this.orbHolderId === 0) {
      for (const player of playerList) {
        const entity = this.entities.get(player.id);
        if (!entity) continue;
        const dist = Math.hypot(entity.x - this.orbX, entity.y - this.orbY);
        if (dist <= PLAYER_RADIUS + ORB_RADIUS) {
          this.orbHolderId = player.id;
          entity.tagShieldTimer = TAG_SHIELD_SEC;
          player.score += 10;
          this.emitGameEvent({
            eventType: GameEventType.ORB_PICKUP,
            actorId: player.id,
            targetId: 0,
            x: entity.x,
            y: entity.y,
          });
          break;
        }
      }
    } else {
      const holder = this.players.get(this.orbHolderId);
      const holderEntity = this.entities.get(this.orbHolderId);
      if (holder && holderEntity) {
        this.orbX = holderEntity.x;
        this.orbY = holderEntity.y;
        holderEntity.scoreAccumulator += 12 * dt;
        if (holderEntity.scoreAccumulator >= 1) {
          const pts = Math.floor(holderEntity.scoreAccumulator);
          holderEntity.scoreAccumulator -= pts;
          holder.score += pts;
        }
      } else {
        this.orbHolderId = 0;
        this.orbX = ARENA_WIDTH / 2;
        this.orbY = ARENA_HEIGHT / 2;
      }
    }
  }

  private transferOrb(
    newHolder: ConnectedPlayer,
    newHolderEntity: ArenaPlayerState,
    previousHolder: ConnectedPlayer
  ): void {
    this.orbHolderId = newHolder.id;
    newHolderEntity.tagShieldTimer = TAG_SHIELD_SEC;
    newHolder.score += 25;
    newHolder.tags += 1;
    this.orbX = newHolderEntity.x;
    this.orbY = newHolderEntity.y;

    this.emitGameEvent({
      eventType: GameEventType.TAG_TRANSFER,
      actorId: newHolder.id,
      targetId: previousHolder.id,
      x: newHolderEntity.x,
      y: newHolderEntity.y,
    });
  }

  protected buildSnapshot(): GameSnapshot {
    const players: SnapshotPlayer[] = [];
    for (const player of this.players.values()) {
      const entity = this.entities.get(player.id);
      if (!entity) continue;

      let flags = 0;
      if (entity.dashTimer > 0) flags |= PlayerSnapshotFlag.DASHING;
      if (entity.tagShieldTimer > 0) flags |= PlayerSnapshotFlag.TAG_SHIELD;
      if (this.orbHolderId === player.id) flags |= PlayerSnapshotFlag.ORB_CARRIER;

      players.push({
        id: player.id,
        lastProcessedInputSeq: player.lastProcessedInputSeq,
        x: entity.x,
        y: entity.y,
        vx: entity.vx,
        vy: entity.vy,
        dashCooldown: entity.dashCooldown,
        flags,
        score: player.score,
      });
    }

    return {
      serverTick: this.serverTick,
      serverTimeMs: Date.now(),
      gameState: this.state,
      stateTimeRemaining: Math.max(0, this.stateTimer),
      orbHolderId: this.orbHolderId,
      orbX: this.orbX,
      orbY: this.orbY,
      players,
    };
  }
}
