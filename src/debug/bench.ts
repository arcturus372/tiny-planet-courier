import type { Game } from '../game';
import { Vector3 } from 'three';
import type { Tier } from '../gfx/quality';

/** Debug only: average frame cost, including the GPU's share. */
export function installBench(game: Game): void {
  const g = game as any;
  const w = window as any;
  w.look = (dir: Vector3, back: number) => {
    const d = dir.clone().normalize();
    const t = new Vector3(0, 1, 0).cross(d);
    if (t.length() < 0.1) t.set(1, 0, 0);
    t.normalize();
    const f = new Vector3().crossVectors(d, t).normalize();
    const p = d.clone().addScaledVector(f, -back / 34).normalize();
    f.addScaledVector(p, -f.dot(p)).normalize();
    g.motor.reset(p, f);
    g.chase.reset(g.motor.pos, f);
    g.stage.aimSun(f, p);
    g.stage.cut();
  };
  /** Stand facing a landmark's front, wherever that is. */
  w.face = (dir: Vector3, facing: Vector3, back: number, side = 0) => {
    const across = new Vector3().crossVectors(dir, facing);
    const p = dir.clone().addScaledVector(facing, back / 34).addScaledVector(across, side / 34).normalize();
    const f = dir.clone().sub(p);
    f.addScaledVector(p, -f.dot(p)).normalize();
    g.motor.reset(p, f);
    g.chase.reset(g.motor.pos, f);
    g.stage.aimSun(f, p);
    g.stage.cut();
  };
  w.bare = () => document.head.insertAdjacentHTML('beforeend', '<style>body>*:not(#view),body>* *{visibility:hidden!important}</style>');
  w.ready = () => { g.begin(); g.intro = 1; g.setState('ready'); };
  w.bench = (tier: Tier, width = 1366, height = 768, frames = 40) => {
    if (g.tier !== tier) g.setQuality(tier);
    w.ready();
    const { stage } = g;
    const gl = stage.renderer.getContext() as WebGL2RenderingContext;
    const px = new Uint8Array(4);
    stage.renderer.setPixelRatio(1);
    stage.renderer.setSize(width, height, false);
    stage.post?.resize(width, height);
    stage.camera.aspect = width / height;
    stage.camera.updateProjectionMatrix();
    const spots: Record<string, [Vector3, number]> = {
      depot: [g.layout.depot.dir, 6],
      city: [g.layout.landmarks.find((l: any) => l.kind === 'city').dir, 9],
      pond: [g.layout.terrain.ponds[0].dir, 7],
      gate: [g.layout.landmarks.find((l: any) => l.kind === 'arch').dir, 8],
      ridge: [g.layout.terrain.ridges[0].dir, 10],
    };
    const out: Record<string, string> = {};
    for (const [name, [dir, back]] of Object.entries(spots)) {
      w.look(dir, back);
      const sync = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      for (let i = 0; i < 8; i++) g.frame(1 / 60);
      sync();
      // Throughput: CPU and GPU overlap as they do in play.
      const start = performance.now();
      let cpu = 0;
      for (let i = 0; i < frames; i++) {
        const a = performance.now();
        g.frame(1 / 60);
        cpu += performance.now() - a;
      }
      sync();
      out[name] = `${((performance.now() - start) / frames).toFixed(1)} ms (submit ${(cpu / frames).toFixed(1)})`;
    }
    const { memory } = stage.renderer.info;
    out.memory = `${memory.geometries} geometries, ${memory.textures} textures`;
    stage.resize();
    return out;
  };
}
