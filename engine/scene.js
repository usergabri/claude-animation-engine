// Cena = dados (JSON) → personagens, objetos e câmera, todos avaliáveis em qualquer t.
// Não depende de renderização: roda igual no navegador e no node (testes).
import { Character } from './character.js';
import { FollowCamera } from './camera.js';

export class Scene {
  constructor(def) {
    this.def = def;
    this.fps = def.fps || 30;
    this.width = def.width || 1920;
    this.height = def.height || 1080;
    this.characters = new Map();
    for (const c of def.characters || []) this.characters.set(c.id, new Character(c));
    this.props = def.props || [];
    this.camera = new FollowCamera(def.camera || {}, this);
    const ends = [...this.characters.values()].map((c) => c.endTime);
    this.duration = def.duration ?? (Math.max(0, ...ends) + 1);
    this.frames = Math.round(this.duration * this.fps);
  }

  /** Avaliação completa de um instante. */
  at(t) {
    const cam = this.camera.at(t);
    const chars = [];
    for (const ch of this.characters.values()) chars.push({ id: ch.id, ...ch.pose(t, { camera: cam.pos }) });
    return { t, camera: cam, characters: chars };
  }

  /** Linha do tempo resolvida (início/fim reais de cada ação), útil para planejar a narração. */
  timeline() {
    const out = {};
    for (const ch of this.characters.values()) out[ch.id] = ch.timeline;
    return out;
  }
}
