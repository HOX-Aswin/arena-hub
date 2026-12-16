import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useViewPerspective } from '../hooks/useViewPerspective';

export interface Semi3DCameraConfig {
  targetX: number;
  targetY: number;
  targetZ: number;
  distance: number;
  pitchDeg: number;
  yawDeg?: number;
  instant?: boolean;
}

export interface Semi3DContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  container: HTMLDivElement;
  setCameraGoal: (cfg: Partial<Semi3DCameraConfig>) => void;
  triggerShake: (intensity?: number) => void;
}

interface Semi3DStageProps {
  skyColors?: [string, string, string];
  fogColor?: string;
  fogDensity?: number;
  initialCamera?: Partial<Semi3DCameraConfig>;
  onSetup: (ctx: Semi3DContext) => void | (() => void);
  onFrame: (ctx: Semi3DContext, dt: number, elapsedSec: number) => void;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>, ctx: Semi3DContext) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLDivElement>, ctx: Semi3DContext) => void;
  className?: string;
}

function createSkyGradientTexture(colors: [string, string, string]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(0.55, colors[1]);
    grad.addColorStop(1, colors[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        const record = m as unknown as Record<string, unknown>;
        for (const val of Object.values(record)) {
          if (val instanceof THREE.Texture) {
            val.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/**
 * Shared Semi-3D Three.js Stage:
 * - Elevated tilted PerspectiveCamera (~50 deg pitch) with smooth follow & shake
 * - Hemisphere + shadow-casting directional light + sky-gradient backdrop
 * - Clamped pixel ratio <= 2 for locked 60 FPS on mobile
 * - Full WebGL geometry/material/texture/renderer disposal on unmount
 */
export function Semi3DStage({
  skyColors = ['#0c1944', '#1d4ed8', '#38bdf8'],
  fogColor,
  fogDensity = 0.0045,
  initialCamera,
  onSetup,
  onFrame,
  onPointerDown,
  onPointerMove,
  className = 'relative h-full w-full overflow-hidden',
}: Semi3DStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const ctxRef = useRef<Semi3DContext | null>(null);
  const { reportWebGLFailure } = useViewPerspective();

  const onSetupRef = useRef(onSetup);
  onSetupRef.current = onSetup;
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      reportWebGLFailure();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const skyTex = createSkyGradientTexture(skyColors);
    scene.background = skyTex;
    if (fogColor) {
      scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    }

    const rect = container.getBoundingClientRect();
    const aspect = Math.max(0.1, rect.width / Math.max(1, rect.height));
    const camera = new THREE.PerspectiveCamera(46, aspect, 0.5, 450);

    // Vibrant Stumble-style hemisphere + key + cool rim lighting
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 1.15);
    scene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.45);
    dirLight.position.set(18, 36, 22);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 140;
    const d = 32;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0006;
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
    rimLight.position.set(-20, 14, -22);
    scene.add(rimLight);

    const camGoal: Semi3DCameraConfig = {
      targetX: initialCamera?.targetX ?? 0,
      targetY: initialCamera?.targetY ?? 0,
      targetZ: initialCamera?.targetZ ?? 0,
      distance: initialCamera?.distance ?? 26,
      pitchDeg: initialCamera?.pitchDeg ?? 50,
      yawDeg: initialCamera?.yawDeg ?? 0,
    };
    const camCur = { ...camGoal };
    let shakeIntensity = 0;

    const applyCameraPose = (pose: Semi3DCameraConfig, shakeOffset: [number, number, number]) => {
      const pitchRad = THREE.MathUtils.degToRad(Math.max(15, Math.min(82, pose.pitchDeg)));
      const yawRad = THREE.MathUtils.degToRad(pose.yawDeg ?? 0);
      const horiz = Math.cos(pitchRad) * pose.distance;
      const vert = Math.sin(pitchRad) * pose.distance;

      camera.position.set(
        pose.targetX + Math.sin(yawRad) * horiz + shakeOffset[0],
        pose.targetY + vert + shakeOffset[1],
        pose.targetZ + Math.cos(yawRad) * horiz + shakeOffset[2]
      );
      camera.lookAt(
        pose.targetX + shakeOffset[0] * 0.4,
        pose.targetY + shakeOffset[1] * 0.4,
        pose.targetZ + shakeOffset[2] * 0.4
      );
    };

    applyCameraPose(camCur, [0, 0, 0]);

    const ctx: Semi3DContext = {
      scene,
      camera,
      renderer,
      container,
      setCameraGoal: (cfg) => {
        Object.assign(camGoal, cfg);
        if (cfg.instant) {
          Object.assign(camCur, camGoal);
          applyCameraPose(camCur, [0, 0, 0]);
        }
      },
      triggerShake: (intensity = 0.45) => {
        shakeIntensity = Math.max(shakeIntensity, intensity);
      },
    };
    ctxRef.current = ctx;

    const resize = () => {
      const r = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(r.width));
      const h = Math.max(1, Math.floor(r.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const userCleanup = onSetupRef.current(ctx);

    let rafId = 0;
    let lastNow = performance.now();
    const startNow = lastNow;

    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      const elapsedSec = (now - startNow) / 1000;

      onFrameRef.current(ctx, dt, elapsedSec);

      // Smoothly follow camera target
      const followRate = 1 - Math.exp(-8 * dt);
      camCur.targetX += (camGoal.targetX - camCur.targetX) * followRate;
      camCur.targetY += (camGoal.targetY - camCur.targetY) * followRate;
      camCur.targetZ += (camGoal.targetZ - camCur.targetZ) * followRate;
      camCur.distance += (camGoal.distance - camCur.distance) * followRate;
      camCur.pitchDeg += (camGoal.pitchDeg - camCur.pitchDeg) * followRate;
      camCur.yawDeg = (camCur.yawDeg ?? 0) + ((camGoal.yawDeg ?? 0) - (camCur.yawDeg ?? 0)) * followRate;

      let sx = 0;
      let sy = 0;
      let sz = 0;
      if (shakeIntensity > 0.005) {
        sx = (Math.random() - 0.5) * shakeIntensity;
        sy = (Math.random() - 0.5) * shakeIntensity * 0.6;
        sz = (Math.random() - 0.5) * shakeIntensity;
        shakeIntensity *= Math.exp(-10 * dt);
      } else {
        shakeIntensity = 0;
      }

      applyCameraPose(camCur, [sx, sy, sz]);
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (typeof userCleanup === 'function') {
        userCleanup();
      }
      disposeObject3D(scene);
      skyTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      ctxRef.current = null;
    };
  }, [reportWebGLFailure]);

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        if (onPointerDown && ctxRef.current) onPointerDown(e, ctxRef.current);
      }}
      onPointerMove={(e) => {
        if (onPointerMove && ctxRef.current) onPointerMove(e, ctxRef.current);
      }}
      className={className}
    />
  );
}
