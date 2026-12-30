/**
 * Deterministic description of the world: where everything stands and what is
 * solid. Pure data, no rendering, so tests can check reachability.
 */
import { Quaternion, Vector3 } from 'three';
import { CONFIG } from '../config';
import { createRng } from '../core/rng';
import { anyTangent, moveAlong, projectTangent, rotateAround, surfaceDistance, tangentTowards } from '../core/sphere';
import { CollisionWorld, makeCollider, type Collider } from './colliders';
import type { SymbolName } from './symbols';
import { Terrain, type Disc } from './terrain';

export interface Site {
  id: number;
  name: string;
  symbol: SymbolName;
  color: number;
  dir: Vector3;
  facing: Vector3;
  /** Centre of the delivery zone, in front of the door. */
  zone: Vector3;
  style: number;
}
export type LandmarkKind = 'windmill' | 'lighthouse' | 'blossom' | 'arch' | 'rocket' | 'observatory' | 'city';
export interface Landmark { kind: LandmarkKind; dir: Vector3; facing: Vector3 }
export type PropKind = 'round' | 'pine' | 'autumn' | 'pink' | 'palm' | 'bush' | 'rock' | 'lamp' | 'fence' | 'mushroom';
export interface Prop { kind: PropKind; dir: Vector3; facing: Vector3; scale: number; tint: number }
export type Biome = 'meadow' | 'autumn' | 'pine' | 'blossom' | 'beach';

export interface Layout {
  terrain: Terrain;
  depot: Site;
  houses: Site[];
  landmarks: Landmark[];
  paths: Vector3[][];
  props: Prop[];
  collision: CollisionWorld;
  biomes: { kind: Biome; dir: Vector3 }[];
  biomeAt(d: Vector3): { kind: Biome; amount: number };
}

const R = CONFIG.planet.radius;
export const PATH_HALF_WIDTH = 0.95;

const HOUSES: [string, SymbolName, number][] = [
  ['Star Cottage', 'star', 0xffc21f],
  ['Heart House', 'heart', 0xff4f6d],
  ['Clover Farm', 'clover', 0x2fae5b],
  ['Moon Lodge', 'moon', 0x7a5cf0],
  ['Drop Villa', 'drop', 0x2b8ff2],
  ['Bolt Garage', 'bolt', 0xff7a1a],
  ['Diamond Den', 'diamond', 0x17b8c4],
  ['Plus Clinic', 'plus', 0xe23d3d],
  ['Hex Hive', 'hexagon', 0xd99412],
  ['Button Bungalow', 'circle', 0xf06fc0],
  ['Peak Chalet', 'triangle', 0x4a63d8],
  ['Block Loft', 'square', 0x8f5a3c],
];

const LANDMARK_RADIUS: Record<LandmarkKind, number> = {
  windmill: 2.6, lighthouse: 2.4, blossom: 1.8, arch: 3.2, rocket: 2.4, observatory: 3, city: 4.5,
};

export function createLayout(seed: number = CONFIG.planet.layoutSeed): Layout {
  const rng = createRng(seed);
  const terrain = new Terrain();
  const solids: Collider[] = [];
  /** Keep-outs used while scattering things. */
  const discs: Disc[] = [];
  const dist = (a: Vector3, b: Vector3) => surfaceDistance(a, b, R);
  const randomDir = () => {
    const y = rng() * 2 - 1;
    const a = rng() * Math.PI * 2;
    const s = Math.sqrt(1 - y * y);
    return new Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
  };
  const randomFacing = (d: Vector3) => rotateAround(anyTangent(d), d, rng() * Math.PI * 2);

  // --- Sites: a jittered Fibonacci sphere, rotated so the depot is at a pole.
  const total = HOUSES.length + 1;
  const points = Array.from({ length: total }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / total;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const s = Math.sqrt(1 - y * y);
    return new Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
  });
  const toPole = new Quaternion().setFromUnitVectors(points[0], new Vector3(0, 1, 0));
  points.forEach((p, i) => {
    p.applyQuaternion(toPole).normalize();
    if (i) p.copy(moveAlong(p, randomFacing(p), rng() * 2.6, R));
  });

  // Names are shuffled so neighbouring houses never share similar colours by index.
  const order = HOUSES.map((_, i) => (i * 5) % HOUSES.length);
  const makeSite = (dir: Vector3, i: number): Site => {
    const near = points.filter((p) => p !== dir).sort((a, b) => dist(a, dir) - dist(b, dir))[i % 2];
    const facing = tangentTowards(dir, near, anyTangent(dir));
    const isDepot = i === 0;
    const [name, symbol, color] = isDepot ? (['Courier Depot', 'depot', 0xff8a1f] as const) : HOUSES[order[i - 1]];
    return { id: i, name, symbol, color, dir, facing, zone: moveAlong(dir, facing, isDepot ? 6 : 4.8, R), style: i % 4 };
  };
  const [depot, ...houses] = points.map(makeSite);
  const sites = [depot, ...houses];

  for (const s of sites) {
    const isDepot = s === depot;
    terrain.flats.push({ dir: s.dir, r: isDepot ? 6.5 : 5 });
    terrain.flats.push({ dir: s.zone, r: 2.4 });
    discs.push({ dir: s.dir, r: isDepot ? 5 : 4.4 }, { dir: s.zone, r: 2.9 });
    if (isDepot) {
      solids.push(makeCollider(s.dir, s.facing, R, { hx: 3.1, hz: 2.2, h: 7, cam: true }));
    } else {
      solids.push(makeCollider(s.dir, s.facing, R, { hx: 1.75, hz: 1.6, h: 6, cam: true }));
      for (const side of [-1, 1])
        solids.push(makeCollider(s.dir, s.facing, R, { x: side * 3.9, z: 0, hx: 0.1, hz: 1.5, h: 0.75 }));
    }
  }

  // --- Ponds and landmarks fill the biggest gaps between sites.
  const largestGap = (): Vector3 => {
    let best = randomDir();
    let bestScore = -Infinity;
    for (let i = 0; i < 900; i++) {
      const d = randomDir();
      let score = Infinity;
      for (const k of discs) score = Math.min(score, dist(d, k.dir) - k.r);
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  };
  const landmarks: Landmark[] = [];
  const obstacles: Disc[] = sites.map((s) => ({ dir: s.dir, r: s === depot ? 5 : 4.7 }));

  const pondSizes = [5.6, 4.4, 4.8];
  for (const r of pondSizes) {
    const dir = largestGap();
    terrain.ponds.push({ dir, r });
    discs.push({ dir, r: r + 1 });
    obstacles.push({ dir, r: r + 1.6 });
  }
  const addLandmark = (kind: LandmarkKind, dir: Vector3) => {
    const facing = randomFacing(dir);
    const r = LANDMARK_RADIUS[kind];
    landmarks.push({ kind, dir, facing });
    discs.push({ dir, r: r + 0.6 });
    obstacles.push({ dir, r: r + 1.2 });
    if (kind === 'windmill') terrain.hill = { dir, r: 8 };
    else terrain.flats.push({ dir, r });
  };
  const pond0 = terrain.ponds[0];
  addLandmark('lighthouse', moveAlong(pond0.dir, randomFacing(pond0.dir), pond0.r + 1.6, R));
  for (const k of ['windmill', 'blossom', 'arch', 'rocket', 'observatory'] as const) addLandmark(k, largestGap());

  addLandmark('city', largestGap());
  // Ridges take whatever gaps are left; size follows the room available.
  for (let i = 0; i < 3; i++) {
    const dir = largestGap();
    const room = Math.min(...discs.map((k) => dist(dir, k.dir) - k.r));
    const r = Math.min(8.5, Math.max(4, room + 0.4));
    terrain.ridges.push({ dir, r });
    discs.push({ dir, r: r * 0.55 });
    obstacles.push({ dir, r: r * 0.8 });
  }

  // --- Paths: nearest-neighbour links plus whatever is needed to connect all.
  const links = new Set<string>();
  const parent = sites.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const link = (a: number, b: number) => {
    links.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    parent[find(a)] = find(b);
  };
  const pairs: [number, number, number][] = [];
  for (let a = 0; a < total; a++) for (let b = a + 1; b < total; b++) pairs.push([a, b, dist(sites[a].zone, sites[b].zone)]);
  pairs.sort((p, q) => p[2] - q[2]);
  for (const [a, b] of pairs) if (find(a) !== find(b)) link(a, b);
  for (let a = 0; a < total; a++) {
    const near = pairs.filter((p) => p[0] === a || p[1] === a)[0];
    link(near[0], near[1]);
  }
  for (const [a, b] of pairs.slice(0, 14)) link(a, b);

  const paths = [...links].map((key) => {
    const [a, b] = key.split('-').map(Number);
    return routePath(sites[a].zone, sites[b].zone, obstacles, (rng() - 0.5) * 5);
  });
  const samples = paths.flat();
  const pathGap = (d: Vector3) => {
    let m = Infinity;
    for (const p of samples) m = Math.min(m, dist(d, p));
    return m;
  };

  // --- Biomes tint the grass and pick the trees, so regions are recognisable.
  const byKind = (k: LandmarkKind) => landmarks.find((l) => l.kind === k)!.dir;
  const biomes: { kind: Biome; dir: Vector3 }[] = [
    { kind: 'beach', dir: pond0.dir },
    { kind: 'blossom', dir: byKind('blossom') },
    { kind: 'autumn', dir: byKind('windmill') },
    { kind: 'pine', dir: byKind('observatory') },
  ];
  const biomeAt = (d: Vector3) => {
    let kind: Biome = 'meadow';
    let amount = 0;
    for (const b of biomes) {
      const k = 1 - dist(d, b.dir) / (b.kind === 'beach' ? 13 : 20);
      if (k > amount) { amount = k; kind = b.kind; }
    }
    return { kind, amount };
  };

  // --- Scatter. `solid` items keep a gap wide enough to run through.
  const props: Prop[] = [];
  const GAP = CONFIG.player.radius * 2 + 0.75;
  const free = (d: Vector3, r: number, gap: number, pathMargin: number) => {
    for (const k of discs) if (dist(d, k.dir) < k.r + r + gap) return false;
    return pathGap(d) > PATH_HALF_WIDTH + r + pathMargin;
  };
  const put = (kind: PropKind, dir: Vector3, r: number, scale: number, solid: { r?: number; hx?: number; hz?: number; h: number; bounce?: boolean } | null, facing = randomFacing(dir)) => {
    props.push({ kind, dir, facing, scale, tint: rng() });
    if (!solid) return;
    discs.push({ dir, r });
    solids.push(makeCollider(dir, facing, terrain.groundRadius(dir), solid));
  };

  for (const path of paths) {
    let side = 1;
    for (let i = 4; i < path.length - 3; i += 5) {
      const along = tangentTowards(path[i], path[i + 1], anyTangent(path[i]));
      const out = new Vector3().crossVectors(path[i], along).multiplyScalar(side);
      const d = moveAlong(path[i], out, PATH_HALF_WIDTH + 0.75, R);
      if (free(d, 0.15, GAP, 0.3)) put('lamp', d, 0.15, 1, { r: 0.15, h: 3 }, out.clone().negate());
      side = -side;
    }
  }
  for (let i = 0, n = 0; i < 400 && n < 11; i++) {
    const d = randomDir();
    if (!free(d, 0.9, GAP, 0.6)) continue;
    put('mushroom', d, 0.9, 1, { r: 0.85, h: 0.75, bounce: true });
    n++;
  }
  for (let i = 0, n = 0; i < 500 && n < 20; i++) {
    const d = randomDir();
    if (!free(d, 2.1, GAP, 0.2)) continue;
    put('fence', d, 2.1, 1, { hx: 2, hz: 0.1, h: 0.8 });
    n++;
  }
  // Keep the view of the gate open from both sides.
  const gate = landmarks.find((l) => l.kind === 'arch')!;
  for (const k of [1, -1]) discs.push({ dir: moveAlong(gate.dir, gate.facing.clone().multiplyScalar(k), 5, R), r: 2.4 });
  for (let i = 0, n = 0; i < 2200 && n < 160; i++) {
    const d = randomDir();
    const b = biomeAt(d);
    // Groves: denser near biome centres and in noise patches.
    const patch = Math.sin(d.x * 9 + 1) * Math.sin(d.y * 8) * Math.sin(d.z * 10 + 2);
    if (rng() > 0.35 + b.amount * 0.6 + patch) continue;
    if (!free(d, 0.55, 1.35, 0.5)) continue;
    const themed = rng() < 0.25 + b.amount * 1.6;
    const kind: PropKind = !themed ? (rng() < 0.75 ? 'round' : 'pine')
      : b.kind === 'autumn' ? 'autumn' : b.kind === 'pine' ? 'pine' : b.kind === 'blossom' ? 'pink' : b.kind === 'beach' ? 'palm' : 'round';
    put(kind, d, 0.55, 0.85 + rng() * 0.5, { r: 0.3, h: 3.4 });
    n++;
  }
  for (let i = 0, n = 0; i < 700 && n < 42; i++) {
    const d = randomDir();
    const s = 0.7 + rng() * 0.6;
    if (!free(d, 0.75 * s, GAP, 0.4)) continue;
    put('rock', d, 0.75 * s, s, { r: 0.7 * s, h: 0.7 * s });
    n++;
  }
  for (let i = 0, n = 0; i < 900 && n < 68; i++) {
    const d = randomDir();
    if (!free(d, 0.6, GAP, 0.4)) continue;
    put('bush', d, 0.6, 0.85 + rng() * 0.35, { r: 0.55, h: 0.8 });
    n++;
  }

  // --- Landmark colliders.
  for (const l of landmarks) {
    const g = terrain.groundRadius(l.dir);
    const add = (o: Parameters<typeof makeCollider>[3]) => solids.push(makeCollider(l.dir, l.facing, g, o));
    if (l.kind === 'windmill') add({ r: 1.45, h: 7, cam: true });
    if (l.kind === 'lighthouse') add({ r: 1.4, h: 9, cam: true });
    if (l.kind === 'blossom') add({ r: 0.75, h: 6 });
    if (l.kind === 'arch') for (const x of [-2.2, 2.2]) add({ x, hx: 0.65, hz: 0.65, h: 5 });
    if (l.kind === 'rocket') add({ r: 1.3, h: 7, cam: true });
    if (l.kind === 'city') add({ hx: 3.3, hz: 3.3, h: 9, cam: true });
    if (l.kind === 'observatory') add({ r: 2.3, h: 5, cam: true });
  }

  return { terrain, depot, houses, landmarks, paths, props, collision: new CollisionWorld(solids), biomes, biomeAt };
}

/** A gently curved surface path that relaxes around obstacles. */
function routePath(a: Vector3, b: Vector3, obstacles: Disc[], sway: number): Vector3[] {
  const length = surfaceDistance(a, b, R);
  const n = Math.max(8, Math.round(length / 1.4));
  const pts: Vector3[] = [];
  const normal = new Vector3().crossVectors(a, b).normalize();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = a.clone().applyAxisAngle(normal, (length / R) * t);
    pts.push(p.addScaledVector(normal, (Math.sin(t * Math.PI * 2) * sway * 0.5 + Math.sin(t * Math.PI) * sway * 0.5) / R).normalize());
  }
  const tmp = new Vector3();
  for (let iter = 0; iter < 160; iter++) {
    for (let i = 1; i < n; i++) {
      tmp.copy(pts[i - 1]).add(pts[i + 1]).multiplyScalar(0.5);
      pts[i].lerp(tmp, 0.5).normalize();
      for (const o of obstacles) {
        const d = surfaceDistance(pts[i], o.dir, R);
        const min = o.r + PATH_HALF_WIDTH * 0.4;
        if (d >= min) continue;
        tmp.copy(pts[i]).sub(o.dir);
        projectTangent(tmp, o.dir);
        if (tmp.length() < 1e-4) tmp.copy(normal);
        pts[i].copy(moveAlong(o.dir, projectTangent(tmp, o.dir).normalize(), min, R));
      }
    }
  }
  return pts;
}
