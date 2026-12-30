import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three';

/** Integer hash to 0..1. */
function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooth value noise in -1..1. A period makes x and y tile. */
export function noise3(x: number, y: number, z: number, period = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const p = (n: number) => (period ? ((n % period) + period) % period : n);
  const h = (i: number, j: number, k: number) => hash(p(xi + i), p(yi + j), zi + k);
  const a = mix(mix(h(0, 0, 0), h(1, 0, 0), u), mix(h(0, 1, 0), h(1, 1, 0), u), v);
  const b = mix(mix(h(0, 0, 1), h(1, 0, 1), u), mix(h(0, 1, 1), h(1, 1, 1), u), v);
  return mix(a, b, w) * 2 - 1;
}

/** Ridged multifractal in 0..1: sharp crests, smooth valleys. */
export function ridged(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0, amp = 0.55, weight = 1, f = 1;
  for (let i = 0; i < octaves; i++) {
    const n = noise3(x * f, y * f, z * f + i * 17);
    let r = 1 - Math.sqrt(n * n + 0.006);
    r *= r * weight;
    weight = Math.min(1, Math.max(0, r * 1.8));
    sum += r * amp;
    f *= 2.07;
    amp *= 0.48;
  }
  return Math.min(1, sum);
}

/**
 * Tileable detail texture. RG: surface slope (the normal map), B: height,
 * A: slow blotches that drive the roughness map.
 */
export function detailTexture(size = 256): DataTexture {
  const height = new Float32Array(size * size);
  const blotch = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let h = 0, amp = 0.5;
    for (let o = 0, cells = 8; o < 5; o++, cells *= 2, amp *= 0.55) h += amp * noise3((i / size) * cells, (j / size) * cells, o * 9.7, cells);
    height[j * size + i] = h;
    blotch[j * size + i] = noise3((i / size) * 5, (j / size) * 5, 40.5, 5) * 0.65 + noise3((i / size) * 11, (j / size) * 11, 60.5, 11) * 0.35;
  }
  const data = new Uint8Array(size * size * 4);
  const at = (i: number, j: number) => height[((j + size) % size) * size + ((i + size) % size)];
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const o = (j * size + i) * 4;
    data[o] = byte(0.5 + (at(i + 1, j) - at(i - 1, j)) * 1.6);
    data[o + 1] = byte(0.5 + (at(i, j + 1) - at(i, j - 1)) * 1.6);
    data[o + 2] = byte(0.5 + at(i, j) * 0.6);
    data[o + 3] = byte(0.5 + blotch[j * size + i] * 0.5);
  }
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
