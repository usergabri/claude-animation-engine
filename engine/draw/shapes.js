// Primitivas de desenho 2D (Canvas) usadas para redesenhar o personagem a cada quadro.
import * as THREE from 'three';

/** Projeta pontos do mundo para pixels da tela usando a câmera Three.js atual. */
export class Projector {
  constructor(camera, W, H) {
    this.cam = camera; this.W = W; this.H = H;
    camera.updateMatrixWorld();
    this.inv = camera.matrixWorldInverse.clone();
    this.f = (H / 2) / Math.tan((camera.fov * Math.PI) / 360);
    this.camPos = camera.getWorldPosition(new THREE.Vector3());
    this.qInv = camera.getWorldQuaternion(new THREE.Quaternion()).invert();
  }
  /** {x, y, d}: pixels e profundidade (metros ao longo do eixo da câmera). */
  p(v) {
    const c = v.clone().applyMatrix4(this.inv);
    const d = Math.max(1e-3, -c.z);
    return { x: this.W / 2 + (c.x / d) * this.f, y: this.H / 2 - (c.y / d) * this.f, d };
  }
  depth(v) { return -v.clone().applyMatrix4(this.inv).z; }
  ppm(d) { return this.f / Math.max(1e-3, d); }
  /** Direção da luz no espaço da câmera: x direita, y cima, z para o observador. */
  lightCam(dirWorld) { return dirWorld.clone().applyQuaternion(this.qInv).normalize(); }
}

/** Contorno de dois círculos unidos pelas tangentes externas (membro afinado). Adiciona ao path atual. */
export function taperPath(ctx, a, ra, b, rb) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (d <= Math.abs(ra - rb) + 0.01) {
    const c = ra >= rb ? a : b, r = Math.max(ra, rb);
    ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); return;
  }
  const phi = Math.atan2(dy, dx), al = Math.acos((ra - rb) / d);
  ctx.moveTo(a.x + ra * Math.cos(phi + al), a.y + ra * Math.sin(phi + al));
  ctx.arc(a.x, a.y, ra, phi + al, phi + 2 * Math.PI - al);
  ctx.lineTo(b.x + rb * Math.cos(phi - al), b.y + rb * Math.sin(phi - al));
  ctx.arc(b.x, b.y, rb, phi - al, phi + al);
  ctx.closePath();
}

export function circlePath(ctx, c, r) { ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); }

/** Envoltória convexa (monotone chain). */
export function hull(pts) {
  const P = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}

/** Polígono fechado com cantos arredondados (curvas pelos pontos médios). */
export function smoothClosedPath(ctx, pts) {
  const n = pts.length;
  if (n < 3) return;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.moveTo(m0.x, m0.y);
  for (let i = 0; i < n; i++) { const p = pts[i], m = mid(p, pts[(i + 1) % n]); ctx.quadraticCurveTo(p.x, p.y, m.x, m.y); }
  ctx.closePath();
}

export function polyPath(ctx, pts) {
  if (!pts.length) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

// ---------------- cores ----------------
export function hexToRgb(h) {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
/** Cor da sombra: escurece e puxa para um tom frio (sombra de cel shading). */
export function shadeOf(hex, k = 0.68, cool = [70, 82, 120]) {
  const c = hexToRgb(hex);
  return rgbToHex(c.map((v, i) => v * k + cool[i] * (1 - k) * 0.55));
}
export function mix(hexA, hexB, t) {
  const a = hexToRgb(hexA), b = hexToRgb(hexB);
  return rgbToHex(a.map((v, i) => v + (b[i] - v) * t));
}

// ---------------- cel shading por deslocamento ----------------
/**
 * Pinta a parte em sombra de uma forma: região da forma que NÃO é coberta pela mesma forma
 * deslocada na direção da luz (na tela). Funciona para qualquer união de subpaths.
 * Também pinta o brilho de borda (rim) do lado iluminado quando a luz vem de lado/de trás.
 */
export class Shader {
  constructor(W, H) {
    this.W = W; this.H = H;
    this.cv = makeCanvas(W, H);
    this.g = this.cv.getContext('2d');
  }
  /**
   * @param ctx destino
   * @param build (g) => adiciona a forma ao path de g
   * @param bbox {x0,y0,x1,y1} em px
   * @param sizePx tamanho característico da forma (raio)
   * @param L luz no espaço da câmera
   * @param opt {tint, rim, rimColor, strength}
   */
  apply(ctx, build, bbox, sizePx, L, opt = {}) {
    const pad = Math.ceil(sizePx * 2 + 8);
    const x0 = Math.max(0, Math.floor(bbox.x0 - pad)), y0 = Math.max(0, Math.floor(bbox.y0 - pad));
    const x1 = Math.min(this.W, Math.ceil(bbox.x1 + pad)), y1 = Math.min(this.H, Math.ceil(bbox.y1 + pad));
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    let sx = L.x, sy = -L.y;
    const sl = Math.hypot(sx, sy);
    if (sl < 1e-3) { sx = 0; sy = -1; } else { sx /= sl; sy /= sl; }
    const k = opt.strength ?? 1;
    const shift = sizePx * 0.72 * (1 - L.z) * k;
    const g = this.g;
    // sombra
    if (shift > 0.4) {
      g.save();
      g.clearRect(x0, y0, w, h);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = opt.tint || '#b8c0d4';
      g.beginPath(); build(g); g.fill();
      g.globalCompositeOperation = 'destination-out';
      g.translate(sx * shift, sy * shift);
      g.beginPath(); build(g); g.fill();
      g.restore();
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(this.cv, x0, y0, w, h, x0, y0, w, h);
      ctx.restore();
    }
    // brilho de borda do lado da luz
    const rimA = (opt.rim ?? 0.8) * Math.max(0, Math.min(1, (0.55 - L.z) / 1.0));
    if (rimA > 0.02) {
      const d = Math.max(1.6, sizePx * 0.09);
      g.save();
      g.clearRect(x0, y0, w, h);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = opt.rimColor || '#ffffff';
      g.beginPath(); build(g); g.fill();
      g.globalCompositeOperation = 'destination-out';
      g.translate(-sx * d, -sy * d);
      g.beginPath(); build(g); g.fill();
      g.restore();
      ctx.save();
      ctx.globalAlpha = rimA;
      ctx.drawImage(this.cv, x0, y0, w, h, x0, y0, w, h);
      ctx.restore();
    }
  }
}

export function makeCanvas(W, H) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H);
  const c = document.createElement('canvas'); c.width = W; c.height = H; return c;
}

export function bboxOf(pts, r = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x - (p.r ?? r)); y0 = Math.min(y0, p.y - (p.r ?? r)); x1 = Math.max(x1, p.x + (p.r ?? r)); y1 = Math.max(y1, p.y + (p.r ?? r)); }
  return { x0, y0, x1, y1 };
}
