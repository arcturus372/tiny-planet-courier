import { Vector3 } from 'three';
import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { ChaseCamera } from '../src/camera/chaseCamera';
import { CONFIG } from '../src/config';
import { anyTangent, rotateAround } from '../src/core/sphere';
import { CourierMotor, type MoveInput } from '../src/player/motor';
import { CollisionWorld } from '../src/world/colliders';
import { createLayout } from '../src/world/layout';

const layout = createLayout();
const open = new CollisionWorld([]);
const H = CONFIG.step;
const idle: MoveInput = { x: 0, y: 0, jump: false, boost: false };
const V = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();

function rig(world = open, dir = V(0, 1, 0), heading = 0) {
  const motor = new CourierMotor(layout.terrain, world);
  const cam = new ChaseCamera(layout.terrain, world);
  const view = new PerspectiveCamera(58, 1.6, 0.1, 500);
  const f = rotateAround(anyTangent(dir), dir, heading);
  motor.reset(dir, f);
  cam.reset(motor.pos, f);
  let n = 0;
  let maxTurn = 0;
  const lastView = new Vector3();
  const lastUp = new Vector3();
  const step = (input: MoveInput) => {
    motor.step(H, input, cam.forward);
    cam.follow(motor.up);
    if (++n % 2 === 0) {
      cam.update(H * 2, view, motor.pos, motor.vel, motor.boosting);
      const d = view.getWorldDirection(new Vector3());
      const u = new Vector3(0, 1, 0).applyQuaternion(view.quaternion);
      if (n > 2) maxTurn = Math.max(maxTurn, d.angleTo(lastView), u.angleTo(lastUp));
      lastView.copy(d);
      lastUp.copy(u);
    }
  };
  return { motor, cam, view, step, turn: () => maxTurn };
}

describe('spherical movement', () => {
  it('circles the planet in 12 directions through poles and underside, on the ground, with no camera flip', () => {
    for (let k = 0; k < 12; k++) {
      const r = rig(open, V(0, 1, 0), (k / 12) * Math.PI * 2);
      const start = r.motor.up.clone();
      const axis = new Vector3().crossVectors(start, r.cam.forward).normalize();
      let lowest = 1;
      let returned = false;
      for (let i = 0; i < 120 * 45; i++) {
        r.step({ ...idle, y: 1 });
        const g = layout.terrain.groundRadius(r.motor.up);
        expect(Math.abs(r.motor.pos.length() - g)).toBeLessThan(0.02);
        lowest = Math.min(lowest, r.motor.up.dot(start));
        if (lowest < -0.99 && r.motor.up.dot(start) > 0.999) { returned = true; break; }
      }
      expect(returned).toBe(true);
      expect(Math.abs(r.motor.up.dot(axis))).toBeLessThan(0.03); // stayed on its great circle
      expect(r.turn()).toBeLessThan(0.05); // radians per 60 Hz frame
      expect(r.view.up.dot(r.motor.up)).toBeGreaterThan(0.99);
    }
  });

  it('holds camera-relative controls at both poles, the sides and the underside', () => {
    for (const d of [V(0, 1, 0), V(0, -1, 0), V(1, 0, 0), V(0, 0, -1), V(-1, -1, 0.3)]) {
      for (const [x, y] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const r = rig(open, d, 0.7);
        r.step(idle); r.step(idle);
        const f = r.cam.forward.clone();
        const right = new Vector3(1, 0, 0).applyQuaternion(r.view.quaternion);
        for (let i = 0; i < 12; i++) r.step({ ...idle, x, y });
        const v = r.motor.vel.clone().normalize();
        expect(v.dot(y ? f : right) * (y || x)).toBeGreaterThan(0.95);
      }
    }
  });

  it('jumps along local up and lands under radial gravity everywhere', () => {
    for (const d of [V(0, 1, 0), V(0, -1, 0), V(1, 0, 0), V(0, 0, 1), V(-1, -0.6, 0.2)]) {
      const r = rig(open, d);
      r.step({ ...idle, jump: true });
      expect(r.motor.grounded).toBe(false);
      let peak = 0;
      let jumps = 0;
      let t = 0;
      while (!r.motor.grounded && t < 300) { r.motor.clearEvents(); r.step(idle); if (r.motor.events.jumped) jumps++; peak = Math.max(peak, r.motor.altitude); t++; }
      expect(peak).toBeGreaterThan(1.2);
      expect(peak).toBeLessThan(1.6);
      expect(jumps).toBe(0);
      expect(r.motor.grounded).toBe(true);
      expect(r.motor.up.dot(d)).toBeGreaterThan(0.99999);
    }
  });

  it('is no faster on diagonals and boosts within limits', () => {
    const run = (input: MoveInput) => { const r = rig(); for (let i = 0; i < 100; i++) r.step(input); return r.motor.vel.length(); };
    expect(run({ ...idle, x: 1, y: 1 })).toBeCloseTo(CONFIG.player.walkSpeed, 1);
    expect(run({ ...idle, y: 1 })).toBeCloseTo(CONFIG.player.walkSpeed, 1);
    expect(run({ ...idle, y: 1, boost: true })).toBeCloseTo(CONFIG.player.boostSpeed, 1);
  });

  it('drains boost in ~2 s and refills in ~4 s', () => {
    const r = rig();
    let t = 0;
    while (!r.motor.events.boostEmpty && t < 1000) { r.step({ ...idle, y: 1, boost: true }); t++; }
    expect(t * H).toBeCloseTo(2, 1);
    t = 0;
    while (r.motor.boost < 1 && t < 1000) { r.step(idle); t++; }
    expect(t * H).toBeCloseTo(4, 1);
    // Holding boost while standing still must not drain it.
    for (let i = 0; i < 100; i++) r.step({ ...idle, boost: true });
    expect(r.motor.boost).toBe(1);
  });

  it('covers the same ground at 30, 60 and 144 Hz-sized steps', () => {
    const arc = (h: number) => {
      const m = new CourierMotor(layout.terrain, open);
      const f = V(0, 0, 1);
      m.reset(V(0, 1, 0), f);
      const c = f.clone();
      const start = m.up.clone();
      for (let t = 0; t < 2 - 1e-9; t += h) { m.step(h, { ...idle, y: 1 }, c); c.copy(m.facing); }
      return m.up.angleTo(start) * CONFIG.planet.radius;
    };
    expect(Math.abs(arc(1 / 30) - arc(1 / 144))).toBeLessThan(0.35);
  });
});

describe('collision', () => {
  it('never tunnels, embeds or permanently traps a randomly mashing courier', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let run = 0; run < 14; run++) {
      const site = [layout.depot, ...layout.houses][run % 13];
      const r = rig(layout.collision, site.zone, rnd() * 6);
      let input = idle;
      for (let i = 0; i < 120 * 40; i++) {
        if (i % 50 === 0) input = { x: rnd() * 2 - 1, y: rnd() * 2 - 1, jump: false, boost: rnd() < 0.5 };
        r.step({ ...input, jump: rnd() < 0.01 });
        const p = r.motor.pos;
        expect(p.length()).toBeGreaterThanOrEqual(layout.terrain.groundRadius(r.motor.up) - 1e-6);
        for (const c of layout.collision.colliders) {
          if (r.motor.up.dot(c.up) < c.cosReach || p.length() >= c.topR - CONFIG.player.stepUp) continue;
          const x = Math.abs(p.dot(c.ax));
          const z = Math.abs(p.dot(c.az));
          const inside = c.r > 0 ? Math.hypot(x, z) < c.r : x < c.hx && z < c.hz;
          expect(inside).toBe(false);
        }
      }
      // From wherever it ended up, some direction must lead away.
      let best = 0;
      const from = r.motor.up.clone();
      for (let k = 0; k < 8; k++) {
        const e = rig(layout.collision, from, (k / 8) * Math.PI * 2);
        for (let i = 0; i < 120; i++) e.step({ ...idle, y: 1 });
        best = Math.max(best, e.motor.up.angleTo(from) * CONFIG.planet.radius);
      }
      expect(best).toBeGreaterThan(3);
    }
  });

  it('running flat out into a house front stops at the wall', () => {
    for (const h of layout.houses) {
      const r = rig(layout.collision, h.zone);
      r.cam.reset(r.motor.pos, h.facing.clone().negate());
      for (let i = 0; i < 160; i++) r.step({ ...idle, y: 1, boost: true });
      expect(r.motor.up.angleTo(h.dir) * CONFIG.planet.radius).toBeGreaterThan(1.9);
    }
  });

  it('keeps the camera out of the planet and buildings', () => {
    for (const h of layout.houses) for (let k = 0; k < 8; k++) {
      const r = rig(layout.collision, h.zone, (k / 8) * Math.PI * 2);
      for (let i = 0; i < 60; i++) {
        r.step({ ...idle, y: 0.6, x: 0.4 });
        const p = r.view.position;
        if (i < 3) continue;
        expect(p.length()).toBeGreaterThan(layout.terrain.groundRadius(p.clone().normalize()) + 0.5);
        expect(layout.collision.blocksCamera(p, 0.1)).toBe(false);
      }
    }
  });
});
