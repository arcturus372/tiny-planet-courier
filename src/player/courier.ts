import { BufferAttribute, BufferGeometry, Color, Group, Matrix4, Mesh, MeshLambertMaterial, Vector3 } from 'three';
import { clamp, damp, frameMatrix, signedAngle } from '../core/sphere';
import { surfaceMaterial } from '../gfx/materials';
import type { Quality } from '../gfx/quality';
import { Builder, mixHex, symbolGeometry, type Surface } from '../world/builder';
import type { Site } from '../world/layout';
import type { CourierMotor } from './motor';

const CLOAK = 0xdf942e;
const TRIM = 0xf6d489;
const HAIR = 0x6b3d28;
const BOOT = 0x6a4030;
const SKIN = 0xe9ae86;
const CLOTH: Surface = [0.82, 0.5, 0, 0];

/** The courier model and its procedural animation. */
export class Courier {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly legs: Group[] = [];
  private readonly arms: Group[] = [];
  private readonly pack = new Group();
  private readonly cloak = new Group();
  private readonly ribbons = new Group();
  private sway = 0;
  private readonly ribbon = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x222222 });
  private readonly badge = new Mesh(symbolGeometry('star', 0.17, 0.05), new MeshLambertMaterial({ color: 0xffffff, emissive: 0x888888 }));
  private phase = 0;
  private squash = 0;
  private squashV = 0;
  private leanX = 0;
  private leanZ = 0;
  private packPop = 1;
  private readonly lastFacing = new Vector3(0, 0, 1);
  private readonly basis = new Matrix4();

  constructor(q: Quality) {
    this.root.matrixAutoUpdate = false;
    this.root.add(this.body);
    const m = surfaceMaterial(q, 'prop');
    // Seen from behind against the sun most of the time, so the cloak needs some light of its own.
    const compile = m.onBeforeCompile, key = m.customProgramCacheKey();
    m.onBeforeCompile = (s, r) => {
      compile.call(m, s, r);
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(0.34, 0.31, 0.27);\n#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => `${key}-courier`;
    const mesh = (b: Builder, parent: Group) => {
      const o = new Mesh(b.build(), m);
      o.castShadow = true;
      parent.add(o);
    };
    const b = () => { const x = new Builder(); x.shade = false; return x; };

    const torso = b();
    torso.surface = CLOTH;
    torso.cyl(0.24, 0.32, 0.62, 8, 0x8a4f2c, { y: 0.88 });
    torso.cyl(0.33, 0.33, 0.08, 8, BOOT, { y: 0.72 });
    torso.surface = [0.6, 0.2, 0.1, 0];
    torso.ball(0.3, 2, SKIN, { y: 1.42 });
    for (const x of [-0.11, 0.11]) torso.ball(0.042, 1, 0x2a2024, { x, y: 1.41, z: 0.28 });
    torso.ball(0.045, 1, 0xd98a68, { y: 1.34, z: 0.3 });
    // Auburn hair, swept up into a plaited bun.
    torso.surface = [0.5, 0.9, 0.15, 0];
    torso.ball(0.335, 2, HAIR, { y: 1.5, z: -0.045, sy: 0.95 });
    torso.ball(0.2, 2, mixHex(HAIR, 0xc07a48, 0.25), { x: -0.17, y: 1.58, z: 0.13, sy: 0.7 });
    torso.ball(0.2, 2, HAIR, { x: 0.17, y: 1.58, z: 0.13, sy: 0.7 });
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; torso.ball(0.105, 1, mixHex(HAIR, 0xc07a48, (i % 2) * 0.3), { x: Math.sin(a) * 0.12, y: 1.8, z: -0.14 + Math.cos(a) * 0.12 }); }
    torso.ball(0.12, 1, HAIR, { y: 1.87, z: -0.14 });
    torso.surface = CLOTH;
    torso.cyl(0.21, 0.23, 0.06, 10, 0xe2b13c, { y: 1.735, z: -0.13 });
    // Hood folded back around the neck.
    torso.cyl(0.25, 0.33, 0.16, 12, CLOAK, { y: 1.17 });
    torso.ball(0.24, 1, CLOAK, { y: 1.18, z: -0.24, sy: 0.55 });
    torso.cyl(0.34, 0.34, 0.03, 12, TRIM, { y: 1.1 });
    torso.surface = [0.3, 0.1, 0.8, 0];
    torso.ball(0.055, 1, 0xf2c566, { y: 1.12, z: 0.33 });
    mesh(torso, this.body);

    const cape = b();
    cape.surface = CLOTH;
    cape.add(cloakGeometry(0, 1), CLOAK);
    cape.surface = [0.45, 0.2, 0.3, 0];
    cape.add(cloakGeometry(0.90, 0.985), TRIM);
    cape.add(cloakGeometry(0.83, 0.855), TRIM);
    cape.surface = CLOTH;
    cape.add(cloakGeometry(0, 1, true), 0x9c5a24);
    mesh(cape, this.cloak);
    this.cloak.position.y = 1.16;
    this.body.add(this.cloak);

    const tails = b();
    tails.surface = CLOTH;
    for (const x of [-0.05, 0.06]) tails.box(0.06, 0.02, 0.44, 0xeab93f, { x, y: -0.05, z: -0.22, rx: -0.3, ry: x * 5 });
    mesh(tails, this.ribbons);
    this.ribbons.position.set(-0.1, 1.76, -0.26);
    this.body.add(this.ribbons);

    for (const x of [-0.13, 0.13]) {
      const leg = new Group();
      leg.position.set(x, 0.58, 0);
      const l = b();
      l.surface = CLOTH;
      l.cyl(0.11, 0.1, 0.36, 6, 0x4e3b3c, { y: -0.18 });
      l.surface = [0.5, 0.5, 0.3, 0];
      l.cyl(0.13, 0.12, 0.24, 7, BOOT, { y: -0.4 });
      l.box(0.2, 0.14, 0.34, BOOT, { y: -0.51, z: 0.05 });
      l.cyl(0.14, 0.14, 0.05, 7, 0x9a6844, { y: -0.29 });
      mesh(l, leg);
      this.legs.push(leg);
      this.body.add(leg);
    }
    for (const x of [-0.31, 0.31]) {
      const arm = new Group();
      arm.position.set(x, 1.06, 0.05);
      const a = b();
      a.surface = CLOTH;
      a.cyl(0.11, 0.1, 0.36, 6, CLOAK, { y: -0.16 });
      a.cyl(0.115, 0.115, 0.05, 6, TRIM, { y: -0.33 });
      a.ball(0.085, 1, SKIN, { y: -0.4 });
      mesh(a, arm);
      this.arms.push(arm);
      this.body.add(arm);
    }

    const parcel = b();
    parcel.surface = [0.8, 0.8, 0, 0];
    parcel.box(0.68, 0.62, 0.46, 0xb98350, {});
    mesh(parcel, this.pack);
    const strap = b();
    strap.box(0.14, 0.64, 0.48, 0xffffff, {});
    strap.box(0.7, 0.14, 0.48, 0xffffff, {});
    const strapMesh = new Mesh(strap.build(), this.ribbon);
    const label = new Mesh(new Builder().box(0.42, 0.42, 0.02, 0xffffff).build(), new MeshLambertMaterial({ color: 0xfff8e6, emissive: 0x555045 }));
    label.position.z = -0.245;
    this.badge.position.z = -0.265;
    this.pack.add(strapMesh, label, this.badge);
    this.pack.position.set(0, 0.98, -0.55);
    this.body.add(this.pack);
  }

  reset(motor: CourierMotor): void {
    this.phase = this.squash = this.squashV = this.leanX = this.leanZ = 0;
    this.packPop = 1;
    this.lastFacing.copy(motor.facing);
  }

  /** Dress the parcel in its destination's colour and shape. */
  carry(site: Site, pop: boolean): void {
    this.ribbon.color.set(site.color);
    this.badge.geometry.dispose();
    this.badge.geometry = symbolGeometry(site.symbol, 0.17, 0.05);
    (this.badge.material as MeshLambertMaterial).color.copy(new Color(site.color));
    if (pop) this.packPop = 0;
  }

  land(speed: number): void { this.squashV -= clamp(speed * 0.55, 1.5, 6); }
  jump(): void { this.squashV += 3.4; }

  /** Returns true on frames where a foot hits the ground. */
  update(dt: number, motor: CourierMotor, pos: Vector3, up: Vector3): boolean {
    const speed = motor.vel.length();
    const run = clamp(speed / 8, 0, 1.4);
    const oldPhase = this.phase;
    this.phase += dt * (motor.grounded ? 5 + speed * 1.15 : 5) * (speed > 0.4 ? 1 : 0);
    if (speed <= 0.4) this.phase *= 1 - damp(10, dt);

    const turn = dt > 0 ? signedAngle(this.lastFacing, motor.facing, motor.up) / dt : 0;
    this.lastFacing.copy(motor.facing);
    this.leanZ += (clamp(-turn * 0.055 * run, -0.32, 0.32) - this.leanZ) * damp(9, dt);
    this.leanX += ((motor.boosting ? 0.34 : 0.15 * run) - this.leanX) * damp(9, dt);

    // Damped spring for squash and stretch.
    const h = Math.min(dt, 1 / 30);
    this.squashV += (-240 * this.squash - 19 * this.squashV) * h;
    this.squash = clamp(this.squash + this.squashV * h, -0.32, 0.3);

    const s = Math.sin(this.phase);
    const swing = motor.grounded ? 0.95 * Math.min(1, run) : 0.35;
    if (motor.grounded) {
      this.legs[0].rotation.x = s * swing;
      this.legs[1].rotation.x = -s * swing;
      this.arms[0].rotation.set(-s * swing, 0, -0.18);
      this.arms[1].rotation.set(s * swing, 0, 0.18);
    } else {
      const rise = clamp(motor.radialSpeed / 9, -1, 1);
      this.legs[0].rotation.x = -0.75 - rise * 0.2;
      this.legs[1].rotation.x = 0.55 + rise * 0.2;
      this.arms[0].rotation.set(-0.5, 0, -1.1 + rise * 0.4);
      this.arms[1].rotation.set(-0.5, 0, 1.1 - rise * 0.4);
    }
    const bob = motor.grounded ? Math.abs(Math.cos(this.phase)) * 0.09 * Math.min(1, run) : 0;
    this.body.position.y = bob;
    this.body.rotation.set(this.leanX, 0, this.leanZ);
    this.body.scale.set(1 - this.squash * 0.5, 1 + this.squash, 1 - this.squash * 0.5);

    // Cloak and hair ribbons trail behind, lifting with speed and on the way down.
    this.sway += dt * (3 + speed * 1.1);
    const fall = motor.grounded ? 0 : clamp(-motor.radialSpeed / 14, -0.2, 0.6);
    const lift = 0.05 + 0.24 * run + fall * 0.6 + Math.sin(this.sway) * 0.035 * (0.6 + run);
    this.cloak.rotation.set(lift, 0, Math.sin(this.sway * 0.7) * 0.03 - this.leanZ * 0.5);
    this.cloak.scale.set(1 + fall * 0.25 + Math.sin(this.sway * 1.3) * 0.02, 1 - fall * 0.12, 1 + 0.12 * run);
    this.ribbons.rotation.set(0.5 - Math.min(1, run) * 0.7 - fall + Math.sin(this.sway * 1.6) * 0.16, Math.sin(this.sway * 1.1) * 0.2, 0);

    this.packPop = Math.min(1, this.packPop + dt * 2.6);
    const p = this.packPop;
    this.pack.scale.setScalar(p < 1 ? Math.max(0.01, 0.8 * (1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2)) : 0.8);
    this.pack.rotation.z = s * 0.05 * run;

    this.root.matrix.copy(frameMatrix(up, motor.facing, pos, this.basis));
    return motor.grounded && speed > 2 && Math.sign(Math.sin(oldPhase)) !== Math.sign(s);
  }
}

/**
 * A cloak hanging from the neck, open at the front, in soft folds. `from` and
 * `to` pick a band of its height, which is how the hem gets its gold trim.
 */
function cloakGeometry(from: number, to: number, inside = false): BufferGeometry {
  const COLS = 30;
  const ROWS = to - from > 0.5 ? 8 : 1;
  const OPEN = 0.62;
  const lift = to - from < 0.5 ? 0.012 : inside ? -0.012 : 0;
  const point = (i: number, j: number) => {
    const t = from + ((to - from) * j) / ROWS;
    const a = OPEN + ((Math.PI * 2 - OPEN * 2) * i) / COLS;
    const fold = 1 + 0.075 * t * Math.sin(a * 7 + 1) + 0.03 * t * Math.sin(a * 13);
    const r = (0.25 + 0.30 * t ** 0.8) * fold + lift;
    return new Vector3(Math.sin(a) * r, -t * (0.80 + 0.03 * Math.sin(a * 7)), Math.cos(a) * r * 0.94 - 0.03 * t);
  };
  const v: number[] = [];
  const n: number[] = [];
  for (let i = 0; i < COLS; i++) for (let j = 0; j < ROWS; j++) {
    const order: [number, number][] = [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]];
    for (const [di, dj] of inside ? order.reverse() : order) {
      const p = point(i + di, j + dj);
      p.toArray(v, v.length);
      const normal = point(i + di + 0.3, j + dj).sub(point(i + di - 0.3, j + dj)).cross(new Vector3(0, 1, 0)).normalize();
      if (normal.dot(p.clone().setY(0)) < 0) normal.negate();
      if (inside) normal.negate();
      normal.setY(normal.y + 0.25).normalize().toArray(n, n.length);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
  return g;
}
