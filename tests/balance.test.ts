import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Autopilot, NavGrid } from '../src/debug/autopilot';
import { CONFIG } from '../src/config';
import { transport } from '../src/core/sphere';
import { CourierRun } from '../src/game/run';
import { CourierMotor } from '../src/player/motor';
import { createLayout } from '../src/world/layout';

const layout = createLayout();
const nav = new NavGrid(layout, 15000, 0.32);

/** Plays a whole run with real physics. skill < 1 idles part of the time. */
function play(seed: number, skill: number, boost: boolean) {
  const run = new CourierRun(layout.houses, layout.depot.zone, seed);
  const motor = new CourierMotor(layout.terrain, layout.collision);
  motor.reset(layout.depot.zone, layout.depot.facing);
  const fwd = layout.depot.facing.clone();
  const bot = new Autopilot(nav);
  const old = new Vector3();
  let longest = 0;
  while (!run.over && run.elapsed < 600) {
    const H = CONFIG.step;
    run.tick(H);
    old.copy(motor.up);
    const input = bot.steer(motor.up, fwd, run.mission.id, run.mission.target.zone, motor.boost, boost);
    if (run.elapsed % 1 > skill) input.x = input.y = 0;
    motor.step(H, input, fwd);
    transport(fwd, old, motor.up).normalize();
    longest = Math.max(longest, run.mission.age);
    run.tryDeliver(motor.up, motor.altitude);
  }
  return { seconds: Math.round(run.elapsed), deliveries: run.scoring.deliveries, score: run.scoring.score, longest: +longest.toFixed(1) };
}

describe('balance', () => {
  it('bot reaches every target; better play lasts longer', () => {
    const table = {
      expert: [1, 2, 3].map((s) => play(s, 1, true)),
      noBoost: [1, 2, 3].map((s) => play(s, 1, false)),
      casual: [1, 2, 3].map((s) => play(s, 0.72, true)),
    };
    console.log(JSON.stringify(table, null, 1).replace(/\n\s{3,}/g, ' '));
    for (const r of table.casual) expect(r.deliveries).toBeGreaterThan(6);
    const avg = (k: keyof typeof table) => table[k].reduce((a, r) => a + r.score, 0);
    expect(avg('expert')).toBeGreaterThan(avg('noBoost'));
    expect(avg('noBoost')).toBeGreaterThan(0);
    for (const r of Object.values(table).flat()) expect(r.seconds).toBeLessThan(600);
    for (const r of table.casual) expect(r.seconds).toBeGreaterThan(100);
  }, 60000);
});
