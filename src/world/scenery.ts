/** Procedural houses, landmarks, trees and small props. */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, ShaderMaterial, Vector3, type Material } from 'three';
import { CONFIG } from '../config';
import { anyTangent, frameMatrix, moveAlong } from '../core/sphere';
import { surfaceMaterial } from '../gfx/materials';
import type { Quality } from '../gfx/quality';
import { createRng } from '../core/rng';
import { Builder, LEAF, mixHex, STONE, type Surface } from './builder';
import type { Landmark, Layout, Prop, Site } from './layout';

export interface Scenery {
  group: Group;
  /** `eye` is the camera position; whatever is beyond its horizon is skipped. */
  update(time: number, eye: Vector3): void;
  /** Light the windows and lanterns: 0 by day, 1 at night. */
  lamps(k: number): void;
}

const CHUNKS = 26;
/** Tallest scenery, used to decide what can peek over the horizon. */
const TALLEST = 12;

const WALLS = [0xe9d8bd, 0xe2cbb0, 0xdcd3c2, 0xe6cfc0];
const WOOD = 0x6e4c38;
const BEAM = 0x54392d;
const DARK = 0x2f3142;
const GOLD = 0xe2b260;
const LIGHT = 0xffc777;
const ROSES = [0xf3dccb, 0xe79a98, 0xd9604f, 0xf0c3b0];
const PLASTER: Surface = [0.88, 0.75, 0, 0];
const TIMBER: Surface = [0.74, 1, 0, 0];
const TILE: Surface = [0.62, 0.7, 0.12, 0];
const METAL: Surface = [0.3, 0.12, 0.7, 0];
/** House colours keep their hue but sit in the evening palette. */
const dusk = (c: number) => mixHex(c, 0x7a5a58, 0.42);

export function buildScenery(layout: Layout, q: Quality): Scenery {
  const group = new Group();
  const mat = surfaceMaterial(q, 'prop', true);
  const leafMat = surfaceMaterial(q, 'leaf', true);
  const glowMat = new MeshBasicMaterial({ vertexColors: true });
  // Scenery is merged per patch of surface: few draw calls, but the camera, the
  // shadow pass and the horizon test can each skip most of the planet.
  const chunks = Array.from({ length: CHUNKS }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / CHUNKS;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const s = Math.sqrt(1 - y * y);
    return { dir: new Vector3(Math.cos(a) * s, y, Math.sin(a) * s), reach: 0, solid: new Builder(), leaf: new Builder(true), glow: new Builder(), holder: new Group() };
  });
  const chunkFor = (d: Vector3) => {
    let best = chunks[0];
    for (const c of chunks) if (c.dir.dot(d) > best.dir.dot(d)) best = c;
    best.reach = Math.max(best.reach, best.dir.angleTo(d));
    return best;
  };
  const spinners: { mesh: Mesh; speed: number }[] = [];

  const at = (dir: Landmark['dir'], facing: Landmark['facing']) =>
    frameMatrix(dir, facing, dir.clone().multiplyScalar(layout.terrain.groundRadius(dir)), new Matrix4());

  for (const s of layout.houses) {
    const { solid, leaf, glow } = chunkFor(s.dir);
    solid.frame = leaf.frame = glow.frame = at(s.dir, s.facing);
    house(solid, leaf, glow, s);
  }
  {
    const { solid, leaf, glow } = chunkFor(layout.depot.dir);
    solid.frame = leaf.frame = glow.frame = at(layout.depot.dir, layout.depot.facing);
    depot(solid, leaf, glow);
  }
  for (const l of layout.landmarks) {
    const { solid, leaf, glow } = chunkFor(l.dir);
    const frame = at(l.dir, l.facing);
    solid.frame = leaf.frame = glow.frame = frame;
    const spinner = landmark(solid, leaf, glow, l);
    if (spinner) {
      const mesh = new Mesh(spinner.build.build(), spinner.glow ? glowMat : mat);
      mesh.castShadow = !spinner.glow;
      const holder = new Group();
      holder.matrixAutoUpdate = false;
      holder.matrix.copy(frame).multiply(new Matrix4().makeTranslation(0, spinner.y, spinner.z));
      holder.add(mesh);
      mesh.userData.axis = spinner.axis;
      group.add(holder);
      spinners.push({ mesh, speed: spinner.speed });
    }
  }
  for (const p of layout.props) {
    const c = chunkFor(p.dir);
    c.solid.frame = c.leaf.frame = c.glow.frame = at(p.dir, p.facing);
    prop(c.solid, c.leaf, c.glow, p);
  }
  // Pebbles strewn along the gravel.
  const rng = createRng(31);
  for (const path of layout.paths) for (let i = 2; i < path.length - 2; i++) {
    if (rng() > 0.4) continue;
    const d = path[i].clone().addScaledVector(new Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5), 0.05).normalize();
    const { solid } = chunkFor(d);
    solid.frame = at(d, anyTangent(d));
    solid.surface = STONE;
    solid.boulder(0.08 + rng() * 0.09, mixHex(0x8c8388, 0xb7a294, rng()), { y: 0.05, sy: 0.6, ry: rng() * 6 });
    solid.surface = null;
  }

  for (const c of chunks) {
    const addMesh = (b: Builder, m: Material, cast: boolean, receive: boolean) => {
      if (b.empty) return;
      const mesh = new Mesh(b.build(), m);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      c.holder.add(mesh);
    };
    addMesh(c.solid, mat, true, true);
    addMesh(c.leaf, leafMat, true, true);
    addMesh(c.glow, glowMat, false, false);
    group.add(c.holder);
  }
  const R = CONFIG.planet.radius;
  const pools = lightPools(layout);
  group.add(pools);

  return {
    group,
    lamps(k) {
      // Above 1 in HDR, so lit lamps and windows feed the bloom.
      glowMat.color.setScalar(q.post ? 0.95 + 2.2 * k : 0.9 + 0.2 * k);
      (pools.material as ShaderMaterial).uniforms.uLit.value = k * (q.post ? 0.42 : 0.34);
      pools.visible = k > 0.01;
    },
    update(time, eye) {
      const e = eye.length();
      const horizon = Math.acos(Math.min(1, (R - 0.5) / e)) + Math.acos((R - 0.5) / (R + TALLEST));
      for (const c of chunks) c.holder.visible = c.dir.angleTo(eye) < horizon + c.reach + 0.06;
      for (const s of spinners) s.mesh.rotation[s.mesh.userData.axis as 'y' | 'z'] = time * s.speed;
    },
  };
}

/** Warm pools of lamplight on the ground, one mesh for the whole planet. */
function lightPools(layout: Layout): Mesh {
  const pos: number[] = [], fall: number[] = [], index: number[] = [];
  const p = new Vector3();
  const R = CONFIG.planet.radius, SEG = 18, RINGS = 4;
  const add = (dir: Vector3, reach: number, bright: number) => {
    const t = anyTangent(dir), base = pos.length / 3;
    for (let i = 0; i <= RINGS; i++) for (let j = 0; j < SEG; j++) {
      moveAlong(dir, t.clone().applyAxisAngle(dir, (j / SEG) * Math.PI * 2), (reach * i) / RINGS, R, p);
      p.multiplyScalar(layout.terrain.groundRadius(p) + 0.13).toArray(pos, pos.length);
      fall.push(bright * (1 - i / RINGS) ** 1.7);
      if (i === RINGS) continue;
      const a = base + i * SEG + j, b = base + i * SEG + ((j + 1) % SEG);
      index.push(a, a + SEG, b, b, a + SEG, b + SEG);
    }
  };
  for (const l of layout.props) if (l.kind === 'lamp') add(l.dir, 4.2, 1);
  for (const s of [layout.depot, ...layout.houses]) add(moveAlong(s.dir, s.facing, 2.4, R), 5, 0.9);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aFall', new BufferAttribute(new Float32Array(fall), 1));
  g.setIndex(index);
  const mesh = new Mesh(g, new ShaderMaterial({
    uniforms: { uLit: { value: 0 } }, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: 'attribute float aFall; varying float vFall; void main() { vFall = aFall; vec4 v = modelViewMatrix * vec4(position, 1.0); vFall *= 1.0 - smoothstep(22.0, 44.0, -v.z); gl_Position = projectionMatrix * v; }',
    fragmentShader: 'uniform float uLit; varying float vFall; void main() { gl_FragColor = linearToOutputTexel(vec4(vec3(1.0, 0.60, 0.24) * uLit * vFall, 1.0)); }',
  }));
  mesh.renderOrder = 3;
  return mesh;
}

/** Rows of tiles down both slopes of a gable whose ridge runs along x. */
function tiledRoof(b: Builder, w: number, h: number, d: number, color: number, y: number): void {
  b.surface = TILE;
  b.gable(w, h, d, mixHex(color, 0x241c2a, 0.35), { y });
  const slope = Math.atan2(h, d / 2);
  const len = Math.hypot(h, d / 2);
  for (const side of [1, -1]) for (let i = 0; i < 5; i++) {
    const t = (i + 0.5) / 5;
    b.box(w + 0.1, 0.1, len / 5 + 0.07, mixHex(color, i % 2 ? 0x2c2430 : 0xf0d8c0, 0.1), { y: y + h * (1 - t) + 0.05, z: side * (d / 2) * t, rx: side * (slope + 0.07) });
  }
  b.surface = TIMBER;
  b.box(w + 0.24, 0.15, 0.2, BEAM, { y: y + h + 0.05 });
  b.surface = null;
}

/** Round roof in overlapping tiers. */
function tieredCone(b: Builder, r: number, h: number, seg: number, color: number, y: number, rows = 5, ry = 0): void {
  b.surface = TILE;
  for (let i = 0; i < rows; i++) {
    const t = i / rows;
    b.cone(r * (1 - t) + 0.06, h * (1 - t), seg, mixHex(color, i % 2 ? 0x2c2430 : 0xf0d8c0, 0.1), { y: y + h * t + (h * (1 - t)) / 2 - i * 0.02, ry });
    if (i < rows - 1) b.cyl(r * (1 - t) + 0.02, r * (1 - t) + 0.08, 0.06, seg, mixHex(color, 0x241c2a, 0.3), { y: y + h * t, ry });
  }
  b.surface = null;
}

/** A glowing window with a timber cross, facing +z at the given place. */
function windowAt(b: Builder, glow: Builder, x: number, y: number, z: number, w: number, h: number, ry = 0): void {
  const c = Math.cos(ry), s = Math.sin(ry);
  const put = (dx: number, dy: number, dz: number) => ({ x: x + dx * c + dz * s, y: y + dy, z: z - dx * s + dz * c, ry });
  b.surface = TIMBER;
  b.box(w + 0.2, h + 0.2, 0.1, BEAM, put(0, 0, 0));
  glow.box(w, h, 0.12, LIGHT, put(0, 0, 0.01));
  b.box(0.05, h, 0.05, BEAM, put(0, 0, 0.07));
  b.box(w, 0.05, 0.05, BEAM, put(0, 0, 0.07));
  b.surface = null;
}

const arc = (r: number, y: number, z: number, from = 0, to = Math.PI, n = 9): [number, number, number][] =>
  Array.from({ length: n }, (_, i) => { const a = from + ((to - from) * i) / (n - 1); return [Math.cos(a) * r, y + Math.sin(a) * r, z]; });

function lantern(b: Builder, glow: Builder, x: number, y: number, z: number, s = 1): void {
  b.surface = METAL;
  b.box(0.34 * s, 0.05 * s, 0.34 * s, DARK, { x, y, z });
  for (const i of [-1, 1]) for (const j of [-1, 1]) b.box(0.04 * s, 0.4 * s, 0.04 * s, DARK, { x: x + i * 0.14 * s, y: y + 0.22 * s, z: z + j * 0.14 * s });
  b.cone(0.3 * s, 0.22 * s, 4, DARK, { x, y: y + 0.52 * s, z, ry: Math.PI / 4 });
  b.ball(0.05 * s, 0, GOLD, { x, y: y + 0.66 * s, z });
  b.surface = null;
  glow.shade = false;
  glow.box(0.2 * s, 0.34 * s, 0.2 * s, LIGHT, { x, y: y + 0.22 * s, z });
}

function house(b: Builder, leaf: Builder, glow: Builder, s: Site): void {
  const wall = WALLS[s.style];
  const roof = dusk(s.color);
  glow.shade = false;
  b.surface = STONE;
  b.box(3.7, 0.8, 3.5, 0x8b8590, { y: 0 });
  b.surface = PLASTER;
  let apex = 4;
  const posts = (w: number, d: number, h: number, y: number) => {
    b.surface = TIMBER;
    for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(0.2, h, 0.2, BEAM, { x: (x * w) / 2, y: y + h / 2, z: (z * d) / 2 });
    for (const z of [-1, 1]) b.box(w + 0.2, 0.16, 0.16, BEAM, { y: y + h - 0.08, z: (z * d) / 2 });
    for (const x of [-1, 1]) b.box(0.16, 0.16, d + 0.2, BEAM, { x: (x * w) / 2, y: y + h - 0.08 });
    b.surface = PLASTER;
  };
  if (s.style === 0) {
    b.box(3.2, 2.2, 2.9, wall, { y: 1.4 });
    posts(3.2, 2.9, 2.15, 0.35);
    b.gable(3.2, 1.5, 3, wall, { y: 2.45 });
    tiledRoof(b, 3.7, 1.75, 3.9, roof, 2.45);
    apex = 4.3;
  } else if (s.style === 1) {
    b.cyl(1.55, 1.68, 2.6, 10, wall, { y: 1.5 });
    b.surface = TIMBER;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.4; b.box(0.16, 2.5, 0.12, BEAM, { x: Math.sin(a) * 1.6, y: 1.5, z: Math.cos(a) * 1.6, ry: a }); }
    tieredCone(b, 2.25, 2.4, 10, roof, 2.7);
    apex = 5.05;
  } else if (s.style === 2) {
    b.box(3.2, 1.9, 2.9, wall, { y: 1.3 });
    posts(3.2, 2.9, 1.9, 0.35);
    b.box(2.3, 1.4, 2.1, wall, { y: 2.9 });
    posts(2.3, 2.1, 1.3, 2.3);
    b.surface = TILE;
    b.box(3.7, 0.12, 3.4, mixHex(roof, 0x241c2a, 0.3), { y: 2.22 });
    b.box(3.4, 0.12, 3.1, roof, { y: 2.34 });
    tieredCone(b, 2.05, 1.3, 4, roof, 3.55, 4, Math.PI / 4);
    apex = 4.75;
  } else {
    b.box(3, 1, 2.8, wall, { y: 0.8 });
    tiledRoof(b, 3.2, 3.5, 3.7, roof, 1.1);
    b.surface = PLASTER;
    b.gable(3.34, 2.7, 2.7, wall, { y: 1.15 });
    b.surface = TIMBER;
    for (const x of [-1.68, 1.68]) b.box(0.08, 2.6, 0.14, BEAM, { x, y: 2.3 });
    apex = 4.75;
  }
  if (s.style !== 1) {
    b.surface = STONE;
    b.box(0.54, 1.6, 0.54, 0x8d7f80, { x: 0.95, y: 3.5, z: -0.7 });
    b.box(0.7, 0.16, 0.7, 0x6f666e, { x: 0.95, y: 4.28, z: -0.7 });
  }
  const front = s.style === 1 ? 1.62 : s.style === 3 ? 1.5 : 1.47;
  b.surface = PLASTER;
  if (s.style === 3) b.box(1.5, 2.1, 0.5, wall, { y: 1.3, z: 1.35 });
  const dz = s.style === 3 ? 1.62 : front;
  // Round-topped door under a climbing rose.
  b.surface = STONE;
  b.box(1.1, 1.35, 0.16, 0x99909a, { y: 0.98, z: dz });
  b.cyl(0.55, 0.55, 0.16, 12, 0x99909a, { y: 1.65, z: dz, rx: Math.PI / 2 });
  b.surface = TIMBER;
  b.box(0.84, 1.3, 0.22, mixHex(roof, BEAM, 0.45), { y: 1, z: dz });
  b.cyl(0.42, 0.42, 0.22, 12, mixHex(roof, BEAM, 0.45), { y: 1.65, z: dz, rx: Math.PI / 2 });
  b.surface = METAL;
  b.ball(0.06, 0, GOLD, { x: 0.26, y: 1.1, z: dz + 0.14 });
  b.surface = STONE;
  b.box(1.4, 0.24, 0.7, 0x857f8b, { y: 0.3, z: 1.95 });
  b.garland(leaf, [[-0.72, 0.5, dz + 0.1], [-0.74, 1.2, dz + 0.14], ...arc(0.76, 1.6, dz + 0.16, Math.PI, 0, 7), [0.74, 1.1, dz + 0.14]], 0.2, ROSES);
  lantern(b, glow, 0.98, 1.5, dz + 0.24, 0.6);
  if (s.style !== 1 && s.style !== 3) for (const x of [-1.12, 1.14]) {
    if (x < 0) windowAt(b, glow, x, 1.45, 1.48, 0.5, 0.62);
    b.surface = TIMBER;
    if (x < 0) { b.box(0.78, 0.2, 0.26, BEAM, { x, y: 0.98, z: 1.6 }); b.garland(leaf, [[x - 0.34, 1.12, 1.64], [x, 1.16, 1.66], [x + 0.34, 1.12, 1.64]], 0.14, ROSES); }
  }
  for (const x of [-1, 1]) windowAt(b, glow, x * (s.style === 3 ? 1.67 : 1.61), 1.55, 0, 0.5, 0.6, (x * Math.PI) / 2);
  if (s.style === 2) windowAt(b, glow, 0, 2.95, 1.07, 0.5, 0.55);
  // Ivy up one corner.
  const ix = s.style === 1 ? -1.2 : -1.66;
  b.garland(leaf, [[ix, 0.4, 1.3], [ix - 0.02, 1.2, 1.36], [ix + 0.1, 2, 1.3], [ix + 0.4, 2.6, 1.4]], 0.26, [0xf3dccb, 0xe79a98]);

  // The rooftop shape is the house's identity from every side.
  b.shade = false;
  b.surface = METAL;
  b.cyl(0.06, 0.06, 0.6, 5, GOLD, { y: apex + 0.1 });
  b.symbol(s.symbol, 0.78, 0.28, 0xffe9bd, { y: apex + 1.15 });
  b.symbol(s.symbol, 0.62, 0.42, mixHex(s.color, 0x7a5a58, 0.1), { y: apex + 1.15 });
  b.shade = true;
  // Rustic rails either side of the front walk, half lost in flowers.
  for (const x of [-3.9, 3.9]) {
    b.surface = TIMBER;
    for (const y of [0.34, 0.6]) b.box(0.08, 0.1, 3.1, 0x80604a, { x, y, rx: 0.02 });
    for (let z = -1.4; z <= 1.41; z += 0.93) b.box(0.16, 0.88, 0.16, WOOD, { x, y: 0.4, z, rz: 0.04 });
    b.garland(leaf, [[x, 0.3, -1.4], [x, 0.5, -0.5], [x, 0.35, 0.5], [x, 0.55, 1.4]], 0.22, ROSES);
  }
  // Letterbox.
  b.surface = TIMBER;
  b.box(0.1, 0.8, 0.1, WOOD, { x: 1.7, y: 0.4, z: 2.35 });
  b.box(0.34, 0.3, 0.5, roof, { x: 1.7, y: 0.9, z: 2.35 });
  b.surface = null;
}

function depot(b: Builder, leaf: Builder, glow: Builder): void {
  glow.shade = false;
  b.surface = STONE;
  b.box(6.6, 0.8, 4.8, 0x8b8590, { y: 0 });
  b.surface = PLASTER;
  b.box(6.1, 2.8, 4.3, 0xe9d8bd, { y: 1.7 });
  b.surface = TIMBER;
  for (const x of [-3.05, -0.62, 0.62, 3.05]) b.box(0.22, 2.7, 0.2, BEAM, { x, y: 1.7, z: 2.14 });
  for (const x of [-3.05, 3.05]) for (const z of [-2.1, 0]) b.box(0.2, 2.7, 0.22, BEAM, { x, y: 1.7, z });
  b.box(6.7, 0.24, 4.9, BEAM, { y: 3.08 });
  tiledRoof(b, 6.7, 1.15, 5, 0x3f6b5e, 3.18);
  b.surface = TIMBER;
  for (const x of [-1.8, 1.8]) {
    b.box(1.9, 2, 0.12, 0xa9773f, { x, y: 1.4, z: 2.18 });
    for (let i = 0; i < 4; i++) b.box(1.8, 0.05, 0.16, 0x6d472b, { x, y: 0.8 + i * 0.42, z: 2.19 });
  }
  b.box(0.9, 1.9, 0.14, 0x2f5a50, { y: 1.3, z: 2.18 });
  b.surface = [0.85, 0.3, 0, 0];
  for (let i = 0; i < 10; i++) b.box(0.62, 0.1, 1.1, i % 2 ? 0xf1e2c6 : 0xc9674c, { x: -2.79 + i * 0.62, y: 2.62, z: 2.65, rx: 0.4 });
  for (const x of [-3.06, 3.06]) for (const z of [-1, 1]) windowAt(b, glow, x, 1.9, z, 0.7, 0.8, (Math.sign(x) * Math.PI) / 2);
  lantern(b, glow, -0.8, 1.8, 2.4, 0.7);
  lantern(b, glow, 0.8, 1.8, 2.4, 0.7);
  b.garland(leaf, [[-3.2, 0.4, 2.2], [-3.2, 1.6, 2.3], [-3.1, 2.7, 2.4], [-2, 3.1, 2.55], [0, 3.05, 2.6], [2, 3.1, 2.55], [3.1, 2.7, 2.4], [3.2, 1.4, 2.3]], 0.3, ROSES);
  // The giant rooftop parcel that marks home base.
  b.shade = false;
  b.surface = [0.8, 0.8, 0, 0];
  b.box(2.2, 1.8, 2.2, 0xc08a55, { y: 5.1, ry: 0.35 });
  b.surface = [0.45, 0.1, 0.3, 0];
  b.box(0.46, 1.86, 2.26, 0xd9604f, { y: 5.1, ry: 0.35 });
  b.box(2.26, 1.86, 0.46, 0xd9604f, { y: 5.1, ry: 0.35 });
  b.ball(0.42, 0, 0xd9604f, { y: 6.2, x: 0.35 });
  b.ball(0.42, 0, 0xd9604f, { y: 6.2, x: -0.35 });
  b.shade = true;
  b.surface = METAL;
  b.cyl(0.05, 0.07, 4.4, 5, GOLD, { x: -2.9, y: 5.2, z: 1.9 });
  b.surface = null;
  b.box(1.3, 0.75, 0.06, 0x2f6a5a, { x: -2.2, y: 6.9, z: 1.9 });
}

interface Spinner { build: Builder; axis: 'y' | 'z'; y: number; z: number; speed: number; glow?: boolean }

function landmark(b: Builder, leaf: Builder, glow: Builder, l: Landmark): Spinner | null {
  switch (l.kind) {
    case 'windmill': {
      b.surface = STONE;
      b.cyl(1.5, 1.7, 0.8, 8, 0x8b8590, { y: 0.1 });
      b.surface = PLASTER;
      b.cyl(0.95, 1.5, 4.6, 8, 0xe6d2b6, { y: 2.2 });
      tieredCone(b, 1.35, 1.5, 8, 0x8f5648, 4.4, 4);
      b.surface = TIMBER;
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.39; b.box(0.13, 4.5, 0.1, BEAM, { x: Math.sin(a) * 1.24, y: 2.2, z: Math.cos(a) * 1.24, ry: a, rx: -0.12 }); }
      b.box(0.8, 1.4, 0.2, WOOD, { y: 0.9, z: 1.36 });
      windowAt(b, glow, 0, 2.8, 1.16, 0.45, 0.5);
      b.garland(leaf, [[-1.2, 0.3, 1], [-1.15, 1.1, 1], [-0.7, 1.8, 1.25], [0, 2, 1.36], [0.8, 1.6, 1.2]], 0.3, ROSES);
      const s = new Builder();
      s.shade = false;
      s.surface = TIMBER;
      s.cyl(0.2, 0.2, 0.5, 8, BEAM, { rx: Math.PI / 2 });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const put = (along: number, across: number, w: number, h: number, d: number, c: number) =>
          s.box(w, h, d, c, { x: -Math.sin(a) * along + Math.cos(a) * across, y: Math.cos(a) * along + Math.sin(a) * across, rz: a });
        put(1.5, 0, 0.13, 3, 0.1, WOOD);
        put(1.8, 0.4, 0.7, 2.2, 0.03, i % 2 ? 0xf1e2c6 : 0xdd9c66);
        for (let k = 0; k < 5; k++) put(0.8 + k * 0.5, 0.4, 0.78, 0.05, 0.07, WOOD);
      }
      return { build: s, axis: 'z', y: 4.2, z: 1.5, speed: 0.7 };
    }
    case 'lighthouse': {
      b.surface = STONE;
      b.cyl(1.7, 1.95, 0.9, 9, 0x7f7a88, { y: 0.1 });
      b.surface = PLASTER;
      for (let i = 0; i < 5; i++) b.cyl(1.28 - i * 0.12, 1.4 - i * 0.12, 1.25, 10, i % 2 ? 0xeedfc8 : 0xb9594a, { y: 1 + i * 1.25 });
      b.surface = METAL;
      b.cyl(1.2, 1.1, 0.2, 10, DARK, { y: 6.75 });
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; b.cyl(0.03, 0.03, 0.5, 4, GOLD, { x: Math.sin(a) * 1.1, y: 7.05, z: Math.cos(a) * 1.1 }); }
      tieredCone(b, 1.05, 1.1, 10, 0x3f6b5e, 7.75, 3);
      glow.shade = false;
      glow.cyl(0.6, 0.6, 1, 8, 0xffdc94, { y: 7.3 });
      const s = new Builder();
      s.shade = false;
      for (const k of [1, -1]) s.box(1.1, 0.35, 0.35, 0xffefc8, { x: k * 0.9 });
      return { build: s, axis: 'y', y: 7.3, z: 0, speed: 1.4, glow: true };
    }
    case 'blossom':
      giantTree(b, leaf);
      return null;
    case 'arch':
      stoneArch(b, leaf);
      return null;
    case 'rocket': {
      // An old brass sky-ship on its pedestal, half reclaimed by roses.
      b.surface = STONE;
      b.cyl(1.9, 2.15, 0.6, 10, 0x7f7a88, { y: 0.1 });
      b.surface = [0.42, 0.2, 0.5, 0];
      b.cyl(1.05, 0.8, 1.2, 10, 0xcdb596, { y: 1.5 });
      b.cyl(1.05, 1.05, 2.2, 10, 0xe9d8bd, { y: 3.2 });
      b.cone(1.05, 1.8, 10, 0x3f6b5e, { y: 5.2 });
      b.surface = METAL;
      for (const y of [2.1, 2.3, 4.25]) b.cyl(1.09, 1.09, 0.11, 10, GOLD, { y });
      b.ball(0.12, 1, GOLD, { y: 6.15 });
      b.surface = [0.42, 0.2, 0.5, 0];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        b.box(0.16, 1.7, 1.1, 0xa8584a, { x: Math.sin(a) * 1.15, y: 1.15, z: Math.cos(a) * 1.15, ry: a });
      }
      b.surface = METAL;
      b.cyl(0.52, 0.52, 0.16, 12, GOLD, { y: 3.5, z: 1, rx: Math.PI / 2 });
      glow.shade = false;
      glow.cyl(0.4, 0.4, 0.2, 10, LIGHT, { y: 3.5, z: 1.01, rx: Math.PI / 2 });
      b.garland(leaf, Array.from({ length: 12 }, (_, i) => [Math.sin(i * 0.75) * (1.55 - i * 0.045), 0.4 + i * 0.3, Math.cos(i * 0.75) * (1.55 - i * 0.045)] as [number, number, number]), 0.3, ROSES);
      return null;
    }
    case 'city':
      oldTown(b, leaf, glow);
      return null;
    case 'observatory':
      b.surface = STONE;
      b.cyl(2.4, 2.65, 0.8, 12, 0x7f7a88, { y: 0.1 });
      b.surface = PLASTER;
      b.cyl(2.2, 2.25, 2, 12, 0xdcd3c2, { y: 1.3 });
      b.surface = METAL;
      b.cyl(2.35, 2.35, 0.16, 12, GOLD, { y: 2.38 });
      b.surface = [0.38, 0.25, 0.4, 0];
      b.ball(2.15, 2, 0x4c7d74, { y: 2.45 });
      b.surface = METAL;
      b.box(0.9, 2.2, 1.2, DARK, { y: 3.7, z: 0.9, rx: 0.7 });
      b.cyl(0.34, 0.42, 2.6, 8, GOLD, { y: 4.6, z: 1.6, rx: 0.8 });
      b.surface = TIMBER;
      b.box(0.9, 1.6, 0.2, BEAM, { y: 1, z: 2.2 });
      b.surface = null;
      for (const a of [0.8, 1.6, 2.5, 3.8, 4.7, 5.5]) windowAt(b, glow, Math.sin(a) * 2.2, 1.45, Math.cos(a) * 2.2, 0.42, 0.7, a);
      b.garland(leaf, [[-1.7, 0.4, 1.7], [-1.5, 1.4, 1.75], [-0.8, 2.1, 2.2], [0, 2.3, 2.4], [0.9, 2.1, 2.15], [1.6, 1.2, 1.75]], 0.3, ROSES);
      return null;
  }
}

/** The great blossom: a leaning trunk under wide tiers of pink. */
function giantTree(b: Builder, leaf: Builder): void {
  b.surface = TIMBER;
  b.limb([[0, -0.2, 0], [0.3, 1.3, 0.1], [-0.1, 2.7, 0], [0.2, 4.2, 0.1], [0, 5.3, 0]], 0.72, 0.22, 0x5b4038);
  for (const [x, y, z, y0] of [[2.5, 4.3, 0.5, 2.3], [-2.4, 4.7, -0.5, 2.6], [0.4, 4.9, 2.2, 3], [-0.4, 4.4, -2.2, 2.8]])
    b.limb([[0, y0, 0], [x * 0.45, y0 + 0.8, z * 0.45], [x * 0.95, y - 0.2, z * 0.95]], 0.3, 0.1, 0x5b4038);
  for (let i = 0; i < 5; i++) { const a = i * 1.26; b.limb([[0, 0.45, 0], [Math.sin(a) * 0.8, 0.12, Math.cos(a) * 0.8], [Math.sin(a) * 1.35, -0.12, Math.cos(a) * 1.35]], 0.26, 0.08, 0x5b4038); }
  b.surface = leaf.surface = LEAF;
  b.canopy(leaf, 2.1, 0.42, 0xe8a5ab, { y: 5.9 });
  b.canopy(leaf, 1.6, 0.4, 0xefb6b4, { x: 2.6, y: 4.6, z: 0.5 });
  b.canopy(leaf, 1.6, 0.4, 0xdd949f, { x: -2.5, y: 5, z: -0.5 });
  b.canopy(leaf, 1.4, 0.42, 0xf3c6bd, { x: 0.4, y: 5.1, z: 2.3 });
  b.canopy(leaf, 1.4, 0.4, 0xe29ca6, { x: -0.4, y: 4.7, z: -2.3 });
  b.surface = leaf.surface = null;
}

const SPRING = 3.1;
/** Weathered sandstone, overgrown with roses, wide enough to run through. */
function stoneArch(b: Builder, leaf: Builder): void {
  const R0 = 2.15, Y = SPRING;
  const stone = (i: number) => mixHex(0xb7a58c, i % 3 ? 0x94897c : 0xc9b79b, 0.35 + 0.25 * (i % 2));
  b.surface = STONE;
  for (const x of [-2.2, 2.2]) {
    b.boulder(1.0, stone(1), { x, y: 0.1, sy: 0.45 });
    for (let i = 0; i < 4; i++) b.box(1.2 - i * 0.03, 0.78, 1.15 - i * 0.03, stone(i + (x > 0 ? 2 : 0)), { x: x + (i % 2 ? 0.04 : -0.03), y: 0.55 + i * 0.75, ry: (i % 2 ? 1 : -1) * 0.05 });
  }
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI;
    b.box(0.86 + (i % 2) * 0.08, 0.64, 1.12 + ((i * 7) % 3) * 0.05, stone(i), { x: Math.cos(a) * R0, y: Y + 0.15 + Math.sin(a) * R0, rz: a + (i % 2 ? 0.03 : -0.03) });
  }
  b.surface = null;

  for (const z of [-0.66, 0.66]) {
    b.garland(leaf, [[-2.75, 0.3, z], [-2.8, 1.4, z], [-2.7, 2.6, z], ...arc(2.62, Y + 0.2, z, Math.PI, 0, 14), [2.7, 2.7, z], [2.85, 1.9, z]], 0.34, ROSES);
    b.garland(leaf, [[2.6, 0.2, z], [2.9, 0.7, z], [2.7, 1.3, z]], 0.3, ROSES);
  }
}

/** A pocket old town: a seeded grid of stone towers with lit windows. */
function oldTown(b: Builder, leaf: Builder, glow: Builder): void {
  const rng = createRng(12);
  const stone = [0xcdb79e, 0xbda792, 0xd6c4ac, 0xab9c98];
  const tiles = [0x56687a, 0x9a5c4c, 0x4c7468, 0x7b5a78];
  b.surface = STONE;
  b.box(7.2, 0.6, 7.2, 0x77717f, { y: 0.02 });
  for (let i = 0; i < 9; i++) for (const e of [-3.5, 3.5]) {
    b.box(0.42, 0.34, 0.26, 0x8b8590, { x: -3.4 + i * 0.85, y: 0.46, z: e });
    b.box(0.26, 0.34, 0.42, 0x8b8590, { x: e, y: 0.46, z: -3.4 + i * 0.85 });
  }
  glow.shade = false;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const keep = i === 0 && j === 0;
    const w = keep ? 1.9 : 1.4 + rng() * 0.3;
    const h = 2 + rng() * 2.1 + (keep ? 3.4 : 0);
    const x = i * 2.2;
    const z = j * 2.2;
    const c = stone[Math.floor(rng() * stone.length)];
    const roof = tiles[Math.floor(rng() * tiles.length)];
    const round = rng() < 0.4;
    b.surface = PLASTER;
    if (round) b.cyl(w * 0.5, w * 0.56, h, 10, c, { x, y: 0.25 + h / 2, z }); else b.box(w, h, w, c, { x, y: 0.25 + h / 2, z });
    b.surface = STONE;
    if (round) b.cyl(w * 0.6, w * 0.52, 0.26, 10, mixHex(c, 0x6b6470, 0.35), { x, y: 0.2 + h, z });
    else b.box(w + 0.2, 0.22, w + 0.2, mixHex(c, 0x6b6470, 0.35), { x, y: 0.25 + h, z });
    const rh = w * (keep ? 1.5 : 0.9 + rng() * 0.5);
    b.surface = TILE;
    b.cone(w * (round ? 0.68 : 0.86), rh, round ? 10 : 4, roof, { x, y: 0.34 + h + rh / 2, z, ry: round ? 0 : Math.PI / 4 });
    b.cone(w * (round ? 0.44 : 0.56), rh * 0.68, round ? 10 : 4, mixHex(roof, 0xf0d8c0, 0.14), { x, y: 0.40 + h + rh * 0.34 + rh * 0.34, z, ry: round ? 0 : Math.PI / 4 });
    b.surface = METAL;
    b.cyl(0.025, 0.04, 0.6, 4, GOLD, { x, y: 0.5 + h + rh, z });
    b.surface = PLASTER;
    if (keep) b.box(0.6, 0.4, 0.02, 0xd9604f, { x: x + 0.3, y: 0.7 + h + rh, z });
    for (let y = 1; y < h - 0.15; y += 0.68) for (let k = 0; k < 4; k++) for (const u of keep ? [-0.28, 0.28] : [-0.22, 0.22]) {
      if (rng() < 0.3) continue;
      const a = (k * Math.PI) / 2 + (round ? u * 1.6 : 0);
      const half = w / 2 + 0.035;
      const off = round ? 0 : u * w;
      const at = { x: x + Math.sin(a) * half + Math.cos(a) * off, y: y + 0.1, z: z + Math.cos(a) * half - Math.sin(a) * off, ry: a };
      b.surface = STONE;
      b.box(0.28, 0.42, 0.04, mixHex(c, 0x5a4a50, 0.55), at);
      const lit = rng() < 0.72;
      if (lit) glow.box(0.17, 0.3, 0.07, rng() < 0.8 ? LIGHT : 0xffa765, at); else b.box(0.17, 0.3, 0.07, 0x37394c, at);
    }
  }
  for (const [x, z] of [[-3.4, 3.4], [3.4, 3.4], [3.4, -3.4], [-3.4, -3.4]] as const) b.garland(leaf, [[x, 0.3, z], [x * 0.98, 0.7, z * 0.6], [x * 1.0, 0.6, z * 0.2]], 0.34, ROSES);
  b.surface = null;
}

const BARK = 0x59423a;

/** Wind-bent trunk carrying flat cushions of leaves, like an old cedar. */
function windswept(b: Builder, leaf: Builder, s: number, color: number, lean: number, seed: number, x0 = 0, z0 = 0): void {
  const w = (n: number) => Math.sin(seed * 41 + n * 2.7);
  const L = lean * s;
  const top: [number, number, number] = [x0 + L * 0.75, 2.95 * s, z0 + w(1) * 0.2 * s];
  b.surface = TIMBER;
  b.limb([[x0, -0.15, z0], [x0 + L * 0.55, 0.85 * s, z0 + w(2) * 0.12 * s], [x0 + L * 0.25, 1.75 * s, z0 + w(3) * 0.16 * s], top], 0.2 * s, 0.07 * s, BARK);
  const pads: [number, number, number, number][] = [
    [top[0], top[1] + 0.22 * s, top[2], 0.92],
    [x0 + L * 0.3 + (0.95 + w(4) * 0.12) * s, 2.42 * s, z0 + w(5) * 0.35 * s, 0.76],
    [x0 + L * 0.3 - (0.9 + w(6) * 0.12) * s, 2.62 * s, z0 - w(5) * 0.35 * s, 0.74],
    [x0 + L * 0.3 + w(7) * 0.3 * s, 2.24 * s, z0 + (0.88 + w(8) * 0.1) * s, 0.62],
    [x0 + L * 0.3 - w(7) * 0.3 * s, 2.5 * s, z0 - (0.88 + w(9) * 0.1) * s, 0.62],
  ];
  for (const [x, y, z] of pads.slice(1)) b.limb([[x0 + L * 0.32, 1.55 * s, z0], [x0 + L * 0.3 + (x - x0 - L * 0.3) * 0.5, (1.62 * s + y) / 2 + 0.08 * s, z0 + (z - z0) * 0.5], [x, y - 0.08 * s, z]], 0.085 * s, 0.035 * s, BARK);
  b.surface = leaf.surface = LEAF;
  pads.forEach(([x, y, z, r], i) => b.canopy(leaf, r * s, 0.42, mixHex(color, i % 2 ? 0x25483c : 0xb9b56a, 0.1), { x, y, z, ry: i }));
  b.surface = leaf.surface = null;
}

function prop(b: Builder, leaf: Builder, glow: Builder, p: Prop): void {
  const s = p.scale;
  const t = p.tint;
  switch (p.kind) {
    case 'round': windswept(b, leaf, s, mixHex(0x4a7a4c, 0x7f9a50, t), (t - 0.5) * 1.3, t); break;
    case 'autumn': windswept(b, leaf, s, mixHex(0xc07f3e, 0xd3a552, t), (t - 0.5) * 1.3, t); break;
    case 'pink': windswept(b, leaf, s, mixHex(0xdd939d, 0xf0bdb5, t), (t - 0.5) * 1.3, t); break;
    case 'palm':
      // Twin trunks leaning together by the water.
      windswept(b, leaf, s * 0.98, mixHex(0x4d7a50, 0x6f9250, t), 0.55, t, -0.16, 0);
      windswept(b, leaf, s * 0.68, mixHex(0x5a8450, 0x84994f, t), 0.8, t + 0.4, 0.26, 0.2);
      break;
    case 'pine': {
      const c = mixHex(0x2f5f58, 0x4d7a5c, t);
      b.surface = TIMBER;
      b.limb([[0, -0.1, 0], [0.04, 1.4 * s, 0], [0, 3.7 * s, 0]], 0.16 * s, 0.03 * s, BARK);
      b.surface = leaf.surface = LEAF;
      for (let i = 0; i < 5; i++) b.canopy(leaf, (1 - i * 0.17) * s, 0.34, mixHex(c, 0x9fb08a, i * 0.05), { y: (0.95 + i * 0.62) * s, ry: i * 1.3 }, true);
      b.surface = leaf.surface = null;
      break;
    }
    case 'bush': {
      const c = mixHex(0x4f7a4e, 0x7c934f, t);
      b.surface = leaf.surface = LEAF;
      b.canopy(leaf, 0.6 * s, 0.72, c, { y: 0.32 * s });
      b.canopy(leaf, 0.42 * s, 0.8, mixHex(c, 0xb9b56a, 0.14), { x: 0.34 * s, y: 0.28 * s, z: 0.16 * s });
      b.surface = leaf.surface = null;
      if (t > 0.35) b.garland(leaf, [[-0.4 * s, 0.35 * s, 0.2 * s], [0, 0.66 * s, 0.1 * s], [0.4 * s, 0.45 * s, 0.3 * s]], 0.2, t > 0.7 ? [0xd9604f, 0xe79a98] : [0xf3dccb, 0xf0c3b0]);
      break;
    }
    case 'rock':
      b.surface = STONE;
      b.boulder(0.78 * s, mixHex(0x746f80, 0x948b94, t), { y: 0.22 * s, sy: 0.68, ry: t * 6 });
      b.boulder(0.34 * s, 0x857e8a, { x: 0.55 * s, y: 0.1 * s, z: 0.3 * s });
      b.surface = null;
      break;
    case 'lamp':
      b.surface = STONE;
      b.box(0.36, 0.3, 0.36, 0x62647a, { y: 0.1 });
      b.surface = METAL;
      b.cyl(0.05, 0.07, 1.5, 6, DARK, { y: 0.95 });
      b.cyl(0.09, 0.09, 0.06, 6, GOLD, { y: 1.5 });
      lantern(b, glow, 0, 1.72, 0, 1.05);
      break;
    case 'fence':
      b.surface = TIMBER;
      [-1.9, -0.63, 0.63, 1.9].forEach((x, i) => b.box(0.17, 1, 0.17, WOOD, { x, y: 0.38, rz: Math.sin(i * 3 + t * 9) * 0.06 }));
      [0.35, 0.66].forEach((y, i) => b.box(4.1, 0.13, 0.08, 0x80604a, { y, rz: (t - 0.5 + i * 0.4) * 0.04 }));
      b.surface = null;
      b.garland(leaf, [[-1.9, 0.2, 0], [-1.2, 0.6, 0.02], [-0.5, 0.5, 0], [0.1, 0.25, 0.05]], 0.22, ROSES);
      break;
    case 'mushroom':
      b.surface = [0.8, 0.4, 0, 0];
      b.cyl(0.3, 0.42, 0.55, 8, 0xeedfc8, { y: 0.22 });
      b.shade = false;
      b.surface = [0.4, 0.15, 0.5, 0];
      b.ball(0.92, 2, 0xc4513f, { y: 0.42, sy: 0.42 });
      for (let i = 0; i < 6; i++) b.cyl(0.11, 0.13, 0.05, 7, 0xf6e6cc, { x: Math.cos(i * 1.05) * 0.5, y: 0.75, z: Math.sin(i * 1.05) * 0.5 });
      b.cyl(0.16, 0.18, 0.05, 7, 0xf6e6cc, { y: 0.81 });
      b.shade = true;
      b.surface = null;
      break;
  }
}
