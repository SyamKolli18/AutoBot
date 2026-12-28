import { AdaptiveDpr, Environment, Lightformer, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { dust, metalMaps, ringGeometry, tileGeometry, ICON_GEOMETRY, type IconName } from "./parts";

/** Comment 0, automation 1, verification 2, message 3, delivery 4. */
export type Stage = 0 | 1 | 2 | 3 | 4;
export type SceneProps = {
  /** story: plays on its own at progress 0, then the camera follows `progress`, one stop per step. core: only the lock, for the sign-in page. */
  mode: "story" | "core";
  progress?: RefObject<number>;
  onStage?: (s: Stage) => void;
  light?: boolean;
  visible: boolean;
  onSlow?: () => void;
  onReady?: () => void;
};

const POINTS = { comment: new THREE.Vector3(-2.75, 1.8, 0.3), core: new THREE.Vector3(0, 0, 0), message: new THREE.Vector3(2.75, 0.5, 0.35), delivery: new THREE.Vector3(3.85, -1.15, -1.1) };
const BEND = [new THREE.Vector3(-1.2, 1.7, 0.9), new THREE.Vector3(1.5, 0.05, 0.2), new THREE.Vector3(3.9, 0.3, -0.2)];
// Seconds the signal spends in each step of the loop.
const LOOP = [1.6, 1.3, 2.6, 1.5, 2.0];
const TOTAL = LOOP.reduce((a, b) => a + b, 0);
const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

// Where the camera stands and looks: overview, then one stop per step.
const SHOTS: [THREE.Vector3, THREE.Vector3][] = [
  [new THREE.Vector3(0, 1.0, 10.4), new THREE.Vector3(0.25, -0.1, 0)],
  [new THREE.Vector3(-3.5, 2.2, 5.0), new THREE.Vector3(-2.1, 1.5, 0.2)],
  [new THREE.Vector3(-1.7, 0.9, 5.4), new THREE.Vector3(0, 0, 0)],
  [new THREE.Vector3(1.9, 1.5, 4.6), new THREE.Vector3(0.45, 0, 0)],
  [new THREE.Vector3(1.9, 0.9, 4.7), new THREE.Vector3(2.95, 0.4, 0.2)],
  [new THREE.Vector3(3.5, -0.3, 3.5), new THREE.Vector3(3.95, -1.05, -0.9)],
];

type Clock = { stage: Stage; t: number };

function Studio({ light }: { light?: boolean }) {
  // The reflections come from this small softbox setup. It is rendered once, so no image has to be downloaded.
  return (
    <Environment frames={1} resolution={256}>
      <color attach="background" args={[light ? "#8d9096" : "#050607"]} />
      <Lightformer form="rect" intensity={light ? 3 : 4.2} color="#fff6e6" position={[0, 6, 1]} rotation-x={Math.PI / 2} scale={[9, 3, 1]} />
      <Lightformer form="rect" intensity={3.2} color="#ffe2ae" position={[-6, 1.5, 2]} rotation-y={Math.PI / 2} scale={[7, 1.2, 1]} />
      <Lightformer form="rect" intensity={2.4} color="#cfdcf2" position={[6, 1, 0]} rotation-y={-Math.PI / 2} scale={[6, 0.8, 1]} />
      <Lightformer form="rect" intensity={1.5} color="#ffffff" position={[0, 0.5, 7]} scale={[5, 0.35, 1]} />
      <Lightformer form="ring" intensity={1.4} color="#f4d58d" position={[2, -5, 3]} rotation-x={-Math.PI / 2} scale={3} />
    </Environment>
  );
}

function Lock({ clock, light }: { clock: RefObject<Clock>; light?: boolean }) {
  const rings = useRef<(THREE.Group | null)[]>([]);
  const heart = useRef<THREE.MeshPhysicalMaterial>(null);
  const glow = useRef<THREE.PointLight>(null);
  const maps = useMemo(metalMaps, []);
  const shapes = useMemo(() => [ringGeometry(1.5, 1.2, 0.34), ringGeometry(1.12, 0.87, 0.28), ringGeometry(0.8, 0.6, 0.22)], []);
  useEffect(() => () => { Object.values(maps).forEach((m) => m.dispose()); shapes.forEach((s) => s.dispose()); }, [maps, shapes]);
  const spin = useRef([0.6, 2.4, 4.4]);
  const open = useRef(0);

  useFrame((s, raw) => {
    const dt = Math.min(raw, 0.05), { stage, t } = clock.current!;
    // The rings search while Instagram is being asked, line up once the follow is confirmed, and close behind the signal.
    const want = stage === 2 ? smooth((t - 0.45) / 0.3) : stage === 3 ? 1 - smooth((t - 0.55) / 0.4) : 0;
    open.current += (want - open.current) * Math.min(1, dt * 7);
    const o = open.current, time = s.clock.elapsedTime;
    rings.current.forEach((g, i) => {
      if (!g) return;
      const speed = (stage === 2 ? 1.5 : 0.22) * (i % 2 ? -1 : 1) * (1 + i * 0.35);
      if (o < 0.5) spin.current[i] += speed * dt * (1 - o * 2);
      // Turn the short way round to angle 0, where the gap faces the message.
      const near = Math.atan2(Math.sin(spin.current[i]), Math.cos(spin.current[i]));
      if (o >= 0.5) spin.current[i] = near * Math.pow(0.0015, dt);
      g.rotation.z = spin.current[i];
      const wobble = (1 - o) * (0.16 + i * 0.13);
      g.rotation.x = Math.sin(time * 0.5 + i * 1.7) * wobble;
      g.rotation.y = Math.cos(time * 0.42 + i * 2.1) * wobble;
    });
    const lit = stage === 1 ? 1 : stage === 2 ? 0.75 : 0.25;
    if (heart.current) heart.current.emissiveIntensity += (0.12 + lit * 0.75 - heart.current.emissiveIntensity) * Math.min(1, dt * 5);
    if (glow.current) glow.current.intensity += ((light ? 2 : 3) + lit * 9 - glow.current.intensity) * Math.min(1, dt * 5);
  });

  const finish = [{ color: "#c9a227", roughness: 0.34 }, { color: "#8f9399", roughness: 0.38 }, { color: "#c07a3c", roughness: 0.36 }];
  return (
    <group rotation-x={-0.16} rotation-y={-0.2}>
      {shapes.map((g, i) => (
        <group key={i} ref={(e) => { rings.current[i] = e; }}>
          <mesh geometry={g}>
            <meshPhysicalMaterial {...finish[i]} metalness={1} roughnessMap={maps.rough} bumpMap={maps.rough} bumpScale={0.35} anisotropy={0.75} anisotropyMap={maps.direction} envMapIntensity={1.15} clearcoat={0.25} clearcoatRoughness={0.3} />
          </mesh>
        </group>
      ))}
      <mesh><sphereGeometry args={[0.37, 48, 32]} /><meshPhysicalMaterial ref={heart} color="#f0cd7a" metalness={1} roughness={0.16} emissive="#f4b63f" emissiveIntensity={0.2} clearcoat={1} clearcoatRoughness={0.12} /></mesh>
      <mesh rotation-x={Math.PI / 2.4}><torusGeometry args={[0.45, 0.018, 12, 80]} /><meshStandardMaterial color="#2b2e33" metalness={1} roughness={0.3} /></mesh>
      <pointLight ref={glow} color="#ffcf7a" intensity={3} distance={4.5} decay={2} />
    </group>
  );
}

function Tile({ at, icon, stage, clock, seed }: { at: THREE.Vector3; icon: IconName; stage: Stage; clock: RefObject<Clock>; seed: number }) {
  const group = useRef<THREE.Group>(null);
  const inlay = useRef<THREE.MeshPhysicalMaterial>(null);
  const geometry = useMemo(() => ({ tile: tileGeometry(), icon: ICON_GEOMETRY[icon]() }), [icon]);
  useEffect(() => () => { geometry.tile.dispose(); geometry.icon.dispose(); }, [geometry]);
  useFrame((s, dt) => {
    const time = s.clock.elapsedTime + seed, lit = clock.current!.stage === stage ? 1 : 0;
    if (group.current) {
      group.current.position.y = at.y + Math.sin(time * 0.7) * 0.06;
      group.current.rotation.set(Math.sin(time * 0.5) * 0.07 - 0.06, Math.cos(time * 0.43) * 0.13 - at.x * 0.08, Math.sin(time * 0.37) * 0.03);
      const size = group.current.scale.x + (1 + lit * 0.09 - group.current.scale.x) * Math.min(1, dt * 6);
      group.current.scale.setScalar(size);
    }
    if (inlay.current) inlay.current.emissiveIntensity += (lit * 0.8 - inlay.current.emissiveIntensity) * Math.min(1, dt * 6);
  });
  return (
    <group ref={group} position={at}>
      <mesh geometry={geometry.tile}><meshPhysicalMaterial color="#4a4f58" metalness={0.7} roughness={0.48} clearcoat={0.6} clearcoatRoughness={0.35} /></mesh>
      <mesh geometry={geometry.icon} position-z={0.13}><meshPhysicalMaterial ref={inlay} color="#e6c063" metalness={1} roughness={0.22} emissive="#f4b63f" emissiveIntensity={0} /></mesh>
    </group>
  );
}

const beamShader = {
  vertexShader: "varying float x; void main(){ x = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  // A dim wire with a bright front and a fading tail.
  fragmentShader: "varying float x; uniform float head; uniform float power; uniform vec3 wire; uniform vec3 hot; void main(){ float d = head - x; float tail = d > 0.0 ? exp(-d * 7.0) : exp(d * 60.0); vec3 c = mix(wire, hot, tail * power); gl_FragColor = vec4(c, mix(0.55, 1.0, tail * power));\n#include <colorspace_fragment>\n}",
};

function Beam({ from, to, bend, clock, light, when }: { from: THREE.Vector3; to: THREE.Vector3; bend: THREE.Vector3; clock: RefObject<Clock>; light?: boolean; when: (c: Clock) => number | null }) {
  const curve = useMemo(() => new THREE.QuadraticBezierCurve3(from, bend, to), [from, bend, to]);
  const geometry = useMemo(() => new THREE.TubeGeometry(curve, 64, 0.014, 8), [curve]);
  const material = useMemo(() => new THREE.ShaderMaterial({ ...beamShader, transparent: true, uniforms: { head: { value: -1 }, power: { value: 0 }, wire: { value: new THREE.Color(light ? "#a9793f" : "#5d4526") }, hot: { value: new THREE.Color(light ? "#c88a10" : "#ffe2a0") } } }), [light]);
  const signal = useRef<THREE.Mesh>(null);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  useFrame(() => {
    const p = when(clock.current!);
    material.uniforms.head.value = p ?? -1;
    material.uniforms.power.value = p == null ? 0 : 1;
    if (signal.current) { signal.current.visible = p != null && p > 0.01 && p < 0.99; if (p != null) curve.getPoint(Math.min(1, Math.max(0, p)), signal.current.position); }
  });
  return (
    <>
      <mesh geometry={geometry} material={material} />
      <mesh ref={signal} visible={false}><sphereGeometry args={[0.055, 20, 16]} /><meshBasicMaterial color={light ? "#d89a1c" : "#fff1cc"} toneMapped={false} /></mesh>
    </>
  );
}

/** Small contacts around the core. They make it a network, not a lone object. */
function Contacts({ light }: { light?: boolean }) {
  const { nodes, lines } = useMemo(() => {
    const r = mulberry(11), pts: THREE.Vector3[] = [];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 + r() * 0.3, d = 2.9 + r() * 2.2; pts.push(new THREE.Vector3(Math.cos(a) * d, Math.sin(a) * d * 0.5, -1.6 - r() * 2.4)); }
    const seg: number[] = [];
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; seg.push(...p.toArray(), ...q.toArray()); if (i % 4 === 0) seg.push(...p.toArray(), 0, 0, -0.4); });
    return { nodes: pts, lines: new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(seg, 3)) };
  }, []);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const group = useRef<THREE.Group>(null);
  useEffect(() => { const m = new THREE.Matrix4(); nodes.forEach((p, i) => { const s = 0.6 + ((i * 7) % 5) * 0.14; m.makeScale(s, s, s).setPosition(p); mesh.current?.setMatrixAt(i, m); }); if (mesh.current) mesh.current.instanceMatrix.needsUpdate = true; return () => lines.dispose(); }, [nodes, lines]);
  useFrame((s) => { if (group.current) group.current.rotation.z = Math.sin(s.clock.elapsedTime * 0.06) * 0.07; });
  return (
    <group ref={group}>
      <lineSegments geometry={lines}><lineBasicMaterial color={light ? "#9aa0aa" : "#59606b"} transparent opacity={light ? 0.55 : 0.32} /></lineSegments>
      <instancedMesh ref={mesh} args={[undefined, undefined, nodes.length]}><icosahedronGeometry args={[0.085, 1]} /><meshStandardMaterial color={light ? "#8a6f35" : "#b9974a"} metalness={1} roughness={0.35} /></instancedMesh>
    </group>
  );
}

function Dust({ light, count }: { light?: boolean; count: number }) {
  const geometry = useMemo(() => dust(count), [count]);
  const ref = useRef<THREE.Points>(null);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame((s) => { if (ref.current) { ref.current.rotation.y = s.clock.elapsedTime * 0.012; ref.current.position.y = Math.sin(s.clock.elapsedTime * 0.12) * 0.12; } });
  return <points ref={ref} geometry={geometry}><pointsMaterial size={0.022} color={light ? "#8a6f35" : "#f4d58d"} transparent opacity={light ? 0.35 : 0.5} depthWrite={false} sizeAttenuation /></points>;
}

function Director({ mode, progress, clock, onStage }: { mode: SceneProps["mode"]; progress?: RefObject<number>; clock: RefObject<Clock>; onStage?: (s: Stage) => void }) {
  const { camera, size } = useThree();
  const eye = useRef(new THREE.Vector3(0, 1, 11)), look = useRef(new THREE.Vector3()), told = useRef<Stage | -1>(-1), offset = useRef<[number, number]>([0, 0]), run = useRef(0);
  const a = useMemo(() => new THREE.Vector3(), []), b = useMemo(() => new THREE.Vector3(), []);
  useFrame((s, raw) => {
    const dt = Math.min(raw, 0.05), p = mode === "story" ? progress?.current ?? 0 : 0;
    // 1. Which step is the signal in? While reading a step, it plays that step again and again.
    const c = clock.current!;
    run.current += dt;
    if (p > 0.5) { const step = Math.min(4, Math.max(0, Math.round(p) - 1)) as Stage; if (c.stage !== step || told.current === -1) run.current = 0; c.stage = step; c.t = Math.min(1, (run.current % (LOOP[step] + 0.9)) / LOOP[step]); }
    else {
      let t = run.current % TOTAL, i = 0;
      while (t > LOOP[i]) t -= LOOP[i++];
      c.stage = i as Stage; c.t = t / LOOP[i];
    }
    if (told.current !== c.stage) { told.current = c.stage; onStage?.(c.stage); }

    // 2. Move the camera there, with a little of the pointer mixed in.
    const wide = size.width >= 1024, ratio = size.width / size.height, i = Math.min(4, Math.floor(p)), f = smooth(p - i);
    const pull = mode === "core" ? 0.84 : Math.max(1, (wide ? 1.75 : 1.0) / ratio);
    a.copy(SHOTS[i][0]).lerp(SHOTS[Math.min(5, i + 1)][0], f);
    b.copy(SHOTS[i][1]).lerp(SHOTS[Math.min(5, i + 1)][1], f);
    a.sub(b).multiplyScalar(p < 1 ? THREE.MathUtils.lerp(pull, Math.min(pull, 1.35), Math.min(1, p)) : Math.min(pull, 1.35)).add(b);
    if (!wide && p > 0.5 && p < 1.5) { const shift = 0.55 * smooth(1 - Math.abs(p - 1) * 2); a.x -= shift; b.x -= shift; }
    a.x += s.pointer.x * 0.45; a.y += s.pointer.y * 0.28;
    const k = 1 - Math.pow(0.02, dt);
    eye.current.lerp(a, k); look.current.lerp(b, k);
    camera.position.copy(eye.current); camera.lookAt(look.current);

    // 3. Leave room for the words: they sit left on wide screens and below on small ones.
    if (mode === "core" && camera instanceof THREE.PerspectiveCamera) camera.setViewOffset(size.width, size.height, 0, 0.09 * size.height, size.width, size.height);
    if (mode === "story" && camera instanceof THREE.PerspectiveCamera) {
      const goal = wide ? [p > 0.5 ? -0.2 : -0.23, p > 0.5 ? 0 : 0.01] : [0, p > 0.5 ? 0.17 : 0.2];
      offset.current = [offset.current[0] + (goal[0] - offset.current[0]) * k, offset.current[1] + (goal[1] - offset.current[1]) * k];
      camera.setViewOffset(size.width, size.height, offset.current[0] * size.width, offset.current[1] * size.height, size.width, size.height);
    }
  }, -1);
  return null;
}

/** Gives up when the device stays under 20 frames per second, after the resolution had time to drop. */
function Watch({ onSlow }: { onSlow?: () => void }) {
  const w = useRef({ frames: 0, time: 0, bad: 0, warm: 0 });
  useFrame((_, delta) => {
    const c = w.current;
    if (delta > 2) return; // the tab was asleep
    if (c.warm < 1) { c.warm += delta; return; }
    c.frames++; c.time += delta;
    if (c.time < 1.5) return;
    c.bad = c.frames / c.time < 20 ? c.bad + 1 : 0;
    c.frames = c.time = 0;
    if (c.bad === 2) onSlow?.();
  });
  return null;
}

export default function CoreScene({ mode, progress, onStage, light, visible, onReady, onSlow }: SceneProps) {
  const clock = useRef<Clock>({ stage: 0, t: 0 });
  const [good, setGood] = useState(true);
  const phone = typeof innerWidth === "number" && innerWidth < 768;
  return (
    <Canvas frameloop={visible ? "always" : "never"} dpr={[1, phone ? 1.5 : 1.75]} camera={{ fov: 32, position: [0, 1, 11], near: 0.1, far: 60 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }} onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = light ? 1.12 : 1.05; onReady?.(); }} aria-hidden tabIndex={-1} style={{ position: "absolute", inset: 0 }}>
      <PerformanceMonitor onDecline={() => setGood(false)}><AdaptiveDpr /></PerformanceMonitor>
      <Watch onSlow={onSlow} />
      <Studio light={light} />
      <directionalLight position={[3, 5, 6]} intensity={light ? 1.4 : 0.9} color="#fff3dc" />
      <Director mode={mode} progress={progress} clock={clock} onStage={onStage} />
      <Lock clock={clock} light={light} />
      {mode === "story" && <>
        <Tile at={POINTS.comment} icon="comment" stage={0} clock={clock} seed={0} />
        <Tile at={POINTS.message} icon="message" stage={3} clock={clock} seed={2.2} />
        <Tile at={POINTS.delivery} icon="delivery" stage={4} clock={clock} seed={4.1} />
        <Beam from={POINTS.comment} to={POINTS.core} bend={BEND[0]} clock={clock} light={light} when={(c) => (c.stage === 0 ? smooth((c.t - 0.3) / 0.7) : null)} />
        <Beam from={POINTS.core} to={POINTS.message} bend={BEND[1]} clock={clock} light={light} when={(c) => (c.stage === 3 ? smooth(c.t / 0.6) : null)} />
        <Beam from={POINTS.message} to={POINTS.delivery} bend={BEND[2]} clock={clock} light={light} when={(c) => (c.stage === 4 ? smooth(c.t / 0.6) : null)} />
      </>}
      <Contacts light={light} />
      {good && <Dust light={light} count={phone ? 110 : 260} />}
    </Canvas>
  );
}

/** Small seeded random numbers, so the scene looks the same on every visit. */
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
