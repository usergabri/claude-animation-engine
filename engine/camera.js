// Câmera (versão Fase 1): segue um personagem com alvo suavizado e chaves em coordenadas esféricas.
// A Fase 6 substitui isto por planos completos (dolly, grua, POV, zoom narrativo, tremida).
import * as THREE from 'three';
import { EASES, lerp } from './math.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * def = { follow: 'id', smooth: 0.6, keys: [{t, az, dist, height, fov, lookY, ease}] }
 *   az: graus em torno do alvo (0 = câmera em +Z do alvo), dist: metros, height: altura relativa ao alvo
 */
export class FollowCamera {
  constructor(def, scene) {
    this.def = def; this.scene = scene;
    this.keys = (def.keys || [{ t: 0, az: 30, dist: 5, height: 1.5, fov: 40 }]).slice().sort((a, b) => a.t - b.t);
  }
  _key(t) {
    const K = this.keys;
    if (t <= K[0].t) return { ...K[0] };
    if (t >= K[K.length - 1].t) return { ...K[K.length - 1] };
    let i = 0; while (K[i + 1].t < t) i++;
    const a = K[i], b = K[i + 1];
    const e = (EASES[b.ease || 'smootherstep'])((t - a.t) / (b.t - a.t));
    const o = {};
    for (const k of ['az', 'dist', 'height', 'fov', 'lookY']) o[k] = lerp(a[k] ?? 0, b[k] ?? a[k] ?? 0, e);
    return o;
  }
  _target(t) {
    const ch = this.scene.characters.get(this.def.follow);
    if (!ch) return V(0, 1, 0);
    const w = this.def.smooth ?? 0.6, n = 9;
    const acc = V();
    let ws = 0;
    for (let i = 0; i < n; i++) {
      const dt = (i / (n - 1) - 0.5) * 2 * w;
      const k = Math.cos(dt / (w || 1) * Math.PI / 2) ** 2 + 1e-3;
      acc.addScaledVector(ch.loco(t + dt).pelvis, k); ws += k;
    }
    return acc.multiplyScalar(1 / ws);
  }
  at(t) {
    const k = this._key(t);
    const tg = this._target(t);
    tg.y += k.lookY ?? 0.15;
    const az = (k.az * Math.PI) / 180;
    const pos = V(tg.x + Math.sin(az) * k.dist, tg.y + k.height, tg.z + Math.cos(az) * k.dist);
    return { pos, target: tg, fov: k.fov || 40 };
  }
}
