// Visualizador Three.js (Fase 1): chão quadriculado, sol com sombras, objetos simples
// e esqueleto de depuração. As fases seguintes trocam o esqueleto pelo desenho 2D.
import * as THREE from 'three';
import { Scene } from '../scene.js';
import { BONES } from '../rig.js';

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
  const markMat = { L: new THREE.MeshBasicMaterial({ color: '#2e86de', transparent: true, opacity: 0.22 }), R: new THREE.MeshBasicMaterial({ color: '#e67e22', transparent: true, opacity: 0.22 }) };
  const views = new Map();
  const palette = [['#2e86de', '#e67e22'], ['#16a085', '#c0392b']];
  let ci = 0;
  for (const ch of scene.characters.values()) {
    const P = ch.P;
    for (const pl of ch.plants()) {
      if (pl.pitch) continue;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.09, P.footLen + P.heelLen), markMat[pl.side]);
      m.rotation.order = 'YXZ'; m.rotation.set(-Math.PI / 2, pl.yaw, 0);
      const off = (P.footLen - P.heelLen) / 2;
      m.position.set(pl.pos.x + Math.sin(pl.yaw) * off, 0.002, pl.pos.z + Math.cos(pl.yaw) * off);
      S.add(m);
    }
    const [cL, cR] = palette[ci++ % palette.length];
    const v = new SkeletonView(ch.id, cL, cR); S.add(v.group); views.set(ch.id, v);
  }

  function renderAt(t) {
    const frame = scene.at(t);
    for (const c of frame.characters) views.get(c.id).update(c.joints, scene.characters.get(c.id).P);
    cam.position.copy(frame.camera.pos); cam.fov = frame.camera.fov; cam.updateProjectionMatrix();
    cam.lookAt(frame.camera.target);
    const tg = frame.camera.target;
    sun.position.set(tg.x + 6, 11, tg.z + 4); sun.target.position.copy(tg); sun.target.updateMatrixWorld();
    renderer.render(S, cam);
  }
  return { scene, renderAt, duration: scene.duration, fps: scene.fps, frames: scene.frames };
}
