import type { MoveInput } from './player/motor';

/** Keyboard, mouse-drag and touch, merged into a single MoveInput. */
export class Input {
  onDrag: (dx: number, dy: number) => void = () => {};
  onPause: () => void = () => {};
  /** Whether gameplay owns the keyboard (so Space must not scroll or click). */
  captureKeys: () => boolean = () => false;

  private keys = new Set<string>();
  private jumpQueued = false;
  private tapped = false;
  private stick = { x: 0, y: 0 };
  private touchBoost = false;
  private dragId: number | null = null;
  private last = { x: 0, y: 0 };
  private cancelStick = () => {};

  constructor(canvas: HTMLElement, touch: { zone: HTMLElement; base: HTMLElement; knob: HTMLElement; jump: HTMLElement; boost: HTMLElement }) {
    const GAME = /^(Arrow|Space|Key[WASD]$|Shift)/;
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { if (!e.repeat) this.onPause(); return; }
      if (!this.captureKeys() || !GAME.test(e.code) || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (e.code === 'Space' && !e.repeat) this.jumpQueued = true;
      if (!e.code.startsWith('Shift')) this.tapped = true;
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));

    canvas.addEventListener('pointerdown', (e) => {
      if (this.dragId !== null) return;
      this.dragId = e.pointerId;
      this.last = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      const k = e.pointerType === 'touch' ? 1.5 : 1;
      this.onDrag((e.clientX - this.last.x) * k, (e.clientY - this.last.y) * k);
      this.last = { x: e.clientX, y: e.clientY };
    });
    const endDrag = (e: PointerEvent) => { if (e.pointerId === this.dragId) this.dragId = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.bindStick(touch.zone, touch.base, touch.knob);
    const hold = (el: HTMLElement, down: () => void, up: () => void) => {
      const press = (on: boolean) => (e: Event) => { e.preventDefault(); el.classList.toggle('held', on); (on ? down : up)(); };
      el.addEventListener('pointerdown', press(true));
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, press(false));
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    hold(touch.jump, () => { this.jumpQueued = true; }, () => {});
    hold(touch.boost, () => { this.touchBoost = true; }, () => { this.touchBoost = false; });
  }

  /** Floating stick: wherever the thumb lands in the zone becomes its centre. */
  private bindStick(zone: HTMLElement, base: HTMLElement, knob: HTMLElement): void {
    let id: number | null = null;
    let ox = 0;
    let oy = 0;
    const RADIUS = 52;
    const set = (x: number, y: number) => { knob.style.transform = `translate(${x}px, ${y}px)`; };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      try { zone.setPointerCapture(id); } catch { /* synthetic pointer */ }
      const box = zone.getBoundingClientRect();
      ox = e.clientX;
      oy = e.clientY;
      base.style.left = `${ox - box.left}px`;
      base.style.top = `${oy - box.top}px`;
      base.classList.add('active');
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      let x = e.clientX - ox;
      let y = e.clientY - oy;
      const d = Math.hypot(x, y);
      if (d > RADIUS) { x *= RADIUS / d; y *= RADIUS / d; }
      set(x, y);
      const m = Math.min(1, d / RADIUS);
      const k = m < 0.14 ? 0 : 1 / RADIUS;
      this.stick = { x: x * k, y: -y * k };
    });
    const end = () => {
      id = null;
      this.stick = { x: 0, y: 0 };
      set(0, 0);
      base.classList.remove('active');
      base.style.left = base.style.top = '';
    };
    const maybe = (e: PointerEvent) => { if (e.pointerId === id) end(); };
    zone.addEventListener('pointerup', maybe);
    zone.addEventListener('pointercancel', maybe);
    this.cancelStick = end;
  }

  /** A movement or jump key was pressed since the last clear, however briefly. */
  get moving(): boolean { return this.tapped; }

  private peek(): { x: number; y: number } {
    const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0);
    return {
      x: k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x,
      y: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + this.stick.y,
    };
  }

  /** Reads the current state; the jump press is consumed. */
  read(): MoveInput {
    const jump = this.jumpQueued;
    this.jumpQueued = false;
    return { ...this.peek(), jump, boost: this.touchBoost || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') };
  }

  /** Drop everything held, so nothing sticks after a pause or lost focus. */
  clear(): void {
    this.keys.clear();
    this.tapped = false;
    this.jumpQueued = false;
    this.touchBoost = false;
    this.dragId = null;
    this.cancelStick();
  }
}
