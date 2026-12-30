import {
  HalfFloatType, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Plane, Scene, ShaderMaterial, Vector2, Vector3, Vector4,
  WebGLRenderTarget, type Texture, type WebGLRenderer,
} from 'three';
import { CONFIG } from '../config';
import { createRng } from '../core/rng';
import { anyTangent } from '../core/sphere';
import type { Layout } from '../world/layout';
import { capGeometry } from '../world/planet';
import { ATMOSPHERE, shared } from './atmosphere';
import type { Quality } from './quality';

const R = CONFIG.planet.radius;
const LEVEL = R + CONFIG.planet.waterLevel;

/**
 * Waves drawn from a directional wind-sea spectrum (Phillips shape), scaled to
 * a pond. Longer waves are taller and faster, as deep-water dispersion demands.
 */
export function waveSpectrum(n: number, seed = 5): { k: Vector4[]; phase: number[] } {
  const rng = createRng(seed);
  const wind = 0.6;
  const g = 9.8;
  const L = 1.1;
  const k: Vector4[] = [];
  const phase: number[] = [];
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const length = 3.4 * (0.32 / 3.4) ** (i / Math.max(1, n - 1)) * (0.9 + rng() * 0.2);
    const kk = (Math.PI * 2) / length;
    const a = wind + (rng() + rng() - 1) * 1.5;
    const p = (Math.exp(-1 / (kk * L) ** 2) / kk ** 4) * Math.cos((a - wind) * 0.6) ** 2;
    const amp = Math.sqrt(p) * kk ** 0.75;
    energy += amp * amp;
    k.push(new Vector4(Math.cos(a) * kk, Math.sin(a) * kk, amp, Math.sqrt(g * kk) * 0.42));
    phase.push(rng() * Math.PI * 2);
  }
  const scale = 0.034 / Math.sqrt(energy);
  k.forEach((v) => { v.z *= scale; });
  return { k, phase };
}

/** Ponds: spectrum waves, refraction, screen-space and planar reflections. */
export class Water {
  readonly scene = new Scene();
  private readonly ponds: { mesh: Mesh; dir: Vector3 }[] = [];
  private readonly mirror: WebGLRenderTarget | null;
  private readonly mirrorCam = new PerspectiveCamera();
  readonly uniforms = {
    ...shared,
    uScene: { value: null as Texture | null },
    uDepth: { value: null as Texture | null },
    uRes: { value: new Vector2(1, 1) },
    uProj: { value: new Matrix4() },
    uProjInv: { value: new Matrix4() },
    uView: { value: new Matrix4() },
  };

  constructor(layout: Layout, q: Quality) {
    this.mirror = q.planar ? new WebGLRenderTarget(768, 768, { type: HalfFloatType }) : null;
    const waves = waveSpectrum(q.waves);
    for (const p of layout.terrain.ponds) {
      const n = p.dir;
      const t = anyTangent(n);
      const b = new Vector3().crossVectors(n, t);
      const m = new ShaderMaterial({
        uniforms: {
          ...this.uniforms,
          uWave: { value: waves.k }, uPhase: { value: waves.phase },
          uN: { value: n }, uT: { value: t }, uB: { value: b },
          uMirror: { value: this.mirror?.texture ?? null }, uMirrorM: { value: new Matrix4() }, uMirrorOn: { value: 0 },
        },
        defines: { WAVES: q.waves, SSR: q.ssrSteps, POST: q.post ? 1 : 0, PLANAR: q.planar ? 1 : 0 },
        vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: !q.post, depthWrite: false, depthTest: !q.post,
      });
      const mesh = new Mesh(capGeometry(n, p.r + 1.5, LEVEL, q.smooth ? 22 : 10, q.smooth ? 64 : 36), m);
      this.scene.add(mesh);
      this.ponds.push({ mesh, dir: n });
    }
  }

  /** Any pond the camera could see? */
  visible(eye: Vector3): boolean {
    const horizon = Math.acos(Math.min(1, R / eye.length()));
    let any = false;
    for (const p of this.ponds) any = (p.mesh.visible = p.dir.angleTo(eye) < horizon + 0.24) || any;
    return any;
  }

  /** Planar reflection: re-draw the scene mirrored in the nearest pond's plane. */
  reflect(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void {
    if (!this.mirror) return;
    let near = this.ponds[0];
    for (const p of this.ponds) if (p.dir.angleTo(camera.position) < near.dir.angleTo(camera.position)) near = p;
    for (const p of this.ponds) (p.mesh.material as ShaderMaterial).uniforms.uMirrorOn.value = 0;
    const centre = near.dir.clone().multiplyScalar(LEVEL);
    if (!near.mesh.visible || centre.distanceTo(camera.position) > 34 || camera.position.clone().sub(centre).dot(near.dir) < 0.3) return;

    const c = this.mirrorCam;
    const flip = (v: Vector3) => v.addScaledVector(near.dir, -2 * v.clone().sub(centre).dot(near.dir));
    const ahead = camera.getWorldDirection(new Vector3()).add(camera.position);
    c.position.copy(flip(camera.position.clone()));
    c.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(near.dir);
    c.lookAt(flip(ahead));
    c.near = camera.near;
    c.far = camera.far;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    const m = (near.mesh.material as ShaderMaterial).uniforms;
    (m.uMirrorM.value as Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    m.uMirrorOn.value = 1;

    // Slant the near plane onto the water so nothing below it is mirrored.
    const plane = new Plane().setFromNormalAndCoplanarPoint(near.dir, centre).applyMatrix4(c.matrixWorldInverse);
    const clip = new Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant - 0.02);
    const e = c.projectionMatrix.elements;
    const s = new Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(s));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const fade = shared.uFade.value;
    const autoShadow = renderer.shadowMap.autoUpdate;
    shared.uFade.value = 0;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.mirror);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = autoShadow;
    shared.uFade.value = fade;
  }

  dispose(): void {
    this.mirror?.dispose();
    for (const p of this.ponds) { p.mesh.geometry.dispose(); (p.mesh.material as MeshBasicMaterial).dispose(); }
  }
}

const VERTEX = /* glsl */ `
uniform vec4 uWave[WAVES]; uniform float uPhase[WAVES]; uniform float uTime; uniform vec3 uT, uB;
varying vec3 vP; varying vec4 vClip;
void main() {
  vec2 p = vec2(dot(position, uT), dot(position, uB));
  float h = 0.0;
  for (int i = 0; i < WAVES; i++) h += uWave[i].z * sin(dot(uWave[i].xy, p) - uWave[i].w * uTime + uPhase[i]);
  vec4 w = modelMatrix * vec4(position + normalize(position) * h, 1.0);
  vP = w.xyz;
  vClip = projectionMatrix * viewMatrix * w;
  gl_Position = vClip;
}`;

const FRAGMENT = /* glsl */ `
uniform vec4 uWave[WAVES]; uniform float uPhase[WAVES]; uniform float uTime;
uniform vec3 uT, uB, uPlayer; uniform sampler2D uScene, uDepth, uMirror; uniform vec2 uRes;
uniform mat4 uProj, uProjInv, uView, uMirrorM; uniform float uMirrorOn;
varying vec3 vP; varying vec4 vClip;
uniform vec3 uLampV, uBeam; uniform samplerCube uHeavens; uniform float uStars; uniform vec3 uAirLit, uAirDim;
${ATMOSPHERE}
vec3 viewAt(vec2 uv) {
  vec4 v = uProjInv * vec4(vec3(uv, textureLod(uDepth, uv, 0.0).r) * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
void main() {
  vec3 up = normalize(vP);
  vec2 p = vec2(dot(vP, uT), dot(vP, uB));
  vec2 slope = vec2(0.0);
  for (int i = 0; i < WAVES; i++) slope += uWave[i].xy * uWave[i].z * cos(dot(uWave[i].xy, p) - uWave[i].w * uTime + uPhase[i]);
  // Rings spreading from the wading courier.
  vec2 q = p - vec2(dot(uPlayer, uT), dot(uPlayer, uB));
  float r = length(q);
  slope += (q / max(r, 0.05)) * sin(r * 9.0 - uTime * 11.0) * 0.16 * exp(-r * 0.9) * step(length(vP - uPlayer), 5.0);
  vec3 n = normalize(up - uT * slope.x - uB * slope.y);
  vec3 v = normalize(cameraPosition - vP);
  float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 refl = reflect(-v, n);
  // Look the reflection up a touch higher, where the evening is brightest.
  vec3 mirrored = skyColor(normalize(refl + up * 0.06)) + textureCube(uHeavens, refl).rgb * uStars;
  vec3 deep = vec3(0.035, 0.105, 0.135);
  vec3 body;
  float shore = 0.0;

  #if POST == 1
    vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
    vec3 here = (uView * vec4(vP, 1.0)).xyz;
    if (viewAt(uv).z > here.z + 0.01) discard;
    vec2 bent = uv + (uView * vec4(n - up, 0.0)).xy * 0.07;
    if (viewAt(bent).z > here.z) bent = uv;
    float through = here.z - viewAt(bent).z;
    vec3 fade = exp(-through * vec3(1.3, 0.62, 0.5));
    body = texture2D(uScene, bent).rgb * fade + deep * (1.0 - fade);
    shore = 1.0 - smoothstep(0.0, 0.32, here.z - viewAt(uv).z);

    #if PLANAR == 1
      if (uMirrorOn > 0.5) {
        vec4 m = uMirrorM * vec4(vP + (n - up) * 0.9, 1.0);
        vec2 muv = m.xy / m.w;
        vec2 edge = smoothstep(0.0, 0.04, muv) * smoothstep(0.0, 0.04, 1.0 - muv);
        mirrored = mix(mirrored, texture2D(uMirror, clamp(muv, 0.0, 1.0)).rgb, edge.x * edge.y);
      }
    #endif
    #if SSR > 0
      // March the reflected ray through the depth buffer.
      vec3 rd = normalize((uView * vec4(refl, 0.0)).xyz);
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float t = 0.15;
      float dt = 0.28;
      for (int i = 0; i < SSR; i++) {
        vec3 s = here + rd * (t + dt * jitter);
        vec4 c = uProj * vec4(s, 1.0);
        vec2 suv = c.xy / c.w * 0.5 + 0.5;
        if (c.w <= 0.0 || suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
        float gap = viewAt(suv).z - s.z;
        if (gap > 0.0 && gap < 0.35 + dt * 1.6) {
          vec2 e = smoothstep(0.0, 0.09, suv) * smoothstep(0.0, 0.09, 1.0 - suv);
          mirrored = mix(mirrored, min(textureLod(uScene, suv, 0.0).rgb, vec3(4.0)), e.x * e.y);
          break;
        }
        t += dt;
        dt *= 1.17;
      }
    #endif
  #else
    body = mix(vec3(0.10, 0.22, 0.24), deep, 0.35);
  #endif

  vec3 col = mix(body, mirrored, fresnel);
  col += uBeam * pow(max(dot(n, normalize(v + normalize(uLampV + up * 0.12))), 0.0), 260.0) * 5.0;
  float foam = shore * (0.55 + 0.45 * sin(shore * 14.0 - uTime * 2.4 + dot(p, vec2(1.7, 2.3))));
  col = mix(col, uAirLit * 0.55 + uAirDim * 0.45, clamp(foam, 0.0, 1.0) * 0.5);
  col = mix(col, skyColor(-v), mistAmount(distance(vP, cameraPosition)) * 0.8);
  gl_FragColor = vec4(col, POST == 1 ? 1.0 : 0.9);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
