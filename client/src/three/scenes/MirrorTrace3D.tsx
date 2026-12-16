import { useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { PLAYER_PALETTE } from '@shared/games';
import type { MirrorTraceSyncPayload } from '@shared/arenaProtocols';
import type { RoomPlayerInfo } from '@shared/protocol';
import { BeanCharacter3D } from '../BeanCharacter3D';
import { disposeObject3D, Semi3DStage, type Semi3DContext } from '../Semi3DStage';

interface MirrorTrace3DProps {
  playerId: number;
  players: RoomPlayerInfo[];
  netRef: MutableRefObject<MirrorTraceSyncPayload>;
  sampleTrackCenter: (y: number) => number;
}

const SEGMENTS = 36;
const SEG_LEN = 1.05;
const X_SCALE = 0.026;
const WY_PER_SEG = 26;

export function MirrorTrace3D({
  playerId,
  players,
  netRef,
  sampleTrackCenter,
}: MirrorTrace3DProps) {
  const playersMetaRef = useRef(players);
  playersMetaRef.current = players;

  const trackDeckRef = useRef<
    { deck: THREE.Mesh; railL: THREE.Mesh; railR: THREE.Mesh; railMat: THREE.MeshBasicMaterial }[]
  >([]);
  const beansRef = useRef<Map<number, { bean: BeanCharacter3D; prevX: number }>>(new Map());

  const handleSetup = (ctx: Semi3DContext) => {
    const segs: {
      deck: THREE.Mesh;
      railL: THREE.Mesh;
      railR: THREE.Mesh;
      railMat: THREE.MeshBasicMaterial;
    }[] = [];

    const deckGeo = new THREE.BoxGeometry(1, 0.45, SEG_LEN * 1.06);
    const railGeo = new THREE.BoxGeometry(0.28, 0.55, SEG_LEN * 1.08);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.45,
      metalness: 0.2,
    });
    const railMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

    for (let i = 0; i < SEGMENTS; i++) {
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.receiveShadow = true;
      const railL = new THREE.Mesh(railGeo, railMat);
      const railR = new THREE.Mesh(railGeo, railMat);
      ctx.scene.add(deck, railL, railR);
      segs.push({ deck, railL, railR, railMat });
    }
    trackDeckRef.current = segs;

    return () => {
      trackDeckRef.current = [];
      beansRef.current.clear();
    };
  };

  const handleFrame = (ctx: Semi3DContext, dt: number) => {
    const { scrollY, halfWidth, trackMirrored, players: netPlayers } = netRef.current;
    const mirrorSign = trackMirrored ? -1 : 1;
    const width3D = halfWidth * 2 * X_SCALE;

    const segs = trackDeckRef.current;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      // Segment 0 is slightly behind player (+3.5z), extending forward into -Z
      const zPos = 3.5 - i * SEG_LEN;
      const wy = scrollY + (i - 3) * WY_PER_SEG;
      const cx = (sampleTrackCenter(wy) - 500) * X_SCALE * mirrorSign;
      const nextWy = scrollY + (i - 2) * WY_PER_SEG;
      const nextCx = (sampleTrackCenter(nextWy) - 500) * X_SCALE * mirrorSign;
      const yaw = Math.atan2(cx - nextCx, SEG_LEN);

      s.deck.position.set(cx, -0.22, zPos);
      s.deck.scale.x = width3D;
      s.deck.rotation.y = yaw;

      s.railL.position.set(cx - width3D / 2, 0.16, zPos);
      s.railL.rotation.y = yaw;
      s.railR.position.set(cx + width3D / 2, 0.16, zPos);
      s.railR.rotation.y = yaw;
      s.railMat.color.setHex(trackMirrored ? 0xf472b6 : 0xfacc15);
    }

    const presentIds = new Set<number>();
    let myX = 0;

    for (const [id, qx, alive] of netPlayers) {
      if (!alive) continue;
      presentIds.add(id);

      const wx = (qx / 10 - 500) * X_SCALE * mirrorSign;
      let entry = beansRef.current.get(id);
      if (!entry) {
        const meta = playersMetaRef.current.find((p) => p.id === id);
        const pal = PLAYER_PALETTE[(meta?.colorIndex ?? 0) % PLAYER_PALETTE.length];
        const bean = new BeanCharacter3D({
          name: meta?.name ?? `P${id}`,
          colorHex: pal.fill,
          isSelf: id === playerId,
          scale: 0.9,
        });
        ctx.scene.add(bean.root);
        entry = { bean, prevX: wx };
        beansRef.current.set(id, entry);
      }

      const vx = (wx - entry.prevX) / Math.max(0.001, dt);
      entry.prevX = wx;

      // Runner runs forward (-Z) while banking left/right
      entry.bean.update({
        x: wx,
        z: 0,
        vx,
        vz: -9.5,
        yaw: Math.PI + Math.max(-0.55, Math.min(0.55, -vx * 0.05)),
        dt,
      });

      if (id === playerId) myX = wx;
    }

    for (const [id, entry] of beansRef.current.entries()) {
      if (!presentIds.has(id)) {
        ctx.scene.remove(entry.bean.root);
        disposeObject3D(entry.bean.root);
        beansRef.current.delete(id);
      }
    }

    ctx.setCameraGoal({
      targetX: myX * 0.45,
      targetY: 0.5,
      targetZ: -8.5,
      distance: 18,
      pitchDeg: 40,
    });
  };

  return (
    <Semi3DStage
      skyColors={['#060918', '#311042', '#701a75']}
      fogColor="#120826"
      fogDensity={0.016}
      initialCamera={{ targetX: 0, targetY: 0.5, targetZ: -8.5, distance: 18, pitchDeg: 40 }}
      onSetup={handleSetup}
      onFrame={handleFrame}
    />
  );
}
