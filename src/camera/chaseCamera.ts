import { PerspectiveCamera, Vector3 } from 'three';
import { CONFIG } from '../config';
import { clamp, damp, projectTangent, rotateAround, signedAngle, transport } from '../core/sphere';
import type { CollisionWorld } from '../world/colliders';
import type { Terrain } from '../world/terrain';

const C = CONFIG.camera;
const LIFTS = [0, 0.15, 0.3, 0.45, 0.6, 0.75];
const MAX_LIFTED = 1.3;
const _focus = new Vector3();
const _back = new Vector3();
const _up = new Vector3();
const _p = new Vector3();
const _look = new Vector3();
const _vdir = new Vector3();

/**
 * Third-person camera. Its heading is a tangent vector that is parallel
 * transported with the courier, so there is no pole and nothing to flip.
 */
export class ChaseCamera {
  readonly forward = new Vector3(0, 0, 1);
  readonly up = new Vector3(0, 1, 0);
  reducedMotion = false;
  /** Multiplies follow distance; portrait screens step back a little. */
  distanceScale = 1;

  private pitch: number = C.pitch;
  private sinceDrag = 99;
  private readonly focusUp = new Vector3(0, 1, 0);
  private focusR: number = CONFIG.planet.radius;
  private reach = 1;
  private lift = 0;
  /** Skip smoothing on the first frame after a reset. */
  private snap = true;
  private fov: number = C.fov;

  constructor(private terrain: Terrain, private world: CollisionWorld) {}

  reset(pos: Vector3, forward: Vector3): void {
    this.up.copy(pos).normalize();
    this.forward.copy(forward);
    projectTangent(this.forward, this.up).normalize();
    this.focusUp.copy(this.up);
    this.focusR = pos.length();
    this.pitch = C.pitch;
    this.sinceDrag = 99;
    this.reach = 1;
    this.lift = 0;
    this.snap = true;
    this.fov = C.fov;
  }

  /** Called after every physics step so movement input stays aligned. */
  follow(newUp: Vector3): void {
    transport(this.forward, this.up, newUp).normalize();
    this.up.copy(newUp);
  }

  drag(dx: number, dy: number): void {
    rotateAround(this.forward, this.up, -dx * C.dragSpeed);
    this.pitch = clamp(this.pitch + dy * C.dragSpeed * 0.8, C.minPitch, C.maxPitch);
    this.sinceDrag = 0;
  }

  update(dt: number, camera: PerspectiveCamera, pos: Vector3, vel: Vector3, boosting: boolean): void {
    const speed = vel.length();
    this.sinceDrag += dt;
    if (this.sinceDrag > C.dragHold && speed > 1.5) {
      // sin() fades out when running at the camera, so it never whips round.
      _vdir.copy(vel).divideScalar(speed);
      const a = signedAngle(this.forward, _vdir, this.up);
      rotateAround(this.forward, this.up, Math.sin(a) * C.followRate * Math.min(1, speed / CONFIG.player.walkSpeed) * dt);
      this.pitch += (C.pitch - this.pitch) * damp(0.8, dt);
    }

    _up.copy(pos).normalize();
    this.focusUp.lerp(_up, damp(20, dt)).normalize();
    this.focusR += (pos.length() - this.focusR) * damp(9, dt);
    _focus.copy(this.focusUp).multiplyScalar(this.focusR + 1.3);
    _back.copy(this.forward);
    transport(_back, this.up, this.focusUp).normalize();

    const dist = C.distance * this.distanceScale;
    let h = 0;
    let b = 0;
    const aim = (pitch: number) => { h = Math.sin(pitch) * dist; b = Math.cos(pitch) * dist; };
    const at = (t: number) => _p.copy(_focus).addScaledVector(this.focusUp, h * t).addScaledVector(_back, -b * t);
    const clearReach = () => {
      for (let t = 0.12; t <= 1.0001; t += 0.055) if (this.world.blocksCamera(at(t), 0.45)) return Math.max(0.16, t - 0.08);
      return 1;
    };

    // A building in the way: rise to look over it, and until that is done
    // (or if it is not enough) pull in along the boom. Fast in, slow out.
    let lift = 0;
    for (const extra of LIFTS) {
      lift = Math.max(0, Math.min(MAX_LIFTED, this.pitch + extra) - this.pitch);
      aim(this.pitch + lift);
      if (clearReach() === 1) break;
    }
    this.lift = this.snap ? lift : this.lift + (lift - this.lift) * damp(lift > this.lift ? 7 : 2.2, dt);
    aim(this.pitch + this.lift);
    const free = clearReach();
    this.reach = this.snap ? free : this.reach + (free - this.reach) * damp(free < this.reach ? 22 : 3, dt);
    this.snap = false;
    if (this.world.blocksCamera(at(this.reach), 0.3)) this.reach = free;

    at(this.reach);
    const len = _p.length();
    const floor = this.terrain.groundRadius(_look.copy(_p).divideScalar(len)) + 0.7;
    if (len < floor) _p.setLength(floor);
    camera.position.copy(_p);
    camera.up.copy(this.focusUp);
    _look.copy(_focus).addScaledVector(_back, 2.2).addScaledVector(this.focusUp, 0.35);
    camera.lookAt(_look);

    const targetFov = boosting && !this.reducedMotion ? C.boostFov : C.fov;
    this.fov += (targetFov - this.fov) * damp(6, dt);
    if (Math.abs(camera.fov - this.fov) > 0.01) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }
}
