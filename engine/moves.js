// Movimentos por chaves: pulo, queda e levantar do chão.
//
// Uma transição por chaves é escrita no REFERENCIAL DO CORPO no início da ação:
//   origem = pelve atual projetada no chão, eixos = [frente, altura, direita].
// Cada canal (pelve, inclinação, braços, pés...) carrega o último valor definido, então
// um pé que não muda entre chaves fica EXATAMENTE parado (sem deslize).
import * as THREE from 'three';
import { footGroundLift } from './rig.js';
import { cloneState, cloneFoot } from './locomotion.js';
import { EASES, lerp, bump, fwdOf, rightOf } from './math.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * keys: [{ at (s desde t0), ease, pelvis:[f,y,r], arc, lean, pelvisPitch, side, nod,
 *          arms:{L:{swing,spread,target:[f,y,r],w}}, feet:{L:{pos:[f,y,r],pitch,lift,arc}} }]
 */
export function makeKeyed({ type, t0, prev, keys, P, endPose, extra = {} }) {
  const O = { x: prev.pelvis.x, z: prev.pelvis.z };
  const f = fwdOf(prev.yaw), r = rightOf(prev.yaw);
  const W = (v) => V(O.x + f.x * v[0] + r.x * v[2], v[1], O.z + f.z * v[0] + r.z * v[2]);

  // chave 0 = estado atual; resolve cada chave em valores absolutos, carregando os anteriores
  const K = [{
    at: 0, pelvis: prev.pelvis.clone(), lean: prev.lean || 0, pelvisPitch: prev.pelvisPitch || 0, side: prev.side || 0, nod: 0,
    arms: { L: { swing: prev.armL?.swing || 0, spread: prev.armL?.spread || 0, target: prev.armL?.target?.clone(), w: prev.armL?.w || 0 },
            R: { swing: prev.armR?.swing || 0, spread: prev.armR?.spread || 0, target: prev.armR?.target?.clone(), w: prev.armR?.w || 0 } },
    feet: { L: cloneFoot(prev.footL), R: cloneFoot(prev.footR) },
  }];
  for (const k of keys) {
    const p = K[K.length - 1];
    const n = {
      at: k.at, ease: k.ease || 'smootherstep', arc: k.arc || 0,
      pelvis: k.pelvis ? W(k.pelvis) : p.pelvis.clone(),
      lean: k.lean ?? p.lean, pelvisPitch: k.pelvisPitch ?? p.pelvisPitch, side: k.side ?? p.side, nod: k.nod ?? 0,
      arms: {}, feet: {}, footMeta: {},
    };
    for (const s of ['L', 'R']) {
      const a = k.arms?.[s], pa = p.arms[s];
      n.arms[s] = a
        ? { swing: a.swing ?? pa.swing, spread: a.spread ?? pa.spread, target: a.target ? W(a.target) : pa.target, w: a.w ?? (a.target ? 1 : pa.w) }
        : { ...pa };
      const ft = k.feet?.[s], pf = p.feet[s];
      n.feet[s] = ft
        ? { pos: ft.pos ? W(ft.pos) : pf.pos.clone(), yaw: ft.yaw !== undefined ? prev.yaw + ft.yaw : pf.yaw, pitch: ft.pitch ?? pf.pitch }
        : cloneFoot(pf);
      // nenhuma parte do pé abaixo do chão (constante por chave: pé parado continua exato)
      n.feet[s].pos.y += footGroundLift(n.feet[s].pos, n.feet[s].yaw, n.feet[s].pitch, P);
      n.footMeta[s] = { lift: ft?.lift ?? 0, arc: ft?.arc ?? 0 };
    }
    K.push(n);
  }
  const dur = K[K.length - 1].at;
  const t1 = t0 + dur;

  const stateAt = (tq) => {
    const t = Math.min(Math.max(tq, t0), t1) - t0;
    let i = 1; while (i < K.length - 1 && t > K[i].at) i++;
    const a = K[i - 1], b = K[i];
    const u = b.at > a.at ? Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at))) : 1;
    const e = EASES[b.ease](u);
    const par = 4 * u * (1 - u);
    const s = cloneState(prev);
    s.walkEnv = 0; s.twist = 0;
    s.pelvis = a.pelvis.clone().lerp(b.pelvis, e); s.pelvis.y += b.arc * par;
    s.lean = lerp(a.lean, b.lean, e); s.pelvisPitch = lerp(a.pelvisPitch, b.pelvisPitch, e); s.side = lerp(a.side, b.side, e);
    s.nod = lerp(a.nod, b.nod, e);
    for (const sd of ['L', 'R']) {
      const A = a.arms[sd], B = b.arms[sd];
      const tgA = A.target || B.target, tgB = B.target || A.target;
      s['arm' + sd] = {
        swing: lerp(A.swing, B.swing, e), spread: lerp(A.spread, B.spread, e),
        target: tgA ? tgA.clone().lerp(tgB, e) : undefined,
        w: lerp(A.target ? A.w : 0, B.target ? B.w : 0, e),
      };
      const FA = a.feet[sd], FB = b.feet[sd], meta = b.footMeta[sd];
      const moving = FA.pos.distanceToSquared(FB.pos) > 1e-12 || Math.abs(FA.pitch - FB.pitch) > 1e-9 || Math.abs(FA.yaw - FB.yaw) > 1e-9;
      if (!moving) { s['foot' + sd] = { ...cloneFoot(FA), swing: false }; continue; }
      const pos = FA.pos.clone().lerp(FB.pos, e);
      pos.y += meta.lift * Math.pow(bump(u), 0.9) + meta.arc * par;
      const ft = { pos, yaw: lerp(FA.yaw, FB.yaw, e), pitch: lerp(FA.pitch, FB.pitch, e), swing: true };
      ft.pos.y += footGroundLift(ft.pos, ft.yaw, ft.pitch, P);
      s['foot' + sd] = ft;
    }
    s.pose = tq >= t1 ? endPose : type + 'ing';
    Object.assign(s, extra);
    return s;
  };
  return { type, t0, t1, stateAt };
}

/** Posição relativa [frente, direita] de um pé no referencial atual. */
function relFoot(prev, foot) {
  const f = fwdOf(prev.yaw), r = rightOf(prev.yaw);
  const dx = foot.pos.x - prev.pelvis.x, dz = foot.pos.z - prev.pelvis.z;
  return [dx * f.x + dz * f.z, dx * r.x + dz * r.z];
}

/** Pulo balístico: antecipação, impulso, voo em parábola, aterrissagem com absorção. */
export function makeJump({ t0, prev, height = 0.35, dist = 0, P }) {
  const H = Math.max(0.05, height);
  const air = Math.max(0.3, 2 * Math.sqrt((2 * H) / 9.81));
  const [lf, lr] = relFoot(prev, prev.footL), [rf, rr] = relFoot(prev, prev.footR);
  const Y = P.standPelvisY, ah = P.ankleH;
  let t = 0;
  const keys = [];
  keys.push({ at: (t += 0.34), ease: 'easeInOutCubic', pelvis: [0.03, Y - 0.22, 0], lean: 0.5, nod: 0.1, arms: { L: { swing: -0.8, spread: 0.12 }, R: { swing: -0.8, spread: 0.12 } } });
  keys.push({ at: (t += 0.09), ease: 'easeOutCubic', pelvis: [0.06 + dist * 0.08, Y + 0.02, 0], lean: 0.12, nod: -0.05,
    arms: { L: { swing: 2.4, spread: 0.15 }, R: { swing: 2.4, spread: 0.15 } }, feet: { L: { pitch: 0.75 }, R: { pitch: 0.75 } } });
  keys.push({ at: (t += air), ease: 'linear', arc: H, pelvis: [dist, Y - 0.02, 0], lean: 0.06,
    arms: { L: { swing: 1.0, spread: 0.3 }, R: { swing: 1.0, spread: 0.3 } },
    feet: { L: { pos: [lf + dist, ah, lr], pitch: -0.15, arc: H * 0.8 }, R: { pos: [rf + dist, ah, rr], pitch: -0.15, arc: H * 0.8 } } });
  keys.push({ at: (t += 0.28), ease: 'easeOutCubic', pelvis: [dist + 0.03, Y - 0.24, 0], lean: 0.45, nod: 0.12,
    arms: { L: { swing: 0.45, spread: 0.15 }, R: { swing: 0.45, spread: 0.15 } }, feet: { L: { pitch: 0 }, R: { pitch: 0 } } });
  keys.push({ at: (t += 0.4), ease: 'smootherstep', pelvis: [dist, Y, 0], lean: 0.03, nod: 0, arms: { L: { swing: 0, spread: 0 }, R: { swing: 0, spread: 0 } } });
  return makeKeyed({ type: 'jump', t0, prev, keys, P, endPose: 'stand' });
}

/** Queda: 'back' = escorrega e cai sentado; 'forward' = tropeça e cai de joelhos e mãos. */
export function makeFall({ t0, prev, dir = 'back', P }) {
  const ah = P.ankleH;
  const [lf, lr] = relFoot(prev, prev.footL), [rf, rr] = relFoot(prev, prev.footR);
  let keys;
  if (dir === 'back') {
    keys = [
      { at: 0.22, ease: 'easeInCubic', pelvis: [-0.08, 0.86, 0], lean: -0.35, nod: -0.2,
        arms: { L: { swing: 1.3, spread: 0.35 }, R: { swing: 1.1, spread: 0.4 } },
        feet: { R: { pos: [rf + 0.38, 0.26, rr], pitch: -0.5 } } },
      { at: 0.5, ease: 'easeInCubic', pelvis: [-0.26, 0.15, 0], lean: -0.2, pelvisPitch: -0.3, nod: -0.25,
        arms: { L: { target: [-0.5, 0.05, -0.24], w: 1 }, R: { target: [-0.5, 0.05, 0.24], w: 1 } },
        feet: { L: { pos: [lf + 0.3, ah, lr - 0.02], pitch: -0.3 }, R: { pos: [rf + 0.45, ah, rr + 0.02], pitch: -0.4 } } },
      { at: 0.62, ease: 'easeOutCubic', pelvis: [-0.27, 0.12, 0], lean: -0.05, nod: 0.25 },
      { at: 1.05, ease: 'smootherstep', pelvis: [-0.28, 0.12, 0], lean: 0.12, nod: 0, pelvisPitch: -0.3,
        feet: { L: { pos: [lf + 0.42, ah, lr - 0.03], pitch: -0.6 }, R: { pos: [rf + 0.5, ah, rr + 0.03], pitch: -0.6 } } },
    ];
    return makeKeyed({ type: 'fall', t0, prev, keys, P, endPose: 'fallen-back' });
  }
  // para a frente: tropeça, joelhos e mãos no chão
  keys = [
    { at: 0.24, ease: 'easeInCubic', pelvis: [0.22, 0.86, 0], lean: 0.55, nod: -0.15,
      arms: { L: { swing: 1.2, spread: 0.2 }, R: { swing: 1.3, spread: 0.2 } },
      feet: { R: { pos: [rf + 0.42, ah, rr], lift: 0.12, pitch: 0 } } },
    { at: 0.55, ease: 'easeInCubic', pelvis: [0.36, 0.45, 0], lean: 1.28, nod: -0.4,
      arms: { L: { target: [0.85, 0.05, -0.2], w: 1 }, R: { target: [0.85, 0.05, 0.2], w: 1 } },
      feet: { L: { pos: [-0.08, 0.17, lr - 0.02], pitch: 1.25, lift: 0.05 }, R: { pos: [-0.06, 0.17, rr + 0.02], pitch: 1.25, lift: 0.05 } } },
    { at: 0.68, ease: 'easeOutCubic', pelvis: [0.37, 0.42, 0], lean: 1.32, nod: -0.1 },
    { at: 1.1, ease: 'smootherstep', pelvis: [0.36, 0.45, 0], lean: 1.26, nod: -0.25 },
  ];
  return makeKeyed({ type: 'fall', t0, prev, keys, P, endPose: 'fallen-forward' });
}

/** Levantar do chão (depois de uma queda). */
export function makeGetUp({ t0, prev, P }) {
  const ah = P.ankleH, Y = P.standPelvisY;
  const [lf, lr] = relFoot(prev, prev.footL), [rf, rr] = relFoot(prev, prev.footR);
  let keys;
  if (prev.pose === 'fallen-back') {
    // puxa os pés, rola para a frente sobre eles, agacha e sobe
    keys = [
      { at: 0.45, pelvis: [0, 0.14, 0], lean: 0.35, pelvisPitch: -0.1,
        feet: { L: { pos: [0.32, ah, lr], pitch: 0, lift: 0.06 }, R: { pos: [0.34, ah, rr], pitch: 0, lift: 0.06 } } },
      { at: 0.95, ease: 'easeInOutCubic', pelvis: [0.2, 0.56, 0], lean: 0.75, pelvisPitch: 0,
        arms: { L: { target: [-0.1, 0.06, -0.26], w: 0, swing: 0.6 }, R: { target: [-0.1, 0.06, 0.26], w: 0, swing: 0.6 } } },
      { at: 1.6, ease: 'smootherstep', pelvis: [0.33, Y, 0], lean: 0.03, arms: { L: { swing: 0, spread: 0 }, R: { swing: 0, spread: 0 } } },
    ];
  } else {
    // de joelhos e mãos: senta nos calcanhares, põe um pé à frente e sobe
    keys = [
      { at: 0.45, pelvis: [0.08, 0.5, 0], lean: 0.45, nod: 0, arms: { L: { w: 0, swing: 0.3 }, R: { w: 0, swing: 0.3 } } },
      { at: 0.85, pelvis: [0.12, 0.55, 0], lean: 0.35, feet: { L: { pos: [0.42, ah, lr], pitch: 0, lift: 0.08 } } },
      { at: 1.25, ease: 'easeInOutCubic', pelvis: [0.3, 0.75, 0], lean: 0.4, feet: { R: { pos: [0.42, ah, rr], pitch: 0, lift: 0.07 } } },
      { at: 1.7, ease: 'smootherstep', pelvis: [0.42, Y, 0], lean: 0.03, arms: { L: { swing: 0, spread: 0 }, R: { swing: 0, spread: 0 } } },
    ];
    void lf; void rf;
  }
  return makeKeyed({ type: 'stand', t0, prev, keys, P, endPose: 'stand' });
}
