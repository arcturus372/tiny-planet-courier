import { Vector3 } from 'three';
import { CONFIG } from '../config';

/** An upright cylinder or box standing on the surface along its own local up. */
export interface Collider {
  up: Vector3;
  ax: Vector3;
  az: Vector3;
  /** Circle radius, or 0 for boxes. */
  r: number;
  hx: number;
  hz: number;
  /** Radius (from planet centre) of the top. */
  topR: number;
  bounce: boolean;
  /** Large enough that the camera must stay out of it. */
  solidForCamera: boolean;
  cosReach: number;
}

const _n = new Vector3();
const PR = CONFIG.player.radius;

export function makeCollider(
  up: Vector3, forward: Vector3, baseR: number,
  o: { r?: number; hx?: number; hz?: number; h: number; x?: number; z?: number; bounce?: boolean; cam?: boolean },
): Collider {
  const ax = new Vector3().crossVectors(up, forward).normalize();
  const centre = up.clone().multiplyScalar(baseR).addScaledVector(ax, o.x ?? 0).addScaledVector(forward, o.z ?? 0).normalize();
  const az = forward.clone().addScaledVector(centre, -forward.dot(centre)).normalize();
  const ax2 = new Vector3().crossVectors(centre, az).normalize();
  const reach = (o.r ?? Math.hypot(o.hx ?? 0, o.hz ?? 0)) + 1.5;
  return {
    up: centre, ax: ax2, az, r: o.r ?? 0, hx: o.hx ?? 0, hz: o.hz ?? 0,
    topR: baseR + o.h, bounce: !!o.bounce, solidForCamera: !!o.cam,
    cosReach: Math.cos(reach / CONFIG.planet.radius),
  };
}

/** Is the point's footprint inside the collider, grown by `pad`? */
export function footprintContains(c: Collider, p: Vector3, pad: number): boolean {
  const x = p.dot(c.ax);
  const z = p.dot(c.az);
  if (p.dot(c.up) <= 0) return false;
  if (c.r > 0) return x * x + z * z < (c.r + pad) ** 2;
  return Math.abs(x) < c.hx + pad && Math.abs(z) < c.hz + pad;
}

export class CollisionWorld {
  private readonly large: Collider[];

  constructor(readonly colliders: Collider[]) {
    this.large = colliders.filter((c) => c.solidForCamera);
  }

  private near: Collider[] = [];

  /** Broad phase: call once per step, before resolve / platformAt. */
  gather(dir: Vector3): void {
    this.near.length = 0;
    for (const c of this.colliders) if (dir.dot(c.up) > c.cosReach) this.near.push(c);
  }

  /** Push pos out of walls, keeping its radius, and cancel velocity into them. */
  resolve(pos: Vector3, vel: Vector3): boolean {
    let hit = false;
    const radius = pos.length();
    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (const c of this.near) {
        if (radius >= c.topR - CONFIG.player.stepUp) continue;
        const x = pos.dot(c.ax);
        const z = pos.dot(c.az);
        let nx = 0;
        let nz = 0;
        let depth = 0;
        if (c.r > 0) {
          const d = Math.hypot(x, z);
          depth = c.r + PR - d;
          if (depth <= 0) continue;
          if (d > 1e-5) { nx = x / d; nz = z / d; } else nx = 1;
        } else {
          const cx = Math.min(c.hx, Math.max(-c.hx, x));
          const cz = Math.min(c.hz, Math.max(-c.hz, z));
          const dx = x - cx;
          const dz = z - cz;
          const d = Math.hypot(dx, dz);
          if (d > 1e-6) {
            depth = PR - d;
            if (depth <= 0) continue;
            nx = dx / d; nz = dz / d;
          } else {
            const px = c.hx - Math.abs(x);
            const pz = c.hz - Math.abs(z);
            if (px < pz) { nx = Math.sign(x) || 1; depth = px + PR; } else { nz = Math.sign(z) || 1; depth = pz + PR; }
          }
        }
        _n.copy(c.ax).multiplyScalar(nx).addScaledVector(c.az, nz);
        pos.addScaledVector(_n, depth + 1e-4).setLength(radius);
        const into = vel.dot(_n);
        if (into < 0) vel.addScaledVector(_n, -into);
        moved = hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  /** Highest collider top the player could be standing on, or null. */
  platformAt(pos: Vector3): Collider | null {
    const radius = pos.length();
    let best: Collider | null = null;
    for (const c of this.near) {
      if (radius < c.topR - CONFIG.player.stepUp) continue;
      if (best && c.topR <= best.topR) continue;
      if (footprintContains(c, pos, 0.16)) best = c;
    }
    return best;
  }

  /** True when a camera-sized point is inside a large building. */
  blocksCamera(p: Vector3, pad: number): boolean {
    const r = p.length();
    for (const c of this.large) {
      if (r < c.topR + pad && p.dot(c.up) > r * 0.9 && footprintContains(c, p, pad)) return true;
    }
    return false;
  }
}
