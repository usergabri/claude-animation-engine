// Esqueleto 3D do personagem. Recebe um "estado de corpo" (pelve, rotações, alvos de pés e mãos)
// e devolve a posição de todas as articulações no mundo.
//
// Convenção de eixos locais: +Z frente, +Y cima, +X esquerda do personagem.
// Euler 'YXZ' = (pitch, yaw, roll): pitch positivo inclina para a frente.
import * as THREE from 'three';
import { twoBone } from './ik.js';

export const DEFAULT_PROPS = {
  standPelvisY: 0.93,
  hipDrop: 0.04,
  hipHalf: 0.09,
  thigh: 0.45,
  shin: 0.44,
  ankleH: 0.08,
  footLen: 0.17, // do tornozelo à ponta
  heelLen: 0.05, // do tornozelo ao calcanhar
  footHalfWidth: 0.1, // afastamento lateral dos pés em pé
  spine: 0.46,
  neck: 0.09,
  headR: 0.14,
  shoulderHalf: 0.19,
  upperArm: 0.29,
  foreArm: 0.26,
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const qE = (pitch, yaw, roll) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));

/** Pontos de ponta e calcanhar do pé a partir do tornozelo. */
export function footPoints(ankle, yaw, pitch, P = DEFAULT_PROPS) {
  const q = qE(pitch, yaw, 0);
  const toe = V(0, -P.ankleH, P.footLen).applyQuaternion(q).add(ankle);
  const heel = V(0, -P.ankleH, -P.heelLen).applyQuaternion(q).add(ankle);
  return { toe, heel };
}

/** Quanto o tornozelo precisa subir para nenhuma parte do pé atravessar o chão (y=0). */
export function footGroundLift(ankle, yaw, pitch, P = DEFAULT_PROPS) {
  const { toe, heel } = footPoints(ankle, yaw, pitch, P);
  return Math.max(0, -Math.min(toe.y, heel.y));
}

/**
 * Estado de corpo esperado:
 * {
 *   pelvis: Vector3, yaw, twist, pelvisPitch, pelvisRoll,
 *   lean, side, chestTwist, breath,
 *   headYaw (mundo), headPitch, headRoll,
 *   footL/footR: {pos: Vector3 (tornozelo), yaw, pitch},
 *   armL/armR: {swing, spread, target?: Vector3, w?: number},
 *   kneePole?: {L?: Vector3, R?: Vector3}  // direção extra para o joelho
 * }
 */
export function solve(s, P = DEFAULT_PROPS) {
  const pel = s.pelvis.clone();
  const pelYaw = s.yaw + (s.twist || 0);
  const qP = qE(s.pelvisPitch || 0, pelYaw, s.pelvisRoll || 0);
  const hipOff = (side) => V(side === 'L' ? P.hipHalf : -P.hipHalf, -P.hipDrop, 0).applyQuaternion(qP);

  // Garante alcance das pernas abaixando a pelve. Nunca deixa a perna passar de ~96% de extensão:
  // perto da extensão total o joelho fica instável (pequenas mudanças viram saltos grandes) e,
  // se o IK não alcançar, o tornozelo real sai do alvo e o pé "desliza". O mínimo suave evita quinas.
  const Lmax = (P.thigh + P.shin) * (P.maxLegExtension ?? 0.96);
  const k = 0.02, smin = (a, b) => -k * Math.log(Math.exp(-a / k) + Math.exp(-b / k));
  let lowered = 0;
  for (const side of ['L', 'R']) {
    const f = s['foot' + side].pos;
    const h = pel.clone().add(hipOff(side));
    const hz2 = (f.x - h.x) ** 2 + (f.z - h.z) ** 2;
    const maxHipY = f.y + Math.sqrt(Math.max(0, Lmax * Lmax - hz2));
    const ny = smin(h.y, maxHipY);
    lowered += h.y - ny; pel.y -= h.y - ny;
  }

  const J = { pelvis: pel, qPelvis: qP, lowered };
  const pelFwd = V(0, 0, 1).applyQuaternion(qE(0, pelYaw, 0));

  // ---- tronco ----
  const chestYaw = s.yaw + (s.chestTwist ?? -(s.twist || 0) * 0.6);
  const lean = s.lean || 0, sideBend = s.side || 0;
  const qC = qE(lean, chestYaw, sideBend);
  const qMid = qE(lean * 0.5 + (s.pelvisPitch || 0) * 0.5, (pelYaw + chestYaw) / 2, sideBend * 0.5);
  const breath = s.breath || 0;
  J.qChest = qC;
  J.belly = V(0, P.spine * 0.5, 0).applyQuaternion(qMid).add(pel);
  J.chest = V(0, P.spine + breath * 0.006, 0).applyQuaternion(qC).add(pel);
  J.neckBase = V(0, 0.05, 0).applyQuaternion(qC).add(J.chest);
  J.shoulderL = V(P.shoulderHalf, -0.03 + breath * 0.004, 0).applyQuaternion(qC).add(J.chest);
  J.shoulderR = V(-P.shoulderHalf, -0.03 + breath * 0.004, 0).applyQuaternion(qC).add(J.chest);

  // ---- cabeça ----
  const qH = qE(s.headPitch || 0, s.headYaw ?? chestYaw, s.headRoll || 0);
  J.qHead = qH;
  const qNeck = qC.clone().slerp(qH, 0.5);
  J.neckTop = V(0, P.neck, 0).applyQuaternion(qNeck).add(J.neckBase);
  J.head = V(0, P.headR * 0.95, 0.015).applyQuaternion(qH).add(J.neckTop);

  // ---- pernas ----
  J.ik = {};
  for (const side of ['L', 'R']) {
    const f = s['foot' + side];
    const hip = pel.clone().add(hipOff(side));
    const footFwd = V(Math.sin(f.yaw), 0, Math.cos(f.yaw));
    const kneeDir = footFwd.clone().add(pelFwd).normalize();
    if (s.kneePole && s.kneePole[side]) kneeDir.add(s.kneePole[side]).normalize();
    const pole = hip.clone().add(f.pos).multiplyScalar(0.5).addScaledVector(kneeDir, 0.8);
    const r = twoBone(hip, f.pos, P.thigh, P.shin, pole);
    const fp = footPoints(r.end, f.yaw, f.pitch || 0, P);
    J['hip' + side] = hip;
    J['knee' + side] = r.mid;
    J['ankle' + side] = r.end;
    J['toe' + side] = fp.toe;
    J['heel' + side] = fp.heel;
    J['footYaw' + side] = f.yaw;
    J.ik['leg' + side] = r.error;
  }

  // ---- braços ----
  const qYaw = qE(0, chestYaw, 0);
  const armLen = P.upperArm + P.foreArm;
  for (const side of ['L', 'R']) {
    const a = s['arm' + side] || { swing: 0, spread: 0 };
    const sign = side === 'L' ? 1 : -1;
    const sh = J['shoulder' + side];
    const sw = a.swing || 0;
    // braço solto pende com a gravidade (só o yaw do peito importa)
    const hang = V(sign * (0.04 + (a.spread || 0)), -Math.cos(sw), Math.sin(sw) + 0.05)
      .normalize().multiplyScalar(armLen * 0.96).applyQuaternion(qYaw).add(sh);
    let target = hang;
    if (a.target && (a.w || 0) > 0) target = hang.clone().lerp(a.target, a.w);
    const pole = V(sign * 0.25, -0.25, -0.45).applyQuaternion(qYaw).add(sh);
    const r = twoBone(sh, target, P.upperArm, P.foreArm, pole);
    J['elbow' + side] = r.mid;
    J['hand' + side] = r.end;
    J.ik['arm' + side] = r.error;
  }
  return J;
}

export const BONES = [
  ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['heelL', 'toeL'], ['ankleL', 'heelL'], ['ankleL', 'toeL'],
  ['hipR', 'kneeR'], ['kneeR', 'ankleR'], ['heelR', 'toeR'], ['ankleR', 'heelR'], ['ankleR', 'toeR'],
  ['pelvis', 'belly'], ['belly', 'chest'], ['chest', 'neckBase'], ['neckBase', 'neckTop'],
  ['shoulderL', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'handL'], ['shoulderR', 'elbowR'], ['elbowR', 'handR'],
];
