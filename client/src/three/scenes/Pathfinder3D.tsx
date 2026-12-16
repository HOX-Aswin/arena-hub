import { useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

export interface PathfinderMazeData {
  cols: number;
  rows: number;
  walls: number[];
  start: [number, number];
  exit: [number, number];
}

export interface PathfinderNetPlayer {
  x: number;
  y: number;
  finished: boolean;
}

interface Pathfinder3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  cellSize: number;
  mazeRef: MutableRefObject<PathfinderMazeData | null>;
  netPlayersRef: MutableRefObject<Map<number, PathfinderNetPlayer>>;
}

export function Pathfinder3D({
  playerId,
  players,
  cellSize,
  mazeRef,
  netPlayersRef,
}: Pathfinder3DProps) {
  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;

  const worldScale = 2.0 / cellSize; // 2.0 3D units per cell
  const builtMazeRef = useRef<PathfinderMazeData | null>(null);
  const mazeGroupRef = useRef<THREE.Group | null>(null);
  const exitBeaconRef = useRef<THREE.Mesh | null>(null);
  const flashlightRef = useRef<THREE.PointLight | null>(null);
  const beansRef = useRef<Map<number, { bean: BeanCharacter3D; prevX: number; prevZ: number }>>(new Map());

  const buildMazeMeshes = (ctx: Semi3DContext, maze: PathfinderMazeData) => {
    if (mazeGroupRef.current) {
      ctx.scene.remove(mazeGroupRef.current);
      disposeObject3D(mazeGroupRef.current);
      mazeGroupRef.current = null;
    }

    const grp = new THREE.Group();
    const cell3D = cellSize * worldScale;
    const mazeW = maze.cols * cell3D;
    const mazeH = maze.rows * cell3D;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(mazeW + 1, mazeH + 1),
      new THREE.MeshStandardMaterial({ color: 0x0b1526, roughness: 0.75, metalness: 0.1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(mazeW / 2, 0, mazeH / 2);
    floor.receiveShadow = true;
    grp.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x064e3b,
      emissive: 0x059669,
      emissiveIntensity: 0.25,
      roughness: 0.4,
      metalness: 0.2,
    });
    const wallH = 1.35;
    const thick = 0.22;
    const hSegGeo = new THREE.BoxGeometry(cell3D + thick, wallH, thick);
    const vSegGeo = new THREE.BoxGeometry(thick, wallH, cell3D + thick);

    for (let r = 0; r < maze.rows; r++) {
      for (let c = 0; c < maze.cols; c++) {
        const bits = maze.walls[r * maze.cols + c];
        const x0 = c * cell3D;
        const z0 = r * cell3D;
        const x1 = x0 + cell3D;
        const z1 = z0 + cell3D;
        if (bits & 1) {
          const m = new THREE.Mesh(hSegGeo, wallMat);
          m.position.set((x0 + x1) / 2, wallH / 2, z0);
          m.castShadow = true;
          m.receiveShadow = true;
          grp.add(m);
        }
        if (bits & 8) {
          const m = new THREE.Mesh(vSegGeo, wallMat);
          m.position.set(x0, wallH / 2, (z0 + z1) / 2);
          m.castShadow = true;
          m.receiveShadow = true;
          grp.add(m);
        }
        if (r === maze.rows - 1 && (bits & 4)) {
          const m = new THREE.Mesh(hSegGeo, wallMat);
          m.position.set((x0 + x1) / 2, wallH / 2, z1);
          grp.add(m);
        }
        if (c === maze.cols - 1 && (bits & 2)) {
          const m = new THREE.Mesh(vSegGeo, wallMat);
          m.position.set(x1, wallH / 2, (z0 + z1) / 2);
          grp.add(m);
        }
      }
    }

    const ex = (maze.exit[0] + 0.5) * cell3D;
    const ez = (maze.exit[1] + 0.5) * cell3D;
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.55, 2.4, 16),
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.85 })
    );
    beacon.position.set(ex, 1.2, ez);
    grp.add(beacon);
    exitBeaconRef.current = beacon;

    ctx.scene.add(grp);
    mazeGroupRef.current = grp;
    builtMazeRef.current = maze;
  };

  const handleSetup = (ctx: Semi3DContext) => {
    // Dim ambient for Fog-of-War, warm dynamic flashlight point light on local runner
    ctx.scene.traverse((obj) => {
      if (obj instanceof THREE.HemisphereLight) obj.intensity = 0.22;
      if (obj instanceof THREE.DirectionalLight) obj.intensity = 0.25;
    });

    const flash = new THREE.PointLight(0xfef08a, 18, 12, 1.5);
    flash.position.set(1, 3.6, 1);
    flash.castShadow = true;
    ctx.scene.add(flash);
    flashlightRef.current = flash;

    if (mazeRef.current) {
      buildMazeMeshes(ctx, mazeRef.current);
    }

    return () => {
      mazeGroupRef.current = null;
      builtMazeRef.current = null;
      exitBeaconRef.current = null;
      flashlightRef.current = null;
      beansRef.current.clear();
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number, elapsed: number) => {
    if (mazeRef.current && builtMazeRef.current !== mazeRef.current) {
      buildMazeMeshes(ctx, mazeRef.current);
    }

    if (exitBeaconRef.current) {
      exitBeaconRef.current.scale.y = 1 + Math.sin(elapsed * 5) * 0.15;
    }

    const presentIds = new Set<number>();
    let myX = 1;
    let myZ = 1;

    for (const meta of playersMetaRef.current) {
      const p = netPlayersRef.current.get(meta.id);
      if (!p) continue;
      presentIds.add(meta.id);

      const wx = p.x * worldScale;
      const wz = p.y * worldScale;

      let entry = beansRef.current.get(meta.id);
      if (!entry) {
        const pal = PLAYER_PALETTE[meta.colorIndex % PLAYER_PALETTE.length];
        const bean = new BeanCharacter3D({
          name: meta.name,
          colorHex: pal.fill,
          isSelf: meta.id === playerId,
          scale: 0.72,
        });
        ctx.scene.add(bean.root);
        entry = { bean, prevX: wx, prevZ: wz };
        beansRef.current.set(meta.id, entry);
      }

      const vx = (wx - entry.prevX) / Math.max(0.001, dt);
      const vz = (wz - entry.prevZ) / Math.max(0.001, dt);
      entry.prevX = wx;
      entry.prevZ = wz;
      entry.bean.update({ x: wx, z: wz, vx, vz, dt });

      if (meta.id === playerId) {
        myX = wx;
        myZ = wz;
      }
    }

    for (const [id, entry] of beansRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(entry.bean.root);
        disposeObject3D(entry.bean.root);
        beansRef.current.delete(id);
      }
    }

    if (flashlightRef.current) {
      flashlightRef.current.position.set(myX, 3.8, myZ);
    }

    ctx.setCameraGoal({
      targetX: myX,
      targetY: 0.5,
      targetZ: myZ,
      distance: 18,
      pitchDeg: 55,
    });
  };

  return (
    <Semi3DStage
      skyColors={['#02040a', '#061121', '#071c26']}
      fogColor="#03060c"
      fogDensity={0.055}
      initialCamera={{ targetX: 1, targetY: 0.5, targetZ: 1, distance: 18, pitchDeg: 55 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
    />
  );
}
