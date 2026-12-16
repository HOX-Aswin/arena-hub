import { useRef } from 'react';
import * as THREE from 'three';
import type { LudoSyncPayload } from '@shared/arenaProtocols';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

const SEAT_HEX = ['#ef4444', '#22c55e', '#eab308', '#3b82f6'] as const;
const SEAT_START_OFFSETS = [0, 13, 26, 39] as const;
const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const STAR_SQUARES = new Set([8, 21, 34, 47]);

const MAIN_TRACK: [number, number][] = [
  [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0], [8, 0],
  [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7], [14, 8],
  [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14], [6, 14],
  [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7], [0, 6],
];

const HOME_COLUMNS: [number, number][][] = [
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
];

const GOAL_CELLS: [number, number][] = [
  [6.45, 7.5],
  [7.5, 6.45],
  [8.55, 7.5],
  [7.5, 8.55],
];

const YARD_SLOTS_CELL: [number, number][][] = [
  [[1.95, 1.95], [4.05, 1.95], [1.95, 4.05], [4.05, 4.05]],
  [[10.95, 1.95], [13.05, 1.95], [10.95, 4.05], [13.05, 4.05]],
  [[10.95, 10.95], [13.05, 10.95], [10.95, 13.05], [13.05, 13.05]],
  [[1.95, 10.95], [4.05, 10.95], [1.95, 13.05], [4.05, 13.05]],
];

const CELL = 1.4;

function cellToWorld(col: number, row: number): [number, number] {
  return [(col - 7) * CELL, (row - 7) * CELL];
}

function getTokenWorld(seat: number, tokenIdx: number, progress: number): [number, number] {
  if (progress === -1) {
    const [cx, cy] = YARD_SLOTS_CELL[seat]?.[tokenIdx % 4] ?? [2, 2];
    return cellToWorld(cx - 0.5, cy - 0.5);
  }
  if (progress >= 0 && progress <= 50) {
    const gIdx = (SEAT_START_OFFSETS[seat] + progress) % 52;
    const [col, row] = MAIN_TRACK[gIdx];
    return cellToWorld(col, row);
  }
  if (progress >= 51 && progress <= 55) {
    const [col, row] = HOME_COLUMNS[seat][progress - 51];
    return cellToWorld(col, row);
  }
  const [gx, gy] = GOAL_CELLS[seat] ?? [7.5, 7.5];
  return cellToWorld(gx - 0.5, gy - 0.5);
}

interface LudoArena3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  sync: LudoSyncPayload;
  canMove: boolean;
  onMoveToken: (tokenIdx: number) => void;
}

export function LudoArena3D({
  playerId,
  players,
  sync,
  canMove,
  onMoveToken,
}: LudoArena3DProps) {
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const playersRef = useRef(players);
  playersRef.current = players;
  const canMoveRef = useRef(canMove);
  canMoveRef.current = canMove;
  const onMoveRef = useRef(onMoveToken);
  onMoveRef.current = onMoveToken;

  const pawnsRef = useRef<
    Map<
      string,
      {
        bean: BeanCharacter3D;
        halo: THREE.Mesh;
        hitMesh: THREE.Mesh;
        tokenIdx: number;
        curX: number;
        curZ: number;
        startX: number;
        startZ: number;
        goalX: number;
        goalZ: number;
        hopT: number;
      }
    >
  >(new Map());

  const dieMeshRef = useRef<THREE.Mesh | null>(null);
  const lastDiceRef = useRef(0);
  const dieSpinRef = useRef(0);
  const raycasterRef = useRef(new THREE.Raycaster());

  const handleSetup = (ctx: Semi3DContext) => {
    // Tabletop Plinth
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(15 * CELL + 1.4, 0.9, 15 * CELL + 1.4),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.2 })
    );
    plinth.position.y = -0.5;
    plinth.receiveShadow = true;
    ctx.scene.add(plinth);

    const tileGeo = new THREE.BoxGeometry(CELL * 0.93, 0.24, CELL * 0.93);
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 });
    const safeMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x1e293b,
      roughness: 0.35,
    });
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });

    // Main Track
    for (let idx = 0; idx < MAIN_TRACK.length; idx++) {
      const [col, row] = MAIN_TRACK[idx];
      const [wx, wz] = cellToWorld(col, row);
      const startSeat = SEAT_START_OFFSETS.indexOf(idx as 0 | 13 | 26 | 39);
      const mat =
        startSeat !== -1
          ? new THREE.MeshStandardMaterial({ color: SEAT_HEX[startSeat], roughness: 0.35 })
          : SAFE_SQUARES.has(idx)
          ? safeMat
          : whiteMat;
      const tile = new THREE.Mesh(tileGeo, mat);
      tile.position.set(wx, 0.02, wz);
      tile.receiveShadow = true;
      ctx.scene.add(tile);

      if (STAR_SQUARES.has(idx) || startSeat !== -1) {
        const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), starMat);
        star.position.set(wx, 0.16, wz);
        ctx.scene.add(star);
      }
    }

    // Home Columns
    for (let s = 0; s < HOME_COLUMNS.length; s++) {
      const hMat = new THREE.MeshStandardMaterial({
        color: SEAT_HEX[s],
        emissive: SEAT_HEX[s],
        emissiveIntensity: 0.15,
        roughness: 0.35,
      });
      for (const [col, row] of HOME_COLUMNS[s]) {
        const [wx, wz] = cellToWorld(col, row);
        const tile = new THREE.Mesh(tileGeo, hMat);
        tile.position.set(wx, 0.04, wz);
        tile.receiveShadow = true;
        ctx.scene.add(tile);
      }
    }

    // 4 Corner Yards
    const yardOffsets: [number, number][] = [
      [-4.5 * CELL, -4.5 * CELL],
      [4.5 * CELL, -4.5 * CELL],
      [4.5 * CELL, 4.5 * CELL],
      [-4.5 * CELL, 4.5 * CELL],
    ];
    for (let s = 0; s < 4; s++) {
      const [yx, yz] = yardOffsets[s];
      const yBox = new THREE.Mesh(
        new THREE.BoxGeometry(6 * CELL - 0.1, 0.32, 6 * CELL - 0.1),
        new THREE.MeshStandardMaterial({ color: SEAT_HEX[s], roughness: 0.4 })
      );
      yBox.position.set(yx, 0.06, yz);
      yBox.receiveShadow = true;
      ctx.scene.add(yBox);

      const inner = new THREE.Mesh(
        new THREE.BoxGeometry(4.2 * CELL, 0.38, 4.2 * CELL),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 })
      );
      inner.position.set(yx, 0.07, yz);
      inner.receiveShadow = true;
      ctx.scene.add(inner);
    }

    // Center Goal Pyramid
    const goalPrism = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 2.2, 0.85, 4),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 0.35,
        roughness: 0.25,
      })
    );
    goalPrism.rotation.y = Math.PI / 4;
    goalPrism.position.set(0, 0.42, 0);
    goalPrism.castShadow = true;
    ctx.scene.add(goalPrism);

    // Floating 3D Tumbling Die above board corner
    const die = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 1.5, 1.5),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.22, metalness: 0.1 })
    );
    die.position.set(0, 2.2, -12.2);
    die.castShadow = true;
    ctx.scene.add(die);
    dieMeshRef.current = die;

    return () => {
      pawnsRef.current.clear();
      dieMeshRef.current = null;
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number, elapsed: number) => {
    const s = syncRef.current;

    if (s.dice !== lastDiceRef.current && s.dice > 0) {
      lastDiceRef.current = s.dice;
      dieSpinRef.current = 0.65;
    }
    if (dieMeshRef.current) {
      if (dieSpinRef.current > 0) {
        dieSpinRef.current = Math.max(0, dieSpinRef.current - dt);
        dieMeshRef.current.rotation.x += dt * 14;
        dieMeshRef.current.rotation.y += dt * 18;
        dieMeshRef.current.position.y = 2.4 + Math.sin(dieSpinRef.current * 10) * 0.7;
      } else {
        dieMeshRef.current.rotation.y = Math.sin(elapsed * 1.4) * 0.25;
        dieMeshRef.current.position.y = 2.0 + Math.sin(elapsed * 2.5) * 0.15;
      }
    }

    const activeKeys = new Set<string>();
    const movableSet = new Set(s.movableTokens);
    const CLUSTER: [number, number][] = [
      [-0.22, -0.22],
      [0.22, -0.22],
      [-0.22, 0.22],
      [0.22, 0.22],
    ];

    // Group tokens sharing same target cell
    const coordsRaw: { lp: (typeof s.players)[number]; idx: number; wx: number; wz: number; ckey: string }[] = [];
    for (const lp of s.players) {
      for (let idx = 0; idx < lp.tokens.length; idx++) {
        const prog = lp.tokens[idx];
        const [wx, wz] = getTokenWorld(lp.seat, idx, prog);
        const ckey = prog === -1 ? `y-${lp.seat}-${idx}` : `${Math.round(wx * 10)}-${Math.round(wz * 10)}`;
        coordsRaw.push({ lp, idx, wx, wz, ckey });
      }
    }
    const groups = new Map<string, typeof coordsRaw>();
    for (const c of coordsRaw) {
      const list = groups.get(c.ckey) ?? [];
      list.push(c);
      groups.set(c.ckey, list);
    }

    for (const item of coordsRaw) {
      const { lp, idx } = item;
      const group = groups.get(item.ckey) ?? [item];
      let targetX = item.wx;
      let targetZ = item.wz;
      if (group.length > 1 && lp.tokens[idx] !== -1) {
        const gIdx = group.indexOf(item);
        const [ox, oz] = CLUSTER[gIdx % CLUSTER.length];
        targetX += ox;
        targetZ += oz;
      }

      const key = `${lp.playerId}-${idx}`;
      activeKeys.add(key);

      let entry = pawnsRef.current.get(key);
      if (!entry) {
        const meta = playersRef.current.find((p) => p.id === lp.playerId);
        const bean = new BeanCharacter3D({
          name: idx === 0 ? meta?.name ?? `P${lp.playerId}` : '',
          colorHex: SEAT_HEX[lp.seat] ?? SEAT_HEX[0],
          isSelf: lp.playerId === playerId,
          scale: 0.56,
        });
        ctx.scene.add(bean.root);

        const halo = new THREE.Mesh(
          new THREE.RingGeometry(0.45, 0.65, 24),
          new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
        );
        halo.rotation.x = -Math.PI / 2;
        halo.position.y = 0.25;
        halo.visible = false;
        ctx.scene.add(halo);

        const hitMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.62, 0.62, 1.5, 12),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hitMesh.userData = { tokenIdx: idx, ownerId: lp.playerId };
        ctx.scene.add(hitMesh);

        entry = {
          bean,
          halo,
          hitMesh,
          tokenIdx: idx,
          curX: targetX,
          curZ: targetZ,
          startX: targetX,
          startZ: targetZ,
          goalX: targetX,
          goalZ: targetZ,
          hopT: 1,
        };
        pawnsRef.current.set(key, entry);
      }

      if (Math.hypot(targetX - entry.goalX, targetZ - entry.goalZ) > 0.05) {
        entry.startX = entry.curX;
        entry.startZ = entry.curZ;
        entry.goalX = targetX;
        entry.goalZ = targetZ;
        entry.hopT = 0;
      }

      if (entry.hopT < 1) {
        entry.hopT = Math.min(1, entry.hopT + dt * 3.8);
        entry.curX = entry.startX + (entry.goalX - entry.startX) * entry.hopT;
        entry.curZ = entry.startZ + (entry.goalZ - entry.startZ) * entry.hopT;
      }

      const isMovable = canMoveRef.current && lp.playerId === playerId && movableSet.has(idx);
      entry.halo.visible = isMovable;
      if (isMovable) {
        entry.halo.position.set(entry.curX, 0.26, entry.curZ);
        entry.halo.scale.setScalar(1 + Math.sin(elapsed * 9) * 0.22);
      }
      entry.hitMesh.position.set(entry.curX, 0.75, entry.curZ);

      const prog = lp.tokens[idx];
      const baseY = prog === -1 ? 0.22 : 0.16;
      entry.bean.update({
        x: entry.curX,
        z: entry.curZ,
        y: baseY,
        vx: entry.hopT < 1 ? (entry.goalX - entry.startX) * 2 : 0,
        vz: entry.hopT < 1 ? (entry.goalZ - entry.startZ) * 2 : 0,
        hopProgress: entry.hopT < 1 ? entry.hopT : undefined,
        dt,
      });
    }

    for (const [k, entry] of pawnsRef.current.entries()) {
      if (!activeKeys.has(k)) {
        ctx.scene.remove(entry.bean.root, entry.halo, entry.hitMesh);
        disposeObject3D(entry.bean.root);
        disposeObject3D(entry.halo);
        disposeObject3D(entry.hitMesh);
        pawnsRef.current.delete(k);
      }
    }

    ctx.setCameraGoal({
      targetX: 0,
      targetY: 0,
      targetZ: 0.4,
      distance: 29,
      pitchDeg: 52,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, ctx: Semi3DContext) => {
    if (!canMoveRef.current) return;
    const rect = ctx.container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycasterRef.current.setFromCamera(ndc, ctx.camera);
    const hits = raycasterRef.current.intersectObjects(
      Array.from(pawnsRef.current.values())
        .filter((p) => p.hitMesh.userData.ownerId === playerId)
        .map((p) => p.hitMesh),
      false
    );
    if (hits.length > 0) {
      const idx = Number(hits[0].object.userData.tokenIdx);
      if (syncRef.current.movableTokens.includes(idx)) {
        onMoveRef.current(idx);
      }
    }
  };

  return (
    <Semi3DStage
      skyColors={['#0c152d', '#1e293b', '#334155']}
      fogColor="#0f172a"
      fogDensity={0.006}
      initialCamera={{ targetX: 0, targetY: 0, targetZ: 0.4, distance: 29, pitchDeg: 52 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
      onPointerDown={handlePointerDown}
    />
  );
}
