// The studio: two tin cans on a string, photographed on a coloured sweep of paper.
import { start } from '../app.js';
import { Stage } from './stage.js';

const body = document.body;
const shout = document.getElementById('shout');
const box = document.getElementById('stage');

// The big word behind the cans says what is happening.
const WORDS = { home: 'Twocan', pairing: 'Hello?', checking: 'Hello?', local: 'Direct', relay: 'Relayed', blocked: 'On hold', ended: 'Bye' };
function say(word) {
  if (shout.textContent !== WORDS[word]) {
    shout.textContent = WORDS[word];
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shout.animate([{ opacity: 0, transform: 'translate(-50%, 18%)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 500, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  fit();
}
function fit() {
  shout.style.fontSize = '100px';
  const wide = shout.offsetWidth;
  shout.style.fontSize = `${Math.min((box.clientWidth * 0.965 * 100) / wide, box.clientHeight * 0.75)}px`;
}

let stage;
try {
  stage = new Stage(document.getElementById('scene'));
} catch (e) {
  body.classList.add('no-3d'); console.warn(e); // the drawing in the page takes over
}

new ResizeObserver(fit).observe(box);
document.fonts.load('900 expanded 100px Archivo', 'Twocan 0123').then(() => {
  fit();
  stage?.redraw();
});

let route = 'checking';
start({
  state(name) {
    body.dataset.state = name;
    if (name === 'paired') say(route);
    else say(name);
    stage?.state(name);
  },
  code: (digits) => stage?.code(digits),
  typed: (digits) => stage?.typed(digits),
  refused: (joining) => stage?.refused(joining),
  route(path) {
    route = path;
    body.dataset.path = path;
    say(path);
    stage?.route(path === 'blocked' ? 'checking' : path);
  },
  item: (item) => stage?.item(item),
});
