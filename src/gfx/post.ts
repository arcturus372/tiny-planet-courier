import {
  BufferAttribute, BufferGeometry, Camera, DepthTexture, HalfFloatType, LinearFilter, Matrix4, Mesh, NearestFilter, NoBlending, PerspectiveCamera,
  Scene, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget, type DirectionalLight, type IUniform, type Texture, type WebGLRenderer,
} from 'three';
import { CONFIG } from '../config';
import { shared } from './atmosphere';
import type { Quality } from './quality';
import type { Water } from './water';

const VERT = 'varying vec2 uv0; void main() { uv0 = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
type Uniforms = Record<string, IUniform>;
const COMMON = /* glsl */ `
varying vec2 uv0;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;
const BLOOM_LEVELS = 5;

export interface FrameInfo { dt: number; blur: number; ponds: Vector3[]; pondRadius: number[]; plumes: Vector4[] }

/** The HDR pipeline: scene, water, occlusion, volumetrics, bloom, lens, grade. */
export class PostPipeline {
  private readonly tri = new Mesh<BufferGeometry, ShaderMaterial>(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)));
  private readonly stage = new Scene();
  private readonly cam = new Camera();
  private readonly main: WebGLRenderTarget;
  private readonly wet: WebGLRenderTarget;
  private readonly aoRaw: WebGLRenderTarget;
  private readonly ao: WebGLRenderTarget;
  private readonly fog: WebGLRenderTarget;
  private readonly down: WebGLRenderTarget[] = [];
  private readonly rise: WebGLRenderTarget[] = [];
  private readonly streak: WebGLRenderTarget[];
  private readonly inv = new Matrix4();
  private readonly before = new Matrix4();
  private fresh = true;

  private readonly copy = this.material('uniform sampler2D t; void main() { gl_FragColor = texture2D(t, uv0); }', { t: { value: null } });
  private readonly aoPass: ShaderMaterial;
  private readonly aoBlur: ShaderMaterial;
  private readonly fogPass: ShaderMaterial;
  private readonly downPass: ShaderMaterial;
  private readonly upPass: ShaderMaterial;
  private readonly streakPass: ShaderMaterial;
  private readonly final: ShaderMaterial;

  constructor(private readonly renderer: WebGLRenderer, private readonly q: Quality) {
    this.tri.frustumCulled = false;
    this.stage.add(this.tri);
    const rt = (filter = LinearFilter, type = HalfFloatType) => new WebGLRenderTarget(1, 1, { type, depthBuffer: false, minFilter: filter, magFilter: filter } as object);
    this.main = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: q.samples, depthTexture: new DepthTexture(1, 1) });
    this.main.depthTexture!.minFilter = this.main.depthTexture!.magFilter = NearestFilter;
    this.wet = rt();
    this.aoRaw = rt();
    this.ao = rt();
    this.fog = rt();
    for (let i = 0; i < BLOOM_LEVELS; i++) { this.down.push(rt()); this.rise.push(rt()); }
    this.streak = [rt(), rt()];

    const depth = { value: this.main.depthTexture as Texture };
    this.aoPass = this.material(AO, { tDepth: depth, uProjInv: { value: new Matrix4() }, uScale: { value: 1 }, uTexel: { value: new Vector2() } }, { TAPS: Math.max(1, q.ao) });
    this.aoBlur = this.material(AO_BLUR, { t: { value: this.aoRaw.texture }, uTexel: { value: new Vector2() } });
    this.fogPass = this.material(FOG, {
      tDepth: depth, uInv: { value: this.inv }, uEye: { value: new Vector3() }, uShadow: { value: null }, uShadowM: { value: new Matrix4() },
      uSun: shared.uLampV, uAirLit: shared.uAirLit, uAirDim: shared.uAirDim, uBeam: shared.uBeam, uShafts: shared.uShafts, uSunUv: { value: new Vector3() }, uAspect: { value: 1 }, uTime: shared.uTime, tNoise: shared.uDetail, uPond: { value: [new Vector4(), new Vector4(), new Vector4()] },
      uPlume: { value: [new Vector4(), new Vector4()] },
    }, { STEPS: Math.max(1, q.fogSteps), R: CONFIG.planet.radius.toFixed(1) });
    this.downPass = this.material(DOWN, { t: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 } });
    this.upPass = this.material(UP, { t: { value: null }, tBase: { value: null }, uTexel: { value: new Vector2() } });
    this.streakPass = this.material(STREAK, { t: { value: null }, uStep: { value: 0 } });
    this.final = this.material(FINAL, {
      t: { value: null }, tDepth: depth, tAo: { value: this.ao.texture }, tFog: { value: this.fog.texture }, tBloom: { value: this.rise[0].texture }, tStreak: { value: this.streak[0].texture },
      uInv: { value: this.inv }, uPrev: { value: new Matrix4() }, uBlur: { value: 0 }, uPlayer: shared.uFocus, uFogTexel: { value: new Vector2() }, uTexel: { value: new Vector2() }, uTime: shared.uTime,
    }, { AO: q.ao > 0 ? 1 : 0, BLUR: q.motionBlur ? 1 : 0, FXAA: q.samples ? 0 : 1 });
  }

  private material(body: string, uniforms: Uniforms, defines: Record<string, unknown> = {}): ShaderMaterial {
    return new ShaderMaterial({ vertexShader: VERT, fragmentShader: COMMON + body, uniforms, defines, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });
  }

  resize(w: number, h: number): void {
    const size = (t: WebGLRenderTarget, k: number) => t.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    size(this.main, 1);
    size(this.wet, 1);
    size(this.aoRaw, 0.5);
    size(this.ao, 0.5);
    size(this.fog, this.q.tier === 'ultra' ? 0.5 : 0.34);
    for (let i = 0; i < BLOOM_LEVELS; i++) { size(this.down[i], 0.5 ** (i + 1)); size(this.rise[i], 0.5 ** (i + 1)); }
    for (const t of this.streak) size(t, 0.125);
    this.fresh = true;
  }

  /** Forget the previous camera, so a cut does not smear. */
  cut(): void { this.fresh = true; }

  private pass(m: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.tri.material = m;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.stage, this.cam);
  }

  render(scene: Scene, camera: PerspectiveCamera, water: Water, sun: DirectionalLight, f: FrameInfo): void {
    const r = this.renderer;
    const { width: w, height: h } = this.main;
    r.setRenderTarget(this.main);
    r.clear();
    r.render(scene, camera);
    // Later passes only draw triangles or water: the shadow map is done.
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;

    let image = this.main.texture;
    if (water.visible(camera.position)) {
      water.reflect(r, scene, camera);
      this.copy.uniforms.t.value = image;
      this.pass(this.copy, this.wet);
      const u = water.uniforms;
      u.uScene.value = image;
      u.uDepth.value = this.main.depthTexture;
      u.uRes.value.set(w, h);
      u.uProj.value.copy(camera.projectionMatrix);
      u.uProjInv.value.copy(camera.projectionMatrixInverse);
      u.uView.value.copy(camera.matrixWorldInverse);
      const clear = r.autoClear;
      r.autoClear = false;
      r.setRenderTarget(this.wet);
      r.render(water.scene, camera);
      r.autoClear = clear;
      image = this.wet.texture;
    }

    if (this.q.ao) {
      this.aoPass.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
      this.aoPass.uniforms.uScale.value = camera.projectionMatrix.elements[5] * 0.5;
      this.aoPass.uniforms.uTexel.value.set(1 / w, 1 / h);
      this.pass(this.aoPass, this.aoRaw);
      this.aoBlur.uniforms.uTexel.value.set(1 / this.aoRaw.width, 1 / this.aoRaw.height);
      this.pass(this.aoBlur, this.ao);
    }

    const now = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.inv.copy(now).invert();
    const g = this.fogPass.uniforms;
    g.uEye.value.copy(camera.position);
    g.uShadow.value = sun.shadow.map?.depthTexture ?? null;
    g.uShadowM.value.copy(sun.shadow.matrix);
    const s = new Vector3().copy(camera.position).addScaledVector(shared.uLampV.value, 400).project(camera);
    const ahead = camera.getWorldDirection(new Vector3()).dot(shared.uLampV.value);
    // Shafts fade as the sun leaves the frame.
    const out = Math.max(Math.abs(s.x), Math.abs(s.y));
    g.uSunUv.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, ahead > 0.1 ? Math.max(0, Math.min(1, (1.7 - out) / 0.6)) : 0);
    g.uAspect.value = w / h;
    f.ponds.forEach((p, i) => g.uPond.value[i]?.set(p.x, p.y, p.z, f.pondRadius[i]));
    f.plumes.forEach((p, i) => g.uPlume.value[i]?.copy(p));
    this.pass(this.fogPass, this.fog);

    let src = image;
    this.down.forEach((d, i) => {
      this.downPass.uniforms.t.value = src;
      this.downPass.uniforms.uFirst.value = i ? 0 : 1;
      this.downPass.uniforms.uTexel.value.set(0.5 / d.width, 0.5 / d.height);
      this.pass(this.downPass, d);
      src = d.texture;
    });
    for (let i = BLOOM_LEVELS - 1; i >= 0; i--) {
      this.upPass.uniforms.t.value = i === BLOOM_LEVELS - 1 ? this.down[i].texture : this.rise[i + 1].texture;
      this.upPass.uniforms.tBase.value = this.down[i].texture;
      this.upPass.uniforms.uTexel.value.set(1 / this.rise[i].width, 1 / this.rise[i].height);
      this.pass(this.upPass, this.rise[i]);
    }
    // Anamorphic flare: bright spots smeared sideways, twice, ever wider.
    this.streakPass.uniforms.t.value = this.down[2].texture;
    this.streakPass.uniforms.uStep.value = 1.6 / this.streak[0].width;
    this.pass(this.streakPass, this.streak[1]);
    this.streakPass.uniforms.t.value = this.streak[1].texture;
    this.streakPass.uniforms.uStep.value = 9 / this.streak[0].width;
    this.pass(this.streakPass, this.streak[0]);

    const u = this.final.uniforms;
    u.t.value = image;
    u.uTexel.value.set(1 / w, 1 / h);
    u.uFogTexel.value.set(1 / this.fog.width, 1 / this.fog.height);
    u.uPrev.value.copy(this.fresh ? now : this.before);
    // Constant shutter time whatever the frame rate.
    u.uBlur.value = this.fresh || f.dt <= 0 ? 0 : Math.min(1.5, (f.blur * (1 / 120)) / f.dt);
    this.pass(this.final, null);
    this.before.copy(now);
    this.fresh = false;
    r.shadowMap.autoUpdate = auto;
  }

  dispose(): void {
    this.main.depthTexture?.dispose();
    for (const t of [this.main, this.wet, this.aoRaw, this.ao, this.fog, ...this.down, ...this.rise, ...this.streak]) t.dispose();
    for (const m of [this.copy, this.aoPass, this.aoBlur, this.fogPass, this.downPass, this.upPass, this.streakPass, this.final]) m.dispose();
    this.tri.geometry.dispose();
  }
}

const AO = /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uProjInv; uniform float uScale; uniform vec2 uTexel;
vec3 at(vec2 uv) { vec4 v = uProjInv * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
void main() {
  vec3 p = at(uv0);
  if (p.z < -70.0) { gl_FragColor = vec4(1.0); return; }
  vec3 r = at(uv0 + vec2(uTexel.x, 0.0)) - p, l = p - at(uv0 - vec2(uTexel.x, 0.0));
  vec3 u = at(uv0 + vec2(0.0, uTexel.y)) - p, d = p - at(uv0 - vec2(0.0, uTexel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  float spin = ign(gl_FragCoord.xy) * 6.2831, sum = 0.0, reach = 0.85 * uScale / -p.z;
  for (int i = 0; i < TAPS; i++) {
    float k = (float(i) + 0.5) / float(TAPS), a = float(i) * 2.399963 + spin;
    vec3 v = at(uv0 + vec2(cos(a) * uTexel.x / uTexel.y, sin(a)) * reach * sqrt(k)) - p;
    float vv = dot(v, v);
    sum += max(0.0, dot(v, n) + p.z * 0.0022 - 0.012) / (vv + 0.06) * step(vv, 1.6);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum * 1.15 / float(TAPS), 0.0, 1.0)), 1.0);
}`;

const AO_BLUR = /* glsl */ `
uniform sampler2D t; uniform vec2 uTexel;
void main() {
  float s = 0.0;
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) s += texture2D(t, uv0 + (vec2(float(i), float(j)) - 1.5) * uTexel).r;
  gl_FragColor = vec4(vec3(s / 16.0), 1.0);
}`;

/** Ray-marched air: haze hugging the planet, vapour over ponds and chimneys,
 *  lit through the shadow map so trees and houses cut shafts into the light. */
const FOG = /* glsl */ `
uniform sampler2D tDepth, tNoise; uniform mat4 uInv, uShadowM; uniform vec3 uEye, uSun, uSunUv, uAirLit, uAirDim, uBeam; uniform float uShafts; uniform float uAspect; uniform sampler2DShadow uShadow; uniform float uTime;
uniform vec4 uPond[3]; uniform vec4 uPlume[2];
float puff(vec3 p) {
  return textureLod(tNoise, p.xz * 0.018 + p.y * 0.011 + uTime * 0.004, 0.0).b * 0.6 + textureLod(tNoise, p.yx * 0.047 - p.z * 0.03 - uTime * 0.009, 0.0).b * 0.4;
}
float density(vec3 p) {
  float h = length(p) - R;
  vec3 up = p / (h + R);
  float n = puff(p);
  float d = 0.020 * exp(-max(h, 0.0) * 0.42) * smoothstep(0.28, 0.72, n);
  for (int i = 0; i < 3; i++) {
    float a = acos(min(1.0, dot(up, uPond[i].xyz))) * R / uPond[i].w;
    d += 0.20 * exp(-a * a * 1.5) * exp(-abs(h) * 1.5) * smoothstep(0.42, 0.72, n);
  }
  for (int i = 0; i < 2; i++) {
    vec3 q = p - uPlume[i].xyz; vec3 axis = normalize(uPlume[i].xyz);
    float y = dot(q, axis);
    float w = 0.16 + y * 0.2;
    float s = length(q - axis * y - vec3(sin(uTime * 0.7 + y), cos(uTime * 0.5 + y), sin(uTime * 0.6)) * y * 0.1) / w;
    d += uPlume[i].w * step(0.0, y) * 1.5 * exp(-s * s) * exp(-y * 0.55) * smoothstep(0.30, 0.65, textureLod(tNoise, vec2(s * 0.1, y * 0.09 - uTime * 0.07), 0.0).b);
  }
  return d;
}
/* Beams fanning out from the sun wherever trees and hills leave it uncovered. */
vec3 shafts() {
  if (uSunUv.z * uShafts <= 0.0) return vec3(0.0);
  vec2 v = uSunUv.xy - uv0;
  float j = ign(gl_FragCoord.xy), open = 0.0;
  for (int i = 0; i < 14; i++) {
    vec2 q = uv0 + v * (float(i) + j) / 14.0;
    open += step(0.99999, textureLod(tDepth, clamp(q, 0.0, 1.0), 0.0).r);
  }
  v.x *= uAspect;
  float a = atan(v.y, v.x), r = length(v);
  float beam = 0.62 + 0.38 * sin(a * 11.0 + sin(a * 5.0) * 2.0 + uTime * 0.05) * smoothstep(0.03, 0.25, r);
  return uBeam * (open / 14.0) * beam * exp(-r * 2.1) * 0.28 * uSunUv.z * uShafts;
}
void main() {
  vec3 glare = shafts();
  vec4 w = uInv * vec4(vec3(uv0, texture2D(tDepth, uv0).r) * 2.0 - 1.0, 1.0);
  vec3 ray = w.xyz / w.w - uEye;
  float far = length(ray); ray /= far;
  // Only the shell of air around the planet needs marching.
  float b = dot(uEye, ray), c = dot(uEye, uEye) - (R + 9.0) * (R + 9.0), disc = b * b - c;
  if (disc <= 0.0) { gl_FragColor = vec4(glare, 1.0); return; }
  float s = sqrt(disc), t0 = max(0.0, -b - s), t1 = min(min(far, -b + s), t0 + 55.0);
  if (t1 <= t0) { gl_FragColor = vec4(glare, 1.0); return; }
  float through = 1.0; vec3 light = vec3(0.0);
  float phase = 0.55 + 0.9 * pow(max(dot(ray, uSun), 0.0), 3.0);
  float jitter = ign(gl_FragCoord.xy + fract(uTime) * 61.0), prev = t0;
  for (int i = 0; i < STEPS; i++) {
    // Finer steps close to the eye.
    float k = (float(i) + 1.0) / float(STEPS);
    float next = t0 + (t1 - t0) * k * sqrt(k), dt = next - prev;
    vec3 p = uEye + ray * (prev + dt * jitter);
    prev = next;
    float a = density(p) * dt;
    if (a < 1e-5) continue;
    vec4 sc = uShadowM * vec4(p, 1.0);
    vec3 sp = sc.xyz / sc.w;
    float lit = all(greaterThan(sp, vec3(0.0))) && all(lessThan(sp, vec3(1.0))) ? textureLod(uShadow, vec3(sp.xy, sp.z - 0.002), 0.0) : 1.0;
    vec3 glow = uAirLit * lit * phase * 1.15 + uAirDim;
    float cut = exp(-a);
    light += through * glow * (1.0 - cut);
    through *= cut;
  }
  gl_FragColor = vec4(light + glare, through);
}`;

const DOWN = /* glsl */ `
uniform sampler2D t; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o) { vec3 c = min(texture2D(t, uv0 + o * uTexel).rgb, vec3(12.0)); if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.95, 1.9, l); c /= 1.0 + l * 0.12; } return c; }
void main() { gl_FragColor = vec4((s(vec2(-1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0))) * 0.25, 1.0); }`;

const UP = /* glsl */ `
uniform sampler2D t, tBase; uniform vec2 uTexel;
void main() {
  vec3 c = texture2D(t, uv0).rgb * 4.0;
  for (int i = -1; i <= 1; i += 2) for (int j = -1; j <= 1; j += 2) c += texture2D(t, uv0 + vec2(float(i), float(j)) * uTexel).rgb;
  for (int i = -1; i <= 1; i += 2) c += (texture2D(t, uv0 + vec2(float(i), 0.0) * uTexel).rgb + texture2D(t, uv0 + vec2(0.0, float(i)) * uTexel).rgb) * 2.0;
  gl_FragColor = vec4(texture2D(tBase, uv0).rgb * 0.55 + c / 16.0 * 0.75, 1.0);
}`;

const STREAK = /* glsl */ `
uniform sampler2D t; uniform float uStep;
void main() {
  vec3 c = vec3(0.0); float sum = 0.0;
  for (int i = -5; i <= 5; i++) { float k = exp(-float(i * i) * 0.09); c += texture2D(t, uv0 + vec2(float(i) * uStep, 0.0)).rgb * k; sum += k; }
  gl_FragColor = vec4(c / sum, 1.0);
}`;

const FINAL = /* glsl */ `
uniform sampler2D t, tDepth, tAo, tFog, tBloom, tStreak; uniform mat4 uInv, uPrev; uniform float uBlur, uTime; uniform vec3 uPlayer; uniform vec2 uFogTexel, uTexel;
float luma(vec3 c) { return dot(c / (1.0 + c), vec3(0.299, 0.587, 0.114)); }

/* ACES filmic curve, Hill's fit of the RRT and ODT. */
vec3 aces(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
void main() {
  vec2 off = uv0 - 0.5;
  vec3 col = texture2D(t, uv0).rgb;

  #if FXAA == 1
    float m = luma(col);
    float a = luma(texture2D(t, uv0 + uTexel * vec2(-1.0, -1.0)).rgb), b = luma(texture2D(t, uv0 + uTexel * vec2(1.0, -1.0)).rgb);
    float c = luma(texture2D(t, uv0 + uTexel * vec2(-1.0, 1.0)).rgb), d = luma(texture2D(t, uv0 + uTexel).rgb);
    float lo = min(m, min(min(a, b), min(c, d))), hi = max(m, max(max(a, b), max(c, d)));
    if (hi - lo > max(0.02, hi * 0.09)) {
      vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + max((a + b + c + d) * 0.03, 0.008)), -6.0, 6.0) * uTexel;
      vec3 one = 0.5 * (texture2D(t, uv0 - dir / 6.0).rgb + texture2D(t, uv0 + dir / 6.0).rgb);
      vec3 two = one * 0.5 + 0.25 * (texture2D(t, uv0 - dir * 0.5).rgb + texture2D(t, uv0 + dir * 0.5).rgb);
      float l = luma(two);
      col = l < lo || l > hi ? one : two;
    }
  #endif

  #if BLUR == 1
    if (uBlur > 0.0) {
      vec4 w = uInv * vec4(vec3(uv0, texture2D(tDepth, uv0).r) * 2.0 - 1.0, 1.0);
      w /= w.w;
      vec4 q = uPrev * w;
      vec2 v = (uv0 - (q.xy / q.w * 0.5 + 0.5)) * uBlur;
      // The courier moves with the camera, so keep them crisp.
      v *= smoothstep(1.2, 2.6, distance(w.xyz, uPlayer));
      v *= min(1.0, 0.035 / max(length(v), 1e-5));
      if (dot(v, v) > 1e-7) {
        float j = ign(gl_FragCoord.xy) - 0.5;
        vec3 sum = col;
        for (int i = 0; i < 6; i++) sum += texture2D(t, uv0 + v * ((float(i) + 0.5 + j) / 6.0 - 0.5)).rgb;
        col = sum / 7.0;
      }
    }
  #endif

  // Anamorphic glass: colour fringes towards the sides only.
  float fringe = off.x * abs(off.x) * 0.0065;
  col.r = mix(col.r, texture2D(t, uv0 + vec2(fringe, 0.0)).r, 0.7);
  col.b = mix(col.b, texture2D(t, uv0 - vec2(fringe, 0.0)).b, 0.7);

  #if AO == 1
    float ao = texture2D(tAo, uv0).r;
    // Shade fills with violet dusk rather than black.
    col *= mix(vec3(0.16, 0.13, 0.22), vec3(1.0), ao);
  #endif

  vec4 fog = vec4(0.0);
  // A ring of taps wide enough to average out the march's jitter.
  for (int i = 0; i < 9; i++) fog += texture2D(tFog, uv0 + (vec2(float(i % 3), float(i / 3)) - 1.0) * 1.25 * uFogTexel);
  fog /= 9.0;
  col = col * fog.a + fog.rgb;

  col += texture2D(tBloom, uv0).rgb * 0.34;
  col += texture2D(tStreak, uv0).rgb * vec3(1.0, 0.66, 0.44) * 0.22;

  // Grade: exposure, cool shadows, warm highlights, a little extra colour.
  col = aces(col * 1.22);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.1);
  col *= mix(vec3(0.90, 0.99, 1.10), vec3(1.05, 1.0, 0.94), smoothstep(0.02, 0.6, l));
  col = col * 0.985 + vec3(0.006, 0.008, 0.014);
  col = max(col, 0.0);
  float ring = dot(off * vec2(1.0, 1.25), off * vec2(1.0, 1.25));
  col *= mix(vec3(1.0), vec3(0.56, 0.60, 0.70), smoothstep(0.14, 0.66, ring));
  col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
  col += (ign(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;
