import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshLambertMaterial, Sphere, Vector3,
} from 'three';
import { CONFIG } from '../config';
import { createRng } from '../core/rng';
import { anyTangent, moveAlong, tangentTowards } from '../core/sphere';
import { clearance } from '../debug/autopilot';
import { PATH_HALF_WIDTH, type Layout } from '../world/layout';
import { LIT, shared } from './materials';
import type { Quality } from './quality';

const R = CONFIG.planet.radius;
const PATCHES = 48;
type Kind = 'tuft' | 'poppy' | 'daisy' | 'lupin' | 'star';
interface Patch { dir: Vector3; meshes: Mesh[]; data: Partial<Record<Kind, { root: number[]; look: number[] }>> }

/** Collects small coloured triangles. A red channel below 0 marks grass, tinted per clump. */
class Petals {
  pos: number[] = []; col: number[] = []; nor: number[] = [];
  tri(a: Vector3, b: Vector3, c: Vector3, ca: number[], cb = ca, cc = ca): void {
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (n.y < 0) n.negate();
    for (const [v, k] of [[a, ca], [b, cb], [c, cc]] as const) { this.pos.push(v.x, v.y, v.z); this.col.push(...k); this.nor.push(n.x, n.y, n.z); }
  }
  /** A strip of quads narrowing to a point, bending from up towards `out`. */
  blade(at: Vector3, out: Vector3, h: number, w: number, bend: number, steps: number, color: (t: number) => number[]): void {
    const side = new Vector3(-out.z, 0, out.x).normalize();
    const p = (t: number) => at.clone().addScaledVector(out, bend * t * t).add(new Vector3(0, h * (t - 0.22 * bend * t * t), 0));
    const wide = (t: number) => w * (1 - t) ** 0.65 * (0.75 + 0.6 * t);
    for (let i = 0; i < steps; i++) {
      const a = i / steps, b = (i + 1) / steps;
      const l0 = p(a).addScaledVector(side, -wide(a)), r0 = p(a).addScaledVector(side, wide(a));
      const l1 = p(b).addScaledVector(side, -wide(b)), r1 = p(b).addScaledVector(side, wide(b));
      this.tri(l0, r0, r1, color(a), color(a), color(b));
      if (i < steps - 1) this.tri(l0, r1, l1, color(a), color(b), color(b));
    }
  }
  /** A ring of petals facing along a tilted axis. */
  bloom(c: Vector3, axis: Vector3, n: number, len: number, wide: number, cup: number, inner: number[], outer: number[], twist = 0): void {
    const u = anyTangent(axis);
    const v = new Vector3().crossVectors(axis, u);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + twist;
      const o = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      const s = new Vector3().crossVectors(axis, o);
      const mid = c.clone().addScaledVector(o, len * 0.62).addScaledVector(axis, cup * 0.45);
      const tip = c.clone().addScaledVector(o, len).addScaledVector(axis, cup);
      const l = mid.clone().addScaledVector(s, wide), r = mid.clone().addScaledVector(s, -wide);
      const tl = tip.clone().addScaledVector(s, wide * 0.62), tr = tip.clone().addScaledVector(s, -wide * 0.62);
      this.tri(c, r, l, inner, outer, outer);
      this.tri(l, r, tr, outer);
      this.tri(l, tr, tl, outer);
    }
  }
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(this.col), 3));
    return g;
  }
}
const rgb = (hex: number, k = 1) => { const c = new Color(hex); return [c.r * k, c.g * k, c.b * k]; };
const GRASS = (t: number) => [-1, t, 0];

function shapes(fine: boolean): Record<Kind, BufferGeometry> {
  const rng = createRng(3);
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const around = (a: number) => V(Math.cos(a), 0, Math.sin(a));
  const steps = fine ? 3 : 2;

  const tuft = new Petals();
  const n = fine ? 12 : 8;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + rng();
    const far = Math.sqrt(i / n);
    tuft.blade(around(a).multiplyScalar(0.05 + far * 0.16), around(a + (rng() - 0.5)), 1 - far * 0.42 + rng() * 0.2, 0.044 + rng() * 0.02, 0.12 + far * 0.6, steps, GRASS);
  }

  const stem = (p: Petals, h: number, lean: number) => {
    p.blade(V(0, 0, 0), V(1, 0, 0), h * 1.05, 0.02, lean, 2, () => rgb(0x5d7a3c));
    p.blade(V(0, 0, 0), V(0, 0, 1), h * 1.02, 0.02, 0.02, 2, () => rgb(0x4e6b38));
    for (const a of [0.6, 3.4]) p.blade(V(0, 0, 0), around(a), h * 0.55, 0.05, 0.3, 2, GRASS);
  };
  const poppy = new Petals();
  stem(poppy, 0.86, 0.05);
  const pa = V(0.28, 1, 0.12).normalize();
  poppy.bloom(V(0.05, 0.86, 0), pa, 5, 0.23, 0.15, 0.09, rgb(0x7a1d18), rgb(0xe8604a));
  poppy.bloom(V(0.05, 0.87, 0), pa, 4, 0.17, 0.12, 0.11, rgb(0x6b1714), rgb(0xf47c5e), 0.7);
  poppy.bloom(V(0.05, 0.90, 0), pa, 5, 0.05, 0.03, 0.03, rgb(0x2a1a18), rgb(0xe0b050));

  const daisy = new Petals();
  stem(daisy, 0.72, 0.06);
  const da = V(-0.3, 1, 0.35).normalize();
  daisy.bloom(V(0.06, 0.72, 0), da, fine ? 11 : 8, 0.23, fine ? 0.05 : 0.07, 0.02, rgb(0xe9dfae), rgb(0xfffaf0));
  daisy.bloom(V(0.05, 0.75, 0.01), da, 6, 0.075, 0.04, -0.01, rgb(0xffc94a), rgb(0xe09a2a));

  const lupin = new Petals();
  stem(lupin, 0.8, 0.02);
  const florets = fine ? 30 : 16;
  for (let i = 0; i < florets; i++) {
    const t = i / florets;
    const o = around(i * 2.4);
    const at = V(0, 0.42 + t * 0.62, 0).addScaledVector(o, 0.02);
    const r = 0.13 * (1 - t * 0.75);
    const c = rgb([0x7d63c8, 0x9a7fdc, 0x6a55b4][i % 3], 1 + t * 0.35);
    const s = V(-o.z, 0, o.x).multiplyScalar(r * 0.5);
    const tip = at.clone().addScaledVector(o, r).add(V(0, r * 0.25, 0));
    const top = at.clone().add(V(0, r * 0.75, 0)).addScaledVector(o, r * 0.5);
    lupin.tri(at.clone().add(s).addScaledVector(o, r * 0.4), tip, top, c);
    lupin.tri(at.clone().sub(s).addScaledVector(o, r * 0.4), top, tip, c);
  }

  const star = new Petals();
  for (let i = 0; i < 4; i++) {
    const at = around(i * 1.7).multiplyScalar(0.1 + i * 0.05);
    const h = 0.42 + (i % 3) * 0.12;
    star.blade(at, V(1, 0, 0), h, 0.014, 0.03, 1, () => rgb(0x5d7a3c));
    star.bloom(at.clone().add(V(0.02, h, 0)), V(0.2, 1, 0.1 * i).normalize(), 5, 0.085, 0.035, 0.02, rgb(0xf3e08a), rgb(i % 2 ? 0xfff4d8 : 0xffe28a));
  }
  return { tuft: tuft.build(), poppy: poppy.build(), daisy: daisy.build(), lupin: lupin.build(), star: star.build() };
}

/** Clumps of grass and drifts of wild flowers that sway and part for the courier. */
export function buildMeadow(layout: Layout, q: Quality): { group: Group; cull(eye: Vector3): void } {
  const group = new Group();
  const rng = createRng(99);
  const { terrain } = layout;
  const patches: Patch[] = Array.from({ length: PATCHES }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / PATCHES;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const s = Math.sqrt(1 - y * y);
    return { dir: new Vector3(Math.cos(a) * s, y, Math.sin(a) * s), meshes: [], data: {} };
  });
  const samples = layout.paths.flat();
  const cosZone = Math.cos((CONFIG.zone.radius - 0.1) / R);
  const cosPath = Math.cos((PATH_HALF_WIDTH + 0.1) / R);
  const cosNear = Math.cos((PATH_HALF_WIDTH + 1.1) / R);
  const zones = [layout.depot, ...layout.houses].map((h) => h.zone);

  /** 0 = nothing grows here, 1 = open meadow, 2 = beside a path. */
  const room = (d: Vector3): number => {
    let near = -1;
    for (const p of samples) near = Math.max(near, p.dot(d));
    if (near > cosPath || zones.some((p) => p.dot(d) > cosZone)) return 0;
    const h = terrain.height(d);
    if (h < CONFIG.planet.waterLevel + 0.2) return 0;
    if (h > 0.75 && terrain.ridges.some((g) => g.dir.angleTo(d) * R < g.r)) return 0;
    if (layout.collision.colliders.some((c) => d.dot(c.up) > c.cosReach && clearance(c, d) < 0.05)) return 0;
    return near > cosNear ? 2 : 1;
  };
  const plant = (kind: Kind, d: Vector3, scale: number, dry: number) => {
    let best = patches[0];
    for (const p of patches) if (p.dir.dot(d) > best.dir.dot(d)) best = p;
    const list = (best.data[kind] ??= { root: [], look: [] });
    const r = terrain.groundRadius(d) - 0.03;
    list.root.push(d.x * r, d.y * r, d.z * r);
    list.look.push(rng() * Math.PI * 2, scale, rng(), dry);
  };
  const anywhere = (d: Vector3) => {
    const y = rng() * 2 - 1;
    const a = rng() * Math.PI * 2;
    const s = Math.sqrt(1 - y * y);
    return d.set(Math.cos(a) * s, y, Math.sin(a) * s);
  };

  const d = new Vector3();
  for (let i = 0; i < q.grass; i++) {
    anywhere(d);
    const clump = Math.sin(d.x * 47) * Math.sin(d.y * 52 + 1) * Math.sin(d.z * 49 + 2);
    const space = room(d);
    if (!space || rng() > (space === 2 ? 1 : 0.55 + clump * 1.2)) continue;
    const b = layout.biomeAt(d);
    plant('tuft', d, 0.36 + rng() * 0.3 + Math.max(0, clump) * 0.26, b.kind === 'autumn' ? b.amount : b.kind === 'beach' ? b.amount * 0.8 : 0.1);
  }
  // Flowers come in drifts of one kind, half of them along the paths.
  const kinds: Kind[] = ['poppy', 'daisy', 'lupin', 'daisy', 'poppy', 'star'];
  const c = new Vector3();
  for (let made = 0, i = 0; made < q.flowers && i < 4000; i++) {
    if (i % 2) {
      const path = layout.paths[Math.floor(rng() * layout.paths.length)];
      const k = 1 + Math.floor(rng() * (path.length - 2));
      const side = new Vector3().crossVectors(path[k], tangentTowards(path[k], path[k + 1], anyTangent(path[k]))).multiplyScalar(rng() < 0.5 ? 1 : -1);
      moveAlong(path[k], side, PATH_HALF_WIDTH + 0.7 + rng() * 1.2, R, c);
    } else anywhere(c);
    const kind = kinds[Math.floor(rng() * kinds.length)];
    const n = 4 + Math.floor(rng() * 9);
    const spread = 0.5 + rng() * 1.1;
    for (let j = 0; j < n; j++) {
      moveAlong(c, anyTangent(c).applyAxisAngle(c, rng() * 7), Math.sqrt(rng()) * spread, R, d);
      if (!room(d)) continue;
      plant(rng() < 0.12 ? 'daisy' : kind, d, 0.62 + rng() * 0.38, 0.1);
      made++;
    }
  }

  const material = new MeshLambertMaterial({ side: DoubleSide });
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aRoot, aColor; attribute vec4 aLook; uniform float uTime; uniform vec3 uPlayer; varying vec3 vTint, vAt;
        ${LIT.vertexPars}`)
      .replace('#include <beginnormal_vertex>', `
        vec3 up = normalize(aRoot);
        vec3 t1 = normalize(cross(up, abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 t2 = cross(up, t1);
        vec3 ax = t1 * cos(aLook.x) + t2 * sin(aLook.x), az = cross(ax, up);
        // Mostly the ground's own normal, so plants sit in the ground's light.
        vec3 objectNormal = normalize(up * 1.6 + ax * normal.x + az * normal.z);`)
      .replace('#include <begin_vertex>', `
        float near = 1.0 - smoothstep(26.0, 34.0, distance(aRoot, cameraPosition));
        float h = position.y;
        vec3 lean = t1 * sin(uTime * 1.9 + dot(aRoot, t2) * 0.5 + aLook.z) * 0.13 + t2 * sin(uTime * 1.4 + dot(aRoot, t1) * 0.6) * 0.10;
        vec3 away = aRoot - uPlayer;
        float push = 1.0 - smoothstep(0.3, 1.2, length(away));
        lean += normalize(away - up * dot(away, up) + 1e-4) * push * 0.9;
        vec3 transformed = aRoot + (ax * position.x + az * position.z + up * h * (1.0 - 0.4 * push) + lean * h * h) * aLook.y * near;
        vec3 vWorldP = transformed; vAt = transformed;
        vec3 deep = mix(vec3(0.032, 0.120, 0.090), vec3(0.055, 0.150, 0.080), aLook.z);
        vec3 tip = mix(mix(vec3(0.17, 0.46, 0.15), vec3(0.44, 0.66, 0.20), aLook.z), vec3(0.72, 0.52, 0.18), clamp(aLook.w * 1.3 - 0.1, 0.0, 0.85));
        vTint = aColor.r < 0.0 ? mix(deep, tip, aColor.g * aColor.g * 0.6 + aColor.g * 0.4) : aColor;
        ${LIT.vertex}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTint, vAt; ${LIT.fragmentPars}`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vTint;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_fragment_begin>', LIT.begin())
      .replace('#include <opaque_fragment>', `${LIT.through(0.55)}\n${LIT.lantern('vAt')}\n#include <opaque_fragment>`);
  };

  const base = shapes(q.tier !== 'low');
  for (const p of patches) for (const kind of Object.keys(p.data) as Kind[]) {
    const { root, look } = p.data[kind]!;
    const g = new InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'aColor']) g.setAttribute(k, base[kind].attributes[k]);
    g.setAttribute('aRoot', new InstancedBufferAttribute(new Float32Array(root), 3));
    g.setAttribute('aLook', new InstancedBufferAttribute(new Float32Array(look), 4));
    g.instanceCount = root.length / 3;
    g.boundingSphere = new Sphere(p.dir.clone().multiplyScalar(R), 15);
    const mesh = new Mesh(g, material);
    mesh.receiveShadow = true;
    p.meshes.push(mesh);
    group.add(mesh);
  }
  return {
    group,
    cull(eye) {
      for (const p of patches) {
        const show = eye.distanceTo(p.meshes[0]?.geometry.boundingSphere!.center ?? eye) < 42;
        for (const m of p.meshes) m.visible = show;
      }
    },
  };
}
