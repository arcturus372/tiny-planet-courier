import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createLayout } from '../src/world/layout';
import { NavGrid, clearance } from '../src/debug/autopilot';
import { surfaceDistance } from '../src/core/sphere';

const layout = createLayout();
const nav = new NavGrid(layout);

describe('world layout', () => {
  it('has 10-14 houses spread over every octant pair', () => {
    expect(layout.houses.length).toBeGreaterThanOrEqual(10);
    expect(layout.houses.length).toBeLessThanOrEqual(14);
    for (const axis of ['x', 'y', 'z'] as const)
      for (const s of [-1, 1]) expect(layout.houses.some((h) => h.dir[axis] * s > 0.4)).toBe(true);
    expect(new Set(layout.houses.map((h) => h.symbol)).size).toBe(layout.houses.length);
    expect(new Set(layout.houses.map((h) => h.color)).size).toBe(layout.houses.length);
  });

  it('keeps every delivery zone clear of colliders', () => {
    for (const s of [layout.depot, ...layout.houses])
      for (const c of layout.collision.colliders) expect(clearance(c, s.zone)).toBeGreaterThan(1.2);
  });

  it('can be walked everywhere without jumping, and nothing encloses the player', () => {
    const seen = nav.flood(nav.nearest(layout.depot.zone));
    for (const h of layout.houses) expect(seen.has(nav.nearest(h.zone))).toBe(true);
    const cut = nav.points.filter((_, i) => !nav.blocked[i] && !seen.has(i));
    expect(cut.map((p) => p.toArray().map((v) => +v.toFixed(3)))).toEqual([]);
  });

  it('paths stay out of buildings', () => {
    let bad = 0;
    for (const p of layout.paths) for (const d of p) for (const c of layout.collision.colliders) if (clearance(c, d) < 0.4) bad++;
    expect(bad).toBe(0);
  });

  it('is deterministic', () => {
    const b = createLayout();
    expect(b.props.length).toBe(layout.props.length);
    expect(b.houses[5].dir.distanceTo(layout.houses[5].dir)).toBe(0);
  });

  it('offers a near and a far option from every house', () => {
    for (const h of layout.houses) {
      const d = layout.houses.filter((o) => o !== h).map((o) => surfaceDistance(h.zone, o.zone, CONFIG.planet.radius));
      expect(Math.min(...d)).toBeLessThan(44);
      expect(Math.max(...d)).toBeGreaterThan(75);
    }
  });
});
