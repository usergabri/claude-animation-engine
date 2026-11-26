// Caminho no chão (plano XZ) suavizado por Catmull-Rom e parametrizado por comprimento de arco.
import { clamp, yawOf } from './math.js';

function cr(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return { x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) };
}

export class Path {
  /** @param {Array<[number,number]>} pts pontos [x,z] */
  constructor(pts, samplesPerSeg = 32) {
    const P = [];
    for (const p of pts) {
      const q = { x: p[0], z: p[1] };
      const last = P[P.length - 1];
      if (!last || Math.hypot(q.x - last.x, q.z - last.z) > 1e-6) P.push(q);
    }
    this.points = P;
    this.samples = [];
    if (P.length === 1) this.samples.push(P[0], P[0]);
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      for (let j = 0; j < samplesPerSeg; j++) this.samples.push(cr(p0, p1, p2, p3, j / samplesPerSeg));
    }
    if (P.length > 1) this.samples.push(P[P.length - 1]);
    this.cum = [0];
    for (let i = 1; i < this.samples.length; i++) {
      const a = this.samples[i - 1], b = this.samples[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  _locate(s) {
    s = clamp(s, 0, this.length);
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const seg = this.cum[hi] - this.cum[lo];
    return { i: lo, f: seg > 0 ? (s - this.cum[lo]) / seg : 0 };
  }

  pointAt(s) {
    const { i, f } = this._locate(s);
    const a = this.samples[i], b = this.samples[Math.min(i + 1, this.samples.length - 1)];
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  }

  tangentAt(s) {
    const h = Math.min(0.05, this.length / 4 || 0.05);
    const a = this.pointAt(Math.max(0, s - h)), b = this.pointAt(Math.min(this.length, s + h));
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
    if (l < 1e-9) return { x: 0, z: 1 };
    return { x: dx / l, z: dz / l };
  }

  yawAt(s) { const t = this.tangentAt(s); return yawOf(t.x, t.z); }
}
