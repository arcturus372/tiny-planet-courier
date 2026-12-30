import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3 } from 'three';

const N = 18;

/** Short ribbon behind the courier while boosting. */
export class BoostTrail {
  readonly mesh: Mesh;
  private readonly points: { p: Vector3; up: Vector3; w: number }[] = [];
  private readonly pos = new Float32Array(N * 2 * 3);
  private readonly col = new Float32Array(N * 2 * 4);
  private timer = 0;

  constructor() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('color', new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setIndex(idx);
    this.mesh = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false }));
    this.mesh.frustumCulled = false;
  }

  clear(): void { this.points.length = 0; this.write(); }

  update(dt: number, pos: Vector3, up: Vector3, on: boolean): void {
    this.timer += dt;
    const head = { p: pos.clone().addScaledVector(up, 0.75), up: up.clone(), w: on ? 1 : 0 };
    if (this.timer > 0.022 || !this.points.length) { this.timer = 0; this.points.unshift(head); this.points.length = Math.min(this.points.length, N); } else this.points[0] = head;
    this.write();
  }

  private write(): void {
    for (let i = 0; i < N; i++) {
      const q = this.points[Math.min(i, this.points.length - 1)];
      const t = 1 - i / (N - 1);
      for (let k = 0; k < 2; k++) {
        const o = (i * 2 + k) * 3;
        const h = (k ? 1 : -1) * 0.42 * t;
        this.pos[o] = q ? q.p.x + q.up.x * h : 0;
        this.pos[o + 1] = q ? q.p.y + q.up.y * h : 0;
        this.pos[o + 2] = q ? q.p.z + q.up.z * h : 0;
        this.col.set([1, 0.62 + 0.2 * t, 0.1, q ? 0.7 * t * q.w : 0], (i * 2 + k) * 4);
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.color.needsUpdate = true;
  }
}
