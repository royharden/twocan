// Draws the two cans and the string with WebGL, and makes them behave. No library: the scene is
// small enough that the shapes, the lighting and the string's physics all fit in these files.
import { CAN, block, can } from './shapes.js';
import { FLOOR_FRAG, FLOOR_VERT, SOLID_FRAG, SOLID_VERT } from './shaders.js';

const LINKS = 56; // pieces of string
const SMOOTH = 3; // drawn rings per piece
const ROUND = 9;
const THICK = 0.052;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const dark = matchMedia('(prefers-color-scheme: dark)');

const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const THEMES = {
  light: { wall: linear('#f9b233'), floor: linear('#ee9a10'), shade: linear('#5a1a04') },
  dark: { wall: linear('#4b1a40'), floor: linear('#35102e'), shade: linear('#0a0208') },
};

// ------------------------------------------------------------ small maths

const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function look(eye, at) {
  const z = unit([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]);
  const x = unit(cross([0, 1, 0], z));
  const y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}

/** Turn about the can's own axis, then tip it over, then swing it to face a little sideways. */
function pose(at, spin, tip, yaw) {
  const [cs, ss, ct, st, cy, sy] = [Math.cos(spin), Math.sin(spin), Math.cos(tip), Math.sin(tip), Math.cos(yaw), Math.sin(yaw)];
  const col = (x, y, z) => {
    let [a, b, c] = [x * cs + z * ss, y, -x * ss + z * cs];
    [a, b] = [a * ct - b * st, a * st + b * ct];
    [a, c] = [a * cy + c * sy, -a * sy + c * cy];
    return [a, b, c, 0];
  };
  return new Float32Array([...col(1, 0, 0), ...col(0, 1, 0), ...col(0, 0, 1), ...at, 1]);
}

class Spring {
  constructor(value, stiff, damp) {
    Object.assign(this, { value, to: value, speed: 0, stiff, damp });
  }
  step(dt) {
    this.speed += ((this.to - this.value) * this.stiff - this.speed * this.damp) * dt;
    this.value += this.speed * dt;
  }
  settle() {
    this.value = this.to;
    this.speed = 0;
  }
}

// ----------------------------------------------------------------- labels

/** The paper label that wraps round a can. */
class Label {
  constructor(gl, look) {
    this.gl = gl;
    this.look = look;
    this.canvas = Object.assign(document.createElement('canvas'), { width: 2048, height: 512 });
    this.tex = gl.createTexture();
    this.digits = null;
    this.words = null;
  }

  draw() {
    const { gl, canvas, look: { paper, ink, band, bandInk, top, foot } } = this;
    const c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = paper;
    c.fillRect(0, 0, 2048, 512);
    c.fillStyle = band;
    c.fillRect(0, 0, 2048, 66);
    c.fillRect(0, 446, 2048, 66);
    c.fillRect(0, 76, 2048, 5);
    c.fillRect(0, 431, 2048, 5);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillStyle = bandInk;
    c.font = "800 expanded 38px Archivo, Arial, sans-serif";
    for (let i = 0; i < 3; i++) {
      c.fillText(top, 341 + 683 * i, 47);
      c.fillText(foot, 341 + 683 * i, 493);
    }
    c.fillStyle = ink;
    if (this.words) {
      // Drawn sideways, because the can is lying down when these show.
      c.translate(1024, 256);
      c.rotate((this.words.turn * Math.PI) / 2);
      c.font = "900 expanded 104px Archivo, Arial, sans-serif";
      this.words.lines.forEach((l, i) => c.fillText(l, 0, -18 + i * 108, 320));
    } else {
      const d = (this.digits || '').padEnd(6, '·');
      c.font = "900 expanded 206px Archivo, Arial, sans-serif";
      for (let i = 0; i < 6; i++) {
        c.globalAlpha = d[i] === '·' ? 0.4 : 1;
        c.fillText(d[i], 1024 + ((i % 3) - 1) * 168, i < 3 ? 246 : 418);
      }
      c.globalAlpha = 1;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const best = gl.getExtension('EXT_texture_filter_anisotropic');
    if (best) gl.texParameterf(gl.TEXTURE_2D, best.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }
}

// ------------------------------------------------------------------ scene

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('no WebGL');
    this.gl = gl;
    this.solid = this.#program(SOLID_VERT, SOLID_FRAG);
    this.floor = this.#program(FLOOR_VERT, FLOOR_FRAG);
    this.canShape = this.#shape(can());
    this.boxShape = this.#shape(block(1.5, 0.92, 1.0, 0.13));
    this.floorShape = this.#shape({ data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), index: new Uint16Array([0, 1, 2, 1, 3, 2]) }, 2);
    this.#makeString();

    const side = (sign, look2) => ({
      sign,
      tip: new Spring(0, 55, 8.5), // 0 standing, 1 lying with its end toward the other can
      spin: new Spring(0, 34, 7),
      shake: new Spring(0, 420, 9),
      squash: new Spring(0, 320, 15),
      apart: new Spring(2.4, 40, 11),
      label: new Label(gl, look2),
    });
    this.cans = [
      side(-1, { paper: '#fff3da', ink: '#26060f', band: '#d42a1a', bandInk: '#fff3da', top: 'THIS DEVICE', foot: 'WORKS ONCE' }),
      side(1, { paper: '#d42a1a', ink: '#fff3da', band: '#26060f', bandInk: '#fff3da', top: 'OTHER DEVICE', foot: 'TYPE ITS CODE' }),
    ];
    this.server = new Spring(0, 90, 11);
    this.slack = new Spring(1.22, 60, 11);
    this.sway = [0, 0];
    this.gaze = [0, 0];
    this.beads = [];
    this.moved = new Map();
    this.now = 'home';
    this.where = 'checking';
    this.cut = false;
    this.clock = 0;
    this.ease = 1; // less than 1 when the graphics chip needs help
    this.stalls = 0;
    this.stuck = 0;
    this.lag = 17;
    this.#size();
    this.#listen();
    this.redraw();
    this.#fall();
  }

  #program(vs, fs) {
    const { gl } = this;
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, text);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) {
      const { name } = gl.getActiveUniform(p, i);
      at[name.replace('[0]', '')] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  }

  #shape({ data, index }, size = 8, usage = this.gl.STATIC_DRAW) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    const parts = size === 2 ? [[0, 2, 0]] : [[0, 3, 0], [1, 3, 12], [2, 2, 24]];
    for (const [i, n, offset] of parts) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, size * 4, offset);
    }
    gl.bindVertexArray(null);
    return { vao, buffer, count: index.length };
  }

  #makeString() {
    this.nodes = Array.from({ length: LINKS + 1 }, (_, i) => {
      const x = -2.4 + (4.8 * i) / LINKS;
      return { p: [x, 2.4, 0], q: [x, 2.4, 0] };
    });
    const rings = LINKS * SMOOTH + 1;
    const index = [];
    for (let j = 0; j < rings - 1; j++) {
      for (let i = 0; i < ROUND; i++) {
        const p = j * (ROUND + 1) + i;
        index.push(p, p + ROUND + 1, p + 1, p + 1, p + ROUND + 1, p + ROUND + 2);
      }
    }
    this.tube = new Float32Array(rings * (ROUND + 1) * 8);
    this.string = this.#shape({ data: this.tube, index: new Uint16Array(index) }, 8, this.gl.DYNAMIC_DRAW);
  }

  // ------------------------------------------------- what the page tells us

  redraw() {
    for (const c of this.cans) c.label.draw();
    this.wake();
  }

  code(digits) {
    const [mine] = this.cans;
    if (mine.label.digits === digits) return;
    mine.label.digits = digits;
    // The can turns once and comes round with the new number on it.
    clearTimeout(this.turning);
    if (digits && !calm.matches) {
      mine.spin.value -= 2 * Math.PI;
      this.turning = setTimeout(() => this.redraw(), 90);
    } else this.redraw();
    this.wake();
  }

  typed(digits) {
    const [, theirs] = this.cans;
    if (theirs.label.digits === digits) return;
    if (digits.length > (theirs.label.digits || '').length) theirs.squash.speed = 2.6;
    theirs.label.digits = digits;
    this.redraw();
  }

  refused(joining) {
    this.cans[joining ? 1 : 0].shake.speed = 9;
    this.wake();
  }

  state(name) {
    this.now = name;
    const together = name === 'pairing' || name === 'paired';
    this.cut = name === 'ended';
    for (const [i, c] of this.cans.entries()) {
      c.tip.to = together ? 1 : 0;
      c.label.words = together ? { turn: i ? 1 : -1, lines: i ? ['OTHER', 'DEVICE'] : ['THIS', 'DEVICE'] } : null;
      if (name === 'pairing') c.tip.speed = 1.2 + i * 0.7;
      if (name === 'ended') c.label.digits = null;
    }
    this.#tension();
    this.redraw();
    this.#fall();
  }

  route(path) {
    if (path === 'local' && this.where !== 'local') for (const n of this.nodes) n.q[1] += 0.03; // a twang as it goes tight
    this.where = path;
    this.#tension();
    this.wake();
    this.#fall();
  }

  #tension() {
    const tight = this.now === 'paired' && this.where !== 'checking';
    this.slack.to = this.now === 'home' ? 1.22 : tight ? 0.985 : 1.16;
    this.server.to = this.now === 'paired' && this.where === 'relay' ? 1 : 0;
  }

  /** Something is crossing: send beads along the string, thicker for bigger things. */
  item(item) {
    const before = this.moved.get(item) || 0;
    const portion = item.size ? (item.moved - before) / item.size : 1;
    const starts = item.state === 'moving' && !this.moved.has(item);
    if (starts || (item.state === 'moving' && portion > 0.04) || (item.state === 'done' && portion > 0.04)) {
      this.moved.set(item, item.moved);
      // They keep their distance, so a fast file reads as a row of beads and not as one lump.
      const crowded = this.beads.some((b) => b.way === (item.dir === 'out' ? 1 : -1) && (b.way > 0 ? b.u : 1 - b.u) < 0.07);
      if (!crowded && this.beads.length < 14) {
        this.beads.push({ u: item.dir === 'out' ? 0 : 1, way: item.dir === 'out' ? 1 : -1, big: Math.min(2.1, 0.8 + Math.log10(1 + item.size) * 0.17) });
      }
    }
    if (item.state === 'done' || item.state === 'failed') this.moved.delete(item);
    this.wake();
  }

  // -------------------------------------------------------------- behaviour

  #listen() {
    const { canvas } = this;
    this.sized = new ResizeObserver(() => {
      this.#size();
      this.#fall();
      this.wake();
    });
    this.sized.observe(canvas);
    this.seen = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.wake();
    });
    this.visible = true;
    this.seen.observe(canvas);
    dark.addEventListener('change', () => this.wake());
    document.addEventListener('visibilitychange', () => this.wake());
    canvas.addEventListener('webglcontextlost', () => document.body.classList.add('no-3d'));

    let last = null;
    addEventListener('pointermove', (e) => {
      if (calm.matches) return;
      const r = canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 2 - 1;
      const y = 1 - ((e.clientY - r.top) / r.height) * 2;
      this.gaze = [Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y))];
      const here = this.#atString(x, y);
      if (this.held) {
        this.held.spin.value += (e.clientX - this.held.x) * 0.012;
        this.held.x = e.clientX;
      } else if (last && Math.abs(x) < 1 && Math.abs(y) < 1) this.#pluck(last, here);
      last = here;
      this.wake();
    }, { passive: true });
    canvas.addEventListener('pointerdown', (e) => {
      if (calm.matches || e.pointerType === 'touch') return;
      const r = canvas.getBoundingClientRect();
      const at = this.#atString(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      const c = this.cans.find((k) => Math.abs(at[0] - k.sign * k.apart.value) < 1.3 && at[1] > -0.2 && at[1] < 2.8);
      if (c) this.held = Object.assign(c, { x: e.clientX });
    });
    addEventListener('pointerup', () => (this.held = null));
  }

  /** Where a point on the screen meets the plane the string hangs in. */
  #atString(x, y) {
    const { eye, right, up, ahead, tanX, tanY, lift } = this.camera || this.#camera();
    const d = [0, 1, 2].map((i) => ahead[i] + right[i] * x * tanX + up[i] * (y - lift) * tanY);
    const t = -eye[2] / d[2];
    return [eye[0] + d[0] * t, eye[1] + d[1] * t];
  }

  #pluck(from, to) {
    const push = [to[0] - from[0], to[1] - from[1]];
    const speed = Math.hypot(...push);
    if (speed < 0.01 || speed > 3) return;
    for (const n of this.nodes) {
      const near = Math.hypot(n.p[0] - to[0], n.p[1] - to[1]);
      if (near > 0.45) continue;
      const k = (1 - near / 0.45) * 0.3;
      n.q[0] -= Math.max(-0.12, Math.min(0.12, push[0] * k));
      n.q[1] -= Math.max(-0.12, Math.min(0.12, push[1] * k));
    }
  }

  #size() {
    const { canvas } = this;
    const sharp = Math.min(devicePixelRatio || 1, 2) * this.ease;
    const w = Math.max(1, Math.round(canvas.clientWidth * sharp));
    const h = Math.max(1, Math.round(canvas.clientHeight * sharp));
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const wide = w / h;
    this.wide = wide;
    for (const c of this.cans) c.apart.to = Math.max(1.42, Math.min(3.15, wide * 1.28));
  }

  /** With reduced motion there is no movement: work out where everything rests, then draw once. */
  #fall() {
    if (!calm.matches) return;
    for (const s of this.#springs()) s.settle();
    this.beads = [];
    for (let i = 0; i < 400; i++) this.#swing(1 / 120);
  }

  #springs() {
    return [this.server, this.slack, ...this.cans.flatMap((c) => [c.tip, c.spin, c.shake, c.squash, c.apart])];
  }

  /** How far a can stands from the middle. Lying down they need more room for the string. */
  #out(c) {
    const apart = c.apart.value;
    return apart + c.tip.value * Math.max(0.28 * Math.min(1, this.wide / 1.6), 2.15 - apart);
  }

  #place(c) {
    const tip = c.tip.value * (Math.PI / 2);
    const [s, k] = [Math.abs(Math.sin(tip)), Math.abs(Math.cos(tip))];
    const y = (CAN.height / 2) * k + 1.03 * s;
    const yaw = -c.sign * (0.3 * c.tip.value + 0.1 * (1 - c.tip.value));
    const squash = c.squash.value;
    const out = this.#out(c);
    const m = pose([c.sign * out + c.shake.value, y, 0], c.spin.value, c.sign * tip, yaw);
    const wide = 1 + squash * 0.5;
    for (let i = 0; i < 3; i++) {
      m[i] *= wide;
      m[8 + i] *= wide;
      m[4 + i] *= 1 - squash;
    }
    m[13] -= squash * (CAN.height / 2) * k;
    c.model = m;
    c.knot = [0, 1, 2].map((i) => m[12 + i] + m[4 + i] * CAN.lid);
    c.lift = 0;
    c.foot = 1.02 + 0.28 * s;
  }

  #swing(dt) {
    const { nodes } = this;
    for (const c of this.cans) this.#place(c);
    const [a, b] = this.cans.map((c) => c.knot);
    const span = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const piece = (span * this.slack.value) / LINKS;
    const drag = Math.exp(-dt * (this.now === 'paired' ? 2.4 : 1.6));
    for (const n of nodes) {
      for (let k = 0; k < 3; k++) {
        const v = (n.p[k] - n.q[k]) * drag;
        n.q[k] = n.p[k];
        n.p[k] += v - (k === 1 ? 9 * dt * dt : 0);
      }
    }
    const box = this.server.value > 0.3;
    const mid = LINKS / 2;
    const passes = this.slack.to < 1 ? 60 : 26;
    for (let pass = 0; pass < passes; pass++) {
      nodes[0].p = [...a];
      if (!this.cut) nodes[LINKS].p = [...b];
      if (box) {
        const m = nodes[mid].p;
        m[0] *= 0.5;
        m[1] += (this.#boxY() - m[1]) * 0.6;
        m[2] += ((a[2] + b[2]) / 2 - m[2]) * 0.6;
      }
      // Alternate the direction so that neither end of the string is favoured.
      for (let j = 0; j < LINKS; j++) {
        const i = pass % 2 ? LINKS - 1 - j : j;
        const p = nodes[i].p;
        const q = nodes[i + 1].p;
        const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const len = Math.hypot(...d) || 1e-6;
        const k = ((len - piece) / len) * 0.5;
        for (let x = 0; x < 3; x++) {
          p[x] += d[x] * k;
          q[x] -= d[x] * k;
        }
      }
      if (pass % 4 === 0) for (const n of nodes) this.#keepOut(n.p);
    }
  }

  /** The string rests on the floor and over the cans instead of passing through them. */
  #keepOut(p) {
    if (p[1] < THICK) p[1] = THICK;
    for (const c of this.cans) {
      const m = c.model;
      const d = [p[0] - m[12], p[1] - m[13], p[2] - m[14]];
      const along = d[0] * m[4] + d[1] * m[5] + d[2] * m[6];
      const top = CAN.height / 2 + THICK * 0.8;
      if (Math.abs(along) > top) continue;
      const side = [0, 1, 2].map((i) => d[i] - m[4 + i] * along);
      const r = Math.hypot(...side);
      const R = CAN.radius + 0.04 + THICK;
      if (r > R) continue;
      const lidded = r < 0.9 ? CAN.lid + THICK * 0.6 : top; // the lid sits lower than the rim
      if (along > lidded) continue;
      const [upBy, outBy] = [lidded - along, R - r];
      if (upBy < outBy * 1.4 || r < 1e-4) for (let i = 0; i < 3; i++) p[i] += m[4 + i] * upBy;
      else for (let i = 0; i < 3; i++) p[i] += (side[i] / r) * outBy;
    }
  }

  #boxY() {
    return 1.03;
  }

  // ---------------------------------------------------------------- drawing

  #camera() {
    const wide = this.wide || 1.5;
    const tall = Math.max(0, Math.min(1, (1.35 - wide) / 0.5)); // 1 when the stage is a tall column
    const half = Math.tan((13 * Math.PI) / 180);
    const reach = this.#out(this.cans[0]) + 1.42 - 0.04 * this.cans[0].tip.value;
    const far = Math.max(reach / (half * wide), 1.95 / half) + 1;
    const [gx, gy] = this.sway;
    const turn = gx * 0.13;
    const rise = 0.17 + gy * -0.05;
    const at = [0, 1.1, 0];
    const eye = [far * Math.sin(turn) * Math.cos(rise), at[1] + far * Math.sin(rise), far * Math.cos(turn) * Math.cos(rise)];
    const lift = -0.2 + tall * 0.2; // higher in a column, clear of the words under it
    const near = 1;
    const deep = 60;
    const view = look(eye, at);
    const lens = new Float32Array([1 / (half * wide), 0, 0, 0, 0, 1 / half, 0, 0, 0, -lift, (deep + near) / (near - deep), -1, 0, 0, (2 * deep * near) / (near - deep), 0]);
    const ahead = unit([at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]);
    const right = unit(cross(ahead, [0, 1, 0]));
    this.camera = { eye, right, up: cross(right, ahead), ahead, tanX: half * wide, tanY: half, lift, view: mul(lens, view) };
    return this.camera;
  }

  /** Wraps a round tube with a twist in it along the smoothed string. */
  #weave() {
    const { nodes, tube } = this;
    const at = (i) => nodes[Math.max(0, Math.min(LINKS, i))].p;
    const rings = LINKS * SMOOTH + 1;
    let o = 0;
    let run = 0;
    let before = null;
    for (let j = 0; j < rings; j++) {
      const i = Math.min(LINKS - 1, Math.floor(j / SMOOTH));
      const t = j / SMOOTH - i;
      const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const p = [0, 0, 0];
      const d = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const [a, b, c] = [2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k], -p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k], p2[k] - p0[k]];
        p[k] = 0.5 * (2 * p1[k] + c * t + a * t * t + b * t * t * t);
        d[k] = 0.5 * (c + 2 * a * t + 3 * b * t * t);
      }
      if (before) run += Math.hypot(p[0] - before[0], p[1] - before[1], p[2] - before[2]);
      before = p;
      const dir = unit(d);
      const side = unit(cross(Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], dir));
      const up = cross(dir, side);
      const u = j / (rings - 1);
      let bulge = 0;
      for (const b of this.beads) bulge = Math.max(bulge, b.big * Math.exp(-(((u - b.u) / 0.022) ** 2)));
      let fat = THICK * (1 + bulge);
      if (u < 0.012 || u > 0.988) fat += THICK * 0.9; // the knots
      for (let k = 0; k <= ROUND; k++) {
        const a = (k / ROUND) * 2 * Math.PI;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        for (let x = 0; x < 3; x++) {
          const n = side[x] * c + up[x] * s;
          tube[o + x] = p[x] + n * fat;
          tube[o + 3 + x] = n;
        }
        tube[o + 6] = run;
        tube[o + 7] = k / ROUND;
        o += 8;
      }
    }
  }

  #draw() {
    const { gl, solid, floor, cans, canvas } = this;
    const theme = dark.matches ? THEMES.dark : THEMES.light;
    const { view, eye } = this.#camera();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(floor.p);
    gl.uniformMatrix4fv(floor.at.uView, false, view);
    gl.uniform3fv(floor.at.uShade, theme.shade);
    const there = Math.max(0, Math.min(1, this.server.value));
    gl.uniform4fv(floor.at.uThing, [...cans.flatMap((c) => [c.model[12], c.model[14], c.foot, 1]), 0, 0, 0.75 * there, there]);
    gl.uniform3fv(floor.at.uLift, [0, 0, 0.6]);
    gl.bindVertexArray(this.floorShape.vao);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.useProgram(solid.p);
    gl.uniformMatrix4fv(solid.at.uView, false, view);
    gl.uniform3fv(solid.at.uEye, eye);
    gl.uniform3fv(solid.at.uWall, theme.wall);
    gl.uniform3fv(solid.at.uFloor, theme.floor);
    gl.uniform3fv(solid.at.uShade, theme.shade);
    gl.uniform1f(solid.at.uTime, calm.matches ? 0 : this.clock);
    gl.uniform1i(solid.at.uLabel, 0);

    this.#weave();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.string.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.tube);
    const still = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const thing = (shape, model, kind) => {
      gl.uniformMatrix4fv(solid.at.uModel, false, model);
      gl.uniform1i(solid.at.uKind, kind);
      gl.uniform1f(solid.at.uFlat, kind === 3 ? 1 : 0);
      gl.bindVertexArray(shape.vao);
      gl.drawElements(gl.TRIANGLES, shape.count, gl.UNSIGNED_SHORT, 0);
    };
    thing(this.string, still, 3);
    for (const c of cans) {
      gl.bindTexture(gl.TEXTURE_2D, c.label.tex);
      thing(this.canShape, c.model, 0);
    }
    thing(this.string, still, 1);
    if (there > 0.02) {
      const s = this.server.value;
      thing(this.boxShape, new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, this.#boxY(), -0.35, 1]), 2);
    }
    gl.bindVertexArray(null);
  }

  /** Keeps drawing for a while after anything happens, then rests to save the battery. */
  wake(ms = 5000) {
    if (this.gone) return;
    this.until = performance.now() + ms;
    if (this.looping || !this.visible || document.hidden) return;
    this.looping = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.#frame(t));
  }

  /** A slow graphics chip gets a softer picture instead of a jerky one. */
  #pace(ms) {
    // Still crawling with the softest picture: this machine draws 3D on its processor, and the
    // page needs that more than the cans do. The flat drawing takes over.
    this.stuck = this.ease < 0.4 && ms > 240 ? this.stuck + (ms > 700 ? 3 : 1) : 0;
    if (this.stuck > 7) {
      this.gone = true;
      document.body.classList.add('no-3d');
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
      return;
    }
    this.stalls = ms > 140 ? this.stalls + (ms > 700 ? 2 : 1) : 0; // in a row: one hiccup is nothing
    if (this.stalls > 2 && this.ease > 0.4) {
      this.ease = 0.38;
      this.#size();
    }
    this.lag += (Math.min(ms, 200) - this.lag) * 0.12;
    if (this.lag < 34 || this.ease < 0.4 || this.clock < 0.4) return;
    this.ease *= 0.72;
    this.lag = 17;
    this.#size();
  }

  #frame(t) {
    if (!this.visible || document.hidden || (t > this.until && !this.beads.length)) {
      this.looping = false;
      return;
    }
    const dt = Math.min(0.2, Math.max(0.001, (t - this.last) / 1000));
    this.#pace(t - this.last);
    if (this.gone) return;
    this.last = t;
    this.clock += dt;
    if (!calm.matches) {
      const steps = Math.max(2, Math.ceil(dt / 0.017)); // small steps, however slow the screen is
      for (let s = 0; s < 2; s++) this.sway[s] += (this.gaze[s] - this.sway[s]) * Math.min(1, dt * 4);
      for (let i = 0; i < steps; i++) {
        for (const s of this.#springs()) s.step(dt / steps);
        this.#swing(dt / steps);
      }
      for (const b of this.beads) b.u += b.way * dt * 1.05;
      this.beads = this.beads.filter((b) => {
        if (b.u > -0.02 && b.u < 1.02) return true;
        this.cans[b.way > 0 ? 1 : 0].squash.speed += 1.1 * b.big; // it lands with a small bump
        return false;
      });
    }
    this.#draw();
    if (calm.matches) {
      this.looping = false;
      return;
    }
    // With no graphics chip at all, leave the rest of the page time to work.
    if (this.ease < 0.4 && this.lag > 50) setTimeout(() => requestAnimationFrame((n) => this.#frame(n)), 90);
    else requestAnimationFrame((n) => this.#frame(n));
  }
}
