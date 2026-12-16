import { useRef } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { SerpentClimbSyncPayload } from '@shared/arenaProtocols';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

const CELL = 1.9;

function tileToWorld(tile: number): [number, number] {
  if (tile <= 0) return [(-4.8) * CELL, (4.8) * CELL];
  const clamped = Math.min(100, Math.max(1, tile));
  const zero = clamped - 1;
  const rowFromBottom = Math.floor(zero / 10);
  const row = 9 - rowFromBottom;
  const colInRow = zero % 10;
  const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
  return [(col - 4.5) * CELL, (row - 4.5) * CELL];
}

function createTileNumberLabel(num: number): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.font = 'bold 26px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = num === 100 ? '#fde047' : num === 1 ? '#6ee7b7' : 'rgba(226, 232, 240, 0.72)';
    ctx.fillText(String(num), 32, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(CELL * 0.75, CELL * 0.75),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

interface SerpentClimb3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  sync: SerpentClimbSyncPayload;
  animOverride: {
    playerId: number;
    x: number; // 0..1000 SVG unit
    y: number; // 0..1000 SVG unit
    durationMs: number;
  } | null;
}

const SNAKE_HEX = [0xf43f5e, 0xa855f7, 0xec4899, 0xfb7185];

export function SerpentClimb3D({
  playerId,
  players,
  sync,
  animOverride,
}: SerpentClimb3DProps) {
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const playersRef = useRef(players);
  playersRef.current = players;
  const animRef = useRef(animOverride);
  animRef.current = animOverride;

  const linksBuiltRef = useRef(false);
  const linksGroupRef = useRef<THREE.Group | null>(null);
  const dieMeshRef = useRef<THREE.Mesh | null>(null);
  const lastDiceRef = useRef(0);
  const dieSpinRef = useRef(0);
  const pawnsRef = useRef<
    Map<
      number,
      {
        bean: BeanCharacter3D;
        curX: number;
        curZ: number;
        hopT: number;
      }
    >
  >(new Map());

  const buildLaddersAndSnakes = (ctx: Semi3DContext, s: SerpentClimbSyncPayload) => {
    if (s.ladders.length === 0 && s.snakes.length === 0) return;
    if (linksGroupRef.current) {
      ctx.scene.remove(linksGroupRef.current);
      disposeObject3D(linksGroupRef.current);
    }

    const grp = new THREE.Group();
    const railMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.35 });
    const rungMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.35 });

    // 3D Ladders
    for (const l of s.ladders) {
      const [x1, z1] = tileToWorld(l.from);
      const [x2, z2] = tileToWorld(l.to);
      const p1 = new THREE.Vector3(x1, 0.28, z1);
      const p2 = new THREE.Vector3(x2, 0.36, z2);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      const perp = new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(0.28);

      const railGeo = new THREE.CylinderGeometry(0.08, 0.08, len, 8);
      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize()
      );

      for (const sign of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.copy(mid).addScaledVector(perp, sign);
        rail.quaternion.copy(quat);
        rail.castShadow = true;
        grp.add(rail);
      }

      const rungCount = Math.max(3, Math.floor(len / 0.8));
      const rungGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.56, 8);
      const rungQuat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        perp.clone().normalize()
      );
      for (let i = 1; i < rungCount; i++) {
        const rPos = new THREE.Vector3().lerpVectors(p1, p2, i / rungCount);
        const rung = new THREE.Mesh(rungGeo, rungMat);
        rung.position.copy(rPos);
        rung.quaternion.copy(rungQuat);
        grp.add(rung);
      }
    }

    // 3D Curved Snakes
    s.snakes.forEach((snk, idx) => {
      const [x1, z1] = tileToWorld(snk.from);
      const [x2, z2] = tileToWorld(snk.to);
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * 0.85;
      const nz = (dx / len) * 0.85;

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x1, 0.34, z1),
        new THREE.Vector3(x1 + dx * 0.33 + nx, 0.44, z1 + dz * 0.33 + nz),
        new THREE.Vector3(x1 + dx * 0.66 - nx, 0.44, z1 + dz * 0.66 - nz),
        new THREE.Vector3(x2, 0.24, z2),
      ]);
      const col = SNAKE_HEX[idx % SNAKE_HEX.length];
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 24, 0.16, 8, false),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.3, metalness: 0.1 })
      );
      tube.castShadow = true;
      grp.add(tube);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 12, 12),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.25 })
      );
      head.position.set(x1, 0.42, z1);
      grp.add(head);
    });

    ctx.scene.add(grp);
    linksGroupRef.current = grp;
    linksBuiltRef.current = true;
  };

  const handleSetup = (ctx: Semi3DContext) => {
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(10 * CELL + 1.2, 0.9, 10 * CELL + 1.2),
      new THREE.MeshStandardMaterial({ color: 0x09111e, roughness: 0.55, metalness: 0.2 })
    );
    plinth.position.y = -0.48;
    plinth.receiveShadow = true;
    ctx.scene.add(plinth);

    const tileGeo = new THREE.BoxGeometry(CELL * 0.94, 0.22, CELL * 0.94);
    const matA = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45 });
    const matB = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 });
    const startMat = new THREE.MeshStandardMaterial({ color: 0x065f46, roughness: 0.35 });
    const goalMat = new THREE.MeshStandardMaterial({
      color: 0x92400e,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });

    for (let tile = 1; tile <= 100; tile++) {
      const zero = tile - 1;
      const rowFromBottom = Math.floor(zero / 10);
      const row = 9 - rowFromBottom;
      const colInRow = zero % 10;
      const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
      const [wx, wz] = tileToWorld(tile);
      const mat = tile === 100 ? goalMat : tile === 1 ? startMat : (row + col) % 2 === 0 ? matA : matB;
      const mesh = new THREE.Mesh(tileGeo, mat);
      mesh.position.set(wx, 0.02, wz);
      mesh.receiveShadow = true;
      ctx.scene.add(mesh);

      const label = createTileNumberLabel(tile);
      label.position.set(wx, 0.14, wz);
      ctx.scene.add(label);
    }

    const die = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 1.5, 1.5),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.22 })
    );
    die.position.set(0, 2.0, -11.4);
    die.castShadow = true;
    ctx.scene.add(die);
    dieMeshRef.current = die;

    buildLaddersAndSnakes(ctx, syncRef.current);

    return () => {
      linksBuiltRef.current = false;
      linksGroupRef.current = null;
      dieMeshRef.current = null;
      pawnsRef.current.clear();
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number, elapsed: number) => {
    const s = syncRef.current;
    if (!linksBuiltRef.current && (s.ladders.length > 0 || s.snakes.length > 0)) {
      buildLaddersAndSnakes(ctx, s);
    }

    if (s.lastDice !== lastDiceRef.current && s.lastDice > 0) {
      lastDiceRef.current = s.lastDice;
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

    const anim = animRef.current;
    const presentIds = new Set<number>();

    for (let i = 0; i < s.players.length; i++) {
      const sp = s.players[i];
      presentIds.add(sp.playerId);

      let targetX: number;
      let targetZ: number;
      const isAnim = anim?.playerId === sp.playerId;

      if (isAnim && anim) {
        targetX = (anim.x / 100 - 5.0) * CELL;
        targetZ = (anim.y / 100 - 5.0) * CELL;
      } else {
        [targetX, targetZ] = tileToWorld(sp.pos);
        const sameTile = s.players.filter((o) => o.pos === sp.pos);
        if (sameTile.length > 1) {
          const slot = sameTile.findIndex((o) => o.playerId === sp.playerId);
          const ang = (slot / sameTile.length) * Math.PI * 2;
          targetX += Math.cos(ang) * 0.38;
          targetZ += Math.sin(ang) * 0.38;
        }
      }

      let entry = pawnsRef.current.get(sp.playerId);
      if (!entry) {
        const meta = playersRef.current.find((p) => p.id === sp.playerId);
        const pal = PLAYER_PALETTE[(meta?.colorIndex ?? i) % PLAYER_PALETTE.length];
        const bean = new BeanCharacter3D({
          name: meta?.name ?? `P${sp.playerId}`,
          colorHex: pal.fill,
          isSelf: sp.playerId === playerId,
          scale: 0.62,
        });
        ctx.scene.add(bean.root);
        entry = { bean, curX: targetX, curZ: targetZ, hopT: 1 };
        pawnsRef.current.set(sp.playerId, entry);
      }

      const dist = Math.hypot(targetX - entry.curX, targetZ - entry.curZ);
      const speed = isAnim ? 10 : 7;
      const vx = (targetX - entry.curX) * speed;
      const vz = (targetZ - entry.curZ) * speed;
      entry.curX += vx * dt;
      entry.curZ += vz * dt;

      const hopping = dist > 0.12;
      if (hopping) {
        entry.hopT = (entry.hopT + dt * 4.5) % 1;
      } else {
        entry.hopT = 1;
      }

      entry.bean.update({
        x: entry.curX,
        z: entry.curZ,
        y: 0.15,
        vx,
        vz,
        hopProgress: hopping ? entry.hopT : undefined,
        dt,
      });
    }

    for (const [id, entry] of pawnsRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(entry.bean.root);
        disposeObject3D(entry.bean.root);
        pawnsRef.current.delete(id);
      }
    }

    ctx.setCameraGoal({
      targetX: 0,
      targetY: 0,
      targetZ: 0.3,
      distance: 27,
      pitchDeg: 52,
    });
  };

  return (
    <Semi3DStage
      skyColors={['#061a19', '#0f4c46', '#10b981']}
      fogColor="#06221e"
      fogDensity={0.006}
      initialCamera={{ targetX: 0, targetY: 0, targetZ: 0.3, distance: 27, pitchDeg: 52 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
    />
  );
}
