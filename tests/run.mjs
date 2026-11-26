// Testes de física do esqueleto. Uso: node tests/run.mjs [cena.json ...]
// Verifica, quadro a quadro:
//  1. pé apoiado não desliza (< 1 mm entre quadros consecutivos de apoio)
//  2. IK sempre alcança o alvo do pé (erro < 0.1 mm) — senão o pé visível sai do lugar
//  3. joelho dobra para a frente
//  4. nenhum pé atravessa o chão
import { readFileSync, readdirSync, existsSync } from 'fs';
import { Scene } from '../engine/scene.js';

const files = process.argv.slice(2);
if (!files.length) for (const d of readdirSync('scenes')) if (existsSync(`scenes/${d}/scene.json`)) files.push(`scenes/${d}/scene.json`);

let fail = 0;
for (const file of files) {
  const scene = new Scene(JSON.parse(readFileSync(file, 'utf8')));
  const dt = 1 / scene.fps;
  console.log(`\n${file}  (${scene.duration.toFixed(2)} s, ${scene.frames} quadros)`);
  console.log('linha do tempo:', JSON.stringify(scene.timeline()));
  for (const ch of scene.characters.values()) {
    const P = ch.P;
    const m = { slip: 0, slipAt: 0, ikLeg: 0, ikLegAt: 0, knee: Infinity, kneeAt: 0, ground: 0, groundAt: 0, ikArm: 0, lowered: 0 };
    let prev = null;
    for (let i = 0; i <= scene.frames; i++) {
      const t = i * dt;
      const { state, joints: J } = ch.pose(t);
      for (const side of ['L', 'R']) {
        const ft = state['foot' + side];
        const planted = !ft.swing;
        const a = J['ankle' + side];
        if (planted && prev && prev.planted[side]) {
          const d = Math.hypot(a.x - prev.ankle[side].x, a.z - prev.ankle[side].z);
          if (d > m.slip) { m.slip = d; m.slipAt = t; }
        }
        const e = J.ik['leg' + side];
        if (e > m.ikLeg) { m.ikLeg = e; m.ikLegAt = t; }
        const hip = J['hip' + side], k = J['knee' + side];
        const mx = (hip.x + a.x) / 2, mz = (hip.z + a.z) / 2;
        const fy = state['foot' + side].yaw;
        const kf = (k.x - mx) * Math.sin(fy) + (k.z - mz) * Math.cos(fy);
        if (kf < m.knee) { m.knee = kf; m.kneeAt = t; }
        const g = Math.min(J['toe' + side].y, J['heel' + side].y);
        if (g < m.ground) { m.ground = g; m.groundAt = t; }
        m.ikArm = Math.max(m.ikArm, J.ik['arm' + side]);
      }
      m.lowered = Math.max(m.lowered, J.lowered);
      prev = {
        planted: { L: !state.footL.swing, R: !state.footR.swing },
        ankle: { L: J.ankleL.clone(), R: J.ankleR.clone() },
      };
    }
    const checks = [
      ['deslize do pé apoiado', m.slip * 1000, 'mm/quadro', m.slip < 0.001, m.slipAt],
      ['erro do IK da perna', m.ikLeg * 1000, 'mm', m.ikLeg < 1e-4, m.ikLegAt],
      ['joelho para a frente (mín.)', m.knee * 100, 'cm', m.knee > -0.01, m.kneeAt],
      ['pé abaixo do chão (mín.)', m.ground * 1000, 'mm', m.ground > -0.001, m.groundAt],
    ];
    console.log(`  personagem ${ch.id}:`);
    for (const [name, v, unit, ok, at] of checks) {
      console.log(`   ${ok ? 'OK ' : 'FALHA'}  ${name}: ${v.toFixed(3)} ${unit}  (t=${at.toFixed(2)})`);
      if (!ok) fail++;
    }
    console.log(`   info   braço fora de alcance (máx): ${(m.ikArm * 100).toFixed(1)} cm · pelve abaixada p/ alcance (máx): ${(m.lowered * 100).toFixed(1)} cm`);
  }
}
console.log(fail ? `\n${fail} verificação(ões) falharam` : '\ntodas as verificações passaram');
process.exit(fail ? 1 : 0);
