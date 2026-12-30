import type { Game } from '../game';
import { Autopilot, NavGrid } from './autopilot';

export function attachDebug(game: Game, bot: boolean): void {
  const pre = document.createElement('pre');
  pre.id = 'debug';
  document.body.append(pre);
  const f = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => n.toFixed(2)).join(' ');
  const { motor, chase } = game;
  setInterval(() => {
    pre.textContent = [
      `state    ${game.state}`, `up       ${f(motor.up)}`, `gravity  ${f(motor.up.clone().negate())}`,
      `grounded ${motor.grounded}  alt ${motor.altitude.toFixed(2)}`, `speed    ${motor.vel.length().toFixed(2)}`,
      `mission  #${game.run.mission.id} ${game.run.mission.target.name}`,
    ].join('\n');
  }, 100);
  if (bot) {
    const pilot = new Autopilot(new NavGrid(game.layout, 15000, 0.32));
    game.autopilot = () => pilot.steer(motor.up, chase.forward, game.run.mission.id, game.run.mission.target.zone, motor.boost);
  }
  (window as unknown as { tpc: Game }).tpc = game;
}
