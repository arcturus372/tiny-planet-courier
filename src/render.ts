import {
  ACESFilmicToneMapping, AmbientLight, DirectionalLight, Fog, HemisphereLight, Matrix4, NoToneMapping, PCFShadowMap, PerspectiveCamera, PMREMGenerator,
  Scene, Vector3, WebGLRenderer, type Object3D, type WebGLRenderTarget,
} from 'three';
import { CONFIG } from './config';
import { damp, projectTangent, signedAngle, transport } from './core/sphere';
import { installAtmosphere, shared } from './gfx/atmosphere';
import { PostPipeline, type FrameInfo } from './gfx/post';
import { Daylight } from './gfx/daylight';
import type { Quality } from './gfx/quality';
import type { Water } from './gfx/water';

const SPAN = 21;
/** How far to the side of straight ahead the middle of the sun's path may lie before it drifts back. */
const ASIDE = 0.3;
/** Half the width of its path across the sky. */
const SWEEP = 0.5;
/** How far below its highest point it stands when it rises or sets: safely behind the planet. */
const DROP = 0.62;

const _m = new Matrix4();
const _x = new Vector3();
const _t = new Vector3();

/** Renderer, lights, and the choice between the plain and the HDR pipeline. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(CONFIG.camera.fov, 1, 0.1, 900);
  readonly renderer: WebGLRenderer;
  readonly gpu: string;
  width = 1;
  height = 1;
  /** Set when even a reduced resolution stays slow. */
  struggling = false;

  private q!: Quality;
  private post: PostPipeline | null = null;
  private env: WebGLRenderTarget | null = null;
  private ratio = 1;
  private slow = 0;
  private readonly sun = new DirectionalLight(0xffbd8a, 3);
  private readonly hemi = new HemisphereLight(0xc3b0d6, 0x55686a, 1);
  private readonly ambient = new AmbientLight(0xd8c0d0, 0.3);
  readonly daylight = new Daylight();
  private readonly up = new Vector3(0, 1, 0);
  private readonly side = new Vector3(1, 0, 0);

  constructor(canvas: HTMLCanvasElement, antialias: boolean) {
    this.renderer = new WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '');
    installAtmosphere();
    this.scene.fog = new Fog(0xffffff);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = true;
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -SPAN;
    c.right = c.top = SPAN;
    c.near = 1;
    c.far = 100;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.ambient);
    addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality, sky: Object3D): void {
    this.q = q;
    this.struggling = false;
    this.slow = 0;
    this.ratio = Math.min(devicePixelRatio || 1, q.maxRatio);
    this.post?.dispose();
    this.post = q.post ? new PostPipeline(this.renderer, q) : null;
    this.renderer.toneMapping = q.post ? NoToneMapping : ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;

    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.sun.shadow.mapSize.setScalar(q.shadow);
    this.sun.shadow.normalBias = 0.05 * (1536 / q.shadow) + 0.02;
    this.sun.shadow.radius = 2.2 * (q.shadow / 1536);

    // Image-based light from the sky itself, for reflections and clear coat.
    this.env?.dispose();
    this.env = null;
    this.scene.environment = null;
    if (q.detailMaps) {
      const room = new Scene();
      room.add(sky);
      // Drawn with the sun due +z; environmentRotation then follows the real one.
      this.daylight.set(0.38, 0);
      this.paintAir();
      shared.uUp.value.set(0, 1, 0);
      shared.uSunV.value.set(0, 0.03, 1).normalize();
      shared.uStars.value = shared.uDisc.value = 0;
      const pmrem = new PMREMGenerator(this.renderer);
      this.env = pmrem.fromScene(room, 0.04, 1, 900);
      pmrem.dispose();
      this.scene.environment = this.env.texture;
      shared.uDisc.value = 1;
    }
    this.resize();
  }

  resize(): void {
    this.width = innerWidth || 1;
    this.height = innerHeight || 1;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.post?.resize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  cut(): void { this.post?.cut(); }

  /** Put the sun's path across the given heading. */
  aimSun(heading: Vector3, up: Vector3): void {
    this.up.copy(up);
    this.side.copy(heading);
  }

  private paintAir(): void {
    const { hue, level } = this.daylight;
    hue.sky.forEach((c, i) => shared.uSky.value[i].copy(c));
    shared.uGlow.value.copy(hue.glow).multiplyScalar(level.glow);
    shared.uBeam.value.copy(hue.light).multiplyScalar(level.light / 5);
    shared.uAirLit.value.copy(hue.airLit).multiplyScalar(Math.min(1, level.light / 3));
    shared.uAirDim.value.copy(hue.airDim);
    shared.uCloud.value.copy(hue.cloud);
    shared.uStars.value = level.stars;
    shared.uClouds.value = level.clouds;
    shared.uShafts.value = level.shafts;
  }

  /**
   * Light the world for one moment. Sun and moon follow the viewer: wherever you
   * stand they climb out from behind the planet, cross the sky ahead and sink
   * again. `clock` is the time of day in 0..1; `space` is 1 when looking at the
   * whole planet from outside.
   */
  light(dt: number, clock: number, focus: Vector3, up: Vector3, heading: Vector3, space: number): void {
    const { side, daylight: day, q } = this;
    day.set(clock, space);
    this.paintAir();
    transport(side, this.up, up);
    projectTangent(side, up).normalize();
    this.up.copy(up);
    const off = signedAngle(side, heading, up);
    const extra = Math.sign(off) * Math.max(0, Math.abs(off) - ASIDE * this.breadth);
    side.applyAxisAngle(up, space > 0 ? extra * damp(4, dt) : Math.sign(extra) * Math.min(Math.abs(extra), 0.09 * dt));

    const toward = _t.copy(side).applyAxisAngle(up, -day.across * SWEEP * this.breadth);
    // Tall screens show more sky below the score panels than above them.
    const top = this.camera.aspect < 1 ? -0.10 : 0;
    const aim = (v: Vector3, height: number) => v.copy(up).multiplyScalar(Math.sin(height)).addScaledVector(toward, Math.cos(height));
    shared.uUp.value.copy(up);
    aim(shared.uSunV.value, top + day.sun * DROP);
    aim(shared.uMoonV.value, top + day.moon * DROP);
    const l = aim(shared.uSunL.value, day.lift);
    if (space > 0) {
      // From space the light swings round to the near side, or we would see only night...
      const across = new Vector3().crossVectors(up, heading);
      l.lerp(new Vector3().copy(up).multiplyScalar(0.62).addScaledVector(heading, -0.55).addScaledVector(across, 0.62), space).normalize();
      // ...while the sun itself peeps out from behind the planet's shoulder.
      const wide = this.camera.aspect > 1;
      _x.set(wide ? 0.02 : -0.52, wide ? 0.80 : 0.86, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
      shared.uSunV.value.lerp(_x, space).normalize();
      shared.uMoonV.value.lerp(_x.negate(), space).normalize();
    }
    shared.uLampV.value.copy(day.moon > -1 && space < 0.5 ? shared.uMoonV.value : shared.uSunV.value);
    shared.uBend.value = 1 - space;

    const { hue, level } = day;
    this.sun.color.copy(hue.light);
    this.sun.intensity = level.light;
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(l, 50);
    this.hemi.color.copy(hue.hemiSky);
    this.hemi.groundColor.copy(hue.hemiGround);
    this.hemi.intensity = level.hemi * (q.detailMaps ? 1 : 1.9);
    this.hemi.position.copy(up);
    this.ambient.intensity = level.ambient * (q.detailMaps ? 1 : 1.7);
    this.scene.environmentIntensity = level.env;
    shared.uLantern.value = 0.62 * day.night * (1 - space);

    const eye = this.camera.position.length() - CONFIG.planet.radius;
    const away = Math.max(0, eye - 9);
    shared.uMist.value.set(level.mist + away * 1.02, level.range + away * 0.6);
    if (this.scene.environment) this.scene.environmentRotation.setFromRotationMatrix(_m.makeBasis(_x.crossVectors(up, toward), up, toward));
    this.meteors(up, toward);
  }

  /** A shooting star every few seconds of the night. */
  private meteors(up: Vector3, toward: Vector3): void {
    const t = shared.uTime.value / 5.5, n = Math.floor(t), k = (t - n) * 5.5 / 0.8;
    const m = shared.uMeteor.value;
    if (k > 1 || shared.uStars.value < 0.3) { m.w = 0; return; }
    const chance = (i: number) => { const x = Math.sin(n * 91.7 + i * 47.3) * 43758.5453; return x - Math.floor(x); };
    const v = shared.uMeteorV.value;
    if (m.w === 0) {
      _x.crossVectors(toward, up);
      v.copy(_x).multiplyScalar(chance(1) < 0.5 ? 1 : -1).addScaledVector(up, -0.25 - chance(2) * 0.35).normalize();
      this.meteor.copy(toward).addScaledVector(up, 0.08 + chance(3) * 0.12).addScaledVector(v, -0.25 - chance(4) * 0.3).normalize();
    }
    _x.copy(this.meteor).addScaledVector(v, k * 0.55).normalize();
    m.set(_x.x, _x.y, _x.z, Math.sin(Math.PI * k));
  }
  private readonly meteor = new Vector3();

  /** Lower the resolution if frames stay slow for a couple of seconds. */
  adapt(frame: number): void {
    if (frame >= 0.1) return; // a stall or a background tab, not a trend
    this.slow = frame > 1 / 42 ? this.slow + frame : Math.max(0, this.slow - frame * 2);
    if (this.slow < 2) return;
    this.slow = 0;
    if (this.ratio > 0.72) {
      this.ratio = Math.max(0.7, this.ratio * 0.85);
      this.resize();
    } else this.struggling = true;
  }

  render(water: Water, info: FrameInfo): void {
    if (this.post) this.post.render(this.scene, this.camera, water, this.sun, info);
    else {
      this.renderer.autoClear = true;
      this.renderer.render(this.scene, this.camera);
      if (water.visible(this.camera.position)) {
        this.renderer.autoClear = false;
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.render(water.scene, this.camera);
        this.renderer.shadowMap.autoUpdate = true;
        this.renderer.autoClear = true;
      }
    }
  }

  /** Narrow screens see a narrower slice of sky. */
  private get breadth() { return Math.min(1, Math.max(0.2, this.camera.aspect - 0.3)); }
  get tier() { return this.q.tier; }
  get pixelRatio() { return this.ratio; }
}
