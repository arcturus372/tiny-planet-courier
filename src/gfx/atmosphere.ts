/**
 * One model of the evening air. The sky, the distance mist, the water's
 * reflections and the image-based light all sample the same colours, so things
 * dissolve into the background instead of being tinted towards a flat grey.
 */
import { Color, Material, ShaderChunk, Vector2, Vector3, Vector4, type CubeTexture, type IUniform, type Texture } from 'three';

export const shared = {
  uFocus: { value: new Vector3() } as IUniform<Vector3>,
  /** 1 = dissolve scenery between the camera and the courier. */
  uFade: { value: 0 } as IUniform<number>,
  uTime: { value: 0 } as IUniform<number>,
  uDetail: { value: null } as IUniform<Texture | null>,
  uPlayer: { value: new Vector3(0, 999, 0) } as IUniform<Vector3>,
  /** The viewer's up: the horizon belongs to whoever is looking. */
  uUp: { value: new Vector3(0, 1, 0) } as IUniform<Vector3>,
  /** Where the sun is drawn, and where its light comes from (a little higher). */
  uSunV: { value: new Vector3(0, 0, 1) } as IUniform<Vector3>,
  uSunL: { value: new Vector3(0, 0.4, 0.9).normalize() } as IUniform<Vector3>,
  /** 1 = the sun stands equally high wherever you are, as on a big world. */
  uBend: { value: 1 } as IUniform<number>,
  /** Distance where the mist starts, and how quickly it thickens. */
  uMist: { value: new Vector2(9, 15) } as IUniform<Vector2>,
  /** Colours of the air at this hour, from straight down to straight up (see daylight.ts). */
  uSky: { value: Array.from({ length: 10 }, () => new Color()) } as IUniform<Color[]>,
  uGlow: { value: new Color() } as IUniform<Color>,
  /** Direct light, colour times strength, 1 = full sun; and whether it is the sun's or the moon's. */
  uBeam: { value: new Color(1, 0.8, 0.6) } as IUniform<Color>,
  uLampV: { value: new Vector3(0, 0, 1) } as IUniform<Vector3>,
  uMoonV: { value: new Vector3(0, -1, 0) } as IUniform<Vector3>,
  uAirLit: { value: new Color() } as IUniform<Color>,
  uAirDim: { value: new Color() } as IUniform<Color>,
  uCloud: { value: new Color() } as IUniform<Color>,
  uStars: { value: 0 } as IUniform<number>,
  uClouds: { value: 0 } as IUniform<number>,
  /** Strength of the lantern the courier carries at night. */
  uLantern: { value: 0 } as IUniform<number>,
  uShafts: { value: 1 } as IUniform<number>,
  /** 0 hides the sun's disc (it must not light the environment map twice). */
  uDisc: { value: 1 } as IUniform<number>,
  uHeavens: { value: null } as IUniform<CubeTexture | null>,
  uMeteor: { value: new Vector4() } as IUniform<Vector4>,
  uMeteorV: { value: new Vector3(1, 0, 0) } as IUniform<Vector3>,
};

export const ATMOSPHERE = /* glsl */ `
#ifndef ATMOSPHERE
#define ATMOSPHERE
uniform vec3 uUp, uSunV, uSky[10], uGlow; uniform vec2 uMist;
vec3 skyColor(vec3 d) {
  float e = dot(d, uUp), s = max(dot(d, uSunV), 0.0);
  vec3 h = normalize(uSunV - uUp * dot(uSunV, uUp));
  float f = 0.5 + 0.5 * dot(normalize(d - uUp * e + h * 1e-4), h);
  f = f * f;
  vec3 a = mix(uSky[0], mix(uSky[1], uSky[2], f), smoothstep(-0.62, -0.26, e));
  a = mix(a, mix(uSky[3], uSky[4], f), smoothstep(-0.27, -0.04, e));
  a = mix(a, mix(uSky[5], uSky[6], f), smoothstep(-0.06, 0.10, e));
  a = mix(a, mix(uSky[7], uSky[8], f), smoothstep(0.12, 0.55, e));
  a = mix(a, uSky[9], smoothstep(0.5, 1.0, e));
  return a + uGlow * (pow(s, 7.0) * 0.13 + pow(s, 48.0) * 0.30);
}
float mistAmount(float dist) {
  return min(0.93, 1.0 - exp(-pow(max(dist - uMist.x, 0.0) / uMist.y, 1.6)));
}
#endif`;

/** Turns the sun with the ground, so the far side of a hill is not at midnight. */
export const BEND = ATMOSPHERE + /* glsl */ `
uniform vec3 uSunL; uniform float uBend;
vec3 localSun(vec3 p) {
  vec3 b = normalize(p), v = cross(uUp, b);
  float k = dot(uUp, b);
  return normalize(mix(uSunL, uSunL * k + cross(v, uSunL) + v * dot(v, uSunL) / (1.0 + max(k, -0.95)), uBend));
}`;

/** Replace three's fog with the shared air for every material that takes fog. */
export function installAtmosphere(): void {
  // Worked out per vertex: air is smooth, and this is the cheapest place for it.
  ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying vec4 vAir;\n${ATMOSPHERE}\n#endif`;
  ShaderChunk.fog_vertex = `#ifdef USE_FOG
    vec3 airRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;
    float airLength = length(airRay);
    vAir = vec4(skyColor(airRay / max(airLength, 1e-3)), mistAmount(airLength));
  #endif`;
  ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n varying vec4 vAir;\n#endif';
  ShaderChunk.fog_fragment = /* glsl */ `
  #ifdef USE_FOG
    vec3 air = vAir.rgb;
    #ifdef TONE_MAPPING
      air = toneMapping(air);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(air, 1.0)).rgb, vAir.a);
  #endif`;
  Material.prototype.onBeforeCompile = function (this: Material & { fog?: boolean }, s) {
    if (this.fog) Object.assign(s.uniforms, shared);
  };
}
