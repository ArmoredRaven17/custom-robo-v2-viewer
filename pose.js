// The game's robo pose builder, in its neutral case (flat ground, no aim, no lean): a port of the extract folder's
// tools\n64\n64_motion.py, which documents where each step comes from in the game code.
// A motion is 61 channels of (frame, value) keys. A bone is [row0, row1, row2, pos]; a piece's vertex v goes to
// v.x*row0 + v.y*row1 + v.z*row2 + pos, and the rows carry the body type's scale.

export const BONES = ['pelvis', 'torso', 'head', 'upper_arm_r', 'forearm_r', 'upper_arm_l', 'forearm_l',
  'thigh_r', 'shin_r', 'foot_r', 'thigh_l', 'shin_l', 'foot_l', 'pod_r', 'pod_l', 'shoulder_r', 'shoulder_l'];

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.sqrt(dot(a, a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => mul(a, 1 / (len(a) || 1));
const xform = (p, m) => [0, 1, 2].map(i => p[0] * m[0][i] + p[1] * m[1][i] + p[2] * m[2][i] + m[3][i]);

/** The per-channel scales for a body type (t = its 39 floats). */
export function scales(t) {
  const s = new Array(61).fill(0.05);
  s[0] = s[1] = s[2] = 0.1 * (60 * t[0] + 200 * t[18] + 210 * t[21] + 80 * t[24]) / 5.5;
  for (const [first, k] of [[3, 0], [6, 2], [9, 3], [12, 5], [15, 6], [18, 8], [42, 24], [45, 26], [55, 24], [58, 26]]) {
    for (let c = first; c < first + 3; c++) s[c] *= t[k];
  }
  for (const c of [27, 34, 41, 54]) s[c] = 10;
  return s;
}

function sample(k, f) {
  if (f <= k[0]) return k[1];
  for (let i = 2; i < k.length; i += 2) {
    if (f < k[i]) return k[i - 1] + (k[i + 1] - k[i - 1]) * (f - k[i - 2]) / (k[i] - k[i - 2]);
  }
  return k[k.length - 1];
}

function solve(a, n, b, pos, l1, l2, s1, s2, flip) {
  const d = len(a), au = unit(a), nu = unit(n), bu = unit(b);
  let u0, u1, w0, w1;
  if (d < l1 + l2) {
    const half = (l1 * l1 - l2 * l2) * 0.5 / d, along = d * 0.5 + half;
    let h = along * along <= l1 * l1 ? Math.sqrt(l1 * l1 - along * along) : 0;
    if (flip) h = -h;
    u0 = mul(unit(add(mul(au, along), mul(nu, h))), s1[0]);
    w0 = mul(unit(sub(mul(au, along), mul(nu, h))), s2[0]);
    u1 = mul(unit(add(mul(au, -h), mul(nu, along))), s1[1]);
    w1 = mul(unit(add(mul(au, h), mul(nu, d * 0.5 - half))), s2[1]);
  } else {
    u0 = mul(au, s1[0]); u1 = mul(nu, s1[1]);
    w0 = mul(au, s2[0]); w1 = mul(nu, s2[1]);
  }
  return [[u0, u1, mul(bu, s1[2]), pos], [w0, w1, mul(bu, s2[2]), add(pos, mul(u0, l1))]];
}

/** The 17 bones of a motion at a frame, for a body type (t = its 39 floats, sc = scales(t)). */
export function bones(motion, frame, t, sc) {
  const v = motion.ch.map((k, c) => sample(k, frame) * sc[c]);
  const tri = k => t.slice(3 * k, 3 * k + 3);
  const block = (c, k, pos) => {
    const r0 = v.slice(c, c + 3), r2 = v.slice(c + 3, c + 6), s = tri(k);
    return [r0, mul(unit(cross(r2, r0)), len(r2) * s[1] / s[2]), r2, pos];
  };
  const limb = (c, pos, k1, k2) => {
    const A = v.slice(c, c + 3), B = v.slice(c + 3, c + 6), la = len(A), lb = len(B);
    const a = unit(A), b = unit(B), s1 = tri(k1), s2 = tri(k2);
    return { a: mul(a, v[c + 6]), n: cross(b, a), b, pos,
      s1: [s1[0] * la, s1[1] * lb, s1[2] * lb], s2: [s2[0] * la, s2[1] * lb, s2[2] * lb] };
  };
  const pelvis = block(3, 0, v.slice(0, 3));
  const torso = block(9, 1, pelvis[3]);
  const head = block(15, 2, [250, 0, 0]);
  head[3] = xform(head[3], torso);
  const out = [pelvis, torso, head];
  for (const [c, z] of [[21, -160], [28, 160]]) {
    const l = limb(c, [170, 0, z], 4, 5);
    out.push(...solve(l.a, l.n, l.b, xform(l.pos, torso), 140, 150, l.s1, l.s2, false));
  }
  for (const [c, z, fc] of [[35, -60, 42], [48, 60, 55]]) {
    const l = limb(c, [60, 0, z], 6, 7);
    const hip = xform(l.pos, pelvis);
    const a = unit(l.a);
    const b = unit(sub(l.b, mul(a, dot(l.b, a))));
    const [up, low] = solve(l.a, cross(b, a), b, hip, 200, 209.99998, l.s1, l.s2, true);
    const foot = block(fc, 8, [210, 0, 0]);
    foot[3] = xform(foot[3], low);
    out.push(up, low, foot);
  }
  const ps = tri(3), po = mul(t.slice(36, 39), 100);
  const rows = [0, 1, 2].map(i => mul(unit(torso[i]), ps[i]));
  out.push([rows[0], rows[1], rows[2], xform([po[0], po[1], -po[2]], torso)]);
  out.push([rows[0], rows[1], mul(rows[2], -1), xform(po, torso)]);
  const ss = tri(9);
  for (const arm of [out[3], out[5]]) {
    const r2 = cross(head[0], sub(add(arm[3], arm[0]), head[3]));
    const r0 = unit(arm[0]), r1 = unit(cross(r2, arm[0]));
    out.push([mul(r0, ss[0]), mul(r1, ss[1]), mul(cross(r0, r1), ss[2]), arm[3]]);
  }
  return out;
}
