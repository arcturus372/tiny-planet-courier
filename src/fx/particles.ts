import { BoxGeometry, Color, IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3, type BufferGeometry, type Scene } from 'three';
import type { Terrain } from '../world/terrain';
import { anyTangent } from '../core/sphere';

interface Particle { pos: Vector3; vel: Vector3; axis: Vector3; life: number; max: number; size: number; grow: number; gravity: number; drag: number; spin: number; flutter: number }

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3();
const _up = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Color();

/** Fixed-size pool; particles fall towards the planet's centre like all else. */
class Pool {
  readonly mesh: InstancedMesh;
  private list: Particle[] = [];
  private next = 0;
  constructor(geo: BufferGeometry, private count: number, emissive: number, private terrain: Terrain) {
    this.mesh = new InstancedMesh(geo, new MeshLambertMaterial({ flatShading: true, emissive }), count);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      this.list.push({ pos: new Vector3(), vel: new Vector3(), axis: new Vector3(0, 1, 0), life: 0, max: 1, size: 0, grow: 0, gravity: 0, drag: 0, spin: 0, flutter: 0 });
      this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, _c.set(0xffffff));
    }
  }
  spawn(pos: Vector3, vel: Vector3, color: number, o: { life: number; size: number; grow?: number; gravity?: number; drag?: number; spin?: number; flutter?: number }): void {
    const i = this.next;
    this.next = (i + 1) % this.count;
    const p = this.list[i];
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    p.life = p.max = o.life;
    p.size = o.size;
    p.grow = o.grow ?? 0;
    p.gravity = o.gravity ?? 0;
    p.drag = o.drag ?? 0;
    p.spin = o.spin ?? 2;
    p.flutter = o.flutter ?? 0;
    this.mesh.setColorAt(i, _c.set(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }
  update(dt: number): void {
    this.list.forEach((p, i) => {
      if (p.life <= 0) return;
      p.life -= dt;
      const t = Math.max(0, p.life / p.max);
      _up.copy(p.pos).normalize();
      p.vel.addScaledVector(_up, -p.gravity * dt).multiplyScalar(Math.exp(-p.drag * dt));
      // Light scraps flutter: the air pushes them sideways as they tumble.
      if (p.flutter) p.vel.addScaledVector(p.axis, Math.sin(p.life * 13 + i) * p.flutter * dt);
      p.pos.addScaledVector(p.vel, dt);
      // Bounce off the real terrain, losing energy and gaining grip.
      if (p.gravity) {
        const r = p.pos.length();
        _up.copy(p.pos).divideScalar(r);
        const floor = this.terrain.groundRadius(_up) + 0.04;
        if (r < floor) {
          p.pos.setLength(floor);
          const into = p.vel.dot(_up);
          if (into < 0) p.vel.addScaledVector(_up, -into * 1.42).multiplyScalar(0.62);
          p.spin *= 0.5;
        }
      }
      const s = p.life <= 0 ? 0 : p.size * (1 + p.grow * (1 - t)) * Math.min(1, t * 2.2);
      this.mesh.setMatrixAt(i, _m.compose(p.pos, _q.setFromAxisAngle(p.axis, p.spin * p.life), _s.setScalar(s)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear(): void { for (const p of this.list) p.life = Math.min(p.life, 1e-6); this.update(1e-3); }
}

const r = () => Math.random() * 2 - 1;

export class Effects {
  private puffs: Pool;
  private confetti: Pool;
  constructor(scene: Scene, terrain: Terrain) {
    this.puffs = new Pool(new IcosahedronGeometry(1, 1), 150, 0x55504a, terrain);
    this.confetti = new Pool(new BoxGeometry(1, 1, 0.12), 260, 0x444444, terrain);
    scene.add(this.puffs.mesh, this.confetti.mesh);
  }

  private ring(up: Vector3, angle: number, out: Vector3): Vector3 {
    anyTangent(up, _a);
    _b.crossVectors(up, _a);
    return out.copy(_a).multiplyScalar(Math.cos(angle)).addScaledVector(_b, Math.sin(angle));
  }
  dust(pos: Vector3, up: Vector3, vel: Vector3, wet: boolean): void {
    const v = this.ring(up, Math.random() * 7, new Vector3()).multiplyScalar(0.7).addScaledVector(vel, -0.08).addScaledVector(up, wet ? 3 : 0.9);
    this.puffs.spawn(pos.clone().addScaledVector(up, 0.1), v, wet ? 0xa8e6ff : 0xfff0cf, wet ? { life: 0.5, size: 0.12, gravity: 14 } : { life: 0.45, size: 0.14, grow: 1.2, drag: 3 });
  }
  burst(pos: Vector3, up: Vector3, strength: number, wet: boolean): void {
    const n = Math.round(6 + strength * 8);
    for (let i = 0; i < n; i++) {
      const v = this.ring(up, (i / n) * Math.PI * 2 + Math.random() * 0.3, new Vector3()).multiplyScalar(2.2 + strength * 2.4).addScaledVector(up, wet ? 4 : 0.8);
      this.puffs.spawn(pos.clone().addScaledVector(up, 0.12), v, wet ? 0xa8e6ff : 0xfff0cf, { life: 0.5, size: 0.17, grow: 0.8, drag: wet ? 0 : 4, gravity: wet ? 14 : 0 });
    }
  }
  trail(pos: Vector3, up: Vector3, vel: Vector3): void {
    const p = pos.clone().addScaledVector(up, 0.25 + Math.random() * 0.7);
    this.puffs.spawn(p, new Vector3(r(), r(), r()).multiplyScalar(0.7).addScaledVector(vel, 0.15), Math.random() < 0.5 ? 0xffb02e : 0xfff0a0, { life: 0.32, size: 0.13, drag: 2 });
  }
  celebrate(pos: Vector3, up: Vector3, color: number): void {
    const colors = [color, 0xffd23f, 0xffffff, 0xff6f91, 0x5fd3f3];
    for (let i = 0; i < 80; i++) {
      const v = this.ring(up, Math.random() * 7, new Vector3()).multiplyScalar(1 + Math.random() * 4.2).addScaledVector(up, 5 + Math.random() * 6.5);
      this.confetti.spawn(pos.clone().addScaledVector(up, 1), v, colors[i % 5], { life: 1.5 + Math.random() * 1.1, size: 0.13 + Math.random() * 0.12, gravity: 13, drag: 1.1, spin: 9, flutter: 26 });
    }
  }
  update(dt: number): void { this.puffs.update(dt); this.confetti.update(dt); }
  clear(): void { this.puffs.clear(); this.confetti.clear(); }
}
