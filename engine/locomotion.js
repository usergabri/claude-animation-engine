// Locomoção: caminhada com passos planejados (pé travado no chão durante o apoio),
// giro no lugar com passinhos, e transições de pose (sentar, levantar, ajoelhar, agachar).
//
// Cada gerador devolve um "segmento": { t0, t1, stateAt(t), track?, plants? }.
// stateAt(t) para t >= t1 devolve a pose final, para que o próximo segmento parta dela.
import * as THREE from 'three';
import { Path } from './path.js';
import { footGroundLift } from './rig.js';
import {
  clamp, lerp, smoothstep, smootherstep, easeInOutCubic, bump, bell, win,
  angleLerp, wrapAngle, fwdOf, rightOf, yawOf, invertMonotone,
} from './math.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TOE_OUT = 0.06;

export function cloneFoot(f) { return { pos: f.pos.clone(), yaw: f.yaw, pitch: f.pitch || 0 }; }
export function cloneArm(a) {
  return a ? { swing: a.swing || 0, spread: a.spread || 0, target: a.target ? a.target.clone() : undefined, w: a.w || 0 } : { swing: 0, spread: 0, w: 0 };
}
export function cloneState(s) {
  const c = { ...s };
  c.pelvis = s.pelvis.clone();
  c.footL = cloneFoot(s.footL); c.footR = cloneFoot(s.footR);
  c.armL = cloneArm(s.armL); c.armR = cloneArm(s.armR);
  if (s.kneePole) c.kneePole = { ...s.kneePole };
  return c;
}

/** Pose em pé, parada, com pés afastados na largura do quadril. */
export function standState(x, z, yaw, P) {
  const r = rightOf(yaw), w = P.footHalfWidth;
  return {
    pose: 'stand', yaw, twist: 0, lean: 0.03, side: 0, pelvisPitch: 0, pelvisRoll: 0, walkEnv: 0,
    pelvis: V(x, P.standPelvisY, z),
    footR: { pos: V(x + r.x * w, P.ankleH, z + r.z * w), yaw: yaw - TOE_OUT, pitch: 0 },
    footL: { pos: V(x - r.x * w, P.ankleH, z - r.z * w), yaw: yaw + TOE_OUT, pitch: 0 },
    armL: { swing: 0, spread: 0, w: 0 }, armR: { swing: 0, spread: 0, w: 0 },
  };
}

// ---------------------------------------------------------------------------
// Trilha de pés: lista de passos por pé. Fora de um passo, o pé fica EXATAMENTE
// na última posição plantada (é isso que impede o deslize).
// ---------------------------------------------------------------------------
export class FootTrack {
  constructor(initL, initR, P) {
    this.P = P;
    this.init = { L: cloneFoot(initL), R: cloneFoot(initR) };
    this.steps = { L: [], R: [] };
  }
  /** roll: intensidade do desprendimento de ponta / batida de calcanhar (caminhada = 1). */
  add(side, ts, te, to, { lift = 0.07, roll = 0 } = {}) {
    this.steps[side].push({ ts, te, to: cloneFoot(to), lift, roll });
    this.steps[side].sort((a, b) => a.ts - b.ts);
    return this;
  }
  at(side, t) {
    let cur = this.init[side];
    for (const st of this.steps[side]) {
      if (t < st.ts) break;
      if (t >= st.te) { cur = st.to; continue; }
      const u = (t - st.ts) / (st.te - st.ts);
      const e = smootherstep(u);
      const pos = cur.pos.clone().lerp(st.to.pos, e);
      pos.y += st.lift * Math.pow(bump(u), 0.9);
      const yaw = angleLerp(cur.yaw, st.to.yaw, smootherstep(win(u, 0.1, 0.9)));
      let pitch = lerp(cur.pitch || 0, st.to.pitch || 0, e);
      if (st.roll) pitch += st.roll * (0.55 * bump(win(u, 0, 0.45)) - 0.28 * bump(win(u, 0.62, 1)));
      pos.y += footGroundLift(pos, yaw, pitch, this.P);
      return { pos, yaw, pitch, swing: true, u };
    }
    return { ...cloneFoot(cur), swing: false };
  }
  end(side) { const s = this.steps[side]; return cloneFoot(s.length ? s[s.length - 1].to : this.init[side]); }
  lastTime() { let m = -Infinity; for (const k of ['L', 'R']) for (const s of this.steps[k]) m = Math.max(m, s.te); return m; }
  plants() { const out = []; for (const k of ['L', 'R']) for (const s of this.steps[k]) out.push({ side: k, ...cloneFoot(s.to) }); return out; }
}

// ---------------------------------------------------------------------------
// CAMINHADA
// ---------------------------------------------------------------------------
/**
 * Passos planejados ao longo do caminho: o passo k planta em (k+1)·L e o último traz
 * o pé de trás para junto do da frente. Cada passo acontece enquanto a pelve percorre
 * a janela [(k-0.4)L, (k+0.4)L], o que deixa ~20% de apoio duplo entre passos.
 */
export function makeWalk({ t0, prev, path: pts, speed = 1.25, stride = 0.7, P, startSide }) {
  const start = { x: prev.pelvis.x, z: prev.pelvis.z };
  const path = new Path([[start.x, start.z], ...pts]);
  const D = path.length;
  const ta = 0.55, td = 0.7;
  let v = speed;
  if (D < v * (ta + td) / 2) v = D / ((ta + td) / 2);
  const tc = Math.max(0, (D - v * (ta + td) / 2) / v);
  const t1 = t0 + ta + tc + td;

  const sAt = (t) => {
    const tau = t - t0;
    if (tau <= 0) return 0;
    if (tau < ta) { const x = tau / ta; return v * ta * (x ** 3 - x ** 4 / 2); }
    if (tau < ta + tc) return v * ta / 2 + v * (tau - ta);
    if (t < t1) { const y = (t1 - t) / td; return D - v * td * (y ** 3 - y ** 4 / 2); }
    return D;
  };
  const vAt = (t) => {
    const tau = t - t0;
    if (tau <= 0 || t >= t1) return 0;
    if (tau < ta) return v * smoothstep(tau / ta);
    if (tau < ta + tc) return v;
    return v * smoothstep((t1 - t) / td);
  };
  const tAtS = (s) => invertMonotone(sAt, s, t0, t1);

  const nSeg = Math.max(1, Math.round(D / stride));
  const L = D / nSeg, N = nSeg + 1;

  // começa pelo pé que está mais atrás em relação à direção inicial
  const f0 = fwdOf(path.yawAt(0));
  const offOf = (f) => (f.pos.x - start.x) * f0.x + (f.pos.z - start.z) * f0.z;
  const s0 = startSide || (offOf(prev.footL) < offOf(prev.footR) - 0.02 ? 'L' : 'R');
  const s1 = s0 === 'R' ? 'L' : 'R';

  const track = new FootTrack(prev.footL, prev.footR, P);
  const w = P.footHalfWidth;
  for (let k = 0; k < N; k++) {
    const side = k % 2 === 0 ? s0 : s1;
    const s = k < N - 1 ? (k + 1) * L : D;
    const yaw = path.yawAt(s), p = path.pointAt(s), r = rightOf(yaw);
    const sg = side === 'R' ? 1 : -1;
    const to = { pos: V(p.x + r.x * w * sg, P.ankleH, p.z + r.z * w * sg), yaw: yaw - sg * TOE_OUT, pitch: 0 };
    const a = k === 0 ? 0 : (k - 0.4) * L;
    const b = k === N - 1 ? D : (k + 0.4) * L;
    track.add(side, tAtS(a), tAtS(b), to, { lift: 0.075, roll: 1 });
  }

  const sideSign = s0 === 'R' ? 1 : -1;
  const stateAt = (tq) => {
    const t = Math.min(Math.max(tq, t0), t1);
    const s = sAt(t), env = v > 0 ? vAt(t) / v : 0;
    const base = path.pointAt(s);
    const yaw = angleLerp(prev.yaw, path.yawAt(s), smoothstep((t - t0) / 0.6));
    const r = rightOf(yaw), f = fwdOf(yaw);
    const ph = s / L;
    const sway = -0.022 * Math.cos(Math.PI * ph) * env * sideSign;
    const bob = 0.02 * 0.5 * (Math.cos(2 * Math.PI * ph) - 1) * env;
    const pelvis = V(base.x + r.x * sway, P.standPelvisY + bob, base.z + r.z * sway);
    const footL = track.at('L', t), footR = track.at('R', t);
    const offL = (footL.pos.x - pelvis.x) * f.x + (footL.pos.z - pelvis.z) * f.z;
    const offR = (footR.pos.x - pelvis.x) * f.x + (footR.pos.z - pelvis.z) * f.z;
    const swingR = 0.6 * (offL - offR) * env;
    return {
      pose: 'stand', yaw, walkEnv: env,
      twist: 0.2 * (offR - offL) * env,
      lean: 0.03 + 0.05 * env, side: 0, pelvisPitch: 0.03 * env,
      pelvisRoll: -1.2 * sway,
      pelvis, footL, footR,
      armL: { swing: -swingR, spread: 0.01 * env, w: 0 },
      armR: { swing: swingR, spread: 0.01 * env, w: 0 },
    };
  };
  return { type: 'walk', t0, t1, stateAt, track, path };
}

// ---------------------------------------------------------------------------
// GIRO NO LUGAR (passinhos alternados até a nova direção)
// ---------------------------------------------------------------------------
export function makeTurn({ t0, prev, yaw: targetYaw, faceTo, dur, P }) {
  if (faceTo) targetYaw = yawOf(faceTo[0] - prev.pelvis.x, faceTo[1] - prev.pelvis.z);
  const delta = wrapAngle(targetYaw - prev.yaw);
  const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 4)));
  const nSteps = n + 1;
  dur = dur ?? 0.32 * nSteps + 0.25;
  const t1 = t0 + dur;
  const c = { x: prev.pelvis.x, z: prev.pelvis.z };
  const first = delta > 0 ? 'L' : 'R'; // abre primeiro o pé do lado do giro
  const track = new FootTrack(prev.footL, prev.footR, P);
  const slot = dur / nSteps, w = P.footHalfWidth;
  for (let i = 0; i < nSteps; i++) {
    const side = i % 2 === 0 ? first : (first === 'L' ? 'R' : 'L');
    const y = prev.yaw + delta * Math.min(1, (i + 1) / n);
    const r = rightOf(y), sg = side === 'R' ? 1 : -1;
    const to = { pos: V(c.x + r.x * w * sg, P.ankleH, c.z + r.z * w * sg), yaw: y - sg * TOE_OUT, pitch: 0 };
    track.add(side, t0 + i * slot, t0 + i * slot + slot * 0.85, to, { lift: 0.045, roll: 0.25 });
  }
  const stateAt = (tq) => {
    const t = Math.min(Math.max(tq, t0), t1);
    const u = (t - t0) / dur;
    const s = cloneState(prev);
    s.yaw = prev.yaw + delta * smootherstep(win(u, 0.05, 0.95));
    s.headLead = 0.45 * Math.sign(delta) * bell(win(u, 0, 0.8)) * Math.min(1, Math.abs(delta));
    s.footL = track.at('L', t); s.footR = track.at('R', t);
    s.pelvis.y = P.standPelvisY - 0.01 * bump((u * nSteps) % 1);
    s.twist = 0; s.walkEnv = 0;
    s.armL.swing = 0; s.armR.swing = 0;
    return s;
  };
  return { type: 'turn', t0, t1, stateAt, track };
}

// ---------------------------------------------------------------------------
// POSES: sentar, agachar, ajoelhar, levantar
// ---------------------------------------------------------------------------
export function makePose({ type, t0, dur, prev, P, opts = {} }) {
  const f = fwdOf(prev.yaw), r = rightOf(prev.yaw);
  const sideV = (sg, d) => ({ x: r.x * sg * d, z: r.z * sg * d });
  let track = null;
  let final; // (u) => estado-alvo parcial

  if (type === 'sit') {
    dur = dur ?? 1.1;
    const seatH = opts.seatHeight ?? 0.45, back = opts.back ?? 0.38;
    const pEnd = V(prev.pelvis.x - f.x * back, seatH + 0.1, prev.pelvis.z - f.z * back);
    const restY = seatH + 0.17;
    const handRest = (sg) => V(pEnd.x + f.x * 0.3 + r.x * sg * 0.15, restY, pEnd.z + f.z * 0.3 + r.z * sg * 0.15);
    final = (u, s) => {
      const eh = smootherstep(win(u, 0.05, 0.85)), ev = easeInOutCubic(win(u, 0.18, 1));
      s.pelvis.set(lerp(prev.pelvis.x, pEnd.x, eh), lerp(prev.pelvis.y, pEnd.y, ev), lerp(prev.pelvis.z, pEnd.z, eh));
      s.lean = lerp(prev.lean || 0, 0.06, u) + 0.5 * bell(win(u, 0, 0.95));
      s.pelvisPitch = -0.12 * ev;
      const wr = smootherstep(win(u, 0.55, 1));
      s.armL = { swing: 0.35 * bell(u), spread: 0, target: handRest(-1), w: wr };
      s.armR = { swing: 0.35 * bell(u), spread: 0, target: handRest(1), w: wr };
      s.pose = u >= 1 ? 'sit' : 'sitting';
    };
  } else if (type === 'crouch') {
    dur = dur ?? 0.8;
    const pEnd = V(prev.pelvis.x - f.x * 0.07, 0.6, prev.pelvis.z - f.z * 0.07);
    final = (u, s) => {
      const e = easeInOutCubic(u);
      s.pelvis.lerpVectors(prev.pelvis, pEnd, e);
      s.lean = lerp(prev.lean || 0, 0.55, e);
      s.armL = { swing: 0.55 * e, spread: 0.06 * e, w: 0 };
      s.armR = { swing: 0.55 * e, spread: 0.06 * e, w: 0 };
      s.pose = u >= 1 ? 'crouch' : 'crouching';
    };
  } else if (type === 'kneel') {
    dur = dur ?? 1.2;
    const K = opts.knee || 'R', F = K === 'R' ? 'L' : 'R';
    const sgK = K === 'R' ? 1 : -1, sgF = -sgK;
    const pc = { x: prev.pelvis.x, z: prev.pelvis.z };
    const pelvisY = 0.537;
    const hipK = { x: pc.x + sideV(sgK, P.hipHalf).x, z: pc.z + sideV(sgK, P.hipHalf).z };
    const kneePt = { x: hipK.x + f.x * 0.05, z: hipK.z + f.z * 0.05 };
    const ankleK = V(kneePt.x - f.x * 0.417, 0.19, kneePt.z - f.z * 0.417);
    const hipF = { x: pc.x + sideV(sgF, P.hipHalf).x, z: pc.z + sideV(sgF, P.hipHalf).z };
    const ankleF = V(hipF.x + f.x * 0.42 + sideV(sgF, 0.02).x, P.ankleH, hipF.z + f.z * 0.42 + sideV(sgF, 0.02).z);
    track = new FootTrack(prev.footL, prev.footR, P);
    track.add(F, t0, t0 + dur * 0.4, { pos: ankleF, yaw: prev.yaw - sgF * TOE_OUT, pitch: 0 }, { lift: 0.08, roll: 0.3 });
    track.add(K, t0 + dur * 0.3, t0 + dur * 0.85, { pos: ankleK, yaw: prev.yaw, pitch: 1.0 }, { lift: 0.03 });
    const pEnd = V(pc.x, pelvisY, pc.z);
    final = (u, s) => {
      const e = easeInOutCubic(win(u, 0.2, 0.95));
      s.pelvis.lerpVectors(prev.pelvis, pEnd, e);
      s.lean = lerp(prev.lean || 0, 0.12, e) + 0.22 * bell(win(u, 0.1, 1));
      s.armL = { swing: 0.2 * bell(u), spread: 0.03, w: 0 };
      s.armR = { swing: 0.2 * bell(u), spread: 0.03, w: 0 };
      s.kneeSide = K;
      s.pose = u >= 1 ? 'kneel' : 'kneeling';
    };
  } else if (type === 'stand') {
    dur = dur ?? 1.0;
    let footEndL = cloneFoot(prev.footL), footEndR = cloneFoot(prev.footR);
    const fromKneel = prev.pose === 'kneel';
    if (fromKneel) {
      const K = prev.kneeSide || 'R', F = K === 'R' ? 'L' : 'R';
      const front = K === 'R' ? footEndL : footEndR;
      const sgK = K === 'R' ? 1 : -1;
      const kEnd = { pos: V(front.pos.x + r.x * sgK * 2 * P.footHalfWidth, P.ankleH, front.pos.z + r.z * sgK * 2 * P.footHalfWidth), yaw: prev.yaw - sgK * TOE_OUT, pitch: 0 };
      track = new FootTrack(prev.footL, prev.footR, P);
      track.add(K, t0 + dur * 0.28, t0 + dur * 0.85, kEnd, { lift: 0.07, roll: 0.3 });
      if (K === 'R') footEndR = kEnd; else footEndL = kEnd;
      void F;
    }
    const pEnd = V((footEndL.pos.x + footEndR.pos.x) / 2, P.standPelvisY, (footEndL.pos.z + footEndR.pos.z) / 2);
    final = (u, s) => {
      const eh = smootherstep(win(u, 0, fromKneel ? 0.7 : 0.6));
      const ev = fromKneel ? smootherstep(win(u, 0.0, 0.95)) : easeInOutCubic(win(u, 0.2, 0.9));
      s.pelvis.set(lerp(prev.pelvis.x, pEnd.x, eh), lerp(prev.pelvis.y, pEnd.y, ev), lerp(prev.pelvis.z, pEnd.z, eh));
      s.lean = lerp(prev.lean || 0, 0.03, smootherstep(u)) + (prev.pose === 'sit' ? 0.55 : 0.25) * bell(win(u, 0, 0.8));
      s.pelvisPitch = lerp(prev.pelvisPitch || 0, 0, ev);
      const wr = 1 - smootherstep(win(u, 0, 0.35));
      s.armL = { swing: 0.3 * bell(u), spread: 0, target: prev.armL?.target, w: (prev.armL?.w || 0) * wr };
      s.armR = { swing: 0.3 * bell(u), spread: 0, target: prev.armR?.target, w: (prev.armR?.w || 0) * wr };
      s.kneeSide = undefined;
      s.pose = u >= 1 ? 'stand' : 'standing-up';
    };
  } else {
    throw new Error('pose desconhecida: ' + type);
  }

  const t1 = t0 + dur;
  const stateAt = (tq) => {
    const t = Math.min(Math.max(tq, t0), t1);
    const u = clamp((t - t0) / dur);
    const s = cloneState(prev);
    s.walkEnv = 0; s.twist = 0;
    final(u, s);
    // braços partem exatamente de onde estavam (evita salto no 1º quadro da transição)
    const ea = smootherstep(win(u, 0, 0.5));
    for (const k of ['armL', 'armR']) {
      s[k].swing = lerp(prev[k]?.swing || 0, s[k].swing || 0, ea);
      s[k].spread = lerp(prev[k]?.spread || 0, s[k].spread || 0, ea);
    }
    if (track) { s.footL = track.at('L', t); s.footR = track.at('R', t); }
    return s;
  };
  return { type, t0, t1, stateAt, track };
}
