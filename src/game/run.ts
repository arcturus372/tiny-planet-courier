import type { Vector3 } from 'three';
import { CONFIG } from '../config';
import { createRng } from '../core/rng';
import { surfaceDistance } from '../core/sphere';
import type { Site } from '../world/layout';
import { RoutePicker } from './routes';
import { Scoring } from './scoring';

export interface Mission { id: number; target: Site; age: number; completed: boolean }
export interface DeliveryResult {
  site: Site;
  points: number;
  multiplier: number;
  quick: boolean;
  timeAdded: number;
  next: Mission;
}

const R = CONFIG.planet.radius;

/** Rules of one run: timer, mission and rewards. Knows nothing about rendering. */
export class CourierRun {
  readonly scoring = new Scoring();
  timeLeft: number = CONFIG.run.startTime;
  elapsed = 0;
  over = false;
  mission: Mission;
  private picker: RoutePicker;

  constructor(houses: Site[], start: Vector3, seed: number) {
    this.picker = new RoutePicker(houses, createRng(seed));
    this.mission = { id: 1, target: this.picker.next(start, 0), age: 0, completed: false };
  }

  /** Time runs out before deliveries are considered; expiry is final. */
  tick(dt: number): void {
    if (this.over) return;
    this.elapsed += dt;
    this.mission.age += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft < 1e-9) {
      this.timeLeft = 0;
      this.over = true;
    }
  }

  inZone(dir: Vector3, heightAboveGround: number): boolean {
    return surfaceDistance(dir, this.mission.target.zone, R) <= CONFIG.zone.radius && heightAboveGround <= CONFIG.zone.maxHeight;
  }

  /** Completes the active mission at most once and immediately issues the next. */
  tryDeliver(dir: Vector3, heightAboveGround: number): DeliveryResult | null {
    const m = this.mission;
    if (this.over || m.completed || !this.inZone(dir, heightAboveGround)) return null;
    m.completed = true;
    const reward = this.scoring.deliver(m.age);
    this.timeLeft += CONFIG.run.deliveryBonus;
    this.mission = {
      id: m.id + 1,
      target: this.picker.next(dir, this.scoring.deliveries),
      age: 0,
      completed: false,
    };
    return { site: m.target, ...reward, timeAdded: CONFIG.run.deliveryBonus, next: this.mission };
  }
}
