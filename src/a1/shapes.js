// The solid shapes in the scene, as plain arrays: position, normal, texture place.

export const CAN = { height: 2.5, radius: 1, lid: 1.16 }; // lid: how far the string's knot sits above the middle

/** Spins an outline of [radius, height, v] points around the upright axis. */
function lathe(outline, { around = 96, inward = false } = {}) {
  const out = [];
  const index = [];
  const rows = outline.length;
  for (let j = 0; j < rows; j++) {
    const a = outline[Math.max(0, j - 1)];
    const b = outline[Math.min(rows - 1, j + 1)];
    const [dr, dy] = [b[0] - a[0], b[1] - a[1]];
    const len = Math.hypot(dr, dy) || 1;
    const flip = inward ? -1 : 1;
    const [nr, ny] = [(dy / len) * flip, (-dr / len) * flip];
    const [r, y, v] = outline[j];
    for (let i = 0; i <= around; i++) {
      const t = i / around;
      const angle = (t - 0.5) * 2 * Math.PI; // zero faces the camera
      const [s, c] = [Math.sin(angle), Math.cos(angle)];
      out.push(r * s, y, r * c, nr * s, ny, nr * c, t, v);
    }
  }
  const w = around + 1;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < around; i++) {
      const p = j * w + i;
      index.push(p, p + 1, p + w, p + 1, p + w + 1, p + w);
    }
  }
  return { data: out, index };
}

function join(parts) {
  const data = [];
  const index = [];
  for (const p of parts) {
    const base = data.length / 8;
    for (const n of p.data) data.push(n);
    for (const i of p.index) index.push(i + base);
  }
  return { data: new Float32Array(data), index: new Uint16Array(index) };
}

const METAL = -1; // v below zero means bare tin
const INSIDE = -2;

export function can() {
  const half = CAN.height / 2;
  const at = (r, y) => [r, y - half, METAL];
  const ribs = (from, to, n) => {
    const pts = [];
    for (let i = 0; i <= n * 14; i++) {
      const t = i / (n * 14);
      pts.push(at(1 - 0.028 * Math.sin(t * n * Math.PI) ** 2, from + (to - from) * t));
    }
    return pts;
  };
  const seam = (y, up) => {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI / 2 + (i / 10) * Math.PI;
      pts.push(at(1.012 + 0.036 * Math.cos(a), y + 0.055 * Math.sin(a)));
    }
    return up ? pts : pts;
  };
  const shell = lathe([at(0.965, 0), ...seam(0.06), at(1, 0.14), ...ribs(0.17, 0.43, 3), at(1, 0.46), at(1, 2.04), ...ribs(2.07, 2.33, 3), at(1, 2.36), ...seam(2.44), at(0.965, 2.5), at(0.95, 2.49), at(0.94, 2.42)]);
  // The lid sits a little below the rim and has rings pressed into it.
  const rings = [];
  for (let i = 0; i <= 60; i++) {
    const r = 0.94 * (1 - i / 60);
    const wave = r > 0.45 && r < 0.86 ? 0.016 * Math.sin(((r - 0.45) / 0.41) * Math.PI * 4) : 0;
    rings.push(at(Math.max(r, 0.001), 2.41 + wave));
  }
  const lid = lathe(rings);
  const inside = lathe([[0.955, -half, INSIDE], [0.955, half - 0.12, INSIDE], [0.001, half - 0.12, INSIDE]], { inward: true });
  const label = lathe([[1.006, 0.47 - half, 0], [1.008, 0.49 - half, 0.013], [1.008, 2.01 - half, 0.987], [1.006, 2.03 - half, 1]]);
  return join([shell, lid, inside, label]);
}

/** A box with rounded edges, for the server. */
export function block(w, h, d, r) {
  const data = [];
  const index = [];
  const N = 10;
  const inner = [w / 2 - r, h / 2 - r, d / 2 - r];
  const outer = [w / 2, h / 2, d / 2];
  const faces = [[0, 1, 2, 1], [1, 0, 2, -1], [0, 2, 1, -1], [2, 0, 1, 1], [2, 1, 0, -1], [1, 2, 0, 1]];
  for (const [u, v, n, sign] of faces) {
    const base = data.length / 8;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const p = [0, 0, 0];
        // Crowd the points toward the edges, where the rounding is.
        const ease = (t) => (t < 0.5 ? -1 : 1) * (1 - (1 - Math.abs(2 * t - 1)) ** 2);
        p[u] = ease(i / N) * outer[u];
        p[v] = ease(j / N) * outer[v];
        p[n] = sign * outer[n];
        const q = p.map((x, k) => Math.max(-inner[k], Math.min(inner[k], x)));
        const dir = p.map((x, k) => x - q[k]);
        const len = Math.hypot(...dir) || 1;
        const nn = dir.map((x) => x / len);
        data.push(...q.map((x, k) => x + nn[k] * r), ...nn, p[0] / w + 0.5, p[1] / h + 0.5);
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const p = base + j * (N + 1) + i;
        index.push(p, p + 1, p + N + 1, p + 1, p + N + 2, p + N + 1);
      }
    }
  }
  return { data: new Float32Array(data), index: new Uint16Array(index) };
}
