import { useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

export interface TileCollapseNetPlayer {
  x: number;
  y: number;
  alive: boolean;
  dashing: boolean;
}

interface TileCollapse3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  boardGeom: ReadonlyArray<{ x: number; y: number }>;
  tileStatesRef: MutableRefObject<number[]>;
  netPlayersRef: MutableRefObject<Map<number, TileCollapseNetPlayer>>;
}

const WORLD_SCALE = 1 / 22;
const HEX_R_3D = 38 * WORLD_SCALE;

export function TileCollapse3D({
  playerId,
  players,
  boardGeom,
  tileStatesRef,
  netPlayersRef,
}: TileCollapse3DProps) {
  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;

  const tilesRef = useRef<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; fallY: number }[]>([]);
  const beansRef = useRef<Map<number, { bean: BeanCharacter3D; prevX: number; prevZ: number }>>(new Map());

  const handleSetup = (ctx: Semi3DContext) => {
    const hexGeo = new THREE.CylinderGeometry(HEX_R_3D * 0.93, HEX_R_3D * 0.85, 0.56, 6);
    const created: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; fallY: number }[] = [];

    for (let i = 0; i < boardGeom.length; i++) {
      const g = boardGeom[i];
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0f2744,
        emissive: 0x083344,
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.25,
      });
      const mesh = new THREE.Mesh(hexGeo, mat);
      mesh.position.set(g.x * WORLD_SCALE, -0.28, g.y * WORLD_SCALE);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      ctx.scene.add(mesh);
      created.push({ mesh, mat, fallY: -0.28 });
    }
    tilesRef.current = created;

    // Bright void glow plane far below tiles
    const voidGeo = new THREE.CircleGeometry(42, 48);
    voidGeo.rotateX(-Math.PI / 2);
    const voidMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.16,
    });
    const voidDisc = new THREE.Mesh(voidGeo, voidMat);
    voidDisc.position.y = -9;
    ctx.scene.add(voidDisc);

    return () => {
      tilesRef.current = [];
      beansRef.current.clear();
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number, elapsed: number) => {
    const states = tileStatesRef.current;
    const tiles = tilesRef.current;
    for (let i = 0; i < tiles.length; i++) {
      const st = states[i] ?? 0;
      const item = tiles[i];
      const g = boardGeom[i];
      if (st === 3) {
        item.fallY = Math.max(-12, item.fallY - dt * 16);
        item.mesh.position.y = item.fallY;
        item.mesh.visible = item.fallY > -11;
        continue;
      }

      item.mesh.visible = true;
      if (st === 0) {
        item.fallY = -0.28;
        item.mesh.position.set(g.x * WORLD_SCALE, -0.28, g.y * WORLD_SCALE);
        item.mesh.rotation.set(0, 0, 0);
        item.mat.color.setHex(0x0f2744);
        item.mat.emissive.setHex(0x0ea5e9);
        item.mat.emissiveIntensity = 0.28;
      } else if (st === 1) {
        const wob = Math.sin(elapsed * 22 + i) * 0.04;
        item.mesh.position.set(g.x * WORLD_SCALE + wob, -0.32, g.y * WORLD_SCALE);
        item.mesh.rotation.z = wob * 1.4;
        item.mat.color.setHex(0x92400e);
        item.mat.emissive.setHex(0xf59e0b);
        item.mat.emissiveIntensity = 0.55;
      } else {
        item.fallY = Math.max(-3.2, item.fallY - dt * 3.8);
        const wob = Math.sin(elapsed * 34 + i) * 0.08;
        item.mesh.position.set(g.x * WORLD_SCALE + wob, item.fallY, g.y * WORLD_SCALE);
        item.mesh.rotation.set(wob * 1.8, 0, -wob * 1.5);
        item.mat.color.setHex(0x991b1b);
        item.mat.emissive.setHex(0xf43f5e);
        item.mat.emissiveIntensity = 0.75;
      }
    }

    // Sync Beans
    const presentIds = new Set<number>();
    let camTargetX = 0;
    let camTargetZ = 0;
    let hasCamTarget = false;

    for (const meta of playersMetaRef.current) {
      const p = netPlayersRef.current.get(meta.id);
      if (!p || !p.alive) continue;
      presentIds.add(meta.id);

      const wx = p.x * WORLD_SCALE;
      const wz = p.y * WORLD_SCALE;

      let entry = beansRef.current.get(meta.id);
      if (!entry) {
        const pal = PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length];
        const bean = new BeanCharacter3D({
          name: meta.name,
          colorHex: pal.fill,
          isSelf: meta.id === playerId,
          scale: 1.05,
        });
        ctx.scene.add(bean.root);
        entry = { bean, prevX: wx, prevZ: wz };
        beansRef.current.set(meta.id, entry);
      }

      const vx = (wx - entry.prevX) / Math.max(0.001, dt);
      const vz = (wz - entry.prevZ) / Math.max(0.001, dt);
      entry.prevX = wx;
      entry.prevZ = wz;

      entry.bean.update({
        x: wx,
        z: wz,
        vx,
        vz,
        dt,
        isDashing: p.dashing,
      });

      if (meta.id === playerId) {
        camTargetX = wx * 0.42;
        camTargetZ = wz * 0.42;
        hasCamTarget = true;
      }
    }

    for (const [id, entry] of beansRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(entry.bean.root);
        disposeObject3D(entry.bean.root);
        beansRef.current.delete(id);
      }
    }

    ctx.setCameraGoal({
      targetX: hasCamTarget ? camTargetX : 0,
      targetY: 0,
      targetZ: hasCamTarget ? camTargetZ : 0,
      distance: 36,
      pitchDeg: 52,
    });
  };

  return (
    <Semi3DStage
      skyColors={['#060d24', '#0e2954', '#0891b2']}
      fogColor="#081a38"
      fogDensity={0.009}
      initialCamera={{ targetX: 0, targetY: 0, targetZ: 0, distance: 36, pitchDeg: 52 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
    />
  );
}
