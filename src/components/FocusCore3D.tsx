import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useReduceEffects } from '../lib/preferences';

interface FocusCore3DProps {
  active?: boolean;
  progress?: number; // 0 to 1
  accentHex?: string;
  className?: string;
  compact?: boolean;
  forceReduced?: boolean;
}

const _vec = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function FocusCore3D({
  active = false,
  progress = 0,
  accentHex = '#22d3ee',
  className = '',
  compact = false,
  forceReduced = false,
}: FocusCore3DProps) {
  const { reduceEffects } = useReduceEffects();
  const isReduced = forceReduced || reduceEffects;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ active, progress, accentHex });
  stateRef.current = { active, progress, accentHex };

  useEffect(() => {
    if (isReduced) return;
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(120, container.clientWidth);
    const height = Math.max(120, container.clientHeight);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.set(0, 0.55, compact ? 5.6 : 5.1);
    camera.lookAt(0, 0, 0);

    // Balanced 3-point warm/cool lighting rig
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0b1021, 1.2);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xe0e7ff, 2.4);
    keyLight.position.set(4, 5, 5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x22d3ee, 2.2);
    rimLight.position.set(-4.5, 2, -4);
    scene.add(rimLight);

    const violetLight = new THREE.PointLight(0x7c5cff, 4.5, 14);
    violetLight.position.set(2.5, -2.5, 3);
    scene.add(violetLight);

    // Composite multi-part 3D Focus Core assembly
    const root = new THREE.Group();
    scene.add(root);

    // 1. Anodized titanium outer gimbal ring
    const outerMat = new THREE.MeshPhysicalMaterial({
      color: 0x1f2a44,
      metalness: 0.92,
      roughness: 0.22,
      clearcoat: 0.5,
      clearcoatRoughness: 0.2,
    });
    const outerRingGeo = new THREE.TorusGeometry(1.62, 0.055, 24, 96);
    const outerRing = new THREE.Mesh(outerRingGeo, outerMat);
    outerRing.rotation.x = Math.PI * 0.36;
    root.add(outerRing);

    // 2. Machined tick accents around outer ring (InstancedMesh)
    const tickGeo = new THREE.BoxGeometry(0.035, 0.12, 0.05);
    const tickMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.85,
      roughness: 0.28,
    });
    const tickCount = 24;
    const ticks = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * Math.PI * 2;
      const r = 1.62;
      dummy.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
      dummy.rotation.set(0, 0, angle + Math.PI / 2);
      const scale = i % 6 === 0 ? 1.35 : 0.75;
      dummy.scale.set(1, scale, 1);
      dummy.updateMatrix();
      ticks.setMatrixAt(i, dummy.matrix);
    }
    ticks.computeBoundingSphere();
    outerRing.add(ticks);

    // 3. Secondary meridian energy ring
    const midMat = new THREE.MeshPhysicalMaterial({
      color: 0x3b82f6,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.45,
      metalness: 0.8,
      roughness: 0.18,
    });
    const midRingGeo = new THREE.TorusGeometry(1.26, 0.032, 18, 84);
    const midRing = new THREE.Mesh(midRingGeo, midMat);
    midRing.rotation.y = Math.PI * 0.28;
    root.add(midRing);

    // 4. Inner precision collar
    const innerRingGeo = new THREE.TorusGeometry(0.94, 0.022, 16, 64);
    const innerRingMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.65,
      metalness: 0.65,
      roughness: 0.2,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    root.add(innerRing);

    // 5. Outer optical crystal icosahedron shell
    const shellGeo = new THREE.IcosahedronGeometry(0.76, 1);
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0x8b5cf6,
      metalness: 0.15,
      roughness: 0.08,
      transparent: true,
      opacity: 0.34,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.65,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(shellGeo, shellMat);
    shell.renderOrder = 2;
    root.add(shell);

    // 6. Wireframe geodesic lattice
    const latticeGeo = new THREE.EdgesGeometry(shellGeo);
    const latticeMat = new THREE.LineBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.72,
    });
    const lattice = new THREE.LineSegments(latticeGeo, latticeMat);
    root.add(lattice);

    // 7. Inner luminous core octahedron
    const coreGeo = new THREE.OctahedronGeometry(0.4, 0);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0x22d3ee,
      emissive: 0x7c5cff,
      emissiveIntensity: 0.75,
      metalness: 0.55,
      roughness: 0.14,
      clearcoat: 1.0,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    root.add(core);

    // 8. Axial pivot caps on outer ring
    const capGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.22, 16);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.9,
      roughness: 0.2,
    });
    const capTop = new THREE.Mesh(capGeo, capMat);
    capTop.position.set(0, 1.62, 0);
    outerRing.add(capTop);
    const capBot = new THREE.Mesh(capGeo, capMat);
    capBot.position.set(0, -1.62, 0);
    outerRing.add(capBot);

    // 9. Instanced orbital milestone nodes
    const nodeGeo = new THREE.SphereGeometry(0.042, 10, 10);
    const nodeMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });
    const nodeCount = 28;
    const nodes = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
    const nodeMeta = Array.from({ length: nodeCount }, (_, i) => ({
      radius: 1.9 + (i % 5) * 0.16,
      speed: 0.18 + (i % 4) * 0.06,
      phase: (i / nodeCount) * Math.PI * 2,
      tilt: ((i % 7) - 3) * 0.19,
      scale: 0.65 + (i % 4) * 0.2,
    }));
    nodes.frustumCulled = false;
    scene.add(nodes);

    // Interactive pointer parallax tilt
    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    };
    const onPointerLeave = () => {
      pointerX = 0;
      pointerY = 0;
    };
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerleave', onPointerLeave);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(120, container.clientWidth);
      const h = Math.max(120, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);

    const accentColor = new THREE.Color();
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 8);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      const { active: isRunning, progress: prog, accentHex: hex } = stateRef.current;
      const speedMult = isRunning ? 1.85 : 0.72;

      outerRing.rotation.z += dt * 0.22 * speedMult;
      outerRing.rotation.x = Math.PI * 0.36 + Math.sin(elapsed * 0.45) * 0.08;
      midRing.rotation.y += dt * 0.34 * speedMult;
      midRing.rotation.x -= dt * 0.16 * speedMult;
      innerRing.rotation.x += dt * 0.48 * speedMult;
      innerRing.rotation.y -= dt * 0.28 * speedMult;

      shell.rotation.y += dt * 0.24 * speedMult;
      shell.rotation.x += dt * 0.12 * speedMult;
      lattice.rotation.copy(shell.rotation);
      core.rotation.y -= dt * 0.55 * speedMult;
      core.rotation.z += dt * 0.32 * speedMult;

      const pulse = 1 + (isRunning ? Math.sin(elapsed * 2.8) * 0.065 : Math.sin(elapsed * 1.1) * 0.025) + prog * 0.08;
      core.scale.setScalar(pulse);
      coreMat.emissiveIntensity = isRunning ? 1.05 + Math.sin(elapsed * 2.6) * 0.22 : 0.65;
      accentColor.set(hex || '#22d3ee');
      coreMat.color.lerp(accentColor, 0.08);
      innerRingMat.color.lerp(accentColor, 0.08);

      // Smooth pointer parallax damping
      root.rotation.y = THREE.MathUtils.damp(root.rotation.y, pointerX * 0.28, 4.5, dt);
      root.rotation.x = THREE.MathUtils.damp(root.rotation.x, pointerY * 0.2, 4.5, dt);
      root.position.y = Math.sin(elapsed * 0.85) * 0.06;

      // Update orbital nodes without allocations
      for (let i = 0; i < nodeCount; i++) {
        const m = nodeMeta[i];
        const a = m.phase + elapsed * m.speed * speedMult;
        _vec.set(
          Math.cos(a) * m.radius,
          Math.sin(a * 1.2) * Math.sin(m.tilt) * m.radius * 0.72,
          Math.sin(a) * m.radius * 0.85,
        );
        dummy.position.copy(_vec);
        dummy.scale.setScalar(m.scale * (isRunning ? 1.18 : 0.85));
        dummy.updateMatrix();
        nodes.setMatrixAt(i, dummy.matrix);
      }
      nodes.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObs.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      envTarget.dispose();
      outerRingGeo.dispose();
      outerMat.dispose();
      tickGeo.dispose();
      tickMat.dispose();
      midRingGeo.dispose();
      midMat.dispose();
      innerRingGeo.dispose();
      innerRingMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      latticeGeo.dispose();
      latticeMat.dispose();
      coreGeo.dispose();
      coreMat.dispose();
      capGeo.dispose();
      capMat.dispose();
      nodeGeo.dispose();
      nodeMat.dispose();
      renderer.dispose();
    };
  }, [compact, isReduced]);

  if (isReduced) {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    const r = 68;
    const c = 2 * Math.PI * r;
    const offset = c - (pct / 100) * c;
    return (
      <div
        className={`relative flex items-center justify-center select-none ${className}`}
        aria-label="Focus progress visual"
        role="img"
      >
        <svg viewBox="0 0 180 180" className="w-full h-full max-w-[200px] max-h-[200px]">
          <defs>
            <radialGradient id="fc-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={accentHex || '#22d3ee'} stopOpacity={active ? '0.42' : '0.2'} />
              <stop offset="70%" stopColor="#7c5cff" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#7c5cff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="fc-ring" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor={accentHex || '#22d3ee'} />
            </linearGradient>
          </defs>
          <circle cx="90" cy="90" r="82" fill="url(#fc-glow)" />
          <circle cx="90" cy="90" r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="6" />
          <circle
            cx="90"
            cy="90"
            r={r}
            fill="none"
            stroke="url(#fc-ring)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            transform="rotate(-90 90 90)"
          />
          <g className={active ? 'animate-slow-orbit origin-center' : ''}>
            <circle cx="90" cy="22" r="4" fill={accentHex || '#22d3ee'} />
          </g>
          <polygon
            points="90,56 120,90 90,124 60,90"
            fill="rgba(124,92,255,0.22)"
            stroke={accentHex || '#22d3ee'}
            strokeWidth="1.5"
          />
          <circle cx="90" cy="90" r="10" fill={accentHex || '#22d3ee'} fillOpacity={active ? '0.85' : '0.45'} />
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className={`relative select-none ${className}`}
      aria-label="Interactive 3D Focus Core"
      role="img"
    />
  );
}
