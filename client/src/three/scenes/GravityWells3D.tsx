import { useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

export interface GravityRenderPlayer {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  alive: boolean;
  overcharged: boolean;
}

interface GravityWells3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  wellsRef: MutableRefObject<[number, number, number][]>;
  overchargedIdRef: MutableRefObject<number>;
  bombTimerRef: MutableRefObject<number>;
  getPlayers: (nowMs: number) => GravityRenderPlayer[];
  burstSignalRef: MutableRefObject<number>;
}

const WORLD_SCALE = 1 / 22;
const ARENA_R_3D = 440 * WORLD_SCALE;

export function GravityWells3D({
  playerId,
  players,
  wellsRef,
  overchargedIdRef,
  getPlayers,
  burstSignalRef,
}: GravityWells3DProps) {
  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;
  const getPlayersRef = useRef(getPlayers);
  getPlayersRef.current = getPlayers;

  const beansRef = useRef<Map<number, BeanCharacter3D>>(new Map());
  const wellGroupsRef = useRef<THREE.Group[]>([]);
  const bombRingRef = useRef<THREE.Mesh | null>(null);
  const lastBurstRef = useRef(burstSignalRef.current);

  const handleSetup = (ctx: Semi3DContext) => {
    // Raised circular neon arena floor
    const floorGeo = new THREE.CylinderGeometry(ARENA_R_3D, ARENA_R_3D * 1.03, 0.8, 56);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0c1428,
      roughness: 0.45,
      metalness: 0.25,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.4;
    floor.receiveShadow = true;
    ctx.scene.add(floor);

    // Subtle radial grid ring lines
    const ringHelper = new THREE.PolarGridHelper(ARENA_R_3D * 0.96, 12, 5, 48, 0x1e3a5f, 0x172554);
    ringHelper.position.y = 0.02;
    ctx.scene.add(ringHelper);

    // Raised glowing neon rim wall
    const wallGeo = new THREE.TorusGeometry(ARENA_R_3D, 0.42, 14, 64);
    wallGeo.rotateX(Math.PI / 2);
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.y = 0.35;
    wall.castShadow = true;
    ctx.scene.add(wall);

    // Overcharged bomb pulsing ring
    const bombGeo = new THREE.TorusGeometry(1.15, 0.12, 10, 32);
    bombGeo.rotateX(Math.PI / 2);
    const bombMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    const bombRing = new THREE.Mesh(bombGeo, bombMat);
    bombRing.visible = false;
    ctx.scene.add(bombRing);
    bombRingRef.current = bombRing;

    return () => {
      beansRef.current.clear();
      wellGroupsRef.current = [];
      bombRingRef.current = null;
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number, elapsed: number) => {
    if (burstSignalRef.current !== lastBurstRef.current) {
      lastBurstRef.current = burstSignalRef.current;
      ctx.triggerShake(0.65);
    }

    // Sync Gravity Wells
    const wells = wellsRef.current;
    while (wellGroupsRef.current.length < wells.length) {
      const grp = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 16, 16),
        new THREE.MeshStandardMaterial({
          color: 0x020617,
          emissive: 0x7e22ce,
          emissiveIntensity: 0.7,
          roughness: 0.2,
        })
      );
      core.position.y = 0.65;
      grp.add(core);

      const outerVortex = new THREE.Mesh(
        new THREE.TorusGeometry(2.6, 0.11, 10, 36),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 })
      );
      outerVortex.rotation.x = Math.PI / 2;
      outerVortex.position.y = 0.15;
      grp.add(outerVortex);

      const innerVortex = new THREE.Mesh(
        new THREE.TorusGeometry(1.55, 0.1, 10, 32),
        new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.85 })
      );
      innerVortex.rotation.x = Math.PI / 2;
      innerVortex.position.y = 0.35;
      grp.add(innerVortex);

      ctx.scene.add(grp);
      wellGroupsRef.current.push(grp);
    }

    for (let i = 0; i < wellGroupsRef.current.length; i++) {
      const grp = wellGroupsRef.current[i];
      if (i >= wells.length) {
        grp.visible = false;
        continue;
      }
      grp.visible = true;
      const [wx, wy, mass] = wells[i];
      grp.position.set(wx * WORLD_SCALE, 0, wy * WORLD_SCALE);
      const scale = 0.8 + mass * 0.04;
      grp.scale.setScalar(scale);
      grp.children[1].rotation.z = elapsed * 2.1;
      grp.children[2].rotation.z = -elapsed * 3.4;
    }

    // Sync Players
    const renderList = getPlayersRef.current(performance.now());
    const presentIds = new Set<number>();
    let bombPos: [number, number] | null = null;
    let camX = 0;
    let camZ = 0;

    for (const rp of renderList) {
      if (!rp.alive) continue;
      presentIds.add(rp.id);
      const meta = playersMetaRef.current.find((p) => p.id === rp.id);
      let bean = beansRef.current.get(rp.id);
      if (!bean) {
        const pal = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
        bean = new BeanCharacter3D({
          name: meta?.name ?? `P${rp.id}`,
          colorHex: pal.fill,
          isSelf: rp.id === playerId,
        });
        ctx.scene.add(bean.root);
        beansRef.current.set(rp.id, bean);
      }

      const wx = rp.x * WORLD_SCALE;
      const wz = rp.y * WORLD_SCALE;
      bean.update({
        x: wx,
        z: wz,
        vx: rp.vx * WORLD_SCALE,
        vz: rp.vy * WORLD_SCALE,
        dt,
      });

      if (rp.id === overchargedIdRef.current) {
        bombPos = [wx, wz];
      }
      if (rp.id === playerId) {
        camX = wx * 0.35;
        camZ = wz * 0.35;
      }
    }

    for (const [id, bean] of beansRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(bean.root);
        disposeObject3D(bean.root);
        beansRef.current.delete(id);
      }
    }

    if (bombRingRef.current) {
      if (bombPos) {
        bombRingRef.current.visible = true;
        bombRingRef.current.position.set(bombPos[0], 0.9 + Math.sin(elapsed * 10) * 0.25, bombPos[1]);
        const s = 1 + Math.sin(elapsed * 14) * 0.16;
        bombRingRef.current.scale.setScalar(s);
      } else {
        bombRingRef.current.visible = false;
      }
    }

    ctx.setCameraGoal({
      targetX: camX,
      targetY: 0,
      targetZ: camZ,
      distance: 42,
      pitchDeg: 52,
    });
  };

  return (
    <Semi3DStage
      skyColors={['#070b24', '#1e1b4b', '#0284c7']}
      fogColor="#0a1230"
      fogDensity={0.008}
      initialCamera={{ targetX: 0, targetY: 0, targetZ: 0, distance: 42, pitchDeg: 52 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
    />
  );
}
