import {
  BufferAttribute, BufferGeometry, Color, Group, IcosahedronGeometry, Mesh, Vector3,
} from 'three';
import { CONFIG } from '../config';
import { anyTangent, clamp, moveAlong, smoothstep, surfaceDistance, tangentTowards } from '../core/sphere';
import { surfaceMaterial } from '../gfx/materials';
import { noise3 } from '../gfx/noise';
import type { Quality } from '../gfx/quality';
import { clearance } from '../debug/autopilot';
import { PATH_HALF_WIDTH, type Biome, type Layout } from './layout';

const R = CONFIG.planet.radius;
const TINT: Record<Biome, number> = { meadow: 0x6f9a68, autumn: 0xa3995f, pine: 0x4c7a70, blossom: 0x87987a, beach: 0x94a07c };

/** Ground and paths. (Ponds are drawn by gfx/water.) */
export function buildPlanet(layout: Layout, q: Quality): Group {
  const group = new Group();
  const ground = new Mesh(groundGeometry(layout, q), surfaceMaterial(q, 'ground'));
  ground.receiveShadow = true;
  group.add(ground);

  const dirt = surfaceMaterial(q, 'path');
  const add = (g: BufferGeometry, color: number, order: number) => {
    const n = g.attributes.position.count;
    const c = new Color(color);
    const col = new Float32Array(n * 3);
    const surf = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); surf.set([0.9, 1, 0, 0], i * 4); }
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setAttribute('aSurf', new BufferAttribute(surf, 4));
    const m = new Mesh(g, dirt);
    m.receiveShadow = true;
    m.renderOrder = order;
    group.add(m);
  };
  add(mergeRibbons(layout, PATH_HALF_WIDTH + 0.4, 0.05), 0x8c897a, 1);
  for (const s of [layout.depot, ...layout.houses]) add(capGeometry(s.zone, CONFIG.zone.radius + 0.4, layout.terrain.groundRadius(s.zone) + 0.08), 0x9a9482, 2);
  return group;
}

function groundGeometry(layout: Layout, q: Quality): BufferGeometry {
  const g = new IcosahedronGeometry(R, q.ground);
  const pos = g.attributes.position as BufferAttribute;
  const count = pos.count;
  const color = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const surf = new Float32Array(count * 4);
  const base = new Color(TINT.meadow), dark = new Color(0x3f6e60), sand = new Color(0xb9a794), bed = new Color(0x8d8674);
  const rock = new Color(0x7d788c), pale = new Color(0xc4b4b8), tint = new Color(), c = new Color();
  const d = new Vector3(), t = new Vector3(), b = new Vector3(), e = new Vector3(), n = new Vector3();
  const EPS = 0.16;
  const seen = new Map<string, number>();
  const index = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    // Vertices are shared by about six triangles: work each one out once.
    const key = `${Math.round(d.x * 2e5)},${Math.round(d.y * 2e5)},${Math.round(d.z * 2e5)}`;
    const twin = seen.get(key);
    if (twin !== undefined) {
      index[i] = twin;
      continue;
    }
    index[i] = i;
    seen.set(key, i);
    const h = layout.terrain.height(d);
    anyTangent(d, t);
    b.crossVectors(d, t);
    const ht = (layout.terrain.height(e.copy(d).addScaledVector(t, EPS / R).normalize()) - h) / EPS;
    const hb = (layout.terrain.height(e.copy(d).addScaledVector(b, EPS / R).normalize()) - h) / EPS;
    n.copy(d).addScaledVector(t, -ht).addScaledVector(b, -hb).normalize().toArray(normal, i * 3);

    const biome = layout.biomeAt(d);
    const patch = noise3(d.x * 7, d.y * 7, d.z * 7) * 0.7 + noise3(d.x * 17, d.y * 17, d.z * 17) * 0.4;
    c.copy(base).lerp(dark, clamp(0.42 + patch * 0.7, 0, 0.9));
    c.lerp(tint.setHex(TINT[biome.kind]), smoothstep(0, 0.55, biome.amount) * 0.75);
    let rough = 0.93, bump = 1;
    for (const r of layout.terrain.ridges) {
      const k = d.angleTo(r.dir) * R;
      if (k >= r.r) continue;
      // Bare rock where it is high or steep, grass in the folds.
      const bare = smoothstep(0.55, 1.3, h + Math.hypot(ht, hb) * 1.1 + patch * 0.5) * (1 - smoothstep(r.r * 0.75, r.r, k));
      c.lerp(tint.copy(rock).lerp(pale, smoothstep(1.4, 3, h)), bare);
      rough = 0.93 - bare * 0.12;
      bump = 1 + bare * 1.1;
    }
    if (layout.terrain.ponds.some((p) => surfaceDistance(d, p.dir, R) < p.r + 2)) {
      c.lerp(sand, 1 - smoothstep(-0.15, 0.2, h));
      if (h < CONFIG.planet.waterLevel - 0.2) c.lerp(bed, 0.8);
      bump = 0.6;
    }
    let ao = 1;
    for (const s of layout.collision.colliders) if (d.dot(s.up) > s.cosReach) ao = Math.min(ao, 0.66 + 0.34 * smoothstep(-0.2, 1.1, clearance(s, d)));
    color.set([c.r * ao, c.g * ao, c.b * ao], i * 3);
    surf.set([rough, bump, 0, 0], i * 4);
    pos.setXYZ(i, d.x * (R + h), d.y * (R + h), d.z * (R + h));
  }
  // Keep only the distinct vertices.
  const slot = new Uint32Array(count);
  const keep: number[] = [];
  for (let i = 0; i < count; i++) if (index[i] === i) { slot[i] = keep.length; keep.push(i); }
  const pick = (from: ArrayLike<number>, k: number) => {
    const to = new Float32Array(keep.length * k);
    keep.forEach((v, n) => { for (let j = 0; j < k; j++) to[n * k + j] = from[v * k + j]; });
    return new BufferAttribute(to, k);
  };
  const packed = new BufferGeometry();
  packed.setAttribute('position', pick(pos.array, 3));
  packed.setAttribute('color', pick(color, 3));
  packed.setAttribute('normal', pick(normal, 3));
  packed.setAttribute('aSurf', pick(surf, 4));
  packed.setIndex(new BufferAttribute(index.map((v) => slot[v]), 1));
  g.dispose();
  return packed;
}

/** A disc that follows the curvature at a constant radius. */
export function capGeometry(dir: Vector3, arc: number, radius: number, rings = 4, seg = 36): BufferGeometry {
  const t = anyTangent(dir);
  const verts: number[] = [];
  const norms: number[] = [];
  const edge: number[] = [];
  const idx: number[] = [];
  const p = new Vector3();
  for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
    moveAlong(dir, t.clone().applyAxisAngle(dir, (j / seg) * Math.PI * 2), (arc * i) / rings, R, p);
    norms.push(p.x, p.y, p.z);
    edge.push(Math.min(1, ((1 - i / rings) * arc) / 1.3));
    verts.push(p.x * radius, p.y * radius, p.z * radius);
    if (i < rings) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      idx.push(a, a + seg, b, b, a + seg, b + seg);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(norms), 3));
  g.setAttribute('aEdge', new BufferAttribute(new Float32Array(edge), 1));
  g.setIndex(idx);
  return g;
}

function mergeRibbons(layout: Layout, half: number, lift: number): BufferGeometry {
  const verts: number[] = [];
  const norms: number[] = [];
  const idx: number[] = [];
  const side = new Vector3();
  const v = new Vector3();
  const edge: number[] = [];
  const LANES = 4;
  for (const path of layout.paths) {
    const pts: Vector3[] = [];
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < 3; k++) pts.push(path[i].clone().lerp(path[i + 1], k / 3).normalize());
    pts.push(path[path.length - 1]);
    const start = verts.length / 3;
    pts.forEach((p, i) => {
      const along = i < pts.length - 1 ? tangentTowards(p, pts[Math.min(pts.length - 1, i + 2)], anyTangent(p))
        : tangentTowards(p, pts[i - 2], anyTangent(p)).negate();
      side.crossVectors(p, along);
      const w = half * (1 + 0.07 * Math.sin(i * 0.9 + start));
      for (let l = 0; l <= LANES; l++) {
        moveAlong(p, side, w * (1 - (2 * l) / LANES), R, v);
        const r = layout.terrain.groundRadius(v) + lift;
        verts.push(v.x * r, v.y * r, v.z * r);
        norms.push(v.x, v.y, v.z);
        edge.push(1 - Math.abs(1 - (2 * l) / LANES));
      }
      if (i) for (let l = 0; l < LANES; l++) {
        const a = start + (i - 1) * (LANES + 1) + l;
        const b = a + LANES + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    });
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(norms), 3));
  g.setAttribute('aEdge', new BufferAttribute(new Float32Array(edge), 1));
  g.setIndex(idx);
  return g;
}
