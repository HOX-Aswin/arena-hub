import { useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { RicochetSyncPayload } from '@shared/arenaProtocols';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

interface WallRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RicochetDuel3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  arenaW: number;
  arenaH: number;
  walls: ReadonlyArray<WallRect>;
  netRef: MutableRefObject<RicochetSyncPayload>;
  aimAngleRef: MutableRefObject<number>;
  onMouseAim: (worldX: number, worldY: number, fire: boolean) => void;
}

const WORLD_SCALE = 1 / 25;

export function RicochetDuel3D({
  playerId,
  players,
  arenaW,
  arenaH,
  walls,
  netRef,
  aimAngleRef,
  onMouseAim,
}: RicochetDuel3DProps) {
  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;

  const beansRef = useRef<
    Map<
      number,
      { bean: BeanCharacter3D; laserLine: THREE.Mesh; prevX: number; prevZ: number }
    >
  >(new Map());
  const bulletMeshesRef = useRef<THREE.Mesh[]>([]);
  const raycasterRef = useRef(new THREE.Raycaster());
  const aimPlaneRef = useRef(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8));

  const to3DX = (wx: number) => (wx - arenaW / 2) * WORLD_SCALE;
  const to3DZ = (wy: number) => (wy - arenaH / 2) * WORLD_SCALE;

  const handleSetup = (ctx: Semi3DContext) => {
    const w3d = arenaW * WORLD_SCALE;
    const h3d = arenaH * WORLD_SCALE;

    // Arena Floor
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w3d, 0.8, h3d),
      new THREE.MeshStandardMaterial({
        color: 0x0d1527,
        roughness: 0.45,
        metalness: 0.2,
      })
    );
    floor.position.y = -0.4;
    floor.receiveShadow = true;
    ctx.scene.add(floor);

    const grid = new THREE.GridHelper(Math.max(w3d, h3d), 18, 0x1e293b, 0x162036);
    grid.position.y = 0.02;
    ctx.scene.add(grid);

    // Raised Neon Perimeter Walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xbe185d,
      emissive: 0xf472b6,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });
    const wallH = 1.4;
    const thick = 0.6;
    const borders: [number, number, number, number][] = [
      [0, -h3d / 2 - thick / 2, w3d + thick * 2, thick],
      [0, h3d / 2 + thick / 2, w3d + thick * 2, thick],
      [-w3d / 2 - thick / 2, 0, thick, h3d],
      [w3d / 2 + thick / 2, 0, thick, h3d],
    ];
    for (const [bx, bz, bw, bd] of borders) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(bw, wallH, bd), wallMat);
      m.position.set(bx, wallH / 2 - 0.1, bz);
      m.castShadow = true;
      ctx.scene.add(m);
    }

    // Obstacle Blocks
    const obsMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: 0x0369a1,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.35,
    });
    const capMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    for (const wall of walls) {
      const bw = wall.w * WORLD_SCALE;
      const bd = wall.h * WORLD_SCALE;
      const cx = to3DX(wall.x + wall.w / 2);
      const cz = to3DZ(wall.y + wall.h / 2);
      const block = new THREE.Mesh(new THREE.BoxGeometry(bw, 2.1, bd), obsMat);
      block.position.set(cx, 1.05, cz);
      block.castShadow = true;
      block.receiveShadow = true;
      ctx.scene.add(block);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.94, 0.08, bd * 0.94), capMat);
      cap.position.set(cx, 2.12, cz);
      ctx.scene.add(cap);
    }

    return () => {
      beansRef.current.clear();
      bulletMeshesRef.current = [];
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number) => {
    const sync = netRef.current;

    // Sync Players + Laser Sights
    const presentIds = new Set<number>();
    let camX = 0;
    let camZ = 0;

    for (const [id, qx, qy, qAngle, , alive] of sync.players) {
      if (!alive) continue;
      presentIds.add(id);

      const wx = to3DX(qx / 10);
      const wz = to3DZ(qy / 10);
      const ang = id === playerId ? aimAngleRef.current : qAngle / 1000;
      const yaw = Math.atan2(Math.cos(ang), Math.sin(ang));

      let entry = beansRef.current.get(id);
      if (!entry) {
        const meta = playersMetaRef.current.find((p) => p.id === id);
        const pal = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
        const bean = new BeanCharacter3D({
          name: meta?.name ?? `P${id}`,
          colorHex: pal.fill,
          isSelf: id === playerId,
        });
        ctx.scene.add(bean.root);

        const laserGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.2, 8);
        laserGeo.rotateX(Math.PI / 2);
        const laserMat = new THREE.MeshBasicMaterial({
          color: id === playerId ? 0xf472b6 : 0xf8fafc,
          transparent: true,
          opacity: 0.78,
        });
        const laserLine = new THREE.Mesh(laserGeo, laserMat);
        ctx.scene.add(laserLine);

        entry = { bean, laserLine, prevX: wx, prevZ: wz };
        beansRef.current.set(id, entry);
      }

      const vx = (wx - entry.prevX) / Math.max(0.001, dt);
      const vz = (wz - entry.prevZ) / Math.max(0.001, dt);
      entry.prevX = wx;
      entry.prevZ = wz;

      entry.bean.update({ x: wx, z: wz, vx, vz, yaw, dt });
      entry.laserLine.position.set(
        wx + Math.cos(ang) * 1.4,
        0.95,
        wz + Math.sin(ang) * 1.4
      );
      entry.laserLine.rotation.y = yaw;

      if (id === playerId) {
        camX = wx * 0.25;
        camZ = wz * 0.25;
      }
    }

    for (const [id, entry] of beansRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(entry.bean.root);
        ctx.scene.remove(entry.laserLine);
        disposeObject3D(entry.bean.root);
        disposeObject3D(entry.laserLine);
        beansRef.current.delete(id);
      }
    }

    // Sync Glowing Cylindrical Laser Bolts
    const bullets = sync.bullets ?? [];
    while (bulletMeshesRef.current.length < bullets.length) {
      const boltGeo = new THREE.CylinderGeometry(0.18, 0.18, 1.1, 10);
      boltGeo.rotateX(Math.PI / 2);
      const boltMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const bolt = new THREE.Mesh(boltGeo, boltMat);
      ctx.scene.add(bolt);
      bulletMeshesRef.current.push(bolt);
    }

    for (let i = 0; i < bulletMeshesRef.current.length; i++) {
      const bolt = bulletMeshesRef.current[i];
      if (i >= bullets.length) {
        bolt.visible = false;
        continue;
      }
      bolt.visible = true;
      const [ownerId, qx, qy, qvx, qvy] = bullets[i];
      const meta = playersMetaRef.current.find((p) => p.id === ownerId);
      const pal = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
      (bolt.material as THREE.MeshBasicMaterial).color.set(pal.fill);
      bolt.position.set(to3DX(qx / 10), 0.9, to3DZ(qy / 10));
      bolt.rotation.y = Math.atan2(qvx, qvy);
    }

    ctx.setCameraGoal({
      targetX: camX,
      targetY: 0,
      targetZ: camZ,
      distance: 34,
      pitchDeg: 54,
    });
  };

  const raycastMouseWorld = (e: React.PointerEvent<HTMLDivElement>, ctx: Semi3DContext, fire: boolean) => {
    if (e.pointerType !== 'mouse') return;
    const rect = ctx.container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycasterRef.current.setFromCamera(ndc, ctx.camera);
    const hit = new THREE.Vector3();
    if (raycasterRef.current.ray.intersectPlane(aimPlaneRef.current, hit)) {
      const wx = hit.x / WORLD_SCALE + arenaW / 2;
      const wy = hit.z / WORLD_SCALE + arenaH / 2;
      onMouseAim(wx, wy, fire);
    }
  };

  return (
    <Semi3DStage
      skyColors={['#090d1f', '#1e1b4b', '#831843']}
      fogColor="#0c1026"
      fogDensity={0.008}
      initialCamera={{ targetX: 0, targetY: 0, targetZ: 0, distance: 34, pitchDeg: 54 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
      onPointerMove={(e, ctx) => raycastMouseWorld(e, ctx, false)}
      onPointerDown={(e, ctx) => raycastMouseWorld(e, ctx, true)}
    />
  );
}
