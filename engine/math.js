// Utilitários numéricos puros. Nada aqui depende de tempo real nem de Math.random:
// todo o motor é função determinística de (cena, t).

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, x) => (b === a ? 0 : (x - a) / (b - a));

export const smoothstep = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
export const smootherstep = (t) => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const easeInOutCubic = (t) => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
export const easeOutCubic = (t) => { t = clamp(t); return 1 - Math.pow(1 - t, 3); };
export const easeInCubic = (t) => { t = clamp(t); return t * t * t; };
export const easeOutBack = (t, s = 1.4) => { t = clamp(t); const c = s + 1; return 1 + c * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2); };

/** Meia senoide: 0 nas pontas, 1 no meio. */
export const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));

/** Sino suave (sin²): 0 nas pontas com derivada zero — sem tranco no início/fim. */
export const bell = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t) ** 2);

/** Janela [a,b] remapeada para 0..1 com clamp. */
export const win = (t, a, b) => clamp((t - a) / (b - a));

export const EASES = { linear: (t) => clamp(t), smoothstep, smootherstep, easeInOutCubic, easeOutCubic, easeInCubic, easeOutBack };

export function wrapAngle(a) {
  return ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
}
/** Interpola ângulos pelo caminho mais curto. */
export function angleLerp(a, b, t) { return a + wrapAngle(b - a) * t; }

/** Yaw (rotação em Y) de um vetor direção no plano XZ. Frente = (sin y, 0, cos y). */
export const yawOf = (dx, dz) => Math.atan2(dx, dz);
export const fwdOf = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
/** Direita do personagem que olha para `yaw` (frente +Z => direita -X). */
export const rightOf = (yaw) => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });

// ---------- aleatoriedade com semente ----------

export function hash1(seed, i) {
  let h = Math.imul(seed | 0, 374761393) ^ Math.imul(i | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ruído de valor 1D suave em [-1,1]. */
export function noise1(seed, x) {
  const i = Math.floor(x), f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash1(seed, i), hash1(seed, i + 1), u) * 2 - 1;
}

/** Soma de oitavas, útil para micro-movimentos orgânicos. */
export function fbm1(seed, x, oct = 3) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let o = 0; o < oct; o++) { s += a * noise1(seed + o * 101, x * f); n += a; a *= 0.5; f *= 2; }
  return s / n;
}

export function strSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Busca binária do t em [a,b] onde f(t) (monótona crescente) atinge y. */
export function invertMonotone(f, y, a, b, iters = 48) {
  if (y <= f(a)) return a;
  if (y >= f(b)) return b;
  for (let i = 0; i < iters; i++) {
    const m = (a + b) / 2;
    if (f(m) < y) a = m; else b = m;
  }
  return (a + b) / 2;
}
