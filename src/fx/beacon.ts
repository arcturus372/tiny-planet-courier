import {
  Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, ShaderMaterial, Shape, ShapeGeometry, Vector3,
} from 'three';
import { CONFIG } from '../config';
import { damp, frameMatrix, rotateAround, surfaceDistance, tangentTowards } from '../core/sphere';
import { Builder, symbolGeometry } from '../world/builder';
import type { Site } from '../world/layout';
import type { Terrain } from '../world/terrain';

const HEIGHT = 17;
const _dusk = new Color(0x9a7468);

/** Light pillar, ground ring and floating parcel over the active house. */
export class Beacon {
  readonly group = new Group();
  private readonly uniforms = { uColor: { value: new Color() }, uTime: { value: 0 } };
  private readonly ring: Mesh;
  private readonly icon = new Group();
  private readonly ribbon = new MeshBasicMaterial({ fog: false });
  private readonly symbols: Mesh[] = [];
  private grow = 0;

  /** `glow` above 1 pushes the light into bloom range. */
  constructor(private terrain: Terrain, private glow = 1) {
    this.group.matrixAutoUpdate = false;
    const r = CONFIG.zone.radius;
    const pillar = new Mesh(new CylinderGeometry(r * 0.82, r, HEIGHT, 32, 1, true).translate(0, HEIGHT / 2, 0), new ShaderMaterial({
      uniforms: this.uniforms, defines: { GLOW: glow.toFixed(1) }, transparent: true, depthWrite: false, side: DoubleSide,
      vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 u;
        void main(){
          float band = 0.5 + 0.5*sin((u.y*9.0 - uTime*0.7)*6.2831);
          float a = pow(1.0-u.y, 1.35) * (0.40 + 0.16*band);
          gl_FragColor = linearToOutputTexel(vec4(mix(uColor, vec3(1.0), 0.18*band) * GLOW, a));
        }`,
    }));
    pillar.renderOrder = 5;
    this.ring = new Mesh(new CylinderGeometry(r, r, 0.5, 40, 1, true).translate(0, 0.25, 0), new MeshBasicMaterial({ transparent: true, opacity: 0.75, side: DoubleSide, depthWrite: false, fog: false }));

    const box = new Builder();
    box.shade = false;
    const crate = new Mesh(box.box(1.5, 1.25, 1.5, 0xe0aa6e).build(), new MeshLambertMaterial({ vertexColors: true, emissive: 0x55401f, fog: false }));
    const strap = new Mesh(box.box(0.34, 1.29, 1.54, 0xffffff).box(1.54, 1.29, 0.34, 0xffffff).build(), this.ribbon);
    this.icon.add(crate, strap);
    for (const z of [1, -1]) {
      const m = new Mesh(symbolGeometry('star', 0.62, 0.12), this.ribbon);
      m.position.set(0, 1.55, 0);
      m.rotation.y = z > 0 ? 0 : Math.PI / 2;
      this.symbols.push(m);
      this.icon.add(m);
    }
    this.group.add(pillar, this.ring, this.icon);
  }

  setTarget(site: Site): void {
    frameMatrix(site.zone, tangentTowards(site.zone, site.dir, site.facing).negate(), site.zone.clone().multiplyScalar(this.terrain.groundRadius(site.zone) + 0.1), this.group.matrix);
    this.group.matrixWorldNeedsUpdate = true;
    this.uniforms.uColor.value.set(site.color);
    (this.ring.material as MeshBasicMaterial).color.set(site.color).multiplyScalar(this.glow * 1.25);
    this.ribbon.color.set(site.color).multiplyScalar(this.glow);
    for (const m of this.symbols) { m.geometry.dispose(); m.geometry = symbolGeometry(site.symbol, 0.62, 0.12); }
    this.grow = 0;
  }

  update(dt: number, time: number): void {
    this.grow += (1 - this.grow) * damp(6, dt);
    this.uniforms.uTime.value = time;
    const pulse = 1 + 0.06 * Math.sin(time * 5);
    this.ring.scale.set(pulse, 1, pulse);
    this.icon.position.y = 3.6 + Math.sin(time * 2.4) * 0.25;
    this.icon.rotation.y = time * 1.3;
    this.icon.scale.setScalar(this.grow);
    this.group.children[0].scale.set(this.grow, this.grow, this.grow);
  }
}

/** Flat arrow at the courier's feet, pointing along the surface to the target. */
export class NavArrow {
  readonly group = new Group();
  private readonly material = new MeshBasicMaterial({ side: DoubleSide, fog: false });
  private readonly dir = new Vector3(0, 0, 1);
  private visible = 0;

  constructor() {
    this.group.matrixAutoUpdate = false;
    const pts: [number, number][] = [[0, 0.85], [-0.62, -0.3], [-0.2, -0.16], [-0.2, -0.75], [0.2, -0.75], [0.2, -0.16], [0.62, -0.3]];
    const shape = (k: number, lift: number, color: number | null) => {
      const g = arrowGeometry(pts, k);
      g.translate(0, lift, 0);
      const m = new Mesh(g, color === null ? this.material : new MeshBasicMaterial({ color, side: DoubleSide, fog: false }));
      this.group.add(m);
    };
    shape(1.22, 0, 0xfff0d0);
    shape(1, 0.04, null);
  }

  update(dt: number, time: number, pos: Vector3, up: Vector3, target: Site): void {
    const d = surfaceDistance(up, target.zone, CONFIG.planet.radius);
    const to = tangentTowards(up, target.zone, this.dir);
    if (this.dir.dot(up) > 0.2) this.dir.copy(to);
    const a = Math.atan2(new Vector3().crossVectors(this.dir, to).dot(up), this.dir.dot(to));
    rotateAround(this.dir, up, a * damp(12, dt)).addScaledVector(up, -this.dir.dot(up)).normalize();
    this.visible += ((d > 4.5 ? 1 : 0) - this.visible) * damp(10, dt);
    this.group.visible = this.visible > 0.02;
    this.material.color.set(target.color).lerp(_dusk, 0.25);
    const p = pos.clone().addScaledVector(up, 0.55).addScaledVector(this.dir, 1.75 + 0.14 * Math.sin(time * 7));
    frameMatrix(up, this.dir, p, this.group.matrix).scale(new Vector3().setScalar(this.visible));
    this.group.matrixWorldNeedsUpdate = true;
  }
}

function arrowGeometry(pts: [number, number][], k: number) {
  const s = new Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x * k, y * k) : s.moveTo(x * k, y * k)));
  return new ShapeGeometry(s).rotateX(Math.PI / 2);
}
