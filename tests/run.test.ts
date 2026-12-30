import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { surfaceDistance } from '../src/core/sphere';
import { CourierRun } from '../src/game/run';
import { targetDistance } from '../src/game/routes';
import { createLayout } from '../src/world/layout';

const layout = createLayout();
const fresh = (seed = 1) => new CourierRun(layout.houses, layout.depot.zone, seed);

describe('run rules', () => {
  it('starts with 60 s, no score and one parcel', () => {
    const r = fresh();
    expect([r.timeLeft, r.scoring.score, r.scoring.deliveries, r.mission.completed]).toEqual([60, 0, 0, false]);
  });

  it('pays once per mission, ignoring repeated overlaps', () => {
    const r = fresh();
    r.tick(2);
    const zone = r.mission.target.zone;
    const d = r.tryDeliver(zone, 0)!;
    expect(d.points).toBe(100);
    expect(r.timeLeft).toBeCloseTo(66);
    for (let i = 0; i < 300; i++) expect(r.tryDeliver(zone, 0)).toBeNull();
    expect(r.scoring.score).toBe(100);
    expect(r.timeLeft).toBeCloseTo(66);
    expect(d.next.target.id).not.toBe(d.site.id);
  });

  it('ignores the wrong house and high fly-overs', () => {
    const r = fresh();
    const other = layout.houses.find((h) => h.id !== r.mission.target.id)!;
    expect(r.tryDeliver(other.zone, 0)).toBeNull();
    expect(r.tryDeliver(r.mission.target.zone, 20)).toBeNull();
  });

  it('builds the multiplier to 5x, always adds 8 s, and resets when slow', () => {
    const r = fresh();
    const pts: number[] = [];
    for (let i = 0; i < 7; i++) {
      r.tick(5);
      const before = r.timeLeft;
      pts.push(r.tryDeliver(r.mission.target.zone, 0)!.points);
      expect(r.timeLeft - before).toBeCloseTo(8);
    }
    expect(pts).toEqual([100, 200, 300, 400, 500, 500, 500]);
    r.tick(12.5);
    const slow = r.tryDeliver(r.mission.target.zone, 0)!;
    expect([slow.points, slow.quick, slow.timeAdded, r.scoring.multiplier]).toEqual([100, false, 8, 1]);
    expect(r.scoring.bestCombo).toBe(5);
  });

  it('ends exactly at zero and rejects a delivery on the expiry tick', () => {
    const r = fresh();
    for (let i = 0; i < 60 * 120; i++) r.tick(1 / 120);
    expect(r.timeLeft).toBeLessThan(0.001);
    r.tick(1 / 120);
    expect([r.over, r.timeLeft]).toEqual([true, 0]);
    expect(r.tryDeliver(r.mission.target.zone, 0)).toBeNull();
    expect(r.scoring.score).toBe(0);
  });

  it('never repeats recent houses and gets further away', () => {
    let early = 0;
    let late = 0;
    for (let s = 0; s < 60; s++) {
      const r = fresh(s);
      let from = layout.depot.zone;
      const seen: number[] = [];
      for (let i = 0; i < 24; i++) {
        const t = r.mission.target;
        expect(seen.slice(-2)).not.toContain(t.id);
        seen.push(t.id);
        const d = surfaceDistance(from, t.zone, CONFIG.planet.radius);
        if (i < 4) early += d / 4;
        if (i >= 16) late += d / 8;
        from = t.zone;
        r.tryDeliver(t.zone, 0);
      }
    }
    expect(early / 60).toBeLessThan(55);
    expect(late / 60).toBeGreaterThan(75);
    expect(targetDistance(100)).toBe(CONFIG.routes.endDistance);
  });
});
