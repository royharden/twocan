// One string: a single line that spells the code, pulls tight when the devices connect, and
// carries what is sent. Everything on the canvas is that one line.
import { start } from '../app.js';
import { Thread } from './thread.js';

const body = document.body;
const thread = new Thread(document.getElementById('string'));

start({
  state(name) {
    body.dataset.state = name;
    thread.state(name);
  },
  code: (digits) => thread.code(digits),
  fuse: (left) => thread.fuse(left),
  typed: (digits) => thread.pluck(0.55 + digits.length * 0.06, digits ? 1 : 0),
  refused: () => thread.pluck(0.5, 4),
  route(path) {
    body.dataset.path = path;
    thread.route(path === 'blocked' ? 'checking' : path);
  },
  item: (item) => thread.item(item),
});
