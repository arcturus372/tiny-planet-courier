import { Music } from './music';

/** Synthesised sound effects, nature and music. Everything is generated, nothing is loaded. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private effects!: GainNode;
  private noise!: AudioBuffer;
  private music!: Music;
  private wind!: GainNode;
  private crickets!: GainNode;
  private nextBird = 0;
  private night = 0;
  constructor(private volume: number, private muted: boolean) {}

  /** Browsers only allow audio after a gesture, so call this from one. */
  unlock(): void {
    try {
      if (!this.ctx) this.build();
      if (this.ctx!.state !== 'running') void this.ctx!.resume().catch(() => {});
    } catch (error) { console.warn('No sound:', error); this.ctx = null; }
  }

  private build(): void {
    // iPhones otherwise silence web games whenever the ring switch is off.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    const ctx = this.ctx = new AudioContext();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.ratio.value = 12;
    limiter.release.value = 0.18;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(limiter).connect(ctx.destination);
    this.effects = ctx.createGain();
    this.effects.connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.wind = this.buildWind(ctx);
    this.crickets = this.buildCrickets(ctx);
    this.music = new Music(ctx, this.master, this.noise);
    this.nextBird = ctx.currentTime + 1;
    this.apply();
  }

  /** A breeze that swells and sinks. */
  private buildWind(ctx: AudioContext): GainNode {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), swell = ctx.createGain(), out = ctx.createGain();
    s.buffer = this.noise;
    s.loop = true;
    f.type = 'lowpass';
    f.frequency.value = 420;
    out.gain.value = 0;
    swell.gain.value = 0.7;
    for (const [rate, depth, to] of [[0.09, 0.3, swell.gain], [0.13, 170, f.frequency]] as const) {
      const lfo = ctx.createOscillator(), g = ctx.createGain();
      lfo.frequency.value = rate;
      g.gain.value = depth;
      lfo.connect(g).connect(to);
      lfo.start();
    }
    s.connect(f).connect(swell).connect(out).connect(this.master);
    s.start();
    return out;
  }

  /** One looped second and a half of two crickets answering each other. */
  private buildCrickets(ctx: AudioContext): GainNode {
    const n = Math.floor(ctx.sampleRate * 1.5), b = ctx.createBuffer(2, n, ctx.sampleRate);
    [[4150, 0.05, 0], [4620, 0.8, 1]].forEach(([freq, start, side]) => {
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c), k = c === side ? 1 : 0.35;
        for (let i = 0; i < n; i++) {
          const t = i / ctx.sampleRate - start, beat = t / 0.045;
          if (t < 0 || beat >= 7) continue;
          d[i] += Math.sin(2 * Math.PI * freq * t) * Math.sin(Math.PI * (beat % 1)) ** 2 * Math.sin((Math.PI * (beat + 0.5)) / 8) * k;
        }
      }
    });
    const s = ctx.createBufferSource(), out = ctx.createGain();
    s.buffer = b;
    s.loop = true;
    out.gain.value = 0;
    s.connect(out).connect(this.master);
    s.start();
    return out;
  }

  /** Once per frame: `night` runs from 0 to 1, `calm` is set while paused. */
  update(night: number, calm: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.night = night;
    const t = this.ctx.currentTime, k = calm ? 0.35 : 1;
    this.wind.gain.setTargetAtTime(0.16 * k, t, 0.6);
    this.crickets.gain.setTargetAtTime(0.045 * night * k, t, 0.6);
    this.music.update(night, calm);
    if (t > this.nextBird) {
      this.nextBird = t + 1.2 + Math.random() * 4.5;
      if (night < 0.4) this.bird();
      else if (Math.random() < 0.35) this.owl();
    }
  }
  private bird(): void {
    const base = 2300 + Math.random() * 1500, notes = 2 + Math.floor(Math.random() * 4), up = Math.random() < 0.5 ? 1.25 : 0.8;
    for (let i = 0; i < notes; i++) this.tone(base * (1 + Math.random() * 0.12), base * up, i * 0.11, 0.085, 'sine', 0.055 * (1 - this.night));
  }
  private owl(): void { for (const at of [0, 0.42, 0.62]) this.tone(410, 365, at, at ? 0.17 : 0.3, 'sine', 0.09); }

  /** Silence the page while it is out of sight. */
  sleep(): void { if (this.ctx?.state === 'running') void this.ctx.suspend().catch(() => {}); }
  wake(): void { if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); }

  set(volume: number, muted: boolean): void { this.volume = volume; this.muted = muted; this.apply(); }
  private apply(): void {
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume ** 1.5 * 1.7, this.ctx.currentTime, 0.03);
  }

  private tone(f0: number, f1: number, at: number, dur: number, type: OscillatorType, gain: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.effects);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  private hiss(f0: number, f1: number, dur: number, gain: number, q = 0.9): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    s.buffer = this.noise;
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.effects);
    s.start(t, Math.random() * 1.4);
    s.stop(t + dur);
  }

  /** The chime climbs with the combo. */
  deliver(multiplier: number): void {
    const root = 523.25 * 2 ** ([0, 2, 4, 7, 9][multiplier - 1] / 12);
    [1, 1.26, 1.5, 2].forEach((k, i) => this.tone(root * k, root * k, i * 0.07, 0.32, 'triangle', 0.5));
    this.tone(root * 4, root * 4, 0.28, 0.5, 'sine', 0.2);
  }
  jump(): void { this.tone(300, 620, 0, 0.18, 'sine', 0.42); this.hiss(700, 1800, 0.14, 0.25); }
  bounce(): void { this.tone(180, 900, 0, 0.34, 'sine', 0.55); this.tone(90, 160, 0, 0.2, 'triangle', 0.4); }
  land(k: number): void { this.hiss(420, 120, 0.15, 0.8 + k * 0.9); this.tone(130, 60, 0, 0.12, 'sine', 0.3 + k * 0.3); }
  step(): void { this.hiss(1100 + Math.random() * 500, 420, 0.075, 0.75, 1.1); this.tone(150 + Math.random() * 30, 75, 0, 0.055, 'sine', 0.16); }
  boost(): void { this.hiss(400, 2600, 0.5, 1.1); this.tone(140, 420, 0, 0.38, 'sawtooth', 0.12); }
  boostEmpty(): void { this.tone(300, 150, 0, 0.18, 'triangle', 0.35); }
  tick(left: number): void { this.tone(left <= 3 ? 1175 : 880, left <= 3 ? 1175 : 880, 0, 0.09, 'square', 0.16); }
  click(): void { this.tone(660, 880, 0, 0.09, 'triangle', 0.4); }
  gameOver(best: boolean): void {
    const n = best ? [523, 659, 784, 1047, 1319] : [523, 440, 349, 262];
    n.forEach((f, i) => this.tone(f, f, i * 0.15, 0.42, 'triangle', 0.5));
  }
}
