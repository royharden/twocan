export const SOLID_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
uniform mat4 uView;
uniform mat4 uModel;
uniform float uFlat; // 1 squashes the shape onto the floor, to draw its shadow
out vec3 vPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 p = uModel * vec4(aPos, 1.0);
  p.xz = mix(p.xz, p.xz + p.y * vec2(0.34, -0.22), uFlat);
  p.y = mix(p.y, 0.004, uFlat);
  vPos = p.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  gl_Position = uView * p;
}`;

export const SOLID_FRAG = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNormal;
in vec2 vUv;
uniform vec3 uEye;
uniform vec3 uWall;    // the coloured paper behind
uniform vec3 uFloor;
uniform vec3 uShade;   // colour of shadows
uniform int uKind;     // 0 can, 1 string, 2 server, 3 shadow
uniform sampler2D uLabel;
uniform float uTime;
out vec4 color;

// A soft-edged studio light: a white rectangle hanging in the direction "to".
float panel(vec3 d, vec3 to, vec2 size, float soft) {
  vec3 n = normalize(to);
  float f = dot(d, n);
  if (f <= 0.02) return 0.0;
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), n));
  vec3 up = cross(n, side);
  vec2 q = vec2(dot(d, side), dot(d, up)) / f;
  vec2 e = smoothstep(size + soft, size - soft, abs(q));
  return e.x * e.y;
}

// What a shiny thing in this studio sees when it looks along d.
vec3 studio(vec3 d) {
  vec3 c = mix(uFloor * 0.92, uWall, smoothstep(-0.22, 0.16, d.y));
  c = mix(c, uWall * 1.25, smoothstep(0.1, 0.9, d.y) * 0.6);
  float front = smoothstep(-0.05, 0.75, d.z);
  c = mix(c, mix(uShade * 0.35, uFloor * 0.8, smoothstep(0.1, -0.6, d.y)), front * 0.9);
  c += vec3(2.6, 2.52, 2.4) * panel(d, vec3(-1.0, 0.35, 0.75), vec2(0.34, 0.95), 0.05);
  c += vec3(1.5, 1.52, 1.6) * panel(d, vec3(1.0, 0.3, 0.45), vec2(0.13, 1.1), 0.04);
  c += vec3(2.2) * panel(d, vec3(0.1, 1.0, 0.15), vec2(0.8, 0.55), 0.12);
  return c;
}

vec3 film(vec3 x) {
  x *= 0.94;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  if (uKind == 3) {
    float a = 0.24;
    color = vec4(uShade * a, a);
    return;
  }
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEye - vPos);
  vec3 R = reflect(-V, N);
  float edge = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 L = normalize(vec3(-0.75, 0.85, 0.8));
  float key = max(dot(N, L), 0.0);
  vec3 sky = mix(uFloor * 0.75, vec3(1.0) * 0.62 + uWall * 0.2, N.y * 0.5 + 0.5);
  float ground = mix(0.45, 1.0, smoothstep(0.0, 0.55, vPos.y));
  vec3 c;

  if (uKind == 0) {
    if (vUv.y < -1.5) {
      c = studio(R) * vec3(0.30, 0.29, 0.28) + sky * 0.05;
    } else if (vUv.y < -0.0001) {
      // Tin has a faint brushed grain that smears reflections along the can.
      vec3 r2 = normalize(R + N * 0.07 * (grain(floor(vUv * vec2(900.0, 1.0))) - 0.5));
      c = mix(studio(R), studio(r2), 0.5) * mix(vec3(0.80, 0.80, 0.79), vec3(1.0), edge);
      c *= mix(0.62, 1.0, ground);
    } else {
      vec3 paper = texture(uLabel, vUv).rgb;
      c = paper * (sky * 0.62 + key * vec3(0.95, 0.92, 0.88)) * ground;
      c += studio(R) * (0.035 + 0.5 * edge);
    }
  } else if (uKind == 1) {
    // Baker's twine: two strands, one red and one white, twisted together.
    float t = fract(vUv.x * 3.2 + vUv.y);
    float strand = smoothstep(0.0, 0.06, t) * smoothstep(0.5, 0.44, t);
    float round = sin(fract(t * 2.0) * 3.14159);
    vec3 dye = mix(vec3(0.95, 0.88, 0.76), vec3(0.78, 0.07, 0.04), strand);
    c = dye * (sky * 0.7 + key * 0.9) * (0.55 + 0.45 * round);
  } else {
    vec3 paint = pow(vec3(0.12, 0.10, 0.14), vec3(1.4));
    c = paint * (sky + key * 1.4) + studio(R) * (0.06 + 0.5 * edge);
    if (N.z > 0.9) {
      vec2 q = vUv;
      float slot = step(0.12, q.x) * step(q.x, 0.62) * smoothstep(0.16, 0.10, abs(fract(q.y * 4.0) - 0.5)) * step(0.1, q.y) * step(q.y, 0.9);
      c *= 1.0 - 0.8 * slot;
      for (int i = 0; i < 3; i++) {
        float dist = length((q - vec2(0.80, 0.30 + 0.2 * float(i))) * vec2(1.5, 1.0));
        float on = 0.35 + 0.65 * step(0.4, fract(uTime * (0.9 + 0.37 * float(i)) + float(i) * 0.31));
        c += vec3(1.6, 0.75, 0.12) * on * smoothstep(0.045, 0.03, dist);
      }
    }
    c *= ground;
  }
  color = vec4(pow(film(c), vec3(1.0 / 2.2)), 1.0);
}`;

// The floor: nothing but the soft shadows that the cans and the server stand in.
export const FLOOR_VERT = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uView;
out vec2 vAt;
void main() {
  vAt = aPos * vec2(9.0, 5.0);
  gl_Position = uView * vec4(vAt.x, 0.0, vAt.y, 1.0);
}`;

export const FLOOR_FRAG = `#version 300 es
precision highp float;
in vec2 vAt;
uniform vec3 uShade;
uniform vec4 uThing[3]; // x, z, half length along x, how much it is there
uniform vec3 uLift;     // height off the floor
out vec4 color;
float slab(vec2 p, vec2 half2, float r) {
  vec2 q = abs(p) - half2 + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float keep = 1.0;
  for (int i = 0; i < 3; i++) {
    vec4 t = uThing[i];
    if (t.w < 0.01) continue;
    vec2 p = vAt - t.xy;
    float lift = max(0.0, uLift[i]);
    vec2 size = vec2(t.z, i == 2 ? 0.55 : 0.98);
    float r = min(size.x, size.y) * (i == 2 ? 0.4 : smoothstep(1.35, 1.0, t.z) * 0.8 + 0.2);
    float touch = slab(p, size, r);
    float contact = 0.72 * exp(-max(touch, 0.0) * 6.0 / (1.0 + lift * 3.0)) / (1.0 + lift * 2.0);
    float shade = slab(p - vec2(0.62, -0.42), size + 0.1, r);
    float soft = 0.42 * smoothstep(1.15, -0.55, shade);
    keep *= 1.0 - max(contact, soft) * t.w;
  }
  float a = 1.0 - keep;
  color = vec4(uShade * a, a);
}`;
