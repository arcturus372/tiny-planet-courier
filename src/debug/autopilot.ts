/**
 * Path-finding courier used by the automated tests and by ?debug&bot in the
 * browser. Not part of normal play.
 */
import { Vector3 } from 'three';
import { CONFIG } from '../config';
import { projectTangent, surfaceDistance, tangentTowards } from '../core/sphere';
import type { MoveInput } from '../player/motor';
import type { Collider } from '../world/colliders';
import type { Layout } from '../world/layout';

const R = CONFIG.planet.radius;

export class NavGrid {
  readonly points: Vector3[] = [];
  readonly blocked: boolean[] = [];
  readonly links: number[][] = [];

  constructor(readonly layout: Layout, count = 30000, slack = 0.06) {
    const margin = CONFIG.player.radius + slack;
    const cells = new Map<string, number[]>();
    const spacing = Math.sqrt((4 * Math.PI * R * R) / count);
    const size = spacing * 1.7;
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const cell = (v: Vector3) => [v.x, v.y, v.z].map((c) => Math.floor((c * R) / size));
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const a = i * Math.PI * (3 - Math.sqrt(5));
      const s = Math.sqrt(1 - y * y);
      const p = new Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
      this.points.push(p);
      this.blocked.push(layout.collision.colliders.some((c) => p.dot(c.up) > c.cosReach && clearance(c, p) < margin));
      const [cx, cy, cz] = cell(p);
      const k = key(cx, cy, cz);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k)!.push(i);
    }
    for (let i = 0; i < count; i++) {
      const near: number[] = [];
      if (!this.blocked[i]) {
        const [cx, cy, cz] = cell(this.points[i]);
        for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++)
          for (const j of cells.get(key(cx + x, cy + y, cz + z)) ?? [])
            if (j !== i && !this.blocked[j] && this.points[i].distanceTo(this.points[j]) * R < size) near.push(j);
      }
      this.links.push(near);
    }
  }

  nearest(d: Vector3): number {
    let best = -1;
    let bd = -2;
    this.points.forEach((p, i) => { const k = p.dot(d); if (!this.blocked[i] && k > bd) { bd = k; best = i; } });
    return best;
  }

  /** Every open point reachable on foot, without jumping, from `start`. */
  flood(start: number): Set<number> {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) for (const j of this.links[queue.pop()!]) if (!seen.has(j)) { seen.add(j); queue.push(j); }
    return seen;
  }

  path(from: Vector3, to: Vector3): Vector3[] {
    const s = this.nearest(from);
    const g = this.nearest(to);
    const goal = this.points[g];
    const cost = new Map([[s, 0]]);
    const came = new Map<number, number>();
    const heap: [number, number][] = [[0, s]];
    const push = (e: [number, number]) => {
      heap.push(e);
      for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
      }
      return top;
    };
    while (heap.length) {
      const [, i] = pop();
      if (i === g) break;
      for (const j of this.links[i]) {
        const wet = this.layout.terrain.height(this.points[j]) < CONFIG.planet.waterLevel ? 1.7 : 1;
        const c = cost.get(i)! + this.points[i].distanceTo(this.points[j]) * R * wet;
        if (c < (cost.get(j) ?? Infinity)) { cost.set(j, c); came.set(j, i); push([c + surfaceDistance(this.points[j], goal, R), j]); }
      }
    }
    const out = [to.clone()];
    for (let i: number | undefined = g; i !== undefined; i = came.get(i)) out.unshift(this.points[i]);
    return out;
  }
}

/** Distance from a surface direction to a collider's wall. */
export function clearance(c: Collider, d: Vector3): number {
  if (d.dot(c.up) <= 0) return Infinity;
  const x = d.dot(c.ax) * R;
  const z = d.dot(c.az) * R;
  if (c.r > 0) return Math.hypot(x, z) - c.r;
  return Math.hypot(Math.max(0, Math.abs(x) - c.hx), Math.max(0, Math.abs(z) - c.hz));
}

export class Autopilot {
  private route: Vector3[] = [];
  private index = 0;
  private missionId = -1;
  private boosting = false;
  constructor(private nav: NavGrid) {}

  steer(up: Vector3, cameraForward: Vector3, missionId: number, target: Vector3, boost: number, useBoost = true): MoveInput {
    if (missionId !== this.missionId) {
      this.missionId = missionId;
      this.route = this.nav.path(up, target);
      this.index = 0;
    }
    while (this.index < this.route.length - 1 && surfaceDistance(up, this.route[this.index], R) < 0.8) this.index++;
    const t = tangentTowards(up, this.route[this.index], cameraForward);
    const right = projectTangent(new Vector3().crossVectors(cameraForward, up), up).normalize();
    if (boost > 0.95) this.boosting = true;
    if (boost < 0.03) this.boosting = false;
    return { x: t.dot(right), y: t.dot(cameraForward), jump: false, boost: useBoost && this.boosting };
  }
}
