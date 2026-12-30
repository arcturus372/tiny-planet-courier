import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Camera, Group, HalfFloatType, LinearFilter, Mesh, NoBlending, Points, Scene, ShaderMaterial,
  SphereGeometry, Vector2, Vector3, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import { createRng } from '../core/rng';
import { ATMOSPHERE, shared } from '../gfx/atmosphere';
import type { Quality } from '../gfx/quality';

export interface Sky { group: Group; dome: Mesh; update(eye: Vector3): void }

/** Angular radius (as a chord) of the sun and the moon: this planet orbits close by. */
const SUN_R = 0.105;
const MOON_R = 0.075;

let heavens: WebGLCubeRenderTarget | null = null;

/**
 * Open space around the planet: a big sun by day; the moon, stars, nebulae and
 * spiral galaxies by night. Galaxies and clouds never change, so they are painted
 * once into a cube map. They are fixed in space and wheel past as you run.
 */
export function buildSky(q: Quality, renderer: WebGLRenderer): Sky {
  const size = q.ao ? 1536 : q.post ? 1024 : 768;
  if (heavens?.width !== size) {
    heavens?.dispose();
    heavens = paint(renderer, size);
    shared.uHeavens.value = heavens.texture;
  }
  const group = new Group();
  const dome = new Mesh(new SphereGeometry(420, 32, 20), new ShaderMaterial({
    uniforms: shared, side: BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: DOME,
  }));
  // After everything solid, so hidden sky costs nothing.
  dome.renderOrder = 5;
  dome.frustumCulled = false;
  const stars = buildStars(q.post ? 2600 : 1400, q.post ? 2.4 : 1.1);
  group.add(dome, stars);
  return {
    group, dome,
    update: (eye) => {
      dome.position.copy(eye);
      stars.position.copy(eye);
      stars.visible = shared.uStars.value > 0.02;
    },
  };
}

function buildStars(count: number, glow: number): Points {
  const rng = createRng(12);
  const at = new Float32Array(count * 3), look = new Float32Array(count * 4);
  const d = new Vector3();
  for (let i = 0; i < count; i++) {
    do d.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1); while (d.lengthSq() > 1 || d.lengthSq() < 0.01);
    // Half of them crowd along the band of our own galaxy.
    if (i % 2) d.addScaledVector(BAND, -d.dot(BAND) * 0.78);
    d.normalize().multiplyScalar(400).toArray(at, i * 3);
    const warm = rng();
    look.set([1.1 + 3.6 * rng() ** 5, warm, rng() * 6.283, 0.35 + 0.65 * rng()], i * 4);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(at, 3));
  g.setAttribute('aStar', new BufferAttribute(look, 4));
  const uniforms = { ...shared, uPixel: { value: 1 } };
  const m = new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `attribute vec4 aStar; uniform float uPixel, uTime, uStars; uniform vec3 uMoonV, uSunV; varying vec4 vC;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(position);
        float twinkle = 0.72 + 0.28 * sin(uTime * (1.3 + aStar.y * 2.7) + aStar.z);
        float clear = step(${MOON_R.toFixed(3)}, distance(n, uMoonV)) * step(${SUN_R.toFixed(3)}, distance(n, uSunV));
        vC = vec4(mix(vec3(0.66, 0.79, 1.0), vec3(1.0, 0.80, 0.60), smoothstep(0.55, 1.0, aStar.y)), aStar.w * twinkle * uStars * clear);
        gl_PointSize = max(1.5, aStar.x * uPixel * 1.7);
      }`,
    fragmentShader: `varying vec4 vC;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = length(q);
        float k = exp(-r * r * 7.0) + 0.35 * max(0.0, 1.0 - abs(q.x) * abs(q.y) * 60.0 - r);
        gl_FragColor = linearToOutputTexel(vec4(vC.rgb * ${glow.toFixed(1)}, k * vC.a));
      }`,
  });
  const p = new Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = 5.5;
  p.onBeforeRender = (r) => { uniforms.uPixel.value = r.getDrawingBufferSize(_size).y / 900; };
  return p;
}
const _size = new Vector2();
/** Pole of the milky band. */
const BAND = new Vector3(0.42, 0.55, -0.72).normalize();

const GALAXIES = 15;
function paint(renderer: WebGLRenderer, size: number): WebGLCubeRenderTarget {
  const target = new WebGLCubeRenderTarget(size, { depthBuffer: false, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
  // Spread evenly, so there is always one in sight; every fourth is a giant.
  const rng = createRng(5);
  const where: Vector3[] = [], how: Vector3[] = [];
  for (let i = 0; i < GALAXIES; i++) {
    const y = 1 - (2 * (i + 0.5)) / GALAXIES, a = i * Math.PI * (3 - Math.sqrt(5)) + 0.6, s = Math.sqrt(1 - y * y);
    where.push(new Vector3(Math.cos(a) * s + (rng() - 0.5) * 0.3, y + (rng() - 0.5) * 0.3, Math.sin(a) * s + (rng() - 0.5) * 0.3).normalize());
    how.push(new Vector3(i % 4 === 1 ? 0.36 + rng() * 0.1 : 0.12 + rng() * 0.12, rng() * 6.283, 0.35 + rng() * 0.5));
  }
  const g = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const m = new ShaderMaterial({
    vertexShader: 'varying vec2 p0; void main(){ p0 = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: PAINT, uniforms: { uFace: { value: 0 }, uWhere: { value: where }, uHow: { value: how }, uBand: { value: BAND } },
    depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
  });
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  for (let face = 0; face < 6; face++) {
    m.uniforms.uFace.value = face;
    renderer.setRenderTarget(target, face);
    renderer.render(scene, new Camera());
  }
  renderer.setRenderTarget(null);
  g.dispose();
  m.dispose();
  return target;
}

const DOME = /* glsl */ `
varying vec3 d;
uniform samplerCube uHeavens; uniform sampler2D uDetail; uniform float uTime, uStars, uClouds, uDisc; uniform vec3 uMoonV, uCloud; uniform vec4 uMeteor; uniform vec3 uMeteorV;
${ATMOSPHERE}
void main() {
  vec3 n = normalize(d);
  float e = dot(n, uUp);
  vec3 col = skyColor(n);
  vec4 seen = textureCube(uHeavens, n);
  col += seen.rgb * uStars;

  // Soft banks of cloud, brighter on the side that faces the sun.
  float bank = seen.a;
  if (uClouds > 0.01 && bank > 0.002) {
    float side = bank - textureCube(uHeavens, normalize(n + (uSunV + uUp * 0.5) * 0.035)).a;
    vec3 lit = mix(uCloud, skyColor(-uUp), 0.24 - clamp(side * 1.5, -0.3, 0.24)) * 1.12 + uGlow * pow(max(dot(n, uSunV), 0.0), 9.0) * 0.35;
    col = mix(col, lit, bank * uClouds);
  }

  vec4 direct = vec4(0.0);
  // The sun: a churning disc in a wide, breathing corona.
  float r = distance(n, uSunV) / ${SUN_R.toFixed(3)};
  if (uDisc > 0.0 && r < 9.0) {
    vec3 across = normalize(cross(uUp, uSunV)), high = cross(uSunV, across);
    vec2 q = vec2(dot(n, across), dot(n, high)) / ${SUN_R.toFixed(3)};
    float a = atan(q.y, q.x), out1 = max(r - 1.0, 0.0);
    float ray = 0.55 + 0.45 * sin(a * 9.0 + 0.7 + uTime * 0.05) * sin(a * 5.0 - uTime * 0.07);
    float fade = smoothstep(9.0, 5.0, r) * uDisc;
    col += uGlow * vec3(1.1, 0.8, 0.5) * (exp(-out1 * 2.2) * 0.85 + exp(-out1 * 0.62) * 0.20 * ray) * fade;
    if (r < 1.02) {
      float bulge = sqrt(max(0.0, 1.0 - r * r));
      vec2 s = q / (0.55 + 0.45 * bulge) * 0.16;
      float boil = texture2D(uDetail, s + vec2(uTime * 0.004, 0.0)).b * 0.6 + texture2D(uDetail, s * 2.3 - vec2(0.0, uTime * 0.007)).b * 0.4;
      vec3 face = mix(vec3(2.2, 0.62, 0.07), vec3(2.5, 1.42, 0.34), smoothstep(0.0, 0.8, bulge));
      face *= 0.72 + 0.5 * smoothstep(0.32, 0.68, boil);
      col = mix(col, face, smoothstep(1.0, 0.975, r) * uDisc);
      // Without the HDR pipeline the film curve would bleach it, so those colours are given as seen.
      direct = vec4(mix(vec3(0.95, 0.36, 0.07), vec3(1.0, 0.76, 0.30), smoothstep(0.0, 0.8, bulge)) * (0.86 + 0.26 * smoothstep(0.32, 0.68, boil)), smoothstep(1.0, 0.975, r) * uDisc);
    }
  }

  // The moon, cratered and not quite full.
  float m = distance(n, uMoonV) / ${MOON_R.toFixed(3)};
  if (m < 7.0 && uStars > 0.05) {
    col += vec3(0.42, 0.52, 0.95) * exp(-max(m - 1.0, 0.0) * 1.5) * 0.30 * uStars;
    if (m < 1.02) {
      vec3 across = normalize(cross(uUp, uMoonV)), high = cross(uMoonV, across);
      vec2 q = vec2(dot(n, across), dot(n, high)) / ${MOON_R.toFixed(3)};
      float bulge = sqrt(max(0.0, 1.0 - m * m));
      vec2 s = q * 0.21 + 0.37;
      float seas = texture2D(uDetail, s).b * 0.65 + texture2D(uDetail, s * 2.6).b * 0.35, dent = texture2D(uDetail, s * 1.9 + 0.012).x - texture2D(uDetail, s * 1.9).x;
      float lit = smoothstep(-0.12, 0.5, dot(vec3(q, bulge), normalize(vec3(-0.62, 0.34, 0.72))) + dent * 0.5);
      vec3 face = mix(vec3(0.62, 0.68, 0.86), vec3(1.22, 1.20, 1.12), smoothstep(0.36, 0.60, seas)) * (0.10 + 1.05 * lit);
      col = mix(col, face, smoothstep(1.0, 0.965, m) * min(1.0, uStars * 2.0));
    }
  }

  // Now and then a shooting star.
  if (uMeteor.w > 0.0) {
    vec3 v = n - uMeteor.xyz;
    float along = dot(v, uMeteorV), off = length(v - uMeteorV * along);
    col += vec3(0.85, 0.93, 1.0) * uMeteor.w * uStars * 2.2 * exp(-off * 620.0) * smoothstep(-0.22, 0.0, along) * step(along, 0.0) * step(0.0, dot(n, uMeteor.xyz));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #ifdef TONE_MAPPING
    gl_FragColor.rgb = mix(gl_FragColor.rgb, min(direct.rgb, 1.0), direct.a);
  #endif
  #include <colorspace_fragment>
}`;

const PAINT = /* glsl */ `
varying vec2 p0; uniform int uFace; uniform vec3 uWhere[${GALAXIES}], uHow[${GALAXIES}], uBand;
float h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * n3(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }

vec3 galaxy(vec3 n, vec3 c, vec3 k) {
  if (dot(n, c) < 0.4) return vec3(0.0);
  vec3 u = normalize(cross(c, abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), v = cross(c, u);
  vec2 q = vec2(dot(n, u), dot(n, v)) / k.x;
  float cs = cos(k.y), sn = sin(k.y);
  q = mat2(cs, -sn, sn, cs) * q;
  q.y /= k.z; // seen at a slant
  float r = length(q);
  if (r > 1.6) return vec3(0.0);
  float a = atan(q.y, q.x), knots = fbm(vec3(q * 7.0, k.y * 9.0)), fine = n3(vec3(q * 34.0, k.y));
  float turn = 2.0 * a - log(r + 0.06) * 4.6 + (knots - 0.5) * 1.6;
  float arm = pow(0.5 + 0.5 * cos(turn), 2.2), lane = pow(0.5 + 0.5 * cos(turn + 1.15), 6.0);
  float disc = exp(-r * 2.9) * smoothstep(1.6, 0.7, r);
  float core = exp(-r * r * 60.0) + 0.32 * exp(-r * 9.5);
  vec3 tint = mix(vec3(0.40, 0.58, 1.0), vec3(0.95, 0.48, 0.86), smoothstep(0.35, 0.7, fract(k.y * 1.7) * 0.6 + knots * 0.45));
  vec3 col = tint * disc * arm * (0.45 + 1.5 * knots * knots) * 2.1;
  col += tint * disc * 0.16;
  col += vec3(1.0, 0.44, 0.62) * disc * arm * smoothstep(0.62, 0.8, knots) * 1.3;
  col += vec3(0.85, 0.92, 1.0) * disc * arm * pow(fine, 9.0) * 3.2;
  col *= 1.0 - lane * 0.6 * smoothstep(0.08, 0.3, r);
  return col + mix(vec3(1.0, 0.80, 0.52), vec3(1.0, 0.95, 0.86), core) * core * 1.15;
}
void main() {
  vec3 n = uFace == 0 ? vec3(1.0, -p0.y, -p0.x) : uFace == 1 ? vec3(-1.0, -p0.y, p0.x) : uFace == 2 ? vec3(p0.x, 1.0, p0.y)
    : uFace == 3 ? vec3(p0.x, -1.0, -p0.y) : uFace == 4 ? vec3(p0.x, -p0.y, 1.0) : vec3(-p0.x, -p0.y, -1.0);
  n = normalize(n);

  // Our own galaxy from inside: a dusty river of light, with coloured gas.
  float off = dot(n, uBand) + (fbm(n * 2.6) - 0.5) * 0.34;
  float river = exp(-off * off * 22.0), dust = smoothstep(0.42, 0.66, fbm(n * 5.2 + 3.0)) * exp(-off * off * 120.0);
  float gas = fbm(n * 3.1 + 9.0), gas2 = fbm(n * 2.2 - 5.0);
  vec3 col = mix(vec3(0.12, 0.13, 0.34), vec3(0.40, 0.25, 0.42), smoothstep(0.35, 0.65, gas)) * river * (0.35 + 1.0 * gas) * 0.85;
  col += vec3(0.62, 0.52, 0.52) * pow(river, 4.0) * smoothstep(0.35, 0.75, gas) * 0.42;
  col += vec3(0.36, 0.09, 0.42) * pow(smoothstep(0.50, 0.78, gas2), 1.6) * 0.42 + vec3(0.03, 0.25, 0.36) * pow(smoothstep(0.52, 0.8, fbm(n * 2.4 + 21.0)), 1.6) * 0.42;
  col *= 1.0 - dust * 0.75;

  // Star dust, thickest along the river.
  for (int i = 0; i < 2; i++) {
    vec3 g = n * (i == 0 ? 150.0 : 260.0), cell = floor(g);
    float here = h3(cell + float(i) * 57.0);
    vec3 at = vec3(h3(cell + 3.1), h3(cell + 7.7), h3(cell + 11.3)) * 0.6 + 0.2;
    col += vec3(0.8, 0.88, 1.0) * step(1.0 - 0.035 - 0.12 * river, here) * smoothstep(0.32, 0.0, distance(fract(g), at)) * (0.18 + 0.5 * fract(here * 91.0));
  }
  for (int i = 0; i < ${GALAXIES}; i++) col += galaxy(n, uWhere[i], uHow[i]);

  // Alpha: banks of cloud for the day.
  float where = fbm(n * 2.3 + 30.0), puffs = 0.0, a = 0.5;
  vec3 q = n * 5.2 + 11.0;
  for (int i = 0; i < 6; i++) { puffs += a * (1.0 - abs(2.0 * n3(q) - 1.0)); q = q * 2.07 + 5.3; a *= 0.5; }
  float c = where * 1.15 + puffs * 0.62;
  gl_FragColor = vec4(col, smoothstep(1.01, 1.20, c));
}`;
