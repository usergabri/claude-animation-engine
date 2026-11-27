// Visualizador Three.js (Fase 1): chão quadriculado, sol com sombras, objetos simples
// e esqueleto de depuração. As fases seguintes trocam o esqueleto pelo desenho 2D.
import * as THREE from 'three';
import { Scene } from '../scene.js';
import { BONES } from '../rig.js';
import { drawCharacter } from '../draw/character2d.js';
import { Projector, Shader, makeCanvas } from '../draw/shapes.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

function gridTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#c9c4b8'; g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(60,55,50,0.10)'; g.lineWidth = 2;
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke(); }
  g.strokeStyle = 'rgba(60,55,50,0.35)'; g.lineWidth = 4; g.strokeRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(120, 120); t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function box(w, h, d, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
  m.castShadow = m.receiveShadow = true; return m;
}

function buildProp(p) {
  const g = new THREE.Group();
  const yaw = (p.yawDeg || 0) * Math.PI / 180;
  if (p.type === 'table') {
    const [w, h, d] = p.size || [1.2, 0.74, 0.8];
    const top = box(w, 0.04, d, '#8a6a4a'); top.position.y = h - 0.02; g.add(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const l = box(0.05, h - 0.04, 0.05, '#6b4f36'); l.position.set(sx * (w / 2 - 0.06), (h - 0.04) / 2, sz * (d / 2 - 0.06)); g.add(l); }
  } else if (p.type === 'chair') {
    const sh = p.seatHeight ?? 0.45;
    const seat = box(0.46, 0.05, 0.46, '#4f6d7a'); seat.position.y = sh - 0.025; g.add(seat);
    const back = box(0.46, 0.5, 0.05, '#4f6d7a'); back.position.set(0, sh + 0.25, -0.22); g.add(back);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const l = box(0.04, sh - 0.05, 0.04, '#33454d'); l.position.set(sx * 0.2, (sh - 0.05) / 2, sz * 0.2); g.add(l); }
  } else if (p.type === 'box') {
    const [w, h, d] = p.size || [0.2, 0.2, 0.2];
    const b = box(w, h, d, p.color || '#c0392b'); b.position.y = (p.base || 0) + h / 2; g.add(b);
  }
  g.position.set(p.pos[0], 0, p.pos[1]);
  g.rotation.y = yaw;
  return g;
}

class SkeletonView {
  constructor(id, colorL = '#2e86de', colorR = '#e67e22') {
    this.group = new THREE.Group();
    const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55 });
    const mL = mat(colorL), mR = mat(colorR), mC = mat('#555b66');
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const sph = new THREE.SphereGeometry(1, 16, 12);
    this.bones = BONES.map(([a, b]) => {
      const m = new THREE.Mesh(cyl, a.endsWith('L') || b.endsWith('L') ? mL : (a.endsWith('R') || b.endsWith('R') ? mR : mC));
      if ((a === 'hipL' && b === 'hipR') || (a === 'shoulderL' && b === 'shoulderR')) m.material = mC;
      m.castShadow = true; this.group.add(m); return { a, b, m };
    });
    this.joints = ['kneeL', 'kneeR', 'elbowL', 'elbowR', 'handL', 'handR', 'pelvis', 'chest', 'ankleL', 'ankleR'].map((k) => {
      const m = new THREE.Mesh(sph, mC); m.castShadow = true; this.group.add(m); return { k, m };
    });
    this.head = new THREE.Mesh(sph, new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.6 }));
    this.head.castShadow = true; this.group.add(this.head);
    this.nose = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 12), mC);
    this.nose.castShadow = true; this.group.add(this.nose);
  }
  update(J, P) {
    const up = V(0, 1, 0);
    for (const { a, b, m } of this.bones) {
      const pa = J[a], pb = J[b];
      const d = V().subVectors(pb, pa), len = d.length();
      const r = a.startsWith('heel') || b.startsWith('toe') ? 0.028 : (a.startsWith('shoulder') || a.startsWith('elbow') ? 0.03 : 0.04);
      m.position.copy(pa).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(up, d.normalize());
      m.scale.set(r, len, r);
    }
    for (const { k, m } of this.joints) { m.position.copy(J[k]); const s = k.startsWith('hand') ? 0.04 : 0.045; m.scale.setScalar(k === 'pelvis' || k === 'chest' ? 0.07 : s); }
    this.head.position.copy(J.head); this.head.scale.setScalar(P.headR);
    const fwd = V(0, 0, 1).applyQuaternion(J.qHead);
    this.nose.position.copy(J.head).addScaledVector(fwd, P.headR + 0.03);
    this.nose.quaternion.setFromUnitVectors(up, fwd);
  }
}

// Cápsulas invisíveis que só projetam sombra (o personagem visível é o desenho 2D).
class ShadowProxy {
  constructor(P, look) {
    this.group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 8), sph = new THREE.SphereGeometry(1, 12, 8);
    const mk = (g) => { const m = new THREE.Mesh(g, mat); m.castShadow = true; this.group.add(m); return m; };
    this.limbs = [
      ['hipL', 'kneeL', 0.065], ['kneeL', 'ankleL', 0.05], ['hipR', 'kneeR', 0.065], ['kneeR', 'ankleR', 0.05],
      ['heelL', 'toeL', 0.04], ['heelR', 'toeR', 0.04], ['shoulderL', 'elbowL', 0.048], ['elbowL', 'handL', 0.04],
      ['shoulderR', 'elbowR', 0.048], ['elbowR', 'handR', 0.04], ['neckBase', 'neckTop', 0.045],
    ].map(([a, b, r]) => ({ a, b, r, m: mk(cyl) }));
    this.torso = mk(sph);
    this.head = mk(sph);
    this.hat = look?.hat ? mk(new THREE.CylinderGeometry(1, 1, 1, 16)) : null;
    this.P = P;
  }
  update(J) {
    const up = V(0, 1, 0);
    for (const { a, b, r, m } of this.limbs) {
      const d = V().subVectors(J[b], J[a]), len = d.length();
      m.position.copy(J[a]).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(up, d.normalize());
      m.scale.set(r, len + r, r);
    }
    this.torso.position.copy(J.belly); this.torso.quaternion.copy(J.qChest); this.torso.scale.set(0.16, 0.3, 0.11);
    const R = this.P.headR;
    this.head.position.copy(J.head); this.head.scale.setScalar(R * 1.05);
    if (this.hat) {
      this.hat.position.copy(V(0, 0.7 * R, 0).applyQuaternion(J.qHead).add(J.head));
      this.hat.quaternion.copy(J.qHead); this.hat.scale.set(1.5 * R, 0.6 * R, 1.5 * R);
    }
  }
}

// Plano paralelo à câmera, na profundidade do ponto mais próximo do personagem, com o desenho 2D.
// Por ser paralelo ao plano da imagem, cada pixel do canvas cai exatamente no pixel da tela.
class Billboard {
  constructor(W, H) {
    this.canvas = makeCanvas(W, H);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.minFilter = THREE.LinearFilter; this.tex.generateMipmaps = false;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: this.tex, transparent: true, alphaTest: 0.02, depthWrite: true, toneMapped: false, fog: false,
    }));
    this.mesh.frustumCulled = false;
  }
  place(cam, d) {
    d = Math.max(cam.near + 0.02, d);
    const fwd = V(0, 0, -1).applyQuaternion(cam.quaternion);
    this.mesh.position.copy(cam.position).addScaledVector(fwd, d);
    this.mesh.quaternion.copy(cam.quaternion);
    const h = 2 * d * Math.tan((cam.fov * Math.PI) / 360);
    this.mesh.scale.set(h * cam.aspect, h, 1);
    this.tex.needsUpdate = true;
  }
}

export function sunDirection(def) {
  const s = def.sun || { azDeg: 56, elevDeg: 58 };
  const az = (s.azDeg * Math.PI) / 180, el = (s.elevDeg * Math.PI) / 180;
  return V(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
}

export function createView(def, { width, height } = {}) {
  const scene = new Scene(def);
  const W = width || scene.width, H = height || scene.height;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  const S = new THREE.Scene();
  S.background = new THREE.Color('#bcd3e6');
  S.fog = new THREE.Fog('#bcd3e6', 25, 70);
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.05, 300);

  const sun = new THREE.DirectionalLight('#fff4e0', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 60 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  S.add(sun, sun.target);
  S.add(new THREE.HemisphereLight('#dceaff', '#6b5d4f', 0.9));

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ map: gridTexture(), roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; S.add(ground);

  for (const p of scene.props) S.add(buildProp(p));

  // marcas onde cada pé planta (depuração do travamento do pé)
  const debugSkeleton = !!def.debug?.skeleton;
  const sunDir = sunDirection(def);
  const markMat = { L: new THREE.MeshBasicMaterial({ color: '#2e86de', transparent: true, opacity: 0.22 }), R: new THREE.MeshBasicMaterial({ color: '#e67e22', transparent: true, opacity: 0.22 }) };
  const views = new Map();
  const palette = [['#2e86de', '#e67e22'], ['#16a085', '#c0392b']];
  let ci = 0;
  for (const ch of scene.characters.values()) {
    const P = ch.P;
    if (def.debug?.footprints !== false && debugSkeleton) for (const pl of ch.plants()) {
      if (pl.pitch) continue;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.09, P.footLen + P.heelLen), markMat[pl.side]);
      m.rotation.order = 'YXZ'; m.rotation.set(-Math.PI / 2, pl.yaw, 0);
      const off = (P.footLen - P.heelLen) / 2;
      m.position.set(pl.pos.x + Math.sin(pl.yaw) * off, 0.002, pl.pos.z + Math.cos(pl.yaw) * off);
      S.add(m);
    }
    const [cL, cR] = palette[ci++ % palette.length];
    const entry = { ch };
    if (debugSkeleton) { entry.skel = new SkeletonView(ch.id, cL, cR); S.add(entry.skel.group); }
    if (!debugSkeleton || def.debug?.drawing) {
      entry.bb = new Billboard(W, H); S.add(entry.bb.mesh);
      entry.proxy = new ShadowProxy(ch.P, ch.def.look); S.add(entry.proxy.group);
    }
    views.set(ch.id, entry);
  }
  const shader = new Shader(W, H);

  function renderAt(t) {
    const frame = scene.at(t);
    cam.position.copy(frame.camera.pos); cam.fov = frame.camera.fov; cam.updateProjectionMatrix();
    cam.lookAt(frame.camera.target);
    cam.updateMatrixWorld();
    const tg = frame.camera.target;
    sun.position.copy(tg).addScaledVector(sunDir, 15); sun.target.position.copy(tg); sun.target.updateMatrixWorld();
    const proj = new Projector(cam, W, H);
    for (const c of frame.characters) {
      const e = views.get(c.id), P = e.ch.P;
      if (e.skel) e.skel.update(c.joints, P);
      if (e.bb) {
        e.proxy.update(c.joints);
        e.bb.ctx.clearRect(0, 0, W, H);
        const r = drawCharacter(e.bb.ctx, c.joints, P, e.ch.def.look || {}, proj, sunDir, shader);
        e.bb.place(cam, r.minDepth);
      }
    }
    renderer.render(S, cam);
  }
  return { scene, renderAt, duration: scene.duration, fps: scene.fps, frames: scene.frames };
}
