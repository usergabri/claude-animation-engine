// Redesenha o personagem em 2D, do zero, a cada quadro, a partir do esqueleto 3D resolvido.
//
// - Membros: dois círculos unidos por tangentes (afinam do quadril ao tornozelo, do ombro ao punho).
// - Tronco: silhueta = envoltória das seções elípticas 3D (quadril, cintura, peito, ombros) projetadas.
// - Roupas: faixas, listras, botões e gravata vivem em coordenadas (v, θ) da superfície 3D do tronco
//   e são projetados; por isso comprimem nas bordas quando o personagem gira.
// - Cabelo e chapéus: malhas de quadriláteros presas à cabeça, sombreadas em 2 tons pela luz real.
// - Ordem por profundidade (pintor) entre partes; contorno só na silhueta de cada parte.
// - Cel shading pela direção real do sol (ver Shader em shapes.js).
import * as THREE from 'three';
import { taperPath, circlePath, hull, smoothClosedPath, polyPath, shadeOf, mix, bboxOf } from './shapes.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const DEFAULT_LOOK = {
  skin: '#ffffff',
  skinShade: '#c3cbe0', // multiplicador da sombra na pele
  shadeTint: '#a9b2cc', // multiplicador da sombra nas roupas (neutro-frio: escurece qualquer cor sem sujar)
  outline: '#1f1f27',
  shirt: '#4a78b5',
  pants: '#30364a',
  shoes: '#26221f',
  sleeves: 'long', // 'long' | 'short'
  stripes: null, // { color, count }
  buttons: false,
  tie: null, // cor
  hair: null, // { color, style: 'short' | 'bob' }
  hat: null, // { type: 'fedora' | 'cap', color }
  eyes: true, // olhos provisórios (a Fase 3 traz o rosto completo)
  lineWidth: 0.011, // espessura do contorno em metros
  build: { shoulders: 1, belly: 1, hips: 1, limbs: 1 },
};

// ------------------------------------------------------------------ tronco
function torsoModel(J, build) {
  const c0 = V(0, -0.03, 0).applyQuaternion(J.qPelvis).add(J.pelvis);
  const c2 = V(0, 0.01, 0).applyQuaternion(J.qChest).add(J.chest);
  const ctrl = J.belly.clone().multiplyScalar(2).sub(c0.clone().add(c2).multiplyScalar(0.5));
  const sh = build.shoulders ?? 1, be = build.belly ?? 1, hp = build.hips ?? 1;
  const WX = [[0, 0.155 * hp], [0.5, 0.15 * be], [0.85, 0.175 * sh], [1, 0.125 * sh]];
  const WZ = [[0, 0.1 * hp], [0.5, 0.112 * be], [0.85, 0.105], [1, 0.072]];
  const interp = (T, v) => {
    for (let i = 1; i < T.length; i++) if (v <= T[i][0]) { const a = T[i - 1], b = T[i]; const u = (v - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * u; }
    return T[T.length - 1][1];
  };
  const center = (v) => {
    const a = (1 - v) * (1 - v), b = 2 * (1 - v) * v, c = v * v;
    return V(c0.x * a + ctrl.x * b + c2.x * c, c0.y * a + ctrl.y * b + c2.y * c, c0.z * a + ctrl.z * b + c2.z * c);
  };
  const quat = (v) => J.qPelvis.clone().slerp(J.qChest, v);
  const point = (v, th) => V(interp(WX, v) * Math.sin(th), 0, interp(WZ, v) * Math.cos(th)).applyQuaternion(quat(v)).add(center(v));
  const normal = (v, th) => V(Math.sin(th) / interp(WX, v), 0, Math.cos(th) / interp(WZ, v)).normalize().applyQuaternion(quat(v));
  return { center, quat, point, normal, wx: (v) => interp(WX, v), wz: (v) => interp(WZ, v) };
}

// ------------------------------------------------------------------ malhas presas à cabeça
function capQuads(axis, cosMax, nA, nB, radiusFn) {
  const A = axis.clone().normalize();
  const U = Math.abs(A.y) < 0.9 ? V(0, 1, 0).cross(A).normalize() : V(1, 0, 0).cross(A).normalize();
  const Wv = A.clone().cross(U).normalize();
  const aMax = Math.acos(cosMax);
  const pt = (i, j) => {
    const a = (i / nA) * aMax, b = (j / nB) * Math.PI * 2;
    const dir = A.clone().multiplyScalar(Math.cos(a)).addScaledVector(U, Math.sin(a) * Math.cos(b)).addScaledVector(Wv, Math.sin(a) * Math.sin(b));
    return { p: dir.clone().multiplyScalar(radiusFn(a / aMax)), n: dir };
  };
  const quads = [];
  for (let i = 0; i < nA; i++) for (let j = 0; j < nB; j++) {
    const c = [pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)];
    quads.push({ pts: c.map((q) => q.p), n: c[0].n.clone().add(c[2].n).normalize() });
  }
  return quads;
}

function fedoraQuads(R) {
  const quads = [], nB = 32, y0 = 0.42 * R, y1 = 1.12 * R, rc = 0.84 * R;
  const ring = (y, r, b) => V(Math.sin(b) * r, y, Math.cos(b) * r);
  for (let j = 0; j < nB; j++) {
    const b0 = (j / nB) * Math.PI * 2, b1 = ((j + 1) / nB) * Math.PI * 2, bm = (b0 + b1) / 2;
    const curl = (b) => 0.12 * R * Math.abs(Math.sin(b)); // abas levantadas dos lados
    // aba
    for (let k = 0; k < 2; k++) {
      const r0 = rc + (k / 2) * 0.72 * R, r1 = rc + ((k + 1) / 2) * 0.72 * R;
      const y = (r, b) => y0 + curl(b) * ((r - rc) / (0.72 * R)) ** 1.5;
      quads.push({ pts: [ring(y(r0, b0), r0, b0), ring(y(r1, b0), r1, b0), ring(y(r1, b1), r1, b1), ring(y(r0, b1), r0, b1)], n: V(0, 1, 0), flat: true, part: 'brim' });
    }
    // copa (afunila em cima) + fita
    const rTop = rc * 0.9;
    quads.push({ pts: [ring(y0, rc, b0), ring(y0 + 0.16 * R, rc * 0.985, b0), ring(y0 + 0.16 * R, rc * 0.985, b1), ring(y0, rc, b1)], n: V(Math.sin(bm), 0, Math.cos(bm)), part: 'band' });
    quads.push({ pts: [ring(y0 + 0.16 * R, rc * 0.985, b0), ring(y1, rTop, b0), ring(y1, rTop, b1), ring(y0 + 0.16 * R, rc * 0.985, b1)], n: V(Math.sin(bm), 0.15, Math.cos(bm)).normalize(), part: 'crown' });
    // topo com vinco central
    const dent = (b) => y1 - 0.08 * R * Math.abs(Math.cos(b));
    quads.push({ pts: [ring(y1, rTop, b0), ring(dent(b0), rTop * 0.35, b0), ring(dent(b1), rTop * 0.35, b1), ring(y1, rTop, b1)], n: V(0, 1, 0), part: 'crown' });
  }
  return quads;
}

function capHatQuads(R) {
  const crown = capQuads(V(0, 1, -0.08), 0.18, 7, 30, () => 1.07 * R).map((q) => ({ ...q, part: 'crown' }));
  const quads = [...crown], nB = 18, y = 0.2 * R;
  for (let j = 0; j < nB; j++) {
    const b0 = -1.25 + (j / nB) * 2.5, b1 = -1.25 + ((j + 1) / nB) * 2.5;
    const out = (b) => 1.0 * R + 0.78 * R * Math.pow(Math.max(0, Math.cos(b * 1.15)), 0.6);
    const P = (r, b) => V(Math.sin(b) * r, y - 0.18 * (r - R), Math.cos(b) * r);
    quads.push({ pts: [P(0.98 * R, b0), P(out(b0), b0), P(out(b1), b1), P(0.98 * R, b1)], n: V(0, 1, 0.18).normalize(), flat: true, part: 'brim' });
  }
  return quads;
}

// ------------------------------------------------------------------ desenho
export function drawCharacter(ctx, J, P, lookIn, proj, sunDir, shader) {
  const look = { ...DEFAULT_LOOK, ...lookIn, build: { ...DEFAULT_LOOK.build, ...(lookIn?.build || {}) } };
  const L = proj.lightCam(sunDir);
  const dRef = proj.depth(J.chest);
  const o = Math.min(6, Math.max(1.2, look.lineWidth * proj.ppm(dRef)));
  const OUT = look.outline;
  const camPos = proj.camPos;
  const lim = look.build.limbs ?? 1;
  const pr = (v, rMeters = 0) => { const q = proj.p(v); q.r = rMeters * proj.ppm(q.d); return q; };
  const facing = (pt, n) => n.dot(camPos.clone().sub(pt).normalize());

  const strokeFill = (build, fill, lw = o) => {
    ctx.beginPath(); build(ctx);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = lw * 2; ctx.strokeStyle = OUT; ctx.stroke();
    ctx.fillStyle = fill; ctx.fill();
  };
  const shade = (build, pts, size, base, opt = {}) =>
    shader.apply(ctx, build, bboxOf(pts), size, L, { tint: opt.tint || look.shadeTint, rim: opt.rim ?? 0.75, strength: opt.strength });

  const parts = [];

  // ---------------- pernas ----------------
  for (const s of ['L', 'R']) {
    const H = pr(J['hip' + s], 0.072 * lim), K = pr(J['knee' + s], 0.056 * lim), A = pr(J['ankle' + s], 0.046 * lim);
    const T = pr(J['toe' + s], 0.036), He = pr(J['heel' + s], 0.04);
    const legB = (g) => { taperPath(g, H, H.r, K, K.r); taperPath(g, K, K.r, A, A.r); };
    const shoeB = (g) => { taperPath(g, A, A.r * 1.02, T, T.r); taperPath(g, He, He.r, T, T.r); };
    parts.push({
      depth: (H.d + K.d) / 2, draw() {
        strokeFill(legB, look.pants);
        shade(legB, [H, K, A], (H.r + K.r) / 2, look.pants);
        strokeFill(shoeB, look.shoes);
        shade(shoeB, [A, T, He], A.r, look.shoes, { rim: 0.4 });
      },
    });
  }

  // ---------------- tronco ----------------
  const TM = torsoModel(J, look.build);
  const ring = (v, n = 20) => Array.from({ length: n }, (_, i) => pr(TM.point(v, (i / n) * Math.PI * 2)));
  const torsoPts = [0, 0.15, 0.35, 0.5, 0.65, 0.8, 0.9, 1].flatMap((v) => ring(v));
  const torsoHull = hull(torsoPts);
  const torsoB = (g) => smoothClosedPath(g, torsoHull);
  const visArc = (v, N = 44, thr = -0.12) => {
    const th = Array.from({ length: N }, (_, i) => -Math.PI + (2 * Math.PI * i) / N);
    const vis = th.map((t) => facing(TM.point(v, t), TM.normal(v, t)) > thr);
    if (vis.every((x) => !x)) return [];
    if (vis.every((x) => x)) return th;
    let s = vis.findIndex((x, i) => x && !vis[(i - 1 + N) % N]);
    const out = [];
    for (let k = 0; k < N && vis[(s + k) % N]; k++) out.push(th[(s + k) % N]);
    return out;
  };
  const bandPoly = (v0, v1) => {
    const ths = visArc((v0 + v1) / 2);
    if (ths.length < 2) return null;
    return [...ths.map((t) => pr(TM.point(v1, t))), ...ths.slice().reverse().map((t) => pr(TM.point(v0, t)))];
  };
  const torsoDepth = proj.depth(J.belly) - 0.04;
  parts.push({
    depth: torsoDepth, draw() {
      strokeFill(torsoB, look.shirt);
      ctx.save(); ctx.beginPath(); torsoB(ctx); ctx.clip();
      // listras (faixas na superfície 3D)
      if (look.stripes) {
        const n = look.stripes.count || 4, th = look.stripes.width || 0.045;
        for (let k = 0; k < n; k++) {
          const vc = 0.24 + (n === 1 ? 0.3 : (k * 0.62) / (n - 1));
          const poly = bandPoly(vc - th / 2, vc + th / 2);
          if (poly) { ctx.beginPath(); polyPath(ctx, poly); ctx.fillStyle = look.stripes.color; ctx.fill(); }
        }
      }
      // carcela e botões
      if (look.buttons) {
        const line = [];
        for (let v = 0.13; v <= 0.99; v += 0.03) { const p = TM.point(v, 0); if (facing(p, TM.normal(v, 0)) > 0) line.push(pr(p)); }
        if (line.length > 1) { ctx.beginPath(); ctx.moveTo(line[0].x, line[0].y); for (const q of line) ctx.lineTo(q.x, q.y); ctx.lineWidth = Math.max(1, o * 0.6); ctx.strokeStyle = shadeOf(look.shirt, 0.7); ctx.stroke(); }
        for (const v of [0.3, 0.48, 0.66, 0.84]) {
          const c = TM.point(v, 0); if (facing(c, TM.normal(v, 0)) <= 0.05) continue;
          const q = TM.quat(v);
          decal(ctx, proj, c, V(1, 0, 0).applyQuaternion(q), V(0, 1, 0).applyQuaternion(q), 0.011, 0.011, look.outline);
        }
      }
      // cós da calça
      const band = bandPoly(-0.02, 0.13);
      if (band) {
        ctx.beginPath(); polyPath(ctx, band); ctx.fillStyle = look.pants; ctx.fill();
        const ths = visArc(0.065);
        ctx.beginPath(); ths.forEach((t, i) => { const q = pr(TM.point(0.13, t)); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.lineWidth = Math.max(1, o * 0.8); ctx.strokeStyle = OUT; ctx.stroke();
      }
      // gravata
      if (look.tie && facing(TM.point(0.6, 0), TM.normal(0.6, 0)) > 0) {
        const edge = [[0.985, 0.075], [0.93, 0.06], [0.9, 0.05], [0.4, 0.13]];
        const left = edge.map(([v, t]) => pr(TM.point(v, -t)));
        const right = edge.slice().reverse().map(([v, t]) => pr(TM.point(v, t)));
        const tip = pr(TM.point(0.33, 0));
        const tieB = (g) => polyPath(g, [...left, tip, ...right]);
        strokeFill(tieB, look.tie, o * 0.7);
        const knot = [[0.985, 0.075], [0.92, 0.055]];
        const kl = knot.map(([v, t]) => pr(TM.point(v, -t))), kr = knot.slice().reverse().map(([v, t]) => pr(TM.point(v, t)));
        ctx.beginPath(); polyPath(ctx, [...kl, ...kr]); ctx.lineWidth = o * 1.2; ctx.strokeStyle = OUT; ctx.stroke();
      }
      ctx.restore();
      const tb = bboxOf(torsoHull);
      shade(torsoB, torsoHull, (tb.x1 - tb.x0) * 0.5, look.shirt);
    },
  });

  // ---------------- braços ----------------
  for (const s of ['L', 'R']) {
    const S = pr(J['shoulder' + s], 0.054 * lim), E = pr(J['elbow' + s], 0.043 * lim), Wr = pr(J['hand' + s], 0.036 * lim);
    const dir = J['hand' + s].clone().sub(J['elbow' + s]).normalize();
    const Hc = pr(J['hand' + s].clone().addScaledVector(dir, 0.035), 0.043);
    const armB = (g) => { taperPath(g, S, S.r, E, E.r); taperPath(g, E, E.r, Wr, Wr.r); };
    const handB = (g) => circlePath(g, Hc, Hc.r);
    parts.push({
      depth: (E.d + Wr.d) / 2 - 0.1, draw() {
        const long = look.sleeves !== 'short';
        strokeFill(armB, long ? look.shirt : look.skin);
        shade(armB, [S, E, Wr], (S.r + E.r) / 2, long ? look.shirt : look.skin, { tint: long ? undefined : look.skinShade });
        if (!long) {
          const M = pr(J['shoulder' + s].clone().lerp(J['elbow' + s], 0.5), 0.05 * lim);
          const slB = (g) => taperPath(g, { x: S.x, y: S.y }, S.r * 1.03, M, M.r);
          strokeFill(slB, look.shirt);
          shade(slB, [S, M], S.r, look.shirt);
        }
        strokeFill(handB, look.skin);
        shade(handB, [Hc], Hc.r, look.skin, { tint: look.skinShade });
      },
    });
  }

  // ---------------- cabeça (pescoço, cabelo de trás, rosto, cabelo da frente, chapéu) ----------------
  const R = P.headR;
  const Hd = pr(J.head, R);
  const NB = pr(J.neckBase, 0.047), NT = pr(J.neckTop, 0.044);
  const qH = J.qHead;
  const toWorld = (p) => p.clone().applyQuaternion(qH).add(J.head);
  const sunW = sunDir.clone().normalize();
  let hairQ = [];
  if (look.hair) {
    const st = look.hair.style || 'short';
    if (st === 'bob') hairQ = capQuads(V(0, 0.5, -0.85), -0.22, 9, 32, (u) => R * (1.06 + 0.07 * u * u));
    else hairQ = capQuads(V(0, 1, -0.4), 0.22, 7, 30, () => R * 1.05);
  }
  const hatQ = look.hat ? (look.hat.type === 'cap' ? capHatQuads(R) : fedoraQuads(R)) : [];
  const meshProj = (Q) => Q.map((q) => {
    const w = q.pts.map(toWorld), n = q.n.clone().applyQuaternion(qH);
    const c = w[0].clone().add(w[2]).multiplyScalar(0.5);
    return { ...q, w, n, c, s: w.map((p) => proj.p(p)), d: proj.depth(c), face: facing(c, n) };
  });
  const hairP = meshProj(hairQ), hatP = meshProj(hatQ);
  const drawMesh = (Q, colorOf) => {
    if (!Q.length) return;
    const S = Q.slice().sort((a, b) => b.d - a.d);
    ctx.lineJoin = 'round';
    ctx.lineWidth = o * 2; ctx.strokeStyle = OUT;
    for (const q of S) { ctx.beginPath(); polyPath(ctx, q.s); ctx.stroke(); }
    for (const q of S) { const c = colorOf(q); ctx.beginPath(); polyPath(ctx, q.s); ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.fill(); ctx.stroke(); }
  };
  const cel = (base, q, back = false) => {
    const nd = (back || q.face < 0 ? q.n.clone().negate() : q.n).dot(sunW);
    return nd > 0.12 ? base : shadeOf(base, 0.6);
  };
  parts.push({
    depth: Hd.d - 0.12, draw() {
      const neckB = (g) => taperPath(g, NB, NB.r, NT, NT.r);
      strokeFill(neckB, look.skin);
      shade(neckB, [NB, NT], NB.r, look.skin, { tint: look.skinShade });
      if (look.hair) drawMesh(hairP.filter((q) => q.face <= 0), (q) => shadeOf(look.hair.color, 0.75));
      const headB = (g) => circlePath(g, Hd, Hd.r);
      strokeFill(headB, look.skin);
      shade(headB, [Hd], Hd.r, look.skin, { tint: look.skinShade, rim: 0.95 });
      if (look.eyes) {
        for (const sx of [0.33, -0.33]) {
          const dir = V(sx, 0.08, 0.94).normalize();
          const c = toWorld(dir.clone().multiplyScalar(R));
          const n = dir.clone().applyQuaternion(qH);
          if (facing(c, n) < 0.12) continue;
          const u = V(1, 0, 0).applyQuaternion(qH), v = V(0, 1, 0).applyQuaternion(qH);
          decal(ctx, proj, c, u, v, 0.016, 0.024, look.outline);
        }
      }
      if (look.hair) drawMesh(hairP.filter((q) => q.face > 0), (q) => cel(look.hair.color, q));
      if (look.hat) {
        const hc = look.hat.color || '#3d3530';
        const band = look.hat.band || shadeOf(hc, 0.45);
        drawMesh(hatP, (q) => (q.part === 'band' ? band : cel(hc, q, q.flat && q.face < 0)));
      }
    },
  });

  parts.sort((a, b) => b.depth - a.depth);
  for (const p of parts) p.draw();

  // profundidade mais próxima (para posicionar o plano do personagem na cena 3D)
  let minD = Infinity;
  for (const k of ['head', 'chest', 'pelvis', 'handL', 'handR', 'kneeL', 'kneeR', 'toeL', 'toeR', 'elbowL', 'elbowR']) minD = Math.min(minD, proj.depth(J[k]));
  return { minDepth: minD - 0.16 };
}

/** Elipse "colada" numa superfície 3D: os eixos são projetados, então ela encurta de lado. */
function decal(ctx, proj, c, u, v, ru, rv, color) {
  const p0 = proj.p(c), pu = proj.p(c.clone().addScaledVector(u, ru)), pv = proj.p(c.clone().addScaledVector(v, rv));
  ctx.save();
  ctx.setTransform(pu.x - p0.x, pu.y - p0.y, pv.x - p0.x, pv.y - p0.y, p0.x, p0.y);
  ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.restore();
  ctx.fillStyle = color; ctx.fill();
}
