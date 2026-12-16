import * as THREE from 'three';

export interface BeanUpdateParams {
  x: number;
  z: number;
  y?: number;
  vx?: number;
  vz?: number;
  yaw?: number;
  dt: number;
  isDashing?: boolean;
  isStunned?: boolean;
  hopProgress?: number; // 0..1 triggers squash-and-stretch arc
  scale?: number;
}

function createNameTagSprite(name: string, isSelf: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = isSelf ? 'rgba(6, 182, 212, 0.88)' : 'rgba(15, 23, 42, 0.82)';
    ctx.strokeStyle = isSelf ? '#ffffff' : 'rgba(148, 163, 184, 0.6)';
    ctx.lineWidth = 3;
    const rx = 18;
    const ry = 10;
    const rw = 220;
    const rh = 42;
    const rad = 16;
    ctx.beginPath();
    ctx.moveTo(rx + rad, ry);
    ctx.lineTo(rx + rw - rad, ry);
    ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad);
    ctx.lineTo(rx + rw, ry + rh - rad);
    ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh);
    ctx.lineTo(rx + rad, ry + rh);
    ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
    ctx.lineTo(rx, ry + rad);
    ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 24px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isSelf ? '#020617' : '#f8fafc';
    ctx.fillText(name.slice(0, 12), 128, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.58, 1);
  sprite.position.set(0, 2.35, 0);
  sprite.renderOrder = 20;
  return sprite;
}

/**
 * Reusable Stumble-style Bean Character:
 * - Capsule body in player/team color + belly highlight
 * - Glossy dark visor + expressive white eyes
 * - Swinging hands & feet driven by horizontal velocity
 * - Squash-and-stretch jump/hop arc & knockback tumble tilt
 * - Contact shadow disc & floating name tag sprite
 */
export class BeanCharacter3D {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly leftHand: THREE.Mesh;
  private readonly rightHand: THREE.Mesh;
  private readonly leftFoot: THREE.Mesh;
  private readonly rightFoot: THREE.Mesh;
  private readonly ringMesh: THREE.Mesh;
  private readonly shadowMesh: THREE.Mesh;
  private walkPhase = 0;
  private currentYaw = 0;

  constructor(options: {
    name: string;
    colorHex: string;
    isSelf?: boolean;
    scale?: number;
  }) {
    const color = new THREE.Color(options.colorHex);
    const bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.35,
      metalness: 0.12,
    });
    const limbMat = new THREE.MeshStandardMaterial({
      color: color.clone().offsetHSL(0, 0, 0.08),
      roughness: 0.4,
      metalness: 0.1,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.15,
      metalness: 0.6,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Ground contact shadow disc
    const shadowGeo = new THREE.CircleGeometry(0.62, 20);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.y = 0.03;
    this.root.add(this.shadowMesh);

    // Self highlight ring on ground
    const ringGeo = new THREE.RingGeometry(0.62, 0.78, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: options.isSelf ? 0xffffff : color,
      transparent: true,
      opacity: options.isSelf ? 0.85 : 0.3,
      side: THREE.DoubleSide,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, ringMat);
    this.ringMesh.position.y = 0.04;
    this.root.add(this.ringMesh);

    this.root.add(this.bodyPivot);

    // Capsule torso/head
    const torsoGeo = new THREE.CapsuleGeometry(0.45, 0.62, 8, 16);
    const torso = new THREE.Mesh(torsoGeo, bodyMat);
    torso.position.y = 0.88;
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyPivot.add(torso);

    // Glossy Visor (+Z forward)
    const visorGeo = new THREE.BoxGeometry(0.56, 0.25, 0.24);
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.08, 0.34);
    this.bodyPivot.add(visor);

    // Expressive white eyes
    const eyeGeo = new THREE.SphereGeometry(0.065, 10, 10);
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.14, 1.09, 0.45);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeR.position.set(0.14, 1.09, 0.45);
    this.bodyPivot.add(eyeL, eyeR);

    // Swinging hands
    const handGeo = new THREE.SphereGeometry(0.15, 10, 10);
    this.leftHand = new THREE.Mesh(handGeo, limbMat);
    this.leftHand.position.set(-0.56, 0.8, 0.05);
    this.leftHand.castShadow = true;
    this.rightHand = new THREE.Mesh(handGeo, limbMat);
    this.rightHand.position.set(0.56, 0.8, 0.05);
    this.rightHand.castShadow = true;
    this.bodyPivot.add(this.leftHand, this.rightHand);

    // Swinging feet
    const footGeo = new THREE.SphereGeometry(0.17, 10, 10);
    footGeo.scale(0.95, 0.72, 1.25);
    this.leftFoot = new THREE.Mesh(footGeo, limbMat);
    this.leftFoot.position.set(-0.22, 0.16, 0.05);
    this.leftFoot.castShadow = true;
    this.rightFoot = new THREE.Mesh(footGeo, limbMat);
    this.rightFoot.position.set(0.22, 0.16, 0.05);
    this.rightFoot.castShadow = true;
    this.bodyPivot.add(this.leftFoot, this.rightFoot);

    if (options.name) {
      const tag = createNameTagSprite(options.name, Boolean(options.isSelf));
      this.root.add(tag);
    }

    if (options.scale) {
      this.root.scale.setScalar(options.scale);
    }
  }

  public update(params: BeanUpdateParams): void {
    const {
      x,
      z,
      y = 0,
      vx = 0,
      vz = 0,
      yaw,
      dt,
      isDashing = false,
      isStunned = false,
      hopProgress,
    } = params;

    this.root.position.set(x, 0, z);

    // Facing direction from explicit yaw or velocity
    const speed = Math.hypot(vx, vz);
    let targetYaw = this.currentYaw;
    if (yaw !== undefined) {
      targetYaw = yaw;
    } else if (speed > 0.25) {
      targetYaw = Math.atan2(vx, vz);
    }
    let deltaYaw = targetYaw - this.currentYaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    this.currentYaw += deltaYaw * Math.min(1, dt * 14);
    this.bodyPivot.rotation.y = this.currentYaw;

    // Velocity-driven limb swing + bounce
    const swingRate = isDashing ? 18 : 11;
    const activeSpeed = Math.min(1.3, speed / 8);
    if (speed > 0.2 || isDashing) {
      this.walkPhase += dt * swingRate * (0.45 + activeSpeed);
    } else {
      this.walkPhase *= Math.max(0, 1 - dt * 8);
    }
    const swingAmp = Math.min(0.45, 0.12 + activeSpeed * 0.34);
    const swing = Math.sin(this.walkPhase) * swingAmp;
    this.leftHand.position.z = 0.05 + swing;
    this.rightHand.position.z = 0.05 - swing;
    this.leftFoot.position.z = 0.05 - swing * 0.9;
    this.rightFoot.position.z = 0.05 + swing * 0.9;

    // Squash-and-stretch hop arc or dash lean
    let hopY = y;
    let sx = 1;
    let sy = 1;
    if (hopProgress !== undefined && hopProgress > 0 && hopProgress < 1) {
      const arc = Math.sin(hopProgress * Math.PI);
      hopY += arc * 0.85;
      sy = 1 + arc * 0.16;
      sx = 1 - arc * 0.08;
    } else if (isDashing) {
      sy = 0.86;
      sx = 1.14;
      hopY += 0.22;
    } else if (speed > 0.3) {
      const bob = Math.abs(Math.sin(this.walkPhase)) * 0.1;
      hopY += bob;
    }

    this.bodyPivot.position.y = hopY;
    this.bodyPivot.scale.set(sx, sy, sx);

    // Forward lean or knockback tumble tilt
    if (isStunned) {
      this.bodyPivot.rotation.x = Math.sin(this.walkPhase * 1.8) * 0.55;
      this.bodyPivot.rotation.z = Math.cos(this.walkPhase * 1.8) * 0.55;
    } else {
      const lean = isDashing ? 0.34 : Math.min(0.2, speed * 0.022);
      this.bodyPivot.rotation.x = lean;
      this.bodyPivot.rotation.z = 0;
    }

    // Contact shadow shrinks as bean hops higher
    const shadowScale = Math.max(0.45, 1 - hopY * 0.2);
    this.shadowMesh.scale.setScalar(shadowScale);
    this.ringMesh.visible = hopY < 0.8;
  }
}
