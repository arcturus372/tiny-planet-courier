import { CanvasTexture, DoubleSide, MeshLambertMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderChunk, SRGBColorSpace, type Material, type Texture } from 'three';
import { createRng } from '../core/rng';
import { BEND, shared } from './atmosphere';
import { detailTexture } from './noise';
import type { Quality } from './quality';

export { shared };

const DISSOLVE = /* glsl */ `
  if (uFade > 0.0) {
    vec3 ab = uFocus - cameraPosition;
    float t = dot(vWorldP - cameraPosition, ab) / dot(ab, ab);
    if (t < 0.9) {
      float d = length(vWorldP - cameraPosition - ab * clamp(t, 0.0, 1.0));
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      if (smoothstep(0.7, 1.7, d) <= n) discard;
    }
  }`;

/** Lighting code that takes the sun and the sky from the local horizon. */
export const LIT = {
  vertexPars: `varying vec3 vSunL; varying vec3 vUpL;\n${BEND}`,
  vertex: 'vSunL = mat3(viewMatrix) * localSun(vWorldP); vUpL = mat3(viewMatrix) * normalize(vWorldP);',
  fragmentPars: 'varying vec3 vSunL; varying vec3 vUpL; uniform vec3 uBeam, uFocus; uniform float uLantern;',
  begin: () => ShaderChunk.lights_fragment_begin
    .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.direction = normalize(vSunL);')
    .replace(/getHemisphereLightIrradiance\( hemisphereLights\[ i \], (\w+) \)/, 'mix(hemisphereLights[i].groundColor, hemisphereLights[i].skyColor, 0.5 + 0.5 * dot($1, normalize(vUpL)))'),
  /** The courier's lantern: far cheaper than a real point light, and soft enough to pass for one. */
  lantern: (at: string) => `if (uLantern > 0.0) { vec3 lamp = ${at} - uFocus; float d2 = dot(lamp, lamp); outgoingLight += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * uLantern * smoothstep(110.0, 0.0, d2) / (1.0 + d2 * 0.16); }`,
  /** Sunlight passing through a leaf towards the viewer. */
  through: (k: number) => `outgoingLight += diffuseColor.rgb * uBeam * vec3(1.0, 0.92, 0.6) * pow(max(dot(-normalize(vViewPosition), normalize(vSunL)), 0.0), 3.0) * ${k.toFixed(2)};`,
};

/**
 * PBR surface for all vertex-coloured geometry. The per-vertex attribute
 * aSurf = (roughness, bump strength, clear coat, wind) picks the material, and
 * normal/roughness detail is projected from three sides, so no UVs are needed.
 */
export function surfaceMaterial(q: Quality, kind: 'ground' | 'path' | 'prop' | 'leaf', dissolve = false): Material {
  const base = { vertexColors: true };
  const maps = q.detailMaps && kind !== 'leaf';
  const m = !q.detailMaps || kind === 'leaf' ? new MeshLambertMaterial(base)
    : q.clearcoat && kind === 'prop' ? new MeshPhysicalMaterial({ ...base, clearcoat: 1, clearcoatRoughness: 0.12 })
      : new MeshStandardMaterial(base);
  if (kind === 'leaf') { m.map = foliageTexture(); m.alphaTest = 0.42; m.side = DoubleSide; }
  if (kind === 'path') { m.transparent = true; m.depthWrite = false; }
  shared.uDetail.value ??= detailTexture();
  const scale = kind === 'ground' ? '0.21' : kind === 'path' ? '0.33' : '0.42';

  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSurf; uniform float uTime;
        varying vec3 vWorldP; varying vec3 vObjP; varying vec3 vObjN; varying vec4 vSurf;
        ${kind === 'path' ? 'attribute float aEdge; varying float vEdge;' : ''}
        ${LIT.vertexPars}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (aSurf.w > 0.0) transformed += aSurf.w * 0.07 * vec3(sin(uTime * 1.7 + position.y * 0.9 + position.z), sin(uTime * 1.3 + position.z * 1.1 + position.x), sin(uTime * 1.9 + position.x * 0.8 + position.y));
        vWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz; vObjP = position; vObjN = normal; vSurf = aSurf;
        ${kind === 'path' ? 'vEdge = aEdge;' : ''}
        ${LIT.vertex}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorldP; varying vec3 vObjP; varying vec3 vObjN; varying vec4 vSurf;
        ${kind === 'path' ? 'varying float vEdge;' : ''}
        ${LIT.fragmentPars}
        uniform float uFade; uniform sampler2D uDetail; uniform mat3 normalMatrix;
        vec3 gBump; vec2 gDetail;
        void sampleDetail(float k) {
          vec3 w = pow(abs(normalize(vObjN)), vec3(4.0)); w /= w.x + w.y + w.z;
          vec4 a = texture2D(uDetail, vObjP.yz * k), b = texture2D(uDetail, vObjP.zx * k), c = texture2D(uDetail, vObjP.xy * k);
          gBump = vec3(0.0, a.xy - 0.5) * w.x + vec3(b.y - 0.5, 0.0, b.x - 0.5) * w.y + vec3(c.xy - 0.5, 0.0) * w.z;
          gDetail = a.zw * w.x + b.zw * w.y + c.zw * w.z;
        }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${dissolve ? DISSOLVE : ''}`)
      .replace('#include <lights_fragment_begin>', LIT.begin());
    if (kind === 'leaf') {
      s.fragmentShader = s.fragmentShader
        // Leaves are lit as one soft mass, whichever way a card happens to face.
        .replace('#include <normal_fragment_maps>', 'normal = normalize(vNormal);')
        .replace('#include <opaque_fragment>', `${LIT.through(0.75)}\n${LIT.lantern('vWorldP')}\n#include <opaque_fragment>`);
      return;
    }
    // Paths crumble into the grass instead of ending at a ruled line.
    const edge = kind === 'path' ? 'diffuseColor.a = smoothstep(0.22, 0.62, vEdge + (gDetail.x - 0.5) * 1.1);' : '';
    if (!maps) {
      if (kind !== 'prop') s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        sampleDetail(${scale});
        diffuseColor.rgb *= 1.0 + (gDetail.x - 0.5) * 0.9;
        ${edge}`);
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `${LIT.lantern('vWorldP')}\n#include <opaque_fragment>`);
      return;
    }
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        sampleDetail(${scale});
        diffuseColor.rgb *= 1.0 + (gDetail.x - 0.5) * ${kind === 'prop' ? '0.45' : '0.8'} * min(1.0, vSurf.y);
        ${edge}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (gDetail.y - 0.5) * 0.45 * min(1.0, vSurf.y + 0.2), 0.08, 1.0);')
      .replace('#include <normal_fragment_maps>', `
        vec3 nObj = normalize(vObjN);
        vec3 slope = gBump - nObj * dot(gBump, nObj);
        normal = normalize(normalMatrix * (nObj - slope * vSurf.y * 1.5));`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = vSurf.z;
        #endif`)
      // Low sun on polished edges would otherwise burn straight through the mist.
      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(2.2));\n${LIT.lantern('vWorldP')}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `${kind}-${dissolve}-${maps}`;
  return m;
}

let foliage: CanvasTexture | null = null;
/** Drawn once: a spray of broad leaves on the left, conifer needles on the right. */
function foliageTexture(): Texture {
  if (foliage) return foliage;
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S * 2;
  canvas.height = S;
  const g = canvas.getContext('2d')!;
  const rng = createRng(4);
  // Transparent texels keep a leaf-like brightness, so mipmaps grow no halo.
  g.fillStyle = 'rgba(190,190,190,0.004)';
  g.fillRect(0, 0, S * 2, S);
  const leaf = (x: number, y: number, a: number, len: number, wide: number) => {
    const v = Math.round(150 + rng() * 105);
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = `rgb(${v},${v},${Math.round(v * 0.94)})`;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.45, -wide, len, 0);
    g.quadraticCurveTo(len * 0.45, wide, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(90,90,90,0.35)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.9, 0); g.stroke();
    g.restore();
  };
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 74;
    leaf(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, a + (rng() - 0.5) * 1.5, 34 + rng() * 18, 13 + rng() * 6);
  }
  for (let i = 0; i < 90; i++) {
    const t = i / 90;
    const side = i % 2 ? 1 : -1;
    leaf(S + 14 + t * 200, S / 2 + (rng() - 0.5) * 12, side * (0.75 + rng() * 0.35), (1 - t * 0.62) * 104, 7);
  }
  foliage = new CanvasTexture(canvas);
  foliage.colorSpace = SRGBColorSpace;
  foliage.anisotropy = 4;
  return foliage;
}
