import { CONFIG } from '../config';

const R = CONFIG.run;

/** Score and combo. `multiplier` is always what the next quick delivery is worth. */
export class Scoring {
  score = 0;
  deliveries = 0;
  multiplier = 1;
  bestCombo = 1;

  reset(): void {
    this.score = 0;
    this.deliveries = 0;
    this.multiplier = 1;
    this.bestCombo = 1;
  }

  deliver(parcelAge: number): { points: number; multiplier: number; quick: boolean } {
    const quick = parcelAge <= R.comboWindow;
    const used = quick ? this.multiplier : 1;
    const points = R.basePoints * used;
    this.score += points;
    this.deliveries++;
    this.multiplier = quick ? Math.min(R.maxCombo, used + 1) : 1;
    this.bestCombo = Math.max(this.bestCombo, this.multiplier);
    return { points, multiplier: used, quick };
  }
}
