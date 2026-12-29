// Shapes the string can take, each one a single stroke. A shape is a list of points spaced
// evenly along it, with a mark on the parts that run behind the page.

// Digits in a box 60 wide and 100 tall, each drawn without lifting the pen.
const DIGITS = [
  'M30 0C12 0 2 21 2 50C2 79 12 100 30 100C48 100 58 79 58 50C58 21 48 0 30 0',
  'M10 25C22 20 31 11 36 0L36 100',
  'M4 28C4 11 15 0 30 0C46 0 56 11 56 27C56 40 48 50 36 63L2 100L60 100',
  'M5 19C9 7 18 0 30 0C45 0 54 10 54 24C54 38 44 46 28 46C46 46 58 56 58 73C58 90 46 100 29 100C15 100 5 93 1 80',
  'M45 100L45 0L0 69L62 69',
  'M54 0L13 0L8 45C14 40 21 37 30 37C47 37 58 49 58 68C58 87 46 100 28 100C15 100 6 94 1 83',
  'M47 1C24 12 2 40 2 69C2 88 14 100 30 100C46 100 58 87 58 69C58 51 46 39 31 39C16 39 5 50 3 66',
  'M1 0L58 0L21 100',
  'M30 46C15 43 6 35 6 23C6 9 16 0 30 0C44 0 54 9 54 23C54 35 45 43 30 46C13 50 2 59 2 74C2 90 13 100 30 100C47 100 58 90 58 74C58 59 47 50 30 46',
  'M57 34C55 50 44 61 29 61C14 61 2 49 2 31C2 13 14 0 30 0C46 0 58 12 58 31C58 60 36 88 13 99',
];

const pen = document.createElementNS('http://www.w3.org/2000/svg', 'path');
function trace(d, step) {
  pen.setAttribute('d', d);
  const len = pen.getTotalLength();
  const n = Math.max(2, Math.ceil(len / step));
  return Array.from({ length: n + 1 }, (_, i) => {
    const { x, y } = pen.getPointAtLength((len * i) / n);
    return [x, y];
  });
}
const drawn = DIGITS.map((d) => trace(d, 1.5));

class Line {
  parts = []; // { points, back }
  get end() { return this.parts.at(-1).points.at(-1); }
  add(points, back = false) {
    this.parts.push({ points, back });
    return this;
  }
  path(d, back) { return this.add(trace(d, 4), back); }
  // n points spread evenly along the whole line
  points(n) {
    const all = [];
    for (const { points, back } of this.parts) for (const [x, y] of points) all.push([x, y, back ? 0 : 1]);
    const at = [0];
    for (let i = 1; i < all.length; i++) at.push(at[i - 1] + Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]));
    const total = at.at(-1);
    const out = [];
    for (let i = 0, k = 0; i < n; i++) {
      const s = (total * i) / (n - 1);
      while (k < all.length - 2 && at[k + 1] < s) k += 1;
      const f = (s - at[k]) / (at[k + 1] - at[k] || 1);
      out.push([all[k][0] + (all[k + 1][0] - all[k][0]) * f, all[k][1] + (all[k + 1][1] - all[k][1]) * f, f < 0.5 ? all[k][2] : all[k + 1][2]]);
    }
    return { points: out, length: total };
  }
}

// The code, in one row or two. Between digits the string goes behind the page.
export function digits(code, box, width) {
  const rows = box.w > box.h * 2.6 ? [code] : [code.slice(0, 3), code.slice(3)];
  const line = new Line();
  const gapY = rows.length > 1 ? box.h * 0.13 : 0;
  // each digit is .6 wide with .26 between, and .5 more in the middle of a single row
  const wide = rows.length > 1 ? 3 * 0.6 + 2 * 0.3 : 6 * 0.6 + 5 * 0.28 + 0.42;
  const size = Math.min((box.h - gapY) / rows.length, box.w / wide);
  const gap = rows.length > 1 ? 0.3 : 0.28;
  const top = box.y + (box.h - size * rows.length - gapY) / 2;
  rows.forEach((row, r) => {
    const y = top + r * (size + gapY);
    let x = box.x + (box.w - size * wide) / 2;
    [...row].forEach((d, i) => {
      if (row.length === 6 && i === 3) x += size * 0.42;
      const shape = drawn[d].map(([px, py]) => [x + (px * size) / 100, y + (py * size) / 100]);
      const [sx, sy] = shape[0];
      if (!line.parts.length) line.path(`M${-60} ${y + size * 0.82}C${x * 0.4} ${y + size * 1.12} ${sx - size * 0.5} ${sy + size * 0.1} ${sx} ${sy}`, true);
      else {
        const [ex, ey] = line.end;
        line.path(`M${ex} ${ey}C${ex + size * 0.1} ${ey + size * 0.12} ${sx - size * 0.12} ${sy + size * 0.1} ${sx} ${sy}`, true);
      }
      line.add(shape);
      x += size * (0.6 + gap);
    });
  });
  const [ex, ey] = line.end;
  line.path(`M${ex} ${ey}C${ex + size * 0.5} ${ey + size * 0.15} ${width - size * 0.4} ${ey + size * 0.02} ${width + 60} ${ey - size * 0.3}`, true);
  return { ...line.points(760), thick: Math.max(5, size * 0.062) };
}

// A string being pulled in from both sides.
// Left alone, it hangs.
export function pulled(box, width, slack = false) {
  const y = box.y + box.h / 2;
  const dip = slack ? box.h * 0.62 : 0;
  return { ...new Line().path(`M-60 ${y - dip / 2}C${width * 0.3} ${y + dip} ${width * 0.7} ${y + dip} ${width + 60} ${y - dip / 2}`).points(760), thick: Math.max(4, Math.min(8, box.h * 0.035)) };
}

// A can on its side, a line, another can. With a server the line has to go through its box.
export function cans(box, server) {
  const h = Math.min(box.h * 0.62, box.w * 0.17);
  const len = h * 1.12;
  const e = h * 0.17;
  const y = box.y + box.h * 0.5;
  const t = y - h / 2;
  const b = y + h / 2;
  const span = Math.min(box.w - e * 2 - 12, h * 9);
  const l = box.x + (box.w - span) / 2;
  const r = l + span;
  const loop = h * 0.09;
  const line = new Line();
  // left: along the bottom, round the end, back along the top, round the open mouth, then
  // through the middle of the can with a knot in it
  line.path(`M${l} ${b}L${l + len} ${b}A${e} ${h / 2} 0 0 0 ${l + len} ${t}L${l} ${t}A${e} ${h / 2} 0 0 0 ${l} ${b}A${e} ${h / 2} 0 0 0 ${l} ${t}`);
  line.path(`M${l} ${t}C${l + h * 0.1} ${t + h * 0.3} ${l + h * 0.1} ${y} ${l + h * 0.3} ${y}`, true);
  line.path(`M${l + h * 0.3} ${y}c${loop * 2.4} 0 ${loop * 2.4} ${-loop * 2} ${loop} ${-loop * 2}c${-loop * 1.6} 0 ${-loop * 1.2} ${loop * 2} ${loop} ${loop * 2}L${l + len + e} ${y}`);
  if (server) {
    const m = (l + r) / 2;
    const bw = h * 0.72;
    const bh = h * 0.5;
    const c = h * 0.07;
    line.path(`M${l + len + e} ${y}L${m - bw} ${y}L${m - bw} ${y - bh + c}Q${m - bw} ${y - bh} ${m - bw + c} ${y - bh}L${m + bw - c} ${y - bh}Q${m + bw} ${y - bh} ${m + bw} ${y - bh + c}L${m + bw} ${y + bh - c}Q${m + bw} ${y + bh} ${m + bw - c} ${y + bh}L${m - bw + c} ${y + bh}Q${m - bw} ${y + bh} ${m - bw} ${y + bh - c}L${m - bw} ${y}`);
    // inside the server it's a scribble
    let d = `M${m - bw} ${y}`;
    const n = 7;
    const w = (2 * bw) / (n + 1);
    d += `l${w * 0.5} 0`;
    for (let i = 0; i < n; i++) d += `c${w * 1.5} ${-bh * 0.9} ${-w * 0.5} ${-bh * 0.9} ${w} 0`;
    d += `L${m + bw} ${y}L${r - len - e} ${y}`;
    line.path(d);
  } else line.path(`M${l + len + e} ${y}L${r - len - e} ${y}`);
  line.path(`M${r - len - e} ${y}L${r - h * 0.3 - loop} ${y}c${loop * 2.2} 0 ${loop * 2.6} ${-loop * 2} ${loop} ${-loop * 2}c${-loop * 2.4} 0 ${-loop * 2.4} ${loop * 2} 0 ${loop * 2}`);
  line.path(`M${line.end[0]} ${y}C${r - h * 0.1} ${y} ${r - h * 0.1} ${t + h * 0.3} ${r} ${t}`, true);
  line.path(`M${r} ${t}A${e} ${h / 2} 0 0 1 ${r} ${b}A${e} ${h / 2} 0 0 1 ${r} ${t}L${r - len} ${t}A${e} ${h / 2} 0 0 0 ${r - len} ${b}L${r} ${b}`);
  return {
    ...line.points(760),
    thick: Math.max(3.5, h * 0.045),
    from: l + len + e, to: r - len - e, y, h,
    names: [['This device', l + len / 2, b], ['Other device', r - len / 2, b], ...(server ? [['Server', (l + r) / 2, b]] : [])],
  };
}
