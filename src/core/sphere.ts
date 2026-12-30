/**
 * Planet-frame maths. The planet is centred on the origin. Nothing here (or in
 * anything built on it) refers to a fixed world "up".
 */
import { Matrix4, Quaternion, Vector3 } from 'three';

const _q = new Quaternion();
const _v = new Vector3();
const _x = new Vector3();

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent smoothing factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** Remove the component of v along unit `up`, in place. */
export function projectTangent(v: Vector3, up: Vector3): Vector3 {
  return v.addScaledVector(up, -v.dot(up));
}

/** Any stable unit tangent at `up`. */
export function anyTangent(up: Vector3, out = new Vector3()): Vector3 {
  out.set(Math.abs(up.x) < 0.8 ? 1 : 0, Math.abs(up.x) < 0.8 ? 0 : 1, 0);
  return projectTangent(out, up).normalize();
}

/** Carry a tangent vector from one local up to another by the shortest rotation. */
export function transport(v: Vector3, fromUp: Vector3, toUp: Vector3): Vector3 {
  const len = v.length();
  if (len < 1e-9) return v;
  _q.setFromUnitVectors(fromUp, toUp);
  v.applyQuaternion(_q);
  projectTangent(v, toUp);
  return v.setLength(len);
}

/** Great-circle distance between two unit directions on a sphere of radius r. */
export function surfaceDistance(a: Vector3, b: Vector3, r: number): number {
  return r * Math.acos(clamp(a.dot(b), -1, 1));
}

/**
 * Unit tangent at `from` pointing along the great circle to `to`.
 * Undefined at (anti)podal points, in which case `fallback` is kept.
 */
export function tangentTowards(from: Vector3, to: Vector3, fallback: Vector3, out = new Vector3()): Vector3 {
  _v.copy(to);
  projectTangent(_v, from);
  // Near the target itself the direction is still well defined; opposite it, not.
  if (_v.length() < (from.dot(to) > 0 ? 1e-5 : 0.06)) {
    _v.copy(fallback);
    projectTangent(_v, from);
    if (_v.length() < 1e-4) anyTangent(from, _v);
  }
  return out.copy(_v).normalize();
}

/** Move a unit direction along a unit tangent by an arc length on radius r. */
export function moveAlong(dir: Vector3, tangent: Vector3, arc: number, r: number, out = new Vector3()): Vector3 {
  const a = arc / r;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return out.set(dir.x * c + tangent.x * s, dir.y * c + tangent.y * s, dir.z * c + tangent.z * s).normalize();
}

/** Rotate a tangent around unit `up`. */
export function rotateAround(v: Vector3, up: Vector3, angle: number): Vector3 {
  return v.applyAxisAngle(up, angle);
}

/** Signed angle from tangent a to tangent b, around up. */
export function signedAngle(a: Vector3, b: Vector3, up: Vector3): number {
  return Math.atan2(_x.crossVectors(a, b).dot(up), a.dot(b));
}

/** Basis with +Y = up and +Z = forward. */
export function frameMatrix(up: Vector3, forward: Vector3, position: Vector3, out = new Matrix4()): Matrix4 {
  const right = _x.crossVectors(up, forward).normalize();
  return out.makeBasis(right, up, forward).setPosition(position);
}
