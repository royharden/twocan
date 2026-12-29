// The string itself: 760 beads that each have somewhere to be. They swing there on springs and
// tug on their neighbours, so a pull at one end runs along the line. Let go, they become a
// real rope and fall.
import { Pace } from '../pace.js';
import { cans, digits, pulled } from './shapes.js';

const N = 760;
const STRETCH = 34; // beads drawn in one go
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export class Thread {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.pace = new Pace();
    for (const k of ['x', 'y', 'vx', 'vy', 'tx', 'ty', 'front', 'tf', 'rest', 'wait']) this[k] = new Float32Array(N);
    this.mode = 'none'; // none, held or falling
    this.head = 0; // how much of it has been written
    this.thick = this.toThick = 8;
    this.left = 1;
    this.lumps = new Map();
    this.names = 0;
    this.time = 0;
    this.colours();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.colours());
    new ResizeObserver(() => this.size()).observe(document.body);
    addEventListener('resize', () => this.size());
    document.fonts.ready.then(() => this.wake());
    let last;
    addEventListener('pointermove', (e) => {
      const p = [e.clientX + scrollX, e.clientY + scrollY, e.timeStamp];
      if (last && !this.calm.matches && this.mode === 'held') this.brush(p, last);
      last = p;
    });
    document.addEventListener('visibilitychange', () => this.wake());
  }

  colours() {
    const css = getComputedStyle(document.documentElement);
    this.ink = Object.fromEntries(['bg', 'ink', 'soft', 'string', 'glint', 'shade'].map((n) => [n, css.getPropertyValue(`--${n}`).trim()]));
    this.wake();
  }

  // ---------------------------------------------------------- what happens

  state(name) {
    const was = this.now;
    this.now = name;
    this.size();
    if (name === 'pairing') this.take('pulled');
    if (name === 'ended') this.fall(true);
    if (name === 'home' && was && was !== 'home' && this.mode === 'held') this.fall(false);
  }

  code(digitsNow) {
    if (!digitsNow) {
      if (this.now !== 'home') return;
      if (this.kind === 'digits') this.fall(false);
      clearTimeout(this.soon);
      // With no code to spell, the string just hangs there.
      this.soon = setTimeout(() => this.now === 'home' && this.take('slack', true), 1100);
      return;
    }
    this.text = digitsNow;
    clearTimeout(this.soon);
    // Let the old one drop out of the way before the new one is written.
    this.soon = setTimeout(() => this.now === 'home' && this.take('digits', true), this.mode === 'falling' && !this.calm.matches ? 420 : 0);
  }

  fuse(left) {
    this.left = left;
    if (this.mode === 'held' && !this.frame) this.wake();
  }

  route(path) {
    this.path = path;
    this.take(path === 'relay' ? 'server' : 'cans');
    if (path !== 'checking') this.pluck(0.5, 3);
  }

  item(item) {
    if (item.state === 'waiting' || item.state === 'failed') return void this.lumps.delete(item);
    let lump = this.lumps.get(item);
    if (!lump) {
      if (item.state === 'done' && item.seenByString) return;
      item.seenByString = true;
      this.lumps.set(item, (lump = { out: item.dir === 'out', at: 0, to: 0 }));
    }
    lump.to = item.state === 'done' ? 1.02 : clamp(item.moved / Math.max(1, item.size)) * 0.94;
    this.wake();
  }

  // --------------------------------------------------------------- shaping

  size() {
    const w = document.documentElement.clientWidth;
    const h = Math.max(innerHeight, 300);
    const loom = [...document.querySelectorAll('.loom')].find((l) => l.offsetParent);
    const r = loom?.getBoundingClientRect();
    const box = r ? { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height } : this.box;
    const key = JSON.stringify([w, h, box]);
    if (key === this.key) return;
    this.key = key;
    this.box = box;
    if (w !== this.w || h !== this.h) {
      Object.assign(this, { w, h, dpr: Math.min(2, devicePixelRatio || 1) });
      Object.assign(this.canvas, { width: w * this.dpr, height: h * this.dpr });
      this.canvas.style.height = `${h}px`;
    }
    if (this.mode === 'held') this.take(this.kind, false, true);
    this.wake();
  }

  // Take up a shape: written from the left, or by moving over from the last one.
  take(kind, write = false, quiet = false) {
    if (!this.box) return;
    const fresh = this.mode !== 'held';
    this.kind = kind;
    const s = (this.shape = kind === 'digits' ? digits(this.text, this.box, this.w) : kind === 'pulled' || kind === 'slack' ? pulled(this.box, this.w, kind === 'slack') : cans(this.box, kind === 'server'));
    s.points.forEach(([x, y, f], i) => {
      this.tx[i] = x;
      this.ty[i] = y;
      this.tf[i] = f;
      // the pull starts at both ends and reaches the middle last
      this.wait[i] = quiet || write ? 0 : 0.16 * (1 - Math.abs(i / N - 0.5) * 2);
    });
    this.toThick = s.thick;
    this.mode = 'held';
    if (write || fresh || this.calm.matches) {
      for (let i = 0; i < N; i++) this.#settle(i);
      this.thick = s.thick;
      this.head = this.calm.matches ? 1 : 0;
    }
    this.wake();
  }

  #settle(i) {
    this.x[i] = this.tx[i];
    this.y[i] = this.ty[i];
    this.front[i] = this.tf[i];
    this.vx[i] = this.vy[i] = 0;
  }

  fall(stay) {
    if (this.mode === 'none') return;
    if (this.calm.matches) {
      this.mode = 'none';
      return this.wake();
    }
    this.mode = 'falling';
    this.stay = stay;
    this.age = 0;
    this.kind = null;
    this.head = 1;
    for (let i = 0; i < N; i++) {
      this.rest[i] = i ? Math.max(1.5, Math.hypot(this.x[i] - this.x[i - 1], this.y[i] - this.y[i - 1])) : 0;
      this.vx[i] += (Math.random() - 0.5) * 60;
    }
    this.wake();
  }

  // ------------------------------------------------------------- touching

  pluck(at, hard = 1) {
    if (this.calm.matches || this.mode !== 'held' || !hard) return;
    const c = at * N;
    for (let i = 0; i < N; i++) this.vy[i] += Math.exp(-(((i - c) / 26) ** 2)) * 420 * hard * (this.kind === 'digits' ? 0.5 : 0.8);
    this.wake();
  }

  brush([x, y, t], [lx, ly, lt]) {
    const dt = Math.max(8, t - lt) / 1000;
    const [dx, dy] = [(x - lx) / dt, (y - ly) / dt];
    const speed = Math.hypot(dx, dy);
    if (speed < 20) return;
    const push = Math.min(speed, 1500) / speed;
    const reach = 46;
    let hit = false;
    for (let i = 0; i < N; i++) {
      const d2 = (this.x[i] - x) ** 2 + (this.y[i] - y) ** 2;
      if (d2 > reach * reach * 4) continue;
      const k = Math.exp(-d2 / (reach * reach)) * 0.22 * push;
      this.vx[i] += dx * k;
      this.vy[i] += dy * k;
      hit = true;
    }
    if (hit) this.wake();
  }

  // --------------------------------------------------------------- running

  wake() {
    if (this.frame || !this.w) return;
    this.last = performance.now();
    this.frame = this.pace.next((t) => this.#tick(t));
  }

  #tick(now) {
    this.frame = 0;
    if (document.hidden) return;
    const real = clamp((now - this.last) / 1000, 0, 0.25);
    const dt = Math.min(real, 0.034);
    this.last = now;
    this.time += dt;
    let busy = false;
    // Catch up on a slow machine rather than play everything in slow motion.
    for (let i = 0, n = Math.max(1, Math.round(real / 0.034)); i < n; i++) {
      if (this.mode === 'held') busy = this.#hold(dt, real / n);
      if (this.mode === 'falling') busy = this.#drop(dt);
    }
    const pace = this.calm.matches ? 9 : 1.1;
    for (const [item, l] of this.lumps) {
      l.at = Math.min(l.to, l.at + real * pace);
      if (l.at >= 1) this.lumps.delete(item);
      if (l.at < l.to) busy = true;
    }
    this.#draw();
    if (busy) this.frame = this.pace.next((t) => this.#tick(t));
  }

  #hold(dt, real) {
    const { x, y, vx, vy, tx, ty, front, tf, wait } = this;
    const steps = 4;
    const h = dt / steps;
    let most = 0;
    const looking = this.path === 'checking' && this.kind === 'cans' && !this.calm.matches;
    const { from, to } = this.shape;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < N; i++) {
        if (wait[i] > 0) {
          wait[i] -= h;
          continue;
        }
        let goal = ty[i];
        // Still looking: the string between the cans hangs loose and swings.
        if (looking && tx[i] > from && tx[i] < to) {
          const q = (tx[i] - from) / (to - from);
          goal += Math.sin(q * Math.PI) * this.shape.h * (0.34 + 0.09 * Math.sin(this.time * 2.6)) + Math.sin(q * Math.PI * 5 - this.time * 6) * 5 * Math.sin(q * Math.PI);
        }
        let ax = 95 * (tx[i] - x[i]) - 7.5 * vx[i];
        let ay = 95 * (goal - y[i]) - 7.5 * vy[i];
        if (i && i < N - 1) {
          ax += 5200 * (x[i - 1] + x[i + 1] - 2 * x[i] - (tx[i - 1] + tx[i + 1] - 2 * tx[i]));
          ay += 5200 * (y[i - 1] + y[i + 1] - 2 * y[i] - (ty[i - 1] + ty[i + 1] - 2 * ty[i]));
        }
        vx[i] += ax * h;
        vy[i] += ay * h;
        most = Math.max(most, Math.abs(vx[i]) + Math.abs(vy[i]) + Math.abs(tx[i] - x[i]) + Math.abs(goal - y[i]));
      }
      for (let i = 0; i < N; i++) {
        x[i] += vx[i] * h;
        y[i] += vy[i] * h;
      }
    }
    for (let i = 0; i < N; i++) front[i] += (tf[i] - front[i]) * Math.min(1, dt * 9);
    this.thick += (this.toThick - this.thick) * Math.min(1, dt * 7);
    if (this.calm.matches) {
      for (let i = 0; i < N; i++) this.#settle(i);
      this.thick = this.toThick;
      this.head = 1;
      return false;
    }
    const writing = this.head < 1;
    this.head = Math.min(1, this.head + real / (this.kind === 'digits' ? 1.5 : 0.9));
    return looking || writing || most > 0.6 || wait.some((w) => w > 0);
  }

  #drop(dt) {
    const { x, y, vx, vy, rest, front } = this;
    this.age += dt;
    const h = dt / 2;
    for (let s = 0; s < 2 && h; s++) {
      const px = x.slice();
      const py = y.slice();
      for (let i = 0; i < N; i++) {
        vy[i] += 2300 * h;
        x[i] += vx[i] * h;
        y[i] += vy[i] * h;
      }
      for (let k = 0; k < 7; k++) {
        for (let i = 1; i < N; i++) {
          const dx = x[i] - x[i - 1];
          const dy = y[i] - y[i - 1];
          const d = Math.hypot(dx, dy) || 1;
          const c = (d - rest[i]) / d / 2;
          x[i - 1] += dx * c;
          y[i - 1] += dy * c;
          x[i] -= dx * c;
          y[i] -= dy * c;
        }
      }
      for (let i = 0; i < N; i++) {
        vx[i] = ((x[i] - px[i]) / h) * 0.995;
        vy[i] = ((y[i] - py[i]) / h) * 0.995;
        if (!this.stay) continue;
        // It lands in a loose pile, deepest in the middle.
        const hill = Math.exp(-(((x[i] - this.w / 2) / (this.w * 0.3)) ** 2));
        const floor = this.h - this.thick - (0.5 + 0.5 * Math.sin(i * 0.23) * Math.sin(i * 0.071 + 2)) * 70 * hill;
        if (y[i] > floor) {
          y[i] = floor;
          vy[i] *= -0.12;
          vx[i] *= 0.6;
        }
      }
    }
    for (let i = 0; i < N; i++) front[i] += (1 - front[i]) * Math.min(1, dt * 12);
    if (this.stay) return this.age < 5;
    if (y.every((v) => v > this.h + 40)) this.mode = 'none';
    return true;
  }

  // --------------------------------------------------------------- drawing

  #draw() {
    const { ctx, ink, x, y, front, shape } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.mode === 'none') return;
    const end = Math.round(this.head * (N - 1));
    const w = this.thick;
    ctx.lineJoin = 'round';
    const line = (a, b, dx = 0, dy = 0) => {
      ctx.beginPath();
      ctx.moveTo(x[a] + dx, y[a] + dy);
      for (let i = a + 1; i <= b; i++) ctx.lineTo(x[i] + dx, y[i] + dy);
    };
    const runs = [];
    for (let i = 0, a = 0; i <= end; i++) {
      if (i === end || front[i + 1] > 0.5 !== front[a] > 0.5) {
        runs.push([a, Math.min(end, i + 1), front[a] > 0.5]);
        a = i + 1;
      }
    }
    ctx.lineCap = 'round';
    // behind the page: thin and faint
    ctx.strokeStyle = ink.string;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = w * 0.42;
    for (const [a, b, f] of runs) if (!f) { line(a, b); ctx.stroke(); }
    // its shadow
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink.shade;
    ctx.lineWidth = w * 1.05;
    for (const [a, b, f] of runs) if (f) { line(a, b, w * 0.45, w * 0.8); ctx.stroke(); }
    // the string, a short stretch at a time so that it passes over itself
    const along = [0]; // keeps the twist in step from one stretch to the next
    for (let i = 1; i <= end; i++) along.push(along[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]));
    const twist = [w * 0.34, w * 0.5];
    for (const [a, b, f] of runs) {
      if (!f) continue;
      for (let i = a; i < b; i += STRETCH) {
        const j = Math.min(b, i + STRETCH + 1);
        const back = Math.max(a, i - 2);
        ctx.lineCap = 'butt';
        if (i > a && j - i > 3) {
          ctx.strokeStyle = ink.bg;
          ctx.lineWidth = w * 1.5;
          line(i + 1, j - 1);
          ctx.stroke();
        }
        ctx.lineCap = 'round';
        ctx.strokeStyle = ink.string;
        ctx.lineWidth = w;
        line(back, j);
        ctx.stroke();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = ink.glint;
        ctx.lineWidth = w * 0.5;
        ctx.setLineDash(twist);
        const from = Math.max(a, back - 2);
        ctx.lineDashOffset = along[from];
        line(from, j, -w * 0.08, -w * 0.12);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    if (this.mode !== 'held') return;
    // Things on their way, as lumps in the string.
    if (this.lumps.size && shape.from) {
      const [a, b] = this.#mouths();
      ctx.lineCap = 'round';
      for (const l of this.lumps.values()) {
        const at = a + (b - a) * clamp(l.out ? l.at : 1 - l.at);
        const i = Math.round(clamp(at, 0, N - 1));
        ctx.fillStyle = ink.string;
        ctx.beginPath();
        ctx.arc(x[i], y[i], w * 2.6, 0, 7);
        ctx.fill();
        ctx.fillStyle = ink.bg;
        ctx.beginPath();
        ctx.arc(x[i], y[i], w * 1.25, 0, 7);
        ctx.fill();
      }
    }
    // A bead slides back along the string as the code runs out.
    if (this.kind === 'digits' && this.head === 1) {
      const i = Math.round(clamp(this.left) * (N - 1));
      ctx.fillStyle = ink.ink;
      ctx.beginPath();
      ctx.arc(x[i], y[i], w * 0.95, 0, 7);
      ctx.fill();
    }
    if (shape.names) {
      ctx.fillStyle = ink.soft;
      ctx.textAlign = 'center';
      ctx.font = '500 16px Jost, sans-serif';
      for (const [t, nx, ny] of shape.names) ctx.fillText(t, nx, ny + 30);
    }
  }

  // The beads at the two can mouths. The line passes each spot twice, so take the pair that
  // has the string between them.
  #mouths() {
    const { from, to, y } = this.shape;
    const far = (i, at) => Math.abs(this.tx[i] - at) + Math.abs(this.ty[i] - y);
    let [a, b] = [0, N - 1];
    for (let i = 0; i < N; i++) if (far(i, from) <= far(a, from) + 2) a = i;
    for (let i = N - 1; i >= 0; i--) if (far(i, to) <= far(b, to) + 2) b = i;
    return [a, b];
  }
}
