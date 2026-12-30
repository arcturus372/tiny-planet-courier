import { Vector3 } from 'three';
import { CONFIG } from '../config';
import { ridged } from '../gfx/noise';
import { lerp, smoothstep } from '../core/sphere';

export interface Disc { dir: Vector3; r: number }

/** Analytic height field. The same function drives the mesh and the collision. */
export class Terrain {
  readonly R = CONFIG.planet.radius;
  flats: Disc[] = [];
  ponds: Disc[] = [];
  hill: Disc | null = null;
  /** Rocky uplands shaped by a ridged fractal. */
  ridges: Disc[] = [];
  private readonly hillHeight = 2.3;

  /** Height above the base radius at unit direction d. */
  height(d: Vector3): number {
    const x = d.x * this.R;
    const y = d.y * this.R;
    const z = d.z * this.R;
    let h =
      0.42 * Math.sin(x * 0.23 + 1.3) * Math.sin(y * 0.2 + 0.4) +
      0.38 * Math.sin(z * 0.25 + 2.1) * Math.cos(x * 0.17 - 0.6) +
      0.22 * Math.sin(y * 0.33 + z * 0.21) +
      0.25;
    for (const f of this.flats) {
      const k = this.arc(d, f.dir, f.r + 4);
      if (k < f.r + 4) h *= smoothstep(f.r, f.r + 4, k);
    }
    if (this.hill) {
      const k = this.arc(d, this.hill.dir, this.hill.r);
      if (k < this.hill.r) h = lerp(this.hillHeight, h, smoothstep(2.6, this.hill.r, k));
    }
    for (const g of this.ridges) {
      const k = this.arc(d, g.dir, g.r);
      if (k < g.r) h += (1 - smoothstep(g.r * 0.25, g.r, k)) * (0.35 + 3.4 * ridged(x * 0.17, y * 0.17, z * 0.17));
    }
    for (const p of this.ponds) {
      const k = this.arc(d, p.dir, p.r + 1.5);
      if (k < p.r + 1.5) h = lerp(-0.75, h, smoothstep(p.r * 0.72, p.r + 1.5, k));
    }
    return h;
  }

  groundRadius(d: Vector3): number {
    return this.R + this.height(d);
  }

  /** Arc distance, or Infinity cheaply when clearly beyond `limit`. */
  private arc(a: Vector3, b: Vector3, limit: number): number {
    const dot = a.x * b.x + a.y * b.y + a.z * b.z;
    if (dot < Math.cos(limit / this.R)) return Infinity;
    return this.R * Math.acos(Math.min(1, dot));
  }
}
