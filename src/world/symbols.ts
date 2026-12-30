/** Each destination has its own shape so that colour is never the only cue. */
export type SymbolName =
  | 'star' | 'heart' | 'diamond' | 'moon' | 'circle' | 'triangle'
  | 'square' | 'clover' | 'drop' | 'bolt' | 'plus' | 'hexagon' | 'depot';

type Pt = [number, number];

const ngon = (n: number, r = 1, rot = Math.PI / 2): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const a = rot + (i / n) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });

const curve = (n: number, f: (t: number) => Pt): Pt[] => Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2));

const SHAPES: Record<SymbolName, Pt[]> = {
  star: Array.from({ length: 10 }, (_, i): Pt => {
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
    const r = i % 2 ? 0.48 : 1.05;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }),
  heart: curve(28, (t) => [
    (16 * Math.sin(t) ** 3) / 17,
    (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17 + 0.12,
  ]),
  diamond: [[0, 1.05], [-0.72, 0], [0, -1.05], [0.72, 0]],
  moon: [
    ...Array.from({ length: 16 }, (_, i): Pt => {
      const a = 0.85 + (i / 15) * (Math.PI * 2 - 1.7);
      return [Math.cos(a) * 0.98 + 0.1, Math.sin(a) * 0.98];
    }),
    ...Array.from({ length: 10 }, (_, i): Pt => {
      const a = -1.25 - (i / 9) * (Math.PI * 2 - 2.5);
      return [Math.cos(a) * 0.72 + 0.48, Math.sin(a) * 0.72];
    }).slice(1, 9),
  ],
  circle: ngon(24, 0.92),
  triangle: ngon(3, 1.1).map(([x, y]) => [x, y - 0.15]),
  square: ngon(4, 1.18, Math.PI / 4),
  clover: curve(48, (t) => {
    const r = 0.62 + 0.4 * Math.abs(Math.sin(2 * t));
    return [Math.cos(t) * r, Math.sin(t) * r];
  }),
  drop: curve(28, (t) => [0.82 * Math.sin(t) * Math.sin(t / 2) ** 1.5, Math.cos(t)]),
  bolt: [[0.25, 1.05], [-0.7, -0.15], [-0.08, -0.15], [-0.25, -1.05], [0.7, 0.2], [0.08, 0.2]],
  plus: [
    [-0.34, 1], [-0.34, 0.34], [-1, 0.34], [-1, -0.34], [-0.34, -0.34], [-0.34, -1],
    [0.34, -1], [0.34, -0.34], [1, -0.34], [1, 0.34], [0.34, 0.34], [0.34, 1],
  ],
  hexagon: ngon(6, 1),
  depot: [[-0.9, 0.7], [-0.9, -0.7], [0.9, -0.7], [0.9, 0.7]],
};

export const symbolPoints = (s: SymbolName): Pt[] => SHAPES[s];

/** SVG path data in a -1..1 box (y down). */
export const symbolPath = (s: SymbolName): string =>
  'M' + SHAPES[s].map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L') + 'Z';
