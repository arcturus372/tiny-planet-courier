import '@fontsource/lilita-one/latin-400.css';
import '@fontsource-variable/fredoka/index.css';
import './style.css';
import { Game } from './game';

const params = new URLSearchParams(location.search);
let game: Game | null = null;
try {
  game = new Game(params);
  game.start();
} catch (error) {
  console.error(error);
  document.body.dataset.state = 'fatal';
}

// ?debug shows live vectors; ?debug&bot lets the path-finder play.
if (game && params.has('debug')) void import('./debug/overlay').then((m) => m.attachDebug(game!, params.has('bot')));
if (game && params.has('debug')) void import('./debug/bench').then((m) => m.installBench(game!));
