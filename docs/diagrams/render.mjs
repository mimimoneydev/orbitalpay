// Renders the animated README diagrams (architecture / dataflow / stats) to GIF + poster PNG.
//
// Usage:  node docs/diagrams/render.mjs            (all three)
//         node docs/diagrams/render.mjs stats      (one of: architecture | dataflow | stats)
//
// Needs:  playwright (chromium) and ffmpeg.
//         Resolved from the local node_modules first; override with PLAYWRIGHT_PATH / FFMPEG.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

function loadChromium() {
  const candidates = [process.env.PLAYWRIGHT_PATH, 'playwright', '/tmp/vidtools/node_modules/playwright'].filter(Boolean);
  for (const c of candidates) {
    try { return require(c).chromium; } catch { /* try next */ }
  }
  throw new Error('playwright not found — run `npm i -D playwright && npx playwright install chromium` or set PLAYWRIGHT_PATH');
}
function ffmpegBin() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  for (const c of ['/tmp/vidtools/node_modules/ffmpeg-static/ffmpeg']) if (fs.existsSync(c)) return c;
  return 'ffmpeg';
}
const FFMPEG = ffmpegBin();

const FPS = Number(process.env.GIF_FPS || 12.5);
const COLORS = process.env.GIF_COLORS || '160';
const BAYER = process.env.GIF_BAYER || '4';
const JOBS = [
  { name: 'architecture', file: 'architecture.html', w: 1200, h: 760, fps: FPS, posterAt: 18.6 },
  { name: 'dataflow', file: 'dataflow.html', w: 1200, h: 760, fps: FPS, posterAt: 24.5 },
  { name: 'stats', file: 'stats.html', w: 1200, h: 300, fps: FPS, posterAt: 5.0 },
];

const only = process.argv.slice(2);
const chromium = loadChromium();
const browser = await chromium.launch();

for (const job of JOBS) {
  if (only.length && !only.includes(job.name)) continue;
  const page = await browser.newPage({ viewport: { width: job.w, height: job.h }, deviceScaleFactor: 1 });
  await page.goto('file://' + path.join(HERE, job.file), { waitUntil: 'load' });
  await page.evaluate(() => window.__ready);
  const total = await page.evaluate(() => window.__TOTAL__);
  const n = Math.round(total * job.fps);
  const dir = fs.mkdtempSync('/tmp/opgif-');
  console.log(`[${job.name}] ${total.toFixed(2)}s · ${n} frames @ ${job.fps} fps`);

  // poster frame
  await page.evaluate((t) => window.renderAt(t), job.posterAt);
  await page.waitForTimeout(60);
  await page.screenshot({ path: path.join(HERE, `${job.name}.png`) });

  // frames
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.renderAt(t), i / job.fps);
    await page.screenshot({ path: path.join(dir, `f_${String(i).padStart(4, '0')}.png`) });
    if (i % 60 === 0 && i) console.log(`  ${i}/${n}`);
  }
  await page.close();

  // palette + gif
  const palette = path.join(dir, 'palette.png');
  const gif = path.join(HERE, `${job.name}.gif`);
  const run = (args) => {
    const r = spawnSync(FFMPEG, args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.slice(-400)}`);
  };
  run(['-y', '-loglevel', 'error', '-framerate', String(job.fps), '-i', path.join(dir, 'f_%04d.png'),
    `-vf`, `palettegen=max_colors=${COLORS}:stats_mode=diff:reserve_transparent=0`, palette]);
  run(['-y', '-loglevel', 'error', '-framerate', String(job.fps), '-i', path.join(dir, 'f_%04d.png'), '-i', palette,
    `-lavfi`, `paletteuse=dither=bayer:bayer_scale=${BAYER}:diff_mode=rectangle`, '-loop', '0', gif]);
  fs.rmSync(dir, { recursive: true, force: true });
  const kb = Math.round(fs.statSync(gif).size / 1024);
  console.log(`  wrote ${job.name}.gif (${kb} KB) + ${job.name}.png`);
}

await browser.close();
console.log('done');
