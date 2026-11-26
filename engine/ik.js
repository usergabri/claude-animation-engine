// IK analítico de dois ossos (lei dos cossenos) com vetor de polo.
import * as THREE from 'three';

const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _perp = new THREE.Vector3();

/**
 * @param {THREE.Vector3} root  articulação raiz (quadril / ombro)
 * @param {THREE.Vector3} target posição desejada da ponta (tornozelo / mão)
 * @param {number} l1 comprimento do primeiro osso
 * @param {number} l2 comprimento do segundo osso
 * @param {THREE.Vector3} pole ponto para onde a articulação do meio deve apontar (joelho p/ frente, cotovelo p/ trás)
 * @returns {{mid:THREE.Vector3,end:THREE.Vector3,clamped:boolean,error:number}}
 */
export function twoBone(root, target, l1, l2, pole) {
  _d.subVectors(target, root);
  let dist = _d.length();
  const minD = Math.abs(l1 - l2) + 1e-4, maxD = (l1 + l2) * 0.9999;
  let clamped = false;
  if (dist > maxD) { dist = maxD; clamped = true; }
  if (dist < minD) { dist = minD; clamped = true; }
  const dir = _d.lengthSq() > 1e-12 ? _d.clone().normalize() : new THREE.Vector3(0, -1, 0);

  _p.subVectors(pole, root);
  _perp.copy(_p).addScaledVector(dir, -_p.dot(dir));
  if (_perp.lengthSq() < 1e-10) {
    // polo alinhado com o osso: escolhe qualquer perpendicular estável
    _perp.set(0, 0, 1).addScaledVector(dir, -dir.z);
    if (_perp.lengthSq() < 1e-10) _perp.set(1, 0, 0).addScaledVector(dir, -dir.x);
  }
  _perp.normalize();

  const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const mid = root.clone().addScaledVector(dir, cosA * l1).addScaledVector(_perp, sinA * l1);
  const end = root.clone().addScaledVector(dir, dist);
  return { mid, end, clamped, error: end.distanceTo(target) };
}
