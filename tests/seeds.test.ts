import { expect, it } from 'vitest';
import { NavGrid } from '../src/debug/autopilot';
import { createLayout } from '../src/world/layout';

it.each([1, 2, 3, 4, 5, 6])('layout seed %i is fully connected too', (seed) => {
  const l = createLayout(seed);
  const nav = new NavGrid(l);
  const seen = nav.flood(nav.nearest(l.depot.zone));
  expect(nav.points.filter((_, i) => !nav.blocked[i] && !seen.has(i)).length).toBe(0);
});
