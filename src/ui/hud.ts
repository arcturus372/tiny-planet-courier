import { CONFIG } from '../config';
import type { CourierRun, DeliveryResult } from '../game/run';
import type { Site } from '../world/layout';
import { symbolPath } from '../world/symbols';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
export const metres = (units: number) => `${Math.round(units)} m`;

function replay(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** Presentation only: reads the run, never changes it. */
export class Hud {
  private readonly cache = new Map<string, string>();
  private readonly count = $('deliveries').querySelector('b')!;
  private shownTime: number = CONFIG.run.startTime;

  constructor() {
    // Otherwise a finished 'gain' animation would mask the low-time pulse.
    $('timer').addEventListener('animationend', () => $('timer').classList.remove('gain'));
  }

  private text(id: string, value: string, el: HTMLElement = $(id)): boolean {
    if (this.cache.get(id) === value) return false;
    this.cache.set(id, value);
    el.textContent = value;
    return true;
  }

  reset(run: CourierRun): void {
    this.shownTime = run.timeLeft;
    $('floaters').replaceChildren();
    for (const [id, cls] of [['timer', 'gain'], ['timer', 'low'], ['timer-add', 'show'], ['combo', 'bump'], ['score', 'bump']]) $(id).classList.remove(cls);
    this.setTarget(run.mission.target);
    this.update(0, run, 1, false, false, 0);
  }

  setTarget(site: Site): void {
    document.documentElement.style.setProperty('--dest', hex(site.color));
    $('dest-shape').setAttribute('d', symbolPath(site.symbol));
    $('marker-shape').setAttribute('d', symbolPath(site.symbol));
    this.text('dest-name', site.name);
  }

  update(dt: number, run: CourierRun, boost: number, boosting: boolean, locked: boolean, distance: number): void {
    // After a delivery the clock visibly winds up to its new value.
    this.shownTime = run.timeLeft > this.shownTime ? Math.min(run.timeLeft, this.shownTime + dt * 26) : run.timeLeft;
    this.text('timer', String(Math.ceil(this.shownTime)));
    $('timer').classList.toggle('low', run.timeLeft < CONFIG.run.warningTime && !run.over);

    const s = run.scoring;
    this.text('score', s.score.toLocaleString('en-US'));
    this.text('count', String(s.deliveries), this.count);
    if (this.text('combo', `×${s.multiplier}`)) $('combo-box').dataset.m = String(s.multiplier);
    const left = Math.max(0, 1 - run.mission.age / CONFIG.run.comboWindow);
    ($('combo-bar').firstElementChild as HTMLElement).style.transform = `scaleX(${left.toFixed(3)})`;

    const bar = $('boost');
    (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${boost.toFixed(3)})`;
    bar.classList.toggle('on', boosting);
    bar.classList.toggle('locked', locked);
    this.text('dest-dist', metres(distance));
  }

  delivered(r: DeliveryResult): void {
    const line = (cls: string, text: string) => {
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = text;
      return d;
    };
    $('floaters').replaceChildren(
      line('big', 'DELIVERED!'),
      line('time', `+${r.timeAdded} SECONDS`),
      line('points', `+${r.points}${r.multiplier > 1 ? ` (×${r.multiplier})` : ''}`),
    );
    $('timer-add').textContent = `+${r.timeAdded}`;
    replay($('timer-add'), 'show');
    replay($('timer'), 'gain');
    replay($('score'), 'bump');
    replay($('combo'), 'bump');
    this.setTarget(r.next.target);
    $('live').textContent = `Delivered. ${r.points} points. Next stop: ${r.next.target.name}.`;
  }
}
