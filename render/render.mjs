// Render determinístico: Chrome sem janela (Playwright) → JPEG por quadro → ffmpeg.
//
// Uso:
//   node render/render.mjs <cena.json> --stills 1.5,4,7     quadros soltos em out/<cena>/stills (+ folha de contato)
//   node render/render.mjs <cena.json> --video [--from 0 --to 10] [--out arquivo.mp4]
//   opções: --w 1920 --h 1080 --q 92
// Regras: um .mp4 por cena/trecho, escrito com nome .tmp.mp4 e renomeado só se o ffmpeg terminar com 0.
import http from 'http';
import { readFileSync, mkdirSync, renameSync, existsSync, statSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const scenePath = args.find((a) => a.endsWith('.json'));
if (!scenePath) { console.error('informe o arquivo da cena (.json)'); process.exit(1); }
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);

const sceneRel = path.relative(ROOT, path.resolve(scenePath)).split(path.sep).join('/');
const sceneName = path.basename(path.dirname(path.resolve(scenePath)));
const outDir = path.join(ROOT, 'out', sceneName);
mkdirSync(outDir, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(ROOT) || !existsSync(p) || statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let playwright;
try { playwright = await import('playwright'); } catch { playwright = await import('/opt/npm-tools/node_modules/playwright/index.mjs'); }
const chromePath = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
const browser = await playwright.chromium.launch({
  executablePath: chromePath,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const def = JSON.parse(readFileSync(scenePath, 'utf8'));
const W = +opt('w', def.width || 1920), H = +opt('h', def.height || 1080), Q = +opt('q', 92);
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.error('[página]', e.message));
page.on('console', (m) => { const x = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|favicon|404/.test(x)) console.error('[console]', x); });
await page.goto(`http://127.0.0.1:${port}/render/player.html?scene=${encodeURIComponent(sceneRel)}&w=${W}&h=${H}`);
await page.waitForFunction('window.ready === true', null, { timeout: 60000 });
const info = await page.evaluate(() => window.sceneInfo);
const shot = async (t) => { await page.evaluate((tt) => window.renderAt(tt), t); return page.screenshot({ type: 'jpeg', quality: Q }); };

if (flag('stills') || opt('stills')) {
  const times = String(opt('stills')).split(',').map(Number);
  const dir = path.join(outDir, 'stills'); mkdirSync(dir, { recursive: true });
  const { writeFileSync } = await import('fs');
  const names = [];
  for (const [i, t] of times.entries()) {
    const f = path.join(dir, `still_${String(i).padStart(2, '0')}_t${t.toFixed(2)}.jpg`);
    writeFileSync(f, await shot(t)); names.push(f); console.log('quadro', f);
  }
  // folha de contato (3 colunas, cada quadro reduzido para 640 px)
  const cols = Math.min(3, names.length), rows = Math.ceil(names.length / cols);
  const inputs = names.flatMap((n) => ['-i', n]);
  const pads = names.length < cols * rows ? Array.from({ length: cols * rows - names.length }, () => ['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}`]).flat() : [];
  const n = cols * rows;
  const scaled = Array.from({ length: n }, (_, i) => `[${i}:v]scale=640:-2,drawtext=text='${i < times.length ? 't=' + times[i].toFixed(2) : ''}':x=12:y=12:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.5[v${i}]`).join(';');
  const layout = Array.from({ length: n }, (_, i) => `${(i % cols) * 640}_${Math.floor(i / cols) * Math.round(640 * H / W / 2) * 2}`).join('|');
  const filter = `${scaled};${Array.from({ length: n }, (_, i) => `[v${i}]`).join('')}xstack=inputs=${n}:layout=${layout}`;
  const sheet = path.join(dir, 'contato.jpg');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, ...pads, '-filter_complex', filter, '-frames:v', '1', '-q:v', '3', sheet]);
  if (r.status === 0) console.log('folha de contato', sheet); else console.error(String(r.stderr));
}

if (flag('video')) {
  const fps = info.fps;
  const from = +opt('from', 0), to = +opt('to', info.duration);
  const f0 = Math.round(from * fps), f1 = Math.round(to * fps);
  const out = path.resolve(opt('out', path.join(outDir, `${sceneName}_${from}-${to}.mp4`)));
  const tmp = out.replace(/\.mp4$/, '.tmp.mp4');
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps), tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let f = f0; f < f1; f++) {
    const buf = await shot(f / fps);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if ((f - f0) % 60 === 0) console.log(`quadro ${f - f0}/${f1 - f0}  ${((Date.now() - t0) / Math.max(1, f - f0)).toFixed(0)} ms/quadro`);
  }
  ff.stdin.end();
  const code = await new Promise((r) => ff.on('close', r));
  if (code === 0) { renameSync(tmp, out); console.log('vídeo', out, `(${((Date.now() - t0) / 1000).toFixed(0)} s)`); }
  else { console.error('ffmpeg falhou com código', code); process.exitCode = 1; }
}

await browser.close();
server.close();
