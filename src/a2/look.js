// Two inks: the page as a two-colour print. Blue is this device and red is the other one.
// Printed apart they are a misprint. Connecting is the moment they line up.
import { start } from '../app.js';
import { Press } from './press.js';

const body = document.body;
const stamp = document.getElementById('stamp');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const press = new Press(document.getElementById('press'));

const STAMPS = { pairing: 'Connecting', checking: 'Looking', local: 'Direct', relay: 'Via server', blocked: 'On hold', ended: 'Finished' };
function mark(name) {
  const text = STAMPS[name] || '';
  if (stamp.textContent === text) return;
  stamp.textContent = text;
  stamp.hidden = !text;
  if (text && !calm.matches) {
    stamp.animate(
      [{ scale: 2.4, opacity: 0, rotate: '-24deg' }, { scale: 0.94, opacity: 1, rotate: '-9deg', offset: 0.6 }, { scale: 1, opacity: 1, rotate: '-10deg' }],
      { duration: 320, easing: 'cubic-bezier(.5,0,.9,.6)' },
    );
  }
}

let route = 'checking';
start({
  state(name) {
    body.dataset.state = name;
    mark(name === 'paired' ? route : name);
    press.state(name);
  },
  typed: (digits) => press.typed(digits.length),
  refused: () => press.jolt(),
  route(path) {
    route = path;
    body.dataset.path = path;
    mark(path);
    press.route(path === 'blocked' ? 'checking' : path);
  },
  item: (item) => press.item(item),
});
