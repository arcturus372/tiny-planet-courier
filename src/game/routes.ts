import type { Vector3 } from 'three';
import { CONFIG } from '../config';
import type { Rng } from '../core/rng';
import { clamp, lerp, surfaceDistance } from '../core/sphere';
import type { Site } from '../world/layout';

const C = CONFIG.routes;

export const targetDistance = (deliveries: number) =>
  lerp(C.startDistance, C.endDistance, clamp(deliveries / C.rampDeliveries, 0, 1));

/** Picks the next house: further away as the run goes on, never a recent one. */
export class RoutePicker {
  private recent: number[] = [];
  constructor(private houses: Site[], private rng: Rng) {
    if (houses.length < 2) throw new Error('Tiny Planet Courier needs at least two delivery houses.');
  }

  next(from: Vector3, deliveries: number): Site {
    const memory = Math.min(C.memory, this.houses.length - 1);
    const banned = this.recent.slice(-memory);
    const want = targetDistance(deliveries);
    const ranked = this.houses
      .filter((h) => !banned.includes(h.id))
      .map((h) => ({ h, off: Math.abs(surfaceDistance(from, h.zone, CONFIG.planet.radius) - want) }))
      .sort((a, b) => a.off - b.off);
    const pick = ranked[Math.floor(this.rng() * Math.min(C.choices, ranked.length))].h;
    this.recent.push(pick.id);
    return pick;
  }
}
