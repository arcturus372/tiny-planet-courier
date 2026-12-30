import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, Euler, ExtrudeGeometry,
  IcosahedronGeometry, Matrix4, Quaternion, Shape, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRng } from '../core/rng';
import { noise3 } from '../gfx/noise';
import { symbolPoints, type SymbolName } from './symbols';

const _c = new Color();
const _hsl = { h: 0, s: 0, l: 0 };

export interface Place { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; s?: number; sx?: number; sy?: number; sz?: number }
/** Roughness, bump strength, clear coat, wind sway. */
export type Surface = [number, number, number, number];
export const LEAF: Surface = [0.72, 0.8, 0, 1];
export const STONE: Surface = [0.92, 1.5, 0, 0];

const toMatrix = (p: Place) =>
  new Matrix4().compose(
    new Vector3(p.x ?? 0, p.y ?? 0, p.z ?? 0),
    new Quaternion().setFromEuler(new Euler(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0)),
    new Vector3((p.sx ?? 1) * (p.s ?? 1), (p.sy ?? 1) * (p.s ?? 1), (p.sz ?? 1) * (p.s ?? 1)),
  );

/** A believable material for a colour: glossy paint, wood, stone or plaster. */
function surfaceFor(color: number): Surface {
  _c.setHex(color).getHSL(_hsl);
  const { h, s, l } = _hsl;
  if (h > 0.03 && h < 0.12 && s < 0.7 && l < 0.6) return [0.68, 0.9, 0.05, 0]; // wood
  if (s > 0.6 && l < 0.8) return [0.34, 0.12, 0.85, 0]; // painted
  if (l > 0.82) return [0.8, 0.45, 0, 0]; // plaster
  return [0.85, 0.9, 0, 0]; // stone, metal, cloth
}

/** Collects coloured primitives and merges them into one geometry. */
export class Builder {
  /** Extra segments on round shapes. */
  static smooth = 1;
  /** Leaf cards per canopy, relative to its size. */
  static leaves = 40;

  private parts: BufferGeometry[] = [];
  private rng = createRng(77);
  /** A foliage builder holds only textured cards and keeps their UVs. */
  constructor(private readonly foliage = false) {}
  /** Transform applied to everything added (e.g. a house's place on the planet). */
  frame = new Matrix4();
  /** Darken towards the ground for cheap contact shading. */
  shade = true;
  /** Overrides the material guessed from the colour. */
  surface: Surface | null = null;

  add(g: BufferGeometry, color: number, place: Place = {}): this {
    const geo = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'paint' && !(this.foliage && k === 'uv')) geo.deleteAttribute(k);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geo.applyMatrix4(toMatrix(place));
    const pos = geo.attributes.position;
    /** Optional per-vertex colour multiplier. */
    const paint = geo.attributes.paint;
    const col = new Float32Array(pos.count * 3);
    const surf = new Float32Array(pos.count * 4);
    const m = this.surface ?? surfaceFor(color);
    _c.setHex(color);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const k = this.shade ? 0.72 + 0.28 * Math.min(1, Math.max(0, y / 1.3)) : 1;
      col.set(paint ? [_c.r * k * paint.getX(i), _c.g * k * paint.getY(i), _c.b * k * paint.getZ(i)] : [_c.r * k, _c.g * k, _c.b * k], i * 3);
      surf.set([m[0], m[1], m[2], m[3] * Math.min(1, Math.max(0, (y - 0.7) * 0.5))], i * 4);
    }
    geo.deleteAttribute('paint');
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('aSurf', new BufferAttribute(surf, 4));
    geo.applyMatrix4(this.frame);
    this.parts.push(geo);
    return this;
  }
  private seg(n: number) { return Builder.smooth && n > 4 ? n * (1 + Builder.smooth) : n; }
  box(w: number, h: number, d: number, color: number, p: Place = {}) { return this.add(new BoxGeometry(w, h, d), color, p); }
  cyl(top: number, bottom: number, h: number, seg: number, color: number, p: Place = {}) { return this.add(new CylinderGeometry(top, bottom, h, this.seg(seg)), color, p); }
  cone(r: number, h: number, seg: number, color: number, p: Place = {}) { return this.add(new ConeGeometry(r, h, this.seg(seg)), color, p); }
  ball(r: number, detail: number, color: number, p: Place = {}) { return this.add(new IcosahedronGeometry(r, detail + (Builder.smooth && r > 0.2 ? Builder.smooth + 1 : Builder.smooth ? 1 : 0)), color, p); }

  /**
   * A cushion of foliage: a dark core for depth, wrapped in leaf sprays that
   * catch the light on top and break up the outline.
   */
  canopy(leaf: Builder, r: number, flat: number, color: number, p: Place = {}, needles = false): this {
    const seed = this.rng() * 90;
    const g = cushion(1 + Builder.smooth);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = r * 0.8 * (1 + 0.26 * noise3(x * 1.36 + seed, y * 1.36, z * 1.36));
      pos.setXYZ(i, x * k, y * k * flat, z * k);
    }
    g.computeVertexNormals();
    this.add(g, mixHex(color, 0x16302c, 0.55), p);

    const n = Math.max(6, Math.round(Builder.leaves * r * (0.55 + r * 0.45)));
    const cards = new Cards(n);
    const d = new Vector3(), o = new Vector3(), out = new Vector3();
    for (let i = 0; i < n; i++) {
      // Even cover, with extra sprays around the rim where the outline shows.
      const y = i % 3 === 0 ? (this.rng() - 0.35) * 0.4 : 1 - (1.65 * (i + this.rng())) / n;
      const t = i * 2.39996 + this.rng() * 0.7;
      const c = Math.sqrt(Math.max(0, 1 - y * y));
      d.set(Math.cos(t) * c, y, Math.sin(t) * c);
      const reach = r * (0.80 + this.rng() * 0.26);
      o.set(d.x * reach, d.y * reach * flat, d.z * reach);
      out.set(d.x, d.y / flat, d.z).normalize();
      const size = (0.34 + this.rng() * 0.16) * (0.62 + 0.42 * Math.min(1.3, r));
      const light = 0.62 + 0.5 * smooth01((d.y + 0.7) / 1.5) + (this.rng() - 0.5) * 0.22;
      const warm = this.rng() * 0.16 * smooth01(d.y + 0.4);
      cards.push(this.rng, o, out, size, [light * (1 + warm * 1.6), light * (1 + warm * 0.4), light * (1 - warm)], needles, 0.75);
    }
    leaf.add(cards.build(), color, p);
    return this;
  }

  /** A tapering, bending limb through the given points. */
  limb(points: [number, number, number][], r0: number, r1: number, color: number, p: Place = {}): this {
    const curve = new CatmullRomCurve3(points.map((q) => new Vector3(...q)));
    const steps = Math.max(3, points.length * (Builder.smooth + 1));
    const sides = 5 + Builder.smooth;
    const { normals, binormals } = curve.computeFrenetFrames(steps);
    const at: Vector3[] = [];
    const nn: Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const c = curve.getPointAt(t);
      const r = (r0 + (r1 - r0) * t) * (1 + 0.6 * Math.max(0, 0.16 - t) / 0.16 * (r0 > 0.12 ? 1 : 0));
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const knot = 1 + 0.12 * Math.sin(a * 3 + t * 7);
        const n = normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(binormals[i], Math.sin(a));
        nn.push(n);
        at.push(c.clone().addScaledVector(n, r * knot));
      }
    }
    const verts: number[] = [], norms: number[] = [];
    const push = (i: number) => { at[i].toArray(verts, verts.length); nn[i].toArray(norms, norms.length); };
    for (let i = 0; i < steps; i++) for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j, b = a + sides + 1;
      for (const v of [a, a + 1, b, b, a + 1, b + 1]) push(v);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(norms), 3));
    return this.add(g, color, p);
  }

  /** Climbing greenery with roses along a line of points. */
  garland(leaf: Builder, points: [number, number, number][], spread: number, roses: number[], p: Place = {}): this {
    const n = Math.round(points.length * (Builder.leaves > 60 ? 4 : 3));
    const cards = new Cards(n);
    const curve = new CatmullRomCurve3(points.map((q) => new Vector3(...q)));
    const o = new Vector3(), out = new Vector3();
    for (let i = 0; i < n; i++) {
      curve.getPoint((i + this.rng()) / n, o);
      out.set(this.rng() - 0.5, this.rng() - 0.2, this.rng() - 0.5).normalize();
      o.addScaledVector(out, spread * this.rng());
      const l = 0.7 + this.rng() * 0.6;
      cards.push(this.rng, o, out, spread * (0.8 + this.rng() * 0.5), [l, l, l * 0.9], false, 1.2);
    }
    leaf.add(cards.build(), 0x6f9150, p);
    const wasShade = this.shade;
    this.shade = false;
    const m = toMatrix(p);
    for (let i = 0; i < points.length * 2; i++) {
      curve.getPoint(this.rng(), o);
      out.set(this.rng() - 0.5, this.rng() - 0.3, this.rng() - 0.5).normalize();
      o.addScaledVector(out, spread * 0.95).applyMatrix4(m);
      const c = roses[Math.floor(this.rng() * roses.length)];
      const r = spread * (0.26 + this.rng() * 0.16);
      this.add(new IcosahedronGeometry(r, 1), c, { x: o.x, y: o.y, z: o.z, sy: 0.8 });
      this.add(new IcosahedronGeometry(r * 0.5, 0), mixHex(c, 0xffe9b0, 0.55), { x: o.x + out.x * r * 0.7, y: o.y + out.y * r * 0.7, z: o.z + out.z * r * 0.7 });
    }
    this.shade = wasShade;
    return this;
  }

  /** A weathered boulder. */
  boulder(r: number, color: number, p: Place = {}): this {
    const seed = this.rng() * 90;
    const g = new IcosahedronGeometry(r, r < 0.2 ? 1 : 3);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) / r, y = pos.getY(i) / r, z = pos.getZ(i) / r;
      const k = r * (0.96 + 0.2 * noise3(x * 1.4 + seed, y * 1.4, z * 1.4) + 0.1 * Math.abs(noise3(x * 3 + seed, y * 3, z * 3)));
      pos.setXYZ(i, x * k, y * k, z * k);
    }
    g.deleteAttribute('normal');
    return this.add(g, color, p);
  }

  /** Triangular prism with its ridge along x. */
  gable(w: number, h: number, d: number, color: number, p: Place = {}) {
    const s = new Shape();
    s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(0, h); s.closePath();
    const g = new ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
    g.translate(0, 0, -w / 2).rotateY(Math.PI / 2);
    return this.add(g, color, p);
  }
  symbol(name: SymbolName, size: number, depth: number, color: number, p: Place = {}) { return this.add(symbolGeometry(name, size, depth), color, p); }

  get empty() { return this.parts.length === 0; }
  build(): BufferGeometry {
    let g = mergeGeometries(this.parts)!;
    // Shared vertices are shaded once instead of up to six times.
    const packed = mergeVertices(g, 1e-3);
    g.dispose();
    g = packed;
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    return g;
  }
}

const cushions: BufferGeometry[] = [];
/** A unit sphere with shared vertices, made once per level of detail. */
function cushion(detail: number): BufferGeometry {
  if (!cushions[detail]) {
    const g = new IcosahedronGeometry(1, detail);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    cushions[detail] = mergeVertices(g, 1e-3);
  }
  return cushions[detail].clone();
}

const smooth01 = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

/** Textured quads, each showing a spray of leaves. */
class Cards {
  private pos: Float32Array; private nor: Float32Array; private uv: Float32Array; private paint: Float32Array;
  private n = 0;
  constructor(count: number) {
    this.pos = new Float32Array(count * 18);
    this.nor = new Float32Array(count * 18);
    this.uv = new Float32Array(count * 12);
    this.paint = new Float32Array(count * 18);
  }
  push(rng: () => number, at: Vector3, out: Vector3, size: number, tint: [number, number, number], needles: boolean, wild: number): void {
    const n = new Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(wild * 1.6).add(out).normalize();
    const a = new Vector3();
    if (needles) a.copy(out).addScaledVector(n, -out.dot(n)); else a.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(n);
    if (a.lengthSq() < 1e-4) a.set(1, 0, 0).cross(n);
    a.normalize();
    const b = new Vector3().crossVectors(n, a);
    const q: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    q.forEach(([u, v], i) => {
      const k = this.n * 6 + i;
      at.clone().addScaledVector(a, u * size).addScaledVector(b, v * size).toArray(this.pos, k * 3);
      out.toArray(this.nor, k * 3);
      this.uv.set([(u * 0.5 + 0.5) * 0.5 + (needles ? 0.5 : 0), v * 0.5 + 0.5], k * 2);
      this.paint.set(tint, k * 3);
    });
    this.n++;
  }
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new BufferAttribute(this.uv, 2));
    g.setAttribute('paint', new BufferAttribute(this.paint, 3));
    return g;
  }
}

export function symbolGeometry(name: SymbolName, size: number, depth: number): BufferGeometry {
  const pts = symbolPoints(name);
  const s = new Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x * size, y * size) : s.moveTo(x * size, y * size)));
  s.closePath();
  return new ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

export const mixHex = (a: number, b: number, t: number) => new Color(a).lerp(new Color(b), t).getHex();
