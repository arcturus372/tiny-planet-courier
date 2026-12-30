import { Vector3, type PerspectiveCamera } from 'three';
import { CONFIG } from '../config';
import { clamp, damp, surfaceDistance, tangentTowards } from '../core/sphere';
import type { Layout, Site } from '../world/layout';
import { symbolPoints } from '../world/symbols';
import { $, hex, metres } from './hud';

const R = CONFIG.planet.radius;

/** True when the straight view from `eye` to `p` misses the planet's body. */
export function seesPoint(eye: Vector3, p: Vector3, radius = R - 0.3): boolean {
  const d = p.clone().sub(eye);
  const t = clamp(-eye.dot(d) / d.lengthSq(), 0, 1);
  return eye.clone().addScaledVector(d, t).length() > radius;
}

/** Marker over the beacon when visible, otherwise an arrow at the screen edge. */
export class TargetMarker {
  private readonly el = $('marker');
  private readonly label = this.el.querySelector('span')!;
  private readonly tangent = new Vector3(0, 0, 1);
  private angle = 0;

  update(dt: number, camera: PerspectiveCamera, forward: Vector3, up: Vector3, target: Site, groundR: number, w: number, h: number): void {
    const narrow = w <= 720;
    const inset = { x: narrow ? 56 : 66, top: narrow ? 235 : 150, bottom: narrow ? 210 : 110 };
    if (h <= 480) { inset.x = 205; inset.top = 110; inset.bottom = 85; }
    const world = target.zone.clone().multiplyScalar(groundR + 5.9);
    const p = world.clone().project(camera);
    const x = (p.x * 0.5 + 0.5) * w;
    const y = (-p.y * 0.5 + 0.5) * h;
    const visible = p.z < 1 && x > inset.x && x < w - inset.x && y > Math.min(inset.top, 150) && y < h - inset.bottom && seesPoint(camera.position, world);

    // Heading of the great-circle route as seen from behind the courier.
    tangentTowards(up, target.zone, this.tangent, this.tangent);
    const right = new Vector3().crossVectors(forward, up);
    const want = Math.atan2(this.tangent.dot(right), this.tangent.dot(forward));
    const diff = Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle));
    this.angle += diff * damp(14, dt);

    let sx = x;
    let sy = y;
    if (!visible) {
      const cx = w / 2;
      const cy = (inset.top + h - inset.bottom) / 2;
      const dx = Math.sin(this.angle);
      const dy = -Math.cos(this.angle);
      const k = Math.min((cx - inset.x) / Math.max(1e-3, Math.abs(dx)), (cy - inset.top) / Math.max(1e-3, Math.abs(dy)));
      sx = cx + dx * k;
      sy = cy + dy * k;
    }
    // The distance goes on the side the arrow does not point to.
    const cls = visible ? 'onscreen' : Math.cos(this.angle) < -0.3 ? 'edge below' : 'edge';
    if (this.el.className !== cls) this.el.className = cls;
    this.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    this.el.style.setProperty('--a', `${this.angle.toFixed(3)}rad`);
    const text = metres(surfaceDistance(up, target.zone, R));
    if (this.label.textContent !== text) this.label.textContent = text;
  }
}

/** Small globe with the courier in the middle and camera-forward at the top. */
export class Globe {
  private readonly canvas = $<HTMLCanvasElement>('globe');
  private readonly g = this.canvas.getContext('2d')!;
  private frame = 0;
  constructor(private layout: Layout) {}

  draw(up: Vector3, forward: Vector3, target: Site, time: number): void {
    if (this.frame++ % 2) return;
    const { g } = this;
    const S = 220;
    const C = S / 2;
    const Q = 92;
    const right = new Vector3().crossVectors(forward, up);
    const to = (d: Vector3) => ({ x: C + d.dot(right) * Q, y: C - d.dot(forward) * Q, z: d.dot(up) });
    const dot = (x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); };
    g.clearRect(0, 0, S, S);
    g.fillStyle = '#143733';
    dot(C, C, Q + 13); g.fill();
    g.fillStyle = '#deb870';
    dot(C, C, Q + 5); g.fill();
    g.fillStyle = '#6f9268';
    dot(C, C, Q); g.fill();

    g.fillStyle = '#a9b9cf';
    for (const p of this.layout.terrain.ponds) {
      const q = to(p.dir);
      const r = (p.r / R) * Q;
      if (q.z > 0.1) { g.beginPath(); g.ellipse(q.x, q.y, r, r * q.z, Math.atan2(q.y - C, q.x - C) + Math.PI / 2, 0, 7); g.fill(); }
    }
    g.strokeStyle = '#e2d1ac';
    g.lineWidth = 5;
    g.lineJoin = g.lineCap = 'round';
    g.beginPath();
    for (const path of this.layout.paths) {
      let on = false;
      for (let i = 0; i < path.length; i += 2) {
        const q = to(path[i]);
        if (q.z <= 0.05) { on = false; continue; }
        if (on) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y);
        on = true;
      }
    }
    g.stroke();

    for (const h of [this.layout.depot, ...this.layout.houses]) {
      const q = to(h.dir);
      if (q.z < 0.08 || h === target) continue;
      g.fillStyle = hex(h.color);
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      dot(q.x, q.y, 7.5); g.fill(); g.stroke();
    }

    // Target: filled on this side, hollow and pinned to the rim when behind.
    const q = to(target.zone);
    const behind = q.z < 0.08;
    if (behind) {
      const t = tangentTowards(up, target.zone, forward);
      q.x = C + t.dot(right) * Q;
      q.y = C - t.dot(forward) * Q;
    }
    const color = hex(target.color);
    dot(q.x, q.y, 15 + Math.sin(time * 6) * 1.5);
    g.fillStyle = behind ? '#f7ecd0' : color;
    g.strokeStyle = behind ? color : '#fff';
    g.lineWidth = 5;
    g.fill(); g.stroke();
    g.fillStyle = behind ? color : '#fff';
    g.beginPath();
    symbolPoints(target.symbol).forEach(([x, y], i) => (i ? g.lineTo(q.x + x * 9, q.y - y * 9) : g.moveTo(q.x + x * 9, q.y - y * 9)));
    g.fill();

    g.fillStyle = '#f0b04e';
    g.strokeStyle = '#143733';
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(C, C - 15); g.lineTo(C + 11, C + 11); g.lineTo(C, C + 5); g.lineTo(C - 11, C + 11); g.closePath();
    g.stroke(); g.fill();
  }
}
