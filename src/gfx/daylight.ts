/**
 * The hours of the tiny planet. Every colour of air and light is a blend of the
 * few looks below, so sky, mist, water, shadows and lamps always agree.
 */
import { Color } from 'three';
import { smoothstep } from '../core/sphere';

/** Seconds from one morning to the next. */
export const DAY = 100;
/** The sun is gone (and so is all direct light, for a moment) at DUSK; the moon at DAWN. */
export const DUSK = 0.5;
export const DAWN = 0.87;

/**
 * `sky` runs from straight down to straight up: below, low (away from the sun,
 * towards it), under the horizon (away, towards), at the horizon (away, towards),
 * above it (away, towards), overhead.
 */
interface Hues { sky: number[]; glow: number; light: number; hemiSky: number; hemiGround: number; airLit: number; airDim: number; cloud: number }
interface Levels { glow: number; light: number; hemi: number; ambient: number; env: number; mist: number; range: number; stars: number; clouds: number; shafts: number; lamps: number }
interface Look { hue: Hues; level: Levels }

const day: Look = {
  hue: {
    sky: [0x2f74c8, 0x4090de, 0x57a6e6, 0x58aaec, 0x86caf2, 0x5cb0f0, 0xa4daf4, 0x2b86dc, 0x4ba4e8, 0x1a62be],
    glow: 0xffe0a8, light: 0xffe6bc, hemiSky: 0xbcdcff, hemiGround: 0x7c9468, airLit: 0x7d7660, airDim: 0x4f8cc4, cloud: 0xffffff,
  },
  level: { glow: 0.55, light: 5.4, hemi: 1.35, ambient: 0.25, env: 0.4, mist: 17, range: 36, stars: 0, clouds: 0.95, shafts: 0.3, lamps: 0 },
};
const sunset: Look = {
  hue: {
    sky: [0x8b86a8, 0xa99bc2, 0xb7a0bb, 0xc3a3c0, 0xe8a9a4, 0xdba9a8, 0xffa885, 0xb58fa6, 0xe0937f, 0x8c83ad],
    glow: 0xffbf82, light: 0xffb27a, hemiSky: 0xc3b0d6, hemiGround: 0x55686a, airLit: 0xffcba5, airDim: 0xa295ae, cloud: 0xffc9a8,
  },
  level: { glow: 1, light: 5.2, hemi: 1, ambient: 0.18, env: 0.5, mist: 12, range: 22, stars: 0.12, clouds: 0.75, shafts: 1.1, lamps: 0.45 },
};
const night: Look = {
  hue: {
    sky: [0x10143a, 0x141a48, 0x1a1f52, 0x1b2458, 0x252b66, 0x222d66, 0x32386f, 0x141c4c, 0x1b2256, 0x0a0f30],
    glow: 0x6f86d8, light: 0xa9c0ff, hemiSky: 0x7f92e6, hemiGround: 0x2f4166, airLit: 0x8fa6ea, airDim: 0x2c3566, cloud: 0x39427c,
  },
  level: { glow: 0.25, light: 2.1, hemi: 1.25, ambient: 0.3, env: 0.1, mist: 15, range: 30, stars: 1, clouds: 0.16, shafts: 0.35, lamps: 1 },
};
const dawn: Look = {
  hue: {
    sky: [0x7d86b4, 0x959bcb, 0xbda6cb, 0xb0a9d2, 0xf0b6b4, 0xcbb3cf, 0xffc79c, 0x9aa4d6, 0xe3b0b8, 0x6f86c6],
    glow: 0xffc792, light: 0xffc490, hemiSky: 0xbab8e4, hemiGround: 0x5c7070, airLit: 0xffd3b0, airDim: 0x9a9bc0, cloud: 0xffd3c4,
  },
  level: { glow: 0.9, light: 4.6, hemi: 1.05, ambient: 0.2, env: 0.45, mist: 12, range: 24, stars: 0.15, clouds: 0.7, shafts: 1, lamps: 0.5 },
};
/** Seen from outside there is no air to hide the stars, whatever the hour below. */
const space: Look = {
  hue: {
    sky: [0x04050f, 0x070919, 0x0a0c22, 0x080b1e, 0x0d1029, 0x080b1e, 0x0d102a, 0x060819, 0x090b20, 0x03040c],
    glow: 0xffa860, light: 0xffe2b8, hemiSky: 0x9db4ea, hemiGround: 0x4c5a78, airLit: 0xffd9a8, airDim: 0x39426c, cloud: 0x20264c,
  },
  level: { glow: 0.3, light: 4.6, hemi: 0.85, ambient: 0.2, env: 0.3, mist: 11, range: 19, stars: 0.62, clouds: 0, shafts: 0.6, lamps: 0.35 },
};

const TIMES: [number, Look][] = [[0, day], [0.3, day], [0.42, sunset], [0.54, night], [0.82, night], [0.92, dawn], [1, day]];

const linear = (look: Look) => ({
  sky: look.hue.sky.map((c) => new Color(c)),
  ...Object.fromEntries((['glow', 'light', 'hemiSky', 'hemiGround', 'airLit', 'airDim', 'cloud'] as const).map((k) => [k, new Color(look.hue[k])])),
}) as { sky: Color[] } & Record<Exclude<keyof Hues, 'sky'>, Color>;
const palettes = new Map([day, sunset, night, dawn, space].map((l) => [l, linear(l)]));

/** The air and light of one moment. */
export class Daylight {
  readonly hue = linear(day);
  readonly level: Levels = { ...day.level };
  /** 0 by day, 1 in the depth of night. */
  night = 0;
  /** Heights (radians) at which sun and moon are drawn, relative to their highest point. */
  sun = 0;
  moon = -1;
  /** How far across the sky they stand: 1 = right, -1 = left. */
  across = 0;
  /** Height the light falls from. */
  lift = 0.6;

  /** `p` is the time of day in 0..1; `out` blends towards the view from space. */
  set(p: number, out: number): void {
    p -= Math.floor(p);
    const i = TIMES.findIndex(([t], n) => p >= t && p < (TIMES[n + 1]?.[0] ?? 2));
    const [t0, a] = TIMES[i], [t1, b] = TIMES[i + 1];
    this.blend(a, b, smoothstep(0, 1, (p - t0) / (t1 - t0)));
    this.night = this.level.stars > 0.15 ? smoothstep(0.15, 1, this.level.stars) : 0;

    const length = 1 - DAWN + DUSK;
    const isDay = p < DUSK || p >= DAWN;
    const t = isDay ? (p >= DAWN ? p - DAWN : p + 1 - DAWN) / length : (p - DUSK) / (DAWN - DUSK);
    const arc = Math.sin(Math.PI * t);
    this.sun = isDay ? arc ** 0.6 - 1 : -1;
    this.moon = isDay ? -1 : arc ** 0.5 - 1;
    // Both cross in opposite directions, so whatever sets, its light never jumps.
    this.across = Math.cos(Math.PI * t) * (isDay ? 1 : -1);
    this.lift = isDay ? 0.3 + 0.62 * arc ** 1.4 : 0.5 + 0.25 * arc;
    this.level.light *= smoothstep(0, 0.13, Math.min(t, 1 - t));
    if (out > 0) this.towards(space, out);
  }

  private blend(a: Look, b: Look, k: number): void {
    const x = palettes.get(a)!, y = palettes.get(b)!, { hue, level } = this;
    hue.sky.forEach((c, i) => c.copy(x.sky[i]).lerp(y.sky[i], k));
    for (const n of ['glow', 'light', 'hemiSky', 'hemiGround', 'airLit', 'airDim', 'cloud'] as const) hue[n].copy(x[n]).lerp(y[n], k);
    for (const n of Object.keys(level) as (keyof Levels)[]) level[n] = a.level[n] + (b.level[n] - a.level[n]) * k;
  }
  private towards(b: Look, k: number): void {
    const y = palettes.get(b)!, { hue, level } = this;
    hue.sky.forEach((c, i) => c.lerp(y.sky[i], k));
    for (const n of ['glow', 'light', 'hemiSky', 'hemiGround', 'airLit', 'airDim', 'cloud'] as const) hue[n].lerp(y[n], k);
    for (const n of Object.keys(level) as (keyof Levels)[]) level[n] += (b.level[n] - level[n]) * k;
  }
}
