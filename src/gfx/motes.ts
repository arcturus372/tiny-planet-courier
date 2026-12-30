import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2 } from 'three';
import { createRng } from '../core/rng';
import { shared } from './atmosphere';

const BOX = 22;

/** Pollen, fireflies and four-pointed glints drifting around the courier. */
export function buildMotes(count: number, glow: number): Points {
  const rng = createRng(8);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) seed.set([rng() * BOX, rng() * BOX, rng() * BOX, rng()], i * 4);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aSeed', new BufferAttribute(seed, 4));
  const uniforms = { uTime: shared.uTime, uFocus: shared.uFocus, uSize: { value: 1 }, uAmount: { value: 1 } };
  const m = new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `attribute vec4 aSeed; uniform float uTime, uSize; uniform vec3 uFocus; varying float vK; varying float vStar;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.31 + aSeed.w * 40.0), sin(uTime * 0.23 + aSeed.w * 70.0), cos(uTime * 0.27 + aSeed.w * 55.0)) * 0.9 + uTime * 0.12 * (aSeed.wxy / ${BOX}.0 - 0.3);
        vec3 p = uFocus + mod(aSeed.xyz + drift - uFocus, ${BOX}.0) - ${BOX / 2}.0;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vStar = step(0.55, aSeed.w);
        float pulse = pow(0.5 + 0.5 * sin(uTime * (0.8 + aSeed.w * 1.7) + aSeed.w * 90.0), mix(1.5, 5.0, vStar));
        vK = pulse * smoothstep(1.5, 4.0, -mv.z) * (1.0 - smoothstep(8.0, 11.0, distance(p, uFocus)));
        gl_PointSize = uSize * mix(0.13, 0.36, vStar) * (0.6 + 0.8 * fract(aSeed.w * 13.0)) / -mv.z;
      }`,
    fragmentShader: `uniform float uAmount; varying float vK; varying float vStar;
      void main() {
        vec2 q = abs(gl_PointCoord * 2.0 - 1.0);
        float dotty = pow(max(0.0, 1.0 - length(q)), 1.6);
        float star = max(0.0, 1.0 - (q.x * q.y * 26.0 + max(q.x, q.y))) + 0.8 * max(0.0, 1.0 - length(q) * 5.0);
        vec3 c = mix(vec3(1.0, 0.72, 0.32), vec3(1.0, 0.93, 0.84), vStar);
        gl_FragColor = linearToOutputTexel(vec4(c * ${glow.toFixed(1)}, mix(dotty, star, vStar) * vK * uAmount));
      }`,
  });
  const p = new Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = 6;
  p.onBeforeRender = (r) => { uniforms.uSize.value = r.getDrawingBufferSize(_size).y; };
  p.userData.amount = uniforms.uAmount;
  return p;
}
const _size = new Vector2();
