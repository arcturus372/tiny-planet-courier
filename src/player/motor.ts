import { Vector3 } from 'three';
import { CONFIG } from '../config';
import { anyTangent, clamp, moveAlong, projectTangent, rotateAround, signedAngle, transport } from '../core/sphere';
import type { Collider, CollisionWorld } from '../world/colliders';
import type { Terrain } from '../world/terrain';

export interface MoveInput {
  /** Strafe, +1 = screen right. */
  x: number;
  /** +1 = away from the camera. */
  y: number;
  jump: boolean;
  boost: boolean;
}

export interface MotorEvents {
  jumped: boolean;
  bounced: boolean;
  /** Impact speed on the step the courier landed, else 0. */
  landed: number;
  boostStarted: boolean;
  boostEmpty: boolean;
}

const C = CONFIG.player;
const _wish = new Vector3();
const _right = new Vector3();
const _dv = new Vector3();
const _step = new Vector3();
const _oldUp = new Vector3();

/**
 * The single authority over the courier's position. Tangential velocity and
 * radial velocity are kept apart, so running never cancels a jump and gravity
 * always acts towards the planet's centre.
 */
export class CourierMotor {
  readonly pos = new Vector3();
  readonly prevPos = new Vector3();
  readonly up = new Vector3(0, 1, 0);
  /** Tangential velocity. */
  readonly vel = new Vector3();
  readonly facing = new Vector3(0, 0, 1);
  radialSpeed = 0;
  grounded = true;
  boosting = false;
  boost = 1;
  inWater = false;
  events: MotorEvents = { jumped: false, bounced: false, landed: 0, boostStarted: false, boostEmpty: false };

  boostLocked = false;
  private coyote = 0;
  private buffer = 0;
  private spawnDir = new Vector3(0, 1, 0);
  private spawnFacing = new Vector3(0, 0, 1);

  constructor(private terrain: Terrain, private world: CollisionWorld) {}

  reset(dir: Vector3, facing: Vector3): void {
    this.spawnDir.copy(dir);
    this.spawnFacing.copy(facing);
    this.up.copy(dir);
    this.pos.copy(dir).multiplyScalar(this.terrain.groundRadius(dir));
    this.prevPos.copy(this.pos);
    this.facing.copy(facing);
    projectTangent(this.facing, this.up).normalize();
    this.vel.set(0, 0, 0);
    this.radialSpeed = 0;
    this.grounded = true;
    this.boosting = this.boostLocked = this.inWater = false;
    this.boost = 1;
    this.coyote = this.buffer = 0;
    this.clearEvents();
  }

  clearEvents(): void {
    this.events = { jumped: false, bounced: false, landed: 0, boostStarted: false, boostEmpty: false };
  }

  /** Height of the feet above whatever is directly below. */
  get altitude(): number {
    return this.pos.length() - this.floor().radius;
  }

  step(dt: number, input: MoveInput, cameraForward: Vector3): void {
    this.prevPos.copy(this.pos);
    this.horizontal(dt, input, cameraForward);
    this.vertical(dt, input);
    if (!Number.isFinite(this.pos.x + this.pos.y + this.pos.z) || this.pos.length() < 1) {
      this.reset(this.spawnDir, this.spawnFacing);
    }
  }

  private horizontal(dt: number, input: MoveInput, cameraForward: Vector3): void {
    // Input on the tangent plane, relative to the camera heading.
    _right.crossVectors(cameraForward, this.up);
    _wish.copy(cameraForward).multiplyScalar(input.y).addScaledVector(_right, input.x);
    projectTangent(_wish, this.up);
    const amount = Math.min(1, _wish.length());
    if (amount > 0.05) _wish.normalize();
    else _wish.set(0, 0, 0);

    this.updateBoost(dt, input.boost && amount > 0.05);
    let speed = (this.boosting ? C.boostSpeed : C.walkSpeed) * (amount > 0.05 ? amount : 0);
    if (this.inWater) speed *= C.waterFactor;

    _dv.copy(_wish).multiplyScalar(speed).sub(this.vel);
    const rate = (amount > 0.05 ? C.accel : C.brake) * (this.grounded ? 1 : C.airControl) * dt;
    if (_dv.length() > rate) _dv.setLength(rate);
    this.vel.add(_dv);

    // Travel along the great circle and carry every tangent vector with us.
    const v = this.vel.length();
    if (v > 1e-4) {
      const r = this.pos.length();
      _oldUp.copy(this.up);
      _step.copy(this.vel).divideScalar(v);
      moveAlong(_oldUp, _step, v * dt, r, this.up);
      this.pos.copy(this.up).multiplyScalar(r);
      transport(this.vel, _oldUp, this.up);
      transport(this.facing, _oldUp, this.up);
    }

    this.world.gather(this.up);
    _oldUp.copy(this.up);
    if (this.world.resolve(this.pos, this.vel)) {
      this.up.copy(this.pos).normalize();
      transport(this.facing, _oldUp, this.up);
      projectTangent(this.vel, this.up);
    }

    if (amount > 0.05) {
      projectTangent(_wish, this.up);
      const a = signedAngle(this.facing, _wish, this.up);
      const max = C.turnRate * dt;
      rotateAround(this.facing, this.up, clamp(a * Math.min(1, 16 * dt), -max, max));
    }
    projectTangent(this.facing, this.up);
    if (this.facing.lengthSq() < 1e-6) anyTangent(this.up, this.facing);
    this.facing.normalize();
  }

  private updateBoost(dt: number, wants: boolean): void {
    const B = CONFIG.boost;
    if (!wants) this.boostLocked = this.boostLocked && this.boost < B.restartAt;
    if (this.boostLocked && this.boost >= B.restartAt) this.boostLocked = false;
    const active = wants && !this.boostLocked && this.boost > 0;
    if (active) {
      if (!this.boosting) this.events.boostStarted = true;
      this.boost = Math.max(0, this.boost - dt / B.drainSeconds);
      if (this.boost === 0) {
        this.boostLocked = true;
        this.events.boostEmpty = true;
      }
    } else {
      this.boost = Math.min(1, this.boost + dt / B.refillSeconds);
    }
    this.boosting = active;
  }

  private floor(): { radius: number; platform: Collider | null } {
    const g = this.terrain.groundRadius(this.up);
    const platform = this.world.platformAt(this.pos);
    return platform && platform.topR > g ? { radius: platform.topR, platform } : { radius: g, platform: null };
  }

  private vertical(dt: number, input: MoveInput): void {
    this.buffer = input.jump ? C.jumpBuffer : Math.max(0, this.buffer - dt);
    this.coyote = this.grounded ? C.coyote : Math.max(0, this.coyote - dt);

    if (this.buffer > 0 && this.coyote > 0) {
      this.radialSpeed = C.jumpSpeed;
      this.grounded = false;
      this.buffer = this.coyote = 0;
      this.events.jumped = true;
    }

    let r = this.pos.length();
    const { radius: ground, platform } = this.floor();
    if (this.grounded) {
      if (r - ground <= C.snapDown) {
        r = ground;
        this.radialSpeed = 0;
      } else {
        this.grounded = false;
      }
    }
    if (!this.grounded) {
      r += this.radialSpeed * dt - 0.5 * C.gravity * dt * dt;
      this.radialSpeed -= C.gravity * dt;
      if (r <= ground && this.radialSpeed <= 0) {
        r = ground;
        this.events.landed = Math.max(this.events.landed, -this.radialSpeed);
        this.radialSpeed = 0;
        this.grounded = true;
      } else if (r < ground) r = ground;
    }
    if (this.grounded && platform?.bounce) {
      this.radialSpeed = C.bounceSpeed;
      this.grounded = false;
      this.coyote = 0;
      this.events.bounced = true;
    }
    this.pos.copy(this.up).multiplyScalar(r);
    this.inWater = this.grounded && !platform && r < this.terrain.R + CONFIG.planet.waterLevel - 0.05;
  }
}
