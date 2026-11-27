// Personagem = linha do tempo de ações → estado de corpo → esqueleto resolvido.
//
// Camadas:
//  - locomoção (sequencial): walk, turn, sit, stand, kneel, crouch, wait
//  - braços: reach (alcançar um ponto do mundo com uma mão)
//  - cabeça: look (olhar para um ponto)
//  - sobreposições automáticas: respiração, troca de peso, micro-movimento de cabeça,
//    atraso da cabeça em relação ao corpo, inclinação do tronco para alcançar.
//
// Tempo de cada ação ("t"):
//   número   → tempo absoluto em segundos
//   "+x"     → x segundos depois do FIM da ação anterior da lista
//   "&x"     → x segundos depois do INÍCIO da ação anterior da lista
import * as THREE from 'three';
import { DEFAULT_PROPS, solve } from './rig.js';
import { makeWalk, makeTurn, makePose, standState, cloneState, cloneFoot } from './locomotion.js';
import { makeJump, makeFall, makeGetUp } from './moves.js';
import { clamp, lerp, smootherstep, angleLerp, wrapAngle, fbm1, strSeed, fwdOf, rightOf, yawOf } from './math.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const LOCO = new Set(['walk', 'turn', 'sit', 'stand', 'kneel', 'crouch', 'wait', 'jump', 'fall']);

export class Character {
  constructor(def) {
    this.id = def.id;
    this.def = def;
    this.P = { ...DEFAULT_PROPS, ...(def.props || {}) };
    this.seed = strSeed(def.id || 'char');
    this.phase = (this.seed % 1000) / 1000 * Math.PI * 2;
    const st = def.start || {};
    const pos = st.pos || [0, 0];
    const yaw = st.yawDeg !== undefined ? st.yawDeg * Math.PI / 180 : (st.yaw || 0);
    const init = standState(pos[0], pos[1], yaw, this.P);
    this.initial = init;
    this.segments = [];
    this.reaches = [];
    this.looks = [];
    this.timeline = []; // resumo resolvido, útil para planejar
    this._build(def.actions || []);
  }

  _build(actions) {
    let prevStart = 0, prevEnd = 0;
    let locoEndState = this.initial, locoEnd = -Infinity;
    const resolveT = (t) => {
      if (typeof t === 'number') return t;
      if (typeof t === 'string' && t.startsWith('+')) return prevEnd + parseFloat(t.slice(1) || '0');
      if (typeof t === 'string' && t.startsWith('&')) return prevStart + parseFloat(t.slice(1) || '0');
      if (t === undefined) return prevEnd;
      throw new Error(`tempo inválido: ${t}`);
    };
    for (const a of actions) {
      let t0 = resolveT(a.t);
      let t1;
      if (LOCO.has(a.type)) {
        if (t0 < locoEnd - 1e-6) {
          console.warn(`[${this.id}] ação ${a.type} em t=${t0.toFixed(2)} começa antes da anterior terminar (${locoEnd.toFixed(2)}); adiada.`);
          t0 = locoEnd;
        }
        const prev = locoEndState;
        let seg;
        if (['walk', 'turn', 'jump', 'fall'].includes(a.type) && prev.pose !== 'stand')
          console.warn(`[${this.id}] ${a.type} em t=${t0.toFixed(2)} a partir da pose "${prev.pose}": use "stand" antes.`);
        if (a.type === 'walk') seg = makeWalk({ t0, prev, path: a.path, speed: a.speed, stride: a.stride, P: this.P, startSide: a.startSide });
        else if (a.type === 'turn') seg = makeTurn({ t0, prev, yaw: a.yawDeg !== undefined ? a.yawDeg * Math.PI / 180 : a.yaw, faceTo: a.faceTo, dur: a.dur, P: this.P });
        else if (a.type === 'jump') seg = makeJump({ t0, prev, height: a.height, dist: a.dist, P: this.P });
        else if (a.type === 'fall') seg = makeFall({ t0, prev, dir: a.dir, P: this.P });
        else if (a.type === 'stand' && String(prev.pose).startsWith('fallen')) seg = makeGetUp({ t0, prev, P: this.P });
        else if (a.type === 'wait') { const s = cloneState(prev); seg = { type: 'wait', t0, t1: t0 + (a.dur || 0), stateAt: () => cloneState(s) }; }
        else seg = makePose({ type: a.type, t0, dur: a.dur, prev, P: this.P, opts: a });
        this.segments.push(seg);
        locoEndState = seg.stateAt(seg.t1);
        locoEnd = seg.t1;
        t1 = seg.t1;
      } else if (a.type === 'reach') {
        const tin = a.in ?? 0.6, hold = a.hold ?? 0.6, tout = a.out ?? 0.6;
        this.reaches.push({ hand: a.hand || 'R', target: V(...a.target), t0, tin, hold, tout });
        t1 = t0 + tin + hold + tout;
      } else if (a.type === 'look') {
        const tin = a.in ?? 0.4, hold = a.hold ?? 1.5, tout = a.out ?? 0.5;
        this.looks.push({ target: a.target, t0, tin, hold, tout });
        t1 = t0 + tin + hold + tout;
      } else {
        throw new Error(`ação desconhecida: ${a.type}`);
      }
      this.timeline.push({ type: a.type, t0: +t0.toFixed(3), t1: +t1.toFixed(3) });
      prevStart = t0; prevEnd = t1;
    }
    this.endTime = Math.max(prevEnd, locoEnd === -Infinity ? 0 : locoEnd);
  }

  /** Estado só da camada de locomoção. */
  loco(t) {
    let seg = null;
    for (const s of this.segments) { if (s.t0 <= t) seg = s; else break; }
    return seg ? seg.stateAt(t) : cloneState(this.initial);
  }

  static _layerW(L, t) {
    const u = t - L.t0;
    if (u <= 0) return 0;
    if (u < L.tin) return smootherstep(u / L.tin);
    if (u < L.tin + L.hold) return 1;
    if (u < L.tin + L.hold + L.tout) return 1 - smootherstep((u - L.tin - L.hold) / L.tout);
    return 0;
  }

  /** Estado completo do corpo no tempo t. ctx.camera = posição da câmera (para look:'camera'). */
  stateAt(t, ctx = {}) {
    const P = this.P;
    const s = this.loco(t);
    const still = 1 - (s.walkEnv || 0);
    const r = rightOf(s.yaw), f = fwdOf(s.yaw);

    // respiração e troca de peso
    s.breath = Math.sin(2 * Math.PI * t / 3.6 + this.phase);
    const standing = s.pose === 'stand' ? 1 : 0.3;
    const shift = 0.014 * fbm1(this.seed, t * 0.3) * still * standing;
    s.pelvis.x += r.x * shift; s.pelvis.z += r.z * shift;
    s.pelvis.y += s.breath * 0.003 * still;
    s.pelvisRoll = (s.pelvisRoll || 0) + shift * 1.5;

    // alcançar: braço vai ao alvo e o tronco inclina o necessário
    for (const side of ['L', 'R']) {
      let w = 0, target = null;
      for (const R of this.reaches) {
        if (R.hand !== side) continue;
        const wi = Character._layerW(R, t);
        if (wi > w) { w = wi; target = R.target; }
      }
      if (w > 0) {
        const lean = this._leanToReach(s, side, target);
        s.lean = (s.lean || 0) + lean * w;
        const toT = yawOf(target.x - s.pelvis.x, target.z - s.pelvis.z);
        s.chestTwist = (s.chestTwist ?? -(s.twist || 0) * 0.6) + clamp(wrapAngle(toT - s.yaw), -0.5, 0.5) * 0.35 * w;
        const arm = s['arm' + side];
        const prevW = arm.w || 0;
        if (w >= prevW) { arm.target = target.clone(); arm.w = w; }
      }
    }

    // cabeça: segue o corpo com atraso + micro-movimento
    const lagYaw = this.loco(t - 0.12).yaw;
    let headYaw = lagYaw + (s.headLead || 0) + 0.05 * fbm1(this.seed + 7, t * 0.35) * still;
    let headPitch = (s.nod || 0) + (s.lean || 0) * 0.45 + 0.035 * fbm1(this.seed + 13, t * 0.3) - 0.02 * s.breath * still;
    let headRoll = 0.02 * fbm1(this.seed + 21, t * 0.25);
    for (const Lk of this.looks) {
      const w = Character._layerW(Lk, t);
      if (w <= 0) continue;
      let tg = Lk.target;
      if (tg === 'camera') tg = ctx.camera ? [ctx.camera.x, ctx.camera.y, ctx.camera.z] : null;
      if (!tg) continue;
      const hx = s.pelvis.x, hy = s.pelvis.y + 0.75, hz = s.pelvis.z;
      const dx = tg[0] - hx, dy = tg[1] - hy, dz = tg[2] - hz;
      const chestYaw = s.yaw + (s.chestTwist ?? -(s.twist || 0) * 0.6);
      const rel = clamp(wrapAngle(yawOf(dx, dz) - chestYaw), -1.25, 1.25);
      const pitchT = clamp(Math.atan2(-dy, Math.hypot(dx, dz)), -0.6, 0.8);
      headYaw = angleLerp(headYaw, chestYaw + rel, w);
      headPitch = lerp(headPitch, pitchT, w);
      s.chestTwist = (s.chestTwist ?? -(s.twist || 0) * 0.6) + rel * 0.25 * w;
    }
    s.headYaw = headYaw; s.headPitch = headPitch; s.headRoll = headRoll;
    void f;
    return s;
  }

  _leanToReach(s, side, target) {
    const P = this.P, sg = side === 'L' ? -1 : 1;
    const r = rightOf(s.yaw), f = fwdOf(s.yaw);
    const arm = (P.upperArm + P.foreArm) * 0.93;
    const base = s.lean || 0;
    for (let k = 0; k <= 16; k++) {
      const add = k * 0.05;
      const L = base + add;
      const sx = s.pelvis.x + f.x * Math.sin(L) * P.spine + r.x * sg * P.shoulderHalf;
      const sy = s.pelvis.y + Math.cos(L) * P.spine - 0.03;
      const sz = s.pelvis.z + f.z * Math.sin(L) * P.spine + r.z * sg * P.shoulderHalf;
      if (Math.hypot(target.x - sx, target.y - sy, target.z - sz) <= arm) return add;
    }
    return 0.8;
  }

  /** Esqueleto resolvido no tempo t. */
  pose(t, ctx) {
    const state = this.stateAt(t, ctx);
    const joints = solve(state, this.P);
    return { state, joints };
  }

  /** Todas as posições onde algum pé é plantado (para marcas de depuração no chão). */
  plants() {
    const out = [
      { side: 'L', ...cloneFoot(this.initial.footL) },
      { side: 'R', ...cloneFoot(this.initial.footR) },
    ];
    for (const s of this.segments) if (s.track) out.push(...s.track.plants());
    return out;
  }
}
