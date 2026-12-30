import { Group, Mesh, MeshBasicMaterial, Quaternion, Vector3, Vector4, type Material, type Object3D, type Points } from 'three';
import { GameAudio } from './audio';
import { ChaseCamera } from './camera/chaseCamera';
import { CONFIG } from './config';
import { clamp, damp, frameMatrix, smoothstep, surfaceDistance } from './core/sphere';
import { Beacon, NavArrow } from './fx/beacon';
import { Effects } from './fx/particles';
import { BoostTrail } from './fx/trail';
import { CourierRun } from './game/run';
import { loadSave, storeSave } from './game/save';
import { Input } from './input';
import { Courier } from './player/courier';
import { CourierMotor, type MoveInput } from './player/motor';
import { Stage } from './render';
import { $, Hud } from './ui/hud';
import { Globe, TargetMarker } from './ui/navigation';
import { DAY } from './gfx/daylight';
import { buildMeadow } from './gfx/meadow';
import { buildMotes } from './gfx/motes';
import { shared } from './gfx/materials';
import { guessTier, lower, TIERS, type QualitySetting, type Tier } from './gfx/quality';
import { Water } from './gfx/water';
import { Builder } from './world/builder';
import { createLayout } from './world/layout';
import { buildPlanet, capGeometry } from './world/planet';
import { buildScenery, type Scenery } from './world/scenery';
import { buildSky, type Sky } from './world/sky';

export type State = 'title' | 'ready' | 'playing' | 'paused' | 'over';

const INTRO = 0.9;
const MORNING = 0.03;
const STILL = new Vector3();

/** Owns the state machine and connects the otherwise independent systems. */
export class Game {
  state: State = 'title';
  readonly layout = createLayout();
  readonly motor = new CourierMotor(this.layout.terrain, this.layout.collision);
  readonly chase = new ChaseCamera(this.layout.terrain, this.layout.collision);
  readonly stage: Stage;
  run: CourierRun;
  /** Replaces player input (tests and demo only). */
  autopilot: (() => MoveInput) | null = null;

  private readonly save = loadSave();
  private readonly audio = new GameAudio(this.save.volume, this.save.muted);
  private readonly input: Input;
  private readonly hud = new Hud();
  private readonly marker = new TargetMarker();
  private readonly globe = new Globe(this.layout);
  private courier!: Courier;
  private beacon!: Beacon;
  private readonly arrow = new NavArrow();
  private readonly trail = new BoostTrail();
  private readonly fx: Effects;
  /** Everything that depends on the quality level; rebuilt when it changes. */
  private readonly world = new Group();
  private scenery!: Scenery;
  private sky!: Sky;
  private meadow!: ReturnType<typeof buildMeadow>;
  private water!: Water;
  private tier: Tier;
  private readonly plumes = [new Vector4(), new Vector4()];
  private readonly blob = new Group();

  private time = 0;
  private night = 0;
  /** Time of day in 0..1. Every run starts in the morning. */
  private clock = MORNING;
  private motes!: Points;
  private acc = 0;
  private last = 0;
  private lastTick = 0;
  /** Camera fly-in from the title view; the clock waits for it. */
  private intro = 1;
  private readonly introPos = new Vector3();
  private readonly introQuat = new Quaternion();
  private dustTimer = 0;
  private overAt = 0;
  private readonly renderPos = new Vector3();
  private readonly renderUp = new Vector3(0, 1, 0);
  private readonly seed: number | null;

  constructor(params: URLSearchParams) {
    this.seed = params.has('seed') ? Number(params.get('seed')) || 0 : null;
    const coarse = matchMedia('(pointer: coarse)').matches;
    const wanted = params.get('quality') as QualitySetting | null;
    if (wanted && (wanted === 'auto' || wanted in TIERS)) this.save.quality = wanted;
    // Edge smoothing of the canvas itself only matters without the HDR pipeline.
    this.stage = new Stage($<HTMLCanvasElement>('view'), coarse || this.save.quality === 'low');
    this.tier = this.save.quality === 'auto' ? guessTier(this.stage.gpu, coarse) : this.save.quality;
    document.body.classList.toggle('touch', coarse);

    const R = CONFIG.planet.radius;
    const disc = capGeometry(new Vector3(0, 1, 0), 0.5, R, 1, 16).translate(0, -R, 0);
    this.blob.add(new Mesh(disc, new MeshBasicMaterial({ color: 0x1c2436, transparent: true, opacity: 0.3, depthWrite: false })));
    this.blob.matrixAutoUpdate = false;
    this.fx = new Effects(this.stage.scene, this.layout.terrain);
    this.stage.scene.add(this.world, this.arrow.group, this.trail.mesh, this.blob);
    this.buildWorld();

    this.input = new Input($('view'), { zone: $('stick-zone'), base: $('stick'), knob: $('knob'), jump: $('t-jump'), boost: $('t-boost') });
    this.input.onDrag = (dx, dy) => { if (this.state === 'playing') this.chase.drag(dx, dy); };
    this.input.onPause = () => { if (this.state === 'playing') this.pause(); else if (this.state === 'paused') this.resume(); };
    this.input.captureKeys = () => this.state === 'playing' || (this.state === 'ready' && document.activeElement !== $('go'));
    this.bindUi();

    this.run = this.newRun();
    this.chase.reducedMotion = this.save.reducedMotion;
    this.resetWorld();
    this.setState('title');
    $('title-best').textContent = this.save.best ? `Personal best: ${this.save.best.toLocaleString('en-US')}` : '';
  }

  /** (Re)create everything visual at the current quality level. */
  private buildWorld(): void {
    const q = TIERS[this.tier];
    this.world.traverse((o: Object3D) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      for (const x of ([] as Material[]).concat(m.material ?? [])) x.dispose();
    });
    this.world.clear();
    this.water?.dispose();
    Builder.smooth = q.smooth;
    Builder.leaves = q.leaves;
    this.sky = buildSky(q, this.stage.renderer);
    // The sky lends itself to the environment map first, then joins the world.
    this.stage.setQuality(q, this.sky.dome);
    this.sky.group.add(this.sky.dome);
    this.scenery = buildScenery(this.layout, q);
    this.meadow = buildMeadow(this.layout, q);
    this.water = new Water(this.layout, q);
    this.courier = new Courier(q);
    this.motes = buildMotes(q.motes, q.post ? 2.4 : 1);
    this.beacon = new Beacon(this.layout.terrain, q.post ? 1.7 : 1);
    this.world.add(buildPlanet(this.layout, q), this.scenery.group, this.meadow.group, this.motes, this.sky.group, this.courier.root, this.beacon.group);
    if (this.run) {
      this.courier.reset(this.motor);
      this.courier.carry(this.run.mission.target, false);
      this.beacon.setTarget(this.run.mission.target);
    }
    this.describeQuality();
  }

  private describeQuality(): void {
    const names: Record<Tier, string> = { low: 'Fast', medium: 'Balanced', high: 'High', ultra: 'Ultra' };
    for (const el of document.querySelectorAll<HTMLSelectElement>('.quality')) {
      el.value = this.save.quality;
      el.options[0].textContent = this.save.quality === 'auto' ? `Auto (${names[this.tier]})` : 'Auto';
    }
  }

  setQuality(s: QualitySetting): void {
    this.save.quality = s;
    storeSave(this.save);
    this.tier = s === 'auto' ? guessTier(this.stage.gpu, document.body.classList.contains('touch')) : s;
    this.buildWorld();
  }

  start(): void {
    requestAnimationFrame((t) => { this.last = t; this.loop(t); });
  }

  // --- State ---------------------------------------------------------------

  private setState(s: State): void {
    this.state = s;
    document.body.dataset.state = s;
    this.input.clear();
    $('hud').setAttribute('aria-hidden', String(s !== 'playing'));
    const focus = { title: 'start', ready: '', playing: '', paused: 'resume', over: 'again' }[s];
    if (focus) $(focus).focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  private newRun(): CourierRun {
    return new CourierRun(this.layout.houses, this.layout.depot.zone, this.seed ?? Math.floor(Math.random() * 2 ** 31));
  }

  /** The one and only reset path. */
  private resetWorld(): void {
    const { depot } = this.layout;
    this.motor.reset(depot.zone, depot.facing);
    this.chase.reset(this.motor.pos, depot.facing);
    this.courier.reset(this.motor);
    this.courier.carry(this.run.mission.target, false);
    this.beacon.setTarget(this.run.mission.target);
    this.fx.clear();
    this.trail.clear();
    this.hud.reset(this.run);
    this.acc = 0;
    this.lastTick = 0;
    this.renderPos.copy(this.motor.pos);
    this.renderUp.copy(this.motor.up);
  }

  begin(): void {
    const { camera } = this.stage;
    this.intro = 1;
    if (this.state === 'title') {
      this.introPos.copy(camera.position);
      this.introQuat.copy(camera.quaternion);
      this.intro = 0;
    }
    camera.clearViewOffset();
    this.stage.cut();
    // Changing level takes a moment, so only do it between runs.
    if (this.save.quality === 'auto' && this.stage.struggling && this.tier !== 'low') {
      this.tier = lower(this.tier);
      this.buildWorld();
    }
    this.clock = MORNING;
    this.run = this.newRun();
    this.resetWorld();
    if (this.intro === 1) this.stage.aimSun(this.motor.facing, this.motor.up);
    this.setState(this.save.seenControls ? 'playing' : 'ready');
  }

  private dismissControls(): void {
    this.save.seenControls = true;
    storeSave(this.save);
    this.setState('playing');
  }

  pause(): void {
    if (this.state === 'playing') this.setState('paused');
  }
  resume(): void {
    if (this.state !== 'paused') return;
    this.acc = 0;
    this.setState('playing');
  }

  private finish(): void {
    const s = this.run.scoring;
    const best = s.score > this.save.best;
    if (best) { this.save.best = s.score; storeSave(this.save); }
    $('final-score').textContent = s.score.toLocaleString('en-US');
    $('s-del').textContent = String(s.deliveries);
    $('s-combo').textContent = `×${s.bestCombo}`;
    $('s-best').textContent = this.save.best.toLocaleString('en-US');
    $('over').classList.toggle('best-run', best);
    this.audio.gameOver(best);
    this.overAt = this.time;
    this.setState('over');
  }

  private bindUi(): void {
    const click = (id: string, f: () => void) => $(id).addEventListener('click', () => { this.audio.unlock(); this.audio.click(); f(); });
    click('start', () => this.begin());
    click('go', () => this.dismissControls());
    click('resume', () => this.resume());
    click('restart', () => this.begin());
    // A stray Space from the last jump must not skip the results.
    click('again', () => { if (this.time - this.overAt > 0.5) this.begin(); });
    click('pause-btn', () => this.pause());

    const volume = $<HTMLInputElement>('volume');
    const motion = $<HTMLInputElement>('motion');
    const apply = () => {
      volume.value = String(Math.round(this.save.volume * 100));
      motion.checked = this.save.reducedMotion;
      $('mute').textContent = this.save.muted ? 'Unmute' : 'Mute';
      $('mute').setAttribute('aria-pressed', String(this.save.muted));
      this.audio.set(this.save.volume, this.save.muted);
    };
    const change = () => { apply(); storeSave(this.save); };
    volume.addEventListener('input', () => { this.save.volume = Number(volume.value) / 100; this.save.muted = false; change(); });
    motion.addEventListener('change', () => { this.save.reducedMotion = this.chase.reducedMotion = motion.checked; change(); });
    $('mute').addEventListener('click', () => { this.save.muted = !this.save.muted; change(); });
    apply();
    for (const el of document.querySelectorAll<HTMLSelectElement>('.quality')) el.addEventListener('change', () => this.setQuality(el.value as QualitySetting));

    // Any first touch, click or key starts the sound, and revives it after a phone call.
    for (const e of ['pointerdown', 'pointerup', 'touchend', 'keydown']) addEventListener(e, () => this.audio.unlock(), { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.pause(); this.audio.sleep(); } else this.audio.wake();
    });
    addEventListener('blur', () => { this.input.clear(); this.pause(); });
    addEventListener('touchstart', () => document.body.classList.add('touch'), { passive: true });
  }

  // --- Simulation ----------------------------------------------------------

  private step(dt: number): void {
    const input = this.autopilot ? this.autopilot() : this.input.read();
    // Time first: a delivery cannot rescue a run whose clock has just expired.
    this.run.tick(dt);
    if (this.run.over) { this.finish(); return; }
    this.motor.step(dt, input, this.chase.forward);
    this.chase.follow(this.motor.up);
    const { up, pos } = this.motor;
    const d = this.run.tryDeliver(up, pos.length() - this.layout.terrain.groundRadius(up));
    if (d) {
      this.fx.celebrate(pos, up, d.site.color);
      this.audio.deliver(d.multiplier);
      this.hud.delivered(d);
      this.beacon.setTarget(d.next.target);
      this.courier.carry(d.next.target, true);
      this.courier.jump();
    }
  }

  private reactToMotor(): void {
    const { motor, audio, courier, fx } = this;
    const e = motor.events;
    if (e.jumped) { audio.jump(); courier.jump(); fx.burst(motor.pos, motor.up, 0.05, motor.inWater); }
    if (e.bounced) { audio.bounce(); courier.jump(); fx.burst(motor.pos, motor.up, 0.7, false); }
    if (e.landed > 3 && !e.bounced) {
      const k = clamp((e.landed - 3) / 12, 0, 1);
      audio.land(k);
      courier.land(e.landed);
      fx.burst(motor.pos, motor.up, k, motor.inWater);
    }
    if (e.boostStarted) audio.boost();
    if (e.boostEmpty) audio.boostEmpty();
    motor.clearEvents();
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dt = clamp((now - this.last) / 1000, 0, 0.1);
    this.last = now;
    this.stage.adapt(dt);
    this.frame(dt);
  };

  /** Advance and draw one frame. */
  frame(dt: number): void {
    if (this.state !== 'paused') this.time += dt;
    if (this.state === 'ready' && this.input.moving) this.dismissControls();
    if ((this.state === 'playing' || this.state === 'ready') && this.intro < 1) this.intro = Math.min(1, this.intro + dt / INTRO);

    if (this.state === 'playing' && this.intro >= 1) {
      this.acc += dt;
      while (this.acc >= CONFIG.step && this.state === 'playing') { this.acc -= CONFIG.step; this.step(CONFIG.step); }
      this.reactToMotor();
      const left = Math.ceil(this.run.timeLeft);
      if (left < CONFIG.run.warningTime && left > 0 && left !== this.lastTick) this.audio.tick(left);
      this.lastTick = left;
    }
    this.audio.update(this.night, this.state === 'paused');
    if (this.state === 'playing' || this.state === 'over') this.clock = (this.clock + dt / DAY) % 1;
    this.present(this.state === 'paused' ? 0 : dt);
  }

  private present(dt: number): void {
    const { motor, stage, time } = this;
    const { camera } = stage;
    this.renderPos.copy(motor.prevPos).lerp(motor.pos, clamp(this.acc / CONFIG.step, 0, 1));
    this.renderUp.copy(this.renderPos).normalize();
    if (dt > 0) this.animate(dt);

    const inRun = this.state === 'playing' || this.state === 'ready' || this.state === 'paused';
    this.chase.distanceScale = stage.width < stage.height ? 1.22 : 1;
    if (this.state === 'title') this.titleCamera();
    else if (this.state === 'over') {
      this.chase.drag(-dt * 30, 0);
      this.chase.update(dt, camera, this.renderPos, STILL, false);
    } else {
      this.chase.update(dt, camera, this.renderPos, motor.vel, motor.boosting);
      if (this.intro < 1) {
        const k = smoothstep(0, 1, this.intro);
        camera.position.lerpVectors(this.introPos, camera.position, k);
        camera.quaternion.slerpQuaternions(this.introQuat, camera.quaternion.clone(), k);
      }
    }
    camera.updateMatrixWorld();

    const { target } = this.run.mission;
    this.beacon.group.visible = inRun;
    if (inRun) this.arrow.update(dt, time, this.renderPos, this.renderUp, target);
    else this.arrow.group.visible = false;

    const ground = motor.pos.length() - motor.altitude;
    frameMatrix(this.renderUp, motor.facing, this.renderUp.clone().multiplyScalar(ground + 0.11), this.blob.matrix);
    this.blob.matrixWorldNeedsUpdate = true;

    shared.uTime.value = time;
    shared.uPlayer.value.copy(this.renderPos);
    this.sky.update(camera.position);
    this.meadow.cull(camera.position);
    shared.uFade.value = inRun && this.intro > 0.9 ? 1 : 0;
    shared.uFocus.value.copy(this.renderPos).addScaledVector(this.renderUp, 1);
    const space = this.state === 'title' ? 1 : 1 - smoothstep(0, 1, this.intro);
    if (this.state === 'title') {
      const v = camera.position.clone().normalize();
      const heading = camera.getWorldDirection(new Vector3()).setY(0).normalize();
      stage.light(dt, 0.1, v.multiplyScalar(CONFIG.planet.radius), camera.up, heading, 1);
    } else stage.light(dt, this.clock, this.renderPos, this.renderUp, this.chase.forward, space);
    this.night = this.state === 'title' ? 0 : stage.daylight.night;
    this.scenery.lamps(stage.daylight.level.lamps);
    this.motes.userData.amount.value = 0.45 + 1.1 * this.night;

    if (inRun) {
      this.hud.update(dt, this.run, motor.boost, motor.boosting, motor.boostLocked, surfaceDistance(this.renderUp, target.zone, CONFIG.planet.radius));
      this.marker.update(dt, camera, this.chase.forward, this.renderUp, target, this.layout.terrain.groundRadius(target.zone), stage.width, stage.height);
      this.globe.draw(this.renderUp, this.chase.forward, target, time);
    }
    this.findPlumes(camera.position);
    const ponds = this.layout.terrain.ponds;
    stage.render(this.water, {
      dt, blur: this.save.reducedMotion || !inRun || this.intro < 1 ? 0 : motor.boosting ? 1.5 : 0.8,
      ponds: ponds.map((p) => p.dir), pondRadius: ponds.map((p) => p.r), plumes: this.plumes,
    });
  }

  /** Vapour rises from the two nearest chimneys. */
  private findPlumes(eye: Vector3): void {
    const near = this.layout.houses.filter((h) => h.style !== 1).sort((a, b) => b.dir.dot(eye) - a.dir.dot(eye));
    this.plumes.forEach((p, i) => {
      const { dir, facing } = near[i];
      const right = new Vector3().crossVectors(dir, facing);
      const top = dir.clone().multiplyScalar(this.layout.terrain.groundRadius(dir) + 4.35).addScaledVector(right, 0.95).addScaledVector(facing, -0.7);
      p.set(top.x, top.y, top.z, 1);
    });
  }

  private animate(dt: number): void {
    const { motor, time } = this;
    const playing = this.state === 'playing';
    if (this.state === 'over') motor.vel.multiplyScalar(1 - damp(8, dt));
    const foot = this.courier.update(dt, motor, this.renderPos, this.renderUp);
    if (playing) {
      if (foot) this.audio.step();
      this.dustTimer += dt * (motor.boosting || motor.inWater ? 2 : 1);
      if (motor.grounded && motor.vel.length() > (motor.inWater ? 2.5 : 5) && this.dustTimer > 0.085) {
        this.dustTimer = 0;
        this.fx.dust(motor.pos, motor.up, motor.vel, motor.inWater);
      }
      if (motor.boosting && Math.random() < dt * 45) this.fx.trail(this.renderPos, this.renderUp, motor.vel);
    }
    this.trail.update(dt, this.renderPos, this.renderUp, motor.boosting && playing);
    this.fx.update(dt);
    this.beacon.update(dt, time);
    this.scenery.update(time, this.stage.camera.position);
  }

  /** Slow orbit with the planet to the right of the title (above it on phones). */
  private titleCamera(): void {
    const { camera, width, height } = this.stage;
    const wide = width > 720;
    const a = this.time * 0.09 + 0.6;
    const d = wide ? 88 : Math.max(112, 78 / camera.aspect);
    camera.position.set(Math.sin(a) * d, d * 0.2, Math.cos(a) * d);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.fov = 50;
    camera.setViewOffset(width, height, wide ? -width * 0.22 : 0, wide ? 0 : height * 0.22, width, height);
  }
}
