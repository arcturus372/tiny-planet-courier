/**
 * A small tune for plucked strings, bass, pad and shaker, played live from the
 * tables below. By night the drums rest and a music box takes over the melody.
 */
const BPM = 104;
const EIGHTH = 60 / BPM / 2;

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const hz = (name: string) => 440 * 2 ** ((NOTE[name[0]] + (Number(name[1]) - 4) * 12 - 9) / 12);

/** Per bar: bass note, chord, and eight eighths of melody. */
const A = [
  ['C2', 'C4 E4 G4', 'E5 .  G5 .  C6 .  G5 E5'],
  ['G2', 'B3 D4 G4', 'D5 .  G5 .  B5 .  A5 G5'],
  ['A2', 'C4 E4 A4', 'C5 .  E5 .  A5 .  G5 E5'],
  ['F2', 'C4 F4 A4', 'F5 .  A5 .  G5 .  .  . '],
];
const TURN = [...A.slice(0, 3), ['F2', 'C4 F4 A4', 'F5 .  G5 .  A5 .  B5 . ']];
const B = [
  ['F2', 'C4 F4 A4', 'A5 .  A5 G5 F5 .  C5 . '],
  ['G2', 'B3 D4 G4', 'B5 .  B5 A5 G5 .  D5 . '],
  ['E2', 'B3 E4 G4', 'G5 .  E5 .  B4 .  E5 G5'],
  ['A2', 'C4 E4 A4', 'A5 .  .  .  E5 .  .  . '],
  ['F2', 'C4 F4 A4', 'A5 .  C6 .  A5 G5 F5 . '],
  ['G2', 'B3 D4 G4', 'G5 .  B5 .  D6 .  B5 . '],
  ['C2', 'C4 E4 G4', 'C6 .  .  G5 E5 .  G5 . '],
  ['G2', 'B3 D4 G4', 'D5 .  .  .  .  .  .  . '],
];
const REST = A.map(([bass, chord]) => [bass, chord, '. . . . . . . .']);
const SONG = [...REST, ...A, ...TURN, ...B, ...A, ...TURN].map(([bass, chord, tune]) => ({
  bass: hz(bass),
  chord: chord.split(' ').map(hz),
  tune: tune.trim().split(/\s+/).map((n) => (n === '.' ? 0 : hz(n))),
}));
/** Order in which the plucked accompaniment walks through the chord. */
const WALK = [0, 1, 2, 1, 0, 2, 1, 2];

export class Music {
  private readonly out: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly echo: DelayNode;
  private next: number;
  private beat = 0;

  constructor(private readonly ctx: AudioContext, master: AudioNode, private readonly noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 9000;
    this.out.connect(this.tone).connect(master);
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = EIGHTH * 3;
    const back = ctx.createGain();
    back.gain.value = 0.32;
    this.echo.connect(back).connect(this.echo);
    back.connect(this.out);
    this.next = ctx.currentTime + 0.1;
  }

  update(night: number, calm: boolean): void {
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(calm ? 0.35 : 0.8, t, 0.25);
    this.tone.frequency.setTargetAtTime(calm ? 700 : 9000 - night * 4500, t, 0.25);
    // After a pause or a hidden tab, carry on from now rather than catching up.
    if (this.next < t) this.next = t + 0.05;
    // Far enough ahead to ride out a slow frame.
    while (this.next < t + 0.35) {
      this.play(this.beat, this.next, night);
      this.next += EIGHTH;
      this.beat = (this.beat + 1) % (SONG.length * 8);
    }
  }

  private play(beat: number, t: number, night: number): void {
    const bar = SONG[Math.floor(beat / 8)], i = beat % 8;
    if (i === 0) for (const f of bar.chord) this.pad(f, t, EIGHTH * 8, 0.035 + night * 0.02);
    if (i === 0 || i === 4 || (i === 7 && night < 0.5)) this.string(i === 7 ? bar.bass * 1.5 : bar.bass * 2, t, 0.5, 0.26, 2);
    this.string(bar.chord[WALK[i]], t, 0.42, (i % 2 ? 0.075 : 0.105) * (1 - night * 0.35), 3);
    const f = bar.tune[i];
    if (f) {
      if (night < 0.5) this.string(f, t, 0.75, 0.21, 4, true);
      else this.bell(f, t, 1.3, 0.12);
    }
    if (night < 0.6) {
      this.shake(t, i % 4 === 2 ? 0.085 : 0.035, i % 4 === 2 ? 0.09 : 0.04);
      if (i === 0 || i === 4) this.thump(t, 0.3);
    }
  }

  private voice(t: number, dur: number, gain: number, attack: number, wet = false): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.out);
    if (wet) g.connect(this.echo);
    return g;
  }
  private osc(type: OscillatorType, f: number, t: number, dur: number, to: AudioNode): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.connect(to);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }
  /** Plucked string: bright at first, mellow at once. */
  private string(f: number, t: number, dur: number, gain: number, bright: number, wet = false): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(9000, f * bright * 2), t);
    lp.frequency.exponentialRampToValueAtTime(f * 1.2, t + dur * 0.7);
    lp.connect(this.voice(t, dur, gain, 0.006, wet));
    this.osc('triangle', f, t, dur, lp);
    this.osc('sawtooth', f * 1.003, t, dur, lp);
  }
  private bell(f: number, t: number, dur: number, gain: number): void {
    this.osc('sine', f, t, dur, this.voice(t, dur, gain, 0.004, true));
    this.osc('sine', f * 3.01, t, dur * 0.35, this.voice(t, dur * 0.35, gain * 0.3, 0.003));
  }
  private pad(f: number, t: number, dur: number, gain: number): void {
    const g = this.voice(t, dur * 1.35, gain, dur * 0.35);
    this.osc('triangle', f * 0.998, t, dur * 1.35, g);
    this.osc('triangle', f * 1.003, t, dur * 1.35, g);
  }
  private shake(t: number, gain: number, dur: number): void {
    const s = this.ctx.createBufferSource(), hp = this.ctx.createBiquadFilter();
    s.buffer = this.noise;
    hp.type = 'highpass';
    hp.frequency.value = 6000;
    s.connect(hp).connect(this.voice(t, dur, gain, 0.008));
    s.start(t, Math.random());
    s.stop(t + dur + 0.02);
  }
  private thump(t: number, gain: number): void {
    const o = this.osc('sine', 120, t, 0.16, this.voice(t, 0.16, gain, 0.004));
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.13);
  }
}
