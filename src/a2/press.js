// The printing press. Each canvas is one plate with one ink on it, and the browser multiplies
// them together, so blue over red gives the near-black that a real overprint does. Every tone
// is a halftone: dots on a tilted grid that grow where the picture is darker.
import { Pace } from '../pace.js';

const BLUE = '#1b3fd6';
const RED = '#ff4b33';
const TAU = Math.PI * 2;

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// A value that swings to where it's told to go.
class Spring {
  constructor(at, stiff = 120, damp = 15) {
    Object.assign(this, { at, to: at, v: 0, stiff, damp });
  }
  step(dt) {
    this.v += (this.stiff * (this.to - this.at) - this.damp * this.v) * dt;
    this.at += this.v * dt;
    return Math.abs(this.v) > 0.002 || Math.abs(this.to - this.at) > 0.001;
  }
  jump() {
    this.at = this.to;
    this.v = 0;
  }
}

export class Press {
  constructor(box) {
    this.box = box;
    this.plates = [...box.querySelectorAll('.plate')].map((canvas, i) => ({
      canvas, ctx: canvas.getContext('2d'), ink: i ? RED : BLUE, angle: i ? 1.31 : 0.26, bed: document.createElement('canvas'), cans: [{}, {}],
    }));
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.pace = new Pace();
    this.apart = new Spring(1, 90, 9); // how far out of line the plates are
    this.join = new Spring(0, 70, 11); // 0 is a slack string, 1 a tight one
    this.server = new Spring(0, 140, 15); // the box in the middle of the string
    this.lx = new Spring(-0.45, 40, 12); // where the light is
    this.px = new Spring(0, 60, 14);
    this.py = new Spring(0, 60, 14);
    this.ring = 0; // a plucked string
    this.beads = new Map();
    this.seeking = false;
    this.loose = 1;
    this.time = 0;
    this.grain = grain();

    new ResizeObserver(() => this.#size()).observe(box);
    document.fonts.load('100px Shrikhand', 'Twocan').then(() => this.#size());
    document.fonts.load('900 40px "Sofia Sans Extra Condensed"', 'THIS').then(() => this.#size());
    addEventListener('pointermove', (e) => {
      if (this.calm.matches || e.pointerType === 'touch') return;
      this.px.to = (e.clientX / innerWidth - 0.5) * 2;
      this.py.to = (e.clientY / innerHeight - 0.5) * 2;
      this.lx.to = clamp(this.px.to * 1.2, -1, 1);
      this.#wake();
    });
    document.addEventListener('visibilitychange', () => this.#wake());
  }

  // ---------------------------------------------------------- what happens

  state(name) {
    const joined = name === 'paired';
    this.join.to = joined ? 1 : name === 'pairing' ? 0.35 : 0;
    this.loose = { home: 1, pairing: 0.35, ended: 2.6 }[name] ?? this.loose;
    this.seeking = name === 'pairing';
    if (!joined) this.server.to = 0;
    this.#wake();
  }

  route(path) {
    this.seeking = path === 'checking';
    this.loose = path === 'checking' ? 0.5 : 0;
    this.server.to = path === 'relay' ? 1 : 0;
    this.path = path;
    this.ring = 1;
    this.#wake();
  }

  // Each digit brings the plates closer to lining up.
  typed(n) {
    this.loose = 1 - n * 0.13;
    this.#wake();
  }

  jolt() {
    this.apart.v += 26;
    this.#wake();
  }

  item(item) {
    if (item.state === 'waiting' || item.state === 'failed') return void this.beads.delete(item);
    const bead = this.beads.get(item) || { out: item.dir === 'out', at: 0, to: 0 };
    bead.to = item.state === 'done' ? 1 : clamp(item.moved / Math.max(1, item.size)) * 0.94;
    if (item.state !== 'done' || !bead.over) this.beads.set(item, bead);
    if (item.state === 'done') bead.over = true;
    this.#wake();
  }

  // --------------------------------------------------------------- running

  #wake() {
    if (this.frame || !this.w) return;
    this.last = performance.now();
    this.frame = this.pace.next((t) => this.#tick(t));
  }

  #tick(now) {
    this.frame = 0;
    if (document.hidden) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.5);
    const steps = Math.max(4, Math.ceil(dt / 0.012)); // small steps, however slow the screen is
    this.last = now;
    this.time += dt;
    this.apart.to = this.loose;
    let busy = this.seeking && !this.calm.matches;
    for (const s of [this.apart, this.join, this.server, this.lx, this.px, this.py]) {
      if (this.calm.matches) s.jump();
      else {
        let moving = false;
        for (let i = 0; i < steps; i++) moving = s.step(dt / steps);
        busy ||= moving;
      }
    }
    this.ring *= Math.exp(-dt * 3.2);
    if (this.calm.matches) this.ring = 0;
    if (this.ring > 0.01) busy = true;
    for (const [item, b] of this.beads) {
      b.at = this.calm.matches ? b.to : Math.min(b.to, b.at + dt * (b.over ? 1.7 : 1.2));
      if (b.at >= 1) {
        this.beads.delete(item);
        this.ring = Math.max(this.ring, 0.45);
      }
      if (b.at < b.to || b.at >= 1) busy = true;
    }
    this.#print();
    if (busy) this.frame = this.pace.next((t) => this.#tick(t));
  }

  #size() {
    const { clientWidth: w, clientHeight: h } = this.box;
    if (!w || !h) return;
    Object.assign(this, { w, h, dpr: Math.min(2, devicePixelRatio || 1) });
    const tall = h > w * 1.05;
    const m = tall ? Math.min(30, w * 0.06) : 12;
    const r = tall ? Math.min(w * 0.195, h * 0.125) : Math.min(h * 0.235, w * 0.1);
    this.plan = {
      tall, m, r,
      cell: clamp(w / 72, 5, 9),
      A: { x: w * (tall ? 0.31 : 0.16), y: h * (tall ? 0.415 : 0.53), turn: -0.17 },
      B: { x: w * (tall ? 0.68 : 0.84), y: h * (tall ? 0.665 : 0.53), turn: 0.15 },
      A1: { x: w * (tall ? 0.27 : 0.15), y: h * (tall ? 0.41 : 0.64) },
      B1: { x: w * (tall ? 0.73 : 0.85), y: h * (tall ? 0.8 : 0.64) },
    };
    for (const p of this.plates) {
      for (const c of [p.canvas, p.bed]) Object.assign(c, { width: Math.round(w * this.dpr), height: Math.round(h * this.dpr) });
      for (const c of p.cans) c.key = null;
      this.#makeBed(p);
    }
    this.last = performance.now();
    this.#print();
    this.#wake();
  }

  // The part of a plate that never changes: the flood of ink, the name and the printer's marks.
  #makeBed(p) {
    const { w, h, plan } = this;
    const { m, tall, cell } = plan;
    const ctx = p.bed.getContext('2d');
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = ctx.strokeStyle = p.ink;
    const red = p.ink === RED;
    const [nx, ny] = tall ? [0.32, 0.95] : [0.2, 0.98];
    const tone = (x, y) => {
      const s = (x / w - 0.5) * nx + (y / h - 0.5) * ny;
      return red ? 1 - smooth(-0.2, 0.2, s) : smooth(-0.2, 0.2, s);
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(m, m, w - 2 * m, h - 2 * m);
    ctx.clip();
    dots(ctx, cell, p.angle, [m, m, w - m, h - m], tone);

    // The name is paper left bare, with a shadow in blue.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '100px Shrikhand';
    const size = (100 * w * (tall ? 0.8 : 0.47)) / ctx.measureText('Twocan').width;
    ctx.font = `${size}px Shrikhand`;
    ctx.translate(w / 2, tall ? h * 0.135 + size * 0.36 : h * 0.3 + size * 0.2);
    ctx.rotate(tall ? -0.085 : -0.05);
    const drop = size * 0.055;
    if (!red) for (let i = 1; i <= 6; i++) ctx.fillText('Twocan', (drop * i) / 6, (drop * i) / 5);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillText('Twocan', 0, 0);
    ctx.restore();

    // Printed by both plates, so they show at a glance whether the plates are in line.
    ctx.lineWidth = 1;
    const target = (x, y, s) => {
      ctx.beginPath();
      ctx.arc(x, y, s * 0.55, 0, TAU);
      ctx.moveTo(x - s, y);
      ctx.lineTo(x + s, y);
      ctx.moveTo(x, y - s);
      ctx.lineTo(x, y + s);
      ctx.stroke();
    };
    if (!tall) return;
    const s = m * 0.3;
    for (const [x, y] of [[w / 2, m / 2], [w / 2, h - m / 2], [m / 2, h / 2], [w - m / 2, h / 2]]) target(x, y, s);
    ctx.beginPath();
    for (const x of [m, w - m]) for (const y of [m, h - m]) {
      const sx = x === m ? -1 : 1;
      const sy = y === m ? -1 : 1;
      ctx.moveTo(x, y + sy * m * 0.3);
      ctx.lineTo(x, y + sy * m * 0.85);
      ctx.moveTo(x + sx * m * 0.3, y);
      ctx.lineTo(x + sx * m * 0.85, y);
    }
    ctx.stroke();
    // colour bar: blue, red, then the two together
    const k = m * 0.42;
    [1, 0.6, 0.3].forEach((t, i) => {
      const x = m * 1.6 + (red ? 3.4 : 0) * k + i * k;
      if (t === 1) ctx.fillRect(x, h - m / 2 - k / 2, k, k);
      else {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, h - m / 2 - k / 2, k, k);
        ctx.clip();
        dots(ctx, k / 4, p.angle, [x, h - m / 2 - k / 2, x + k, h - m / 2 + k / 2], () => t);
        ctx.restore();
      }
    });
    ctx.fillRect(m * 1.6 + 6.8 * k, h - m / 2 - k / 2, k, k);
  }

  // ------------------------------------------------------------- one print

  #print() {
    const { w, h, plan, time } = this;
    const j = this.join.at;
    const near = clamp(j, 0, 1.2);
    // where the cans are: standing about, or on their sides with the string pulled tight
    const axis = Math.atan2(plan.B1.y - plan.A1.y, plan.B1.x - plan.A1.x);
    const place = (from, to, turn) => ({ x: mix(from.x, to.x, near), y: mix(from.y, to.y, near), turn: mix(from.turn, turn, near) });
    // and further apart when the server has to fit between them
    const room = plan.tall ? this.server.at * near : 0;
    const [A1, B1] = [plan.A1, plan.B1].map((c, i) => ({ x: c.x + (i ? 1 : -1) * room * w * 0.05, y: c.y + (i ? 1 : -1) * room * h * (i ? 0.075 : 0.02) }));
    const A = place(plan.A, A1, axis - Math.PI / 2);
    const B = place(plan.B, B1, axis + Math.PI / 2);
    this.string = this.#string(A, B, near);

    const off = this.apart.at * Math.min(11, w * 0.017, h * 0.02);
    const seek = this.seeking && !this.calm.matches ? 1 : 0;
    const still = clamp(this.apart.at);
    this.plates.forEach((p, i) => {
      const side = i ? 1 : -1;
      const x = side * (off * 0.55 + seek * Math.sin(time * 2.3) * 5 + this.px.at * 2.2 * still);
      const y = side * (off * -0.42 + seek * Math.cos(time * 3.1) * 4 + this.py.at * 2.2 * still);
      p.canvas.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${(side * this.apart.at * 0.22).toFixed(3)}deg)`;
      this.#plate(p, A, B);
    });
  }

  #plate(p, A, B) {
    const { ctx } = p;
    const { w, h, plan } = this;
    const blue = p.ink === BLUE;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(p.bed, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = ctx.strokeStyle = p.ink;

    // string, in both inks
    ctx.lineWidth = Math.max(3, plan.r * 0.07);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const looking = this.join.to === 1 && this.path === 'checking';
    ctx.setLineDash(looking ? [0.1, plan.r * 0.15] : []);
    ctx.lineDashOffset = -this.time * 30;
    ctx.beginPath();
    this.string.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    // a thin line of bare paper on each side keeps it clear of the dots
    const thick = ctx.lineWidth;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = thick + Math.max(2.5, thick * 0.5);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = thick;
    ctx.stroke();
    ctx.setLineDash([]);

    this.#can(p, A, blue, ['THIS', 'DEVICE']);
    this.#can(p, B, !blue, ['OTHER', 'DEVICE']);
    if (this.server.at > 0.02) this.#box(p, this.#along(0.5), this.server.at);
    for (const b of this.beads.values()) {
      const [x, y] = this.#along(b.out ? b.at : 1 - b.at);
      const r = plan.r * 0.2;
      circle(ctx, x, y, r + 3, 'destination-out');
      if (b.out === blue) circle(ctx, x, y, r, 'source-over');
    }

    // ink never takes perfectly
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = p.specks ||= ctx.createPattern(this.grain[blue ? 0 : 1], 'repeat');
    ctx.fillRect(plan.m, plan.m, w - 2 * plan.m, h - 2 * plan.m);
    ctx.globalCompositeOperation = 'source-over';
  }

  // A can standing still is drawn once and kept. It is a couple of thousand dots.
  #can(p, at, own, words) {
    const { ctx } = p;
    const { r } = this.plan;
    const was = p.cans[own ? 0 : 1];
    const key = [at.x, at.y, at.turn, this.lx.at].map((n) => n.toFixed(3)).join();
    if (was.key !== key) {
      Object.assign(was, { key, kept: false });
      return this.#shade(ctx, p.angle, at, own, words);
    }
    const reach = Math.ceil(r * 1.9);
    const [x, y] = [at.x - reach, at.y - reach].map((n) => Math.round(n * this.dpr) / this.dpr);
    if (!was.kept) {
      was.pic ||= document.createElement('canvas');
      was.pic.width = was.pic.height = 2 * reach * this.dpr;
      const pen = was.pic.getContext('2d');
      pen.setTransform(this.dpr, 0, 0, this.dpr, -x * this.dpr, -y * this.dpr);
      pen.fillStyle = pen.strokeStyle = p.ink;
      this.#shade(pen, p.angle, at, own, words);
      was.kept = true;
    }
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(at.turn);
    ctx.globalCompositeOperation = 'destination-out';
    this.#outline(ctx);
    ctx.fill();
    ctx.restore();
    ctx.drawImage(was.pic, x, y, 2 * reach, 2 * reach);
  }

  #outline(ctx) {
    const { r } = this.plan;
    const hh = r * 1.14;
    const ry = r * 0.27;
    ctx.beginPath();
    ctx.moveTo(-r, -hh);
    ctx.lineTo(-r, hh);
    ctx.ellipse(0, hh, r, ry, 0, Math.PI, 0, true);
    ctx.lineTo(r, -hh);
    ctx.ellipse(0, -hh, r, ry, 0, 0, Math.PI, true);
    ctx.closePath();
  }

  // Own ink shades the can. The other plate leaves a hole for it, and both print the dark parts.
  #shade(ctx, angle, at, own, words) {
    const { r, cell } = this.plan;
    const hh = r * 1.14;
    const ry = r * 0.27;
    const body = () => this.#outline(ctx);
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(at.turn);
    ctx.globalCompositeOperation = 'destination-out';
    body();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    const cos = Math.cos(at.turn);
    const sin = Math.sin(at.turn);

    if (own) {
      ctx.save();
      body();
      ctx.clip();
      // Dots keep to the plate's own grid while the can turns underneath them.
      ctx.rotate(-at.turn);
      ctx.translate(-at.x, -at.y);
      const reach = Math.hypot(r, hh + ry);
      const light = this.lx.at;
      dots(ctx, cell * 0.72, angle, [at.x - reach, at.y - reach, at.x + reach, at.y + reach], (x, y) => {
        const dx = x - at.x;
        const dy = y - at.y;
        const u = (dx * cos + dy * sin) / r;
        if (Math.abs(u) > 1.02) return 0;
        const v = -dx * sin + dy * cos - ry * Math.sqrt(Math.max(0, 1 - u * u));
        const lit = Math.max(0, Math.cos(Math.asin(clamp(u, -1, 1)) - light));
        const back = Math.max(0, Math.cos(Math.asin(clamp(u, -1, 1)) + 1.25)) ** 6;
        const label = v > -hh * 0.62 && v < hh * 0.62;
        if (label) return (1 - lit ** 0.7) * 0.8;
        const rib = 0.16 * Math.sin((v / r) * 34);
        return clamp(1.02 - lit ** 2.2 * 1.02 - back * 0.3 + rib * lit, 0.02, 1);
      });
      ctx.restore();
    }

    // label edges and words
    const band = (y, t) => {
      ctx.beginPath();
      ctx.ellipse(0, y, r, ry, 0, Math.PI, 0, true);
      ctx.ellipse(0, y + t, r, ry, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();
    };
    if (own) {
      band(-hh * 0.62, r * 0.13);
      band(hh * 0.5, r * 0.13);
      ctx.save();
      if (cos < 0) ctx.rotate(Math.PI);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const lift = cos < 0 ? -r * 0.2 : r * 0.26;
      ctx.font = `900 ${r * 0.72}px "Sofia Sans Extra Condensed", sans-serif`;
      ctx.fillText(words[0], 0, lift - r * 0.04, r * 1.7);
      ctx.font = `900 ${r * 0.4}px "Sofia Sans Extra Condensed", sans-serif`;
      ctx.fillText(words[1], 0, lift + r * 0.33, r * 1.7);
      ctx.restore();
    }
    // the open end: both inks inside, bare metal round the lip
    ctx.beginPath();
    ctx.ellipse(0, -hh, r * 0.86, ry * 0.8, 0, 0, TAU);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.028);
    ctx.beginPath();
    ctx.ellipse(0, -hh, r, ry, 0, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, hh, r, ry, 0, Math.PI, 0, true);
    ctx.stroke();
    ctx.restore();
  }

  // The server, when it has to stand in the middle.
  #box(p, [x, y], grow) {
    const { ctx } = p;
    const { r } = this.plan;
    const bw = r * 1.24;
    const bh = r * 0.86;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(grow, grow);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillRect(-bw / 2 - 5, -bh / 2 - 5, bw + 10, bh + 10);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.font = `900 ${r * 0.4}px "Sofia Sans Extra Condensed", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('SERVER', 0, r * 0.02, bw * 0.84);
    for (let i = 0; i < 3; i++) ctx.fillRect(-bw * 0.36, r * (0.13 + i * 0.085), bw * (i === 2 ? 0.4 : 0.72), r * 0.035);
    ctx.restore();
  }

  #string(A, B, near) {
    const { r } = this.plan;
    const end = (c) => [c.x - Math.sin(c.turn) * r * 1.4, c.y + Math.cos(c.turn) * r * 1.4];
    const [ax, ay] = end(A);
    const [bx, by] = end(B);
    const pull = r * mix(2.3, 0.4, clamp(near));
    const slack = 1 - clamp(near);
    const floor = this.h + (this.plan.tall ? -this.plan.m * 0.4 : r * 0.1); // the loop stays on the sheet
    const c1 = [ax - Math.sin(A.turn) * pull * 0.5 - slack * r * 0.9, Math.min(floor, ay + Math.cos(A.turn) * pull)];
    const c2 = [bx - Math.sin(B.turn) * pull * 0.5 - slack * r * 1.5, Math.min(floor, by + Math.cos(B.turn) * pull * 0.75)];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    const shake = this.ring * r * 0.22 * Math.cos(this.time * 46);
    const out = [];
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const q = 1 - t;
      const f = [q * q * q, 3 * q * q * t, 3 * q * t * t, t * t * t];
      const wob = Math.sin(t * Math.PI) * shake;
      out.push([f[0] * ax + f[1] * c1[0] + f[2] * c2[0] + f[3] * bx + nx * wob, f[0] * ay + f[1] * c1[1] + f[2] * c2[1] + f[3] * by + ny * wob]);
    }
    return out;
  }

  #along(t) {
    const x = clamp(t) * (this.string.length - 1);
    const i = Math.min(this.string.length - 2, Math.floor(x));
    const [a, b] = [this.string[i], this.string[i + 1]];
    return [mix(a[0], b[0], x - i), mix(a[1], b[1], x - i)];
  }
}

function circle(ctx, x, y, r, how) {
  ctx.globalCompositeOperation = how;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

// Fills a box with dots on a tilted grid. tone(x, y) says how much ink each spot wants.
function dots(ctx, cell, angle, [x0, y0, x1, y1], tone) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const reach = Math.hypot(x1 - x0, y1 - y0) / 2 + cell;
  // Lined up to the sheet, not to the box, so dots don't crawl when the box moves.
  const gu = Math.floor((cx * cos + cy * sin - reach) / cell);
  const gv = Math.floor((-cx * sin + cy * cos - reach) / cell);
  const n = Math.ceil((2 * reach) / cell) + 1;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    for (let k = 0; k <= n; k++) {
      const u = (gu + i) * cell;
      const v = (gv + k) * cell;
      const x = u * cos - v * sin;
      const y = u * sin + v * cos;
      if (x < x0 - cell || x > x1 + cell || y < y0 - cell || y > y1 + cell) continue;
      const t = tone(x, y);
      if (t < 0.015) continue;
      const r = cell * 0.74 * Math.sqrt(t);
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, TAU);
    }
  }
  ctx.fill();
}

// Specks where the paper shows through, a different set for each plate.
function grain() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return [0, 1].map(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 311, height: 311 });
    const g = c.getContext('2d');
    for (let i = 0; i < 1500; i++) {
      g.globalAlpha = 0.12 + rnd() * 0.5;
      const s = 0.5 + rnd() ** 6 * 2.4;
      g.fillRect(rnd() * 311, rnd() * 311, s, s);
    }
    return c;
  });
}
