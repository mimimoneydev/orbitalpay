// Exports PNGs + a brand sheet for the OrbitalPay logo set.
// Usage: node deployments/brand/render_logo.mjs
import { chromium } from '/tmp/vidtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const u = (n) => 'file://' + path.join(DIR, n);
const browser = await chromium.launch();

async function shotHtml(html, out, w, h, { transparent = false, dsf = 1, fullPage = false } = {}) {
  const tmp = `/tmp/brand-${path.basename(out, '.png')}.html`;
  fs.writeFileSync(tmp, html);
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dsf });
  await page.goto('file://' + tmp, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(DIR, out), omitBackground: transparent, fullPage });
  await page.close();
  console.log('wrote', out);
}

const page = (bg, body) =>
  `<!doctype html><html><head><style>html,body{margin:0;background:${bg}}</style></head><body>${body}</body></html>`;

// ---- 1. Icon exports (transparent) ----
for (const size of [1024, 512, 256, 128, 64]) {
  await shotHtml(
    page('transparent', `<img src="${u('orbitalpay-icon.svg')}" style="width:${size}px;height:${size}px;display:block">`),
    `orbitalpay-icon-${size}.png`, size, size, { transparent: true },
  );
}

// ---- 2. Mark-only export (transparent) ----
await shotHtml(
  page('transparent', `<img src="${u('orbitalpay-mark.svg')}" style="width:1024px;height:1024px;display:block">`),
  'orbitalpay-mark-1024.png', 1024, 1024, { transparent: true },
);

// ---- 3. Lockups (transparent, 2400 wide) ----
const lockups = [
  ['orbitalpay-lockup-dark.svg', 'orbitalpay-lockup-dark.png', 2400, 600],
  ['orbitalpay-lockup-dark-tagline.svg', 'orbitalpay-lockup-dark-tagline.png', 2400, 720],
  ['orbitalpay-lockup-light.svg', 'orbitalpay-lockup-light.png', 2400, 600],
  ['orbitalpay-lockup-light-tagline.svg', 'orbitalpay-lockup-light-tagline.png', 2400, 720],
];
for (const [svg, png, w, h] of lockups) {
  await shotHtml(
    page('transparent', `<img src="${u(svg)}" style="width:${w}px;height:${h}px;display:block">`),
    png, w, h, { transparent: true },
  );
}

// ---- 4. Baked banners ----
const glow = (a, b) =>
  `radial-gradient(900px 520px at 78% 8%, ${a}, transparent 65%), radial-gradient(900px 600px at 92% 100%, ${b}, transparent 60%)`;

await shotHtml(
  page('#080D1C', `<div style="width:2400px;height:800px;background:${glow('rgba(99,102,241,.28)', 'rgba(124,58,237,.30)')};display:flex;align-items:center;justify-content:center">
    <img src="${u('orbitalpay-lockup-dark-tagline.svg')}" style="width:1760px;display:block"></div>`),
  'orbitalpay-banner-dark.png', 2400, 800,
);
await shotHtml(
  page('#FFFFFF', `<div style="width:2400px;height:800px;display:flex;align-items:center;justify-content:center">
    <img src="${u('orbitalpay-lockup-light-tagline.svg')}" style="width:1760px;display:block"></div>`),
  'orbitalpay-banner-light.png', 2400, 800,
);

// ---- 5. OG / cover image 1200x630 (for DoraHacks cover, social cards) ----
const fontUrl = u('fonts/plus-jakarta-sans-latin.woff2');
const cover = `<!doctype html><html><head><style>
@font-face{font-family:'PJS';font-weight:200 800;src:url("${fontUrl}") format('woff2')}
html,body{margin:0}
.cover{position:relative;width:1200px;height:630px;background:#070B18;overflow:hidden;font-family:'PJS',system-ui}
.bg{position:absolute;inset:0;background:
  radial-gradient(720px 460px at 82% 6%, rgba(99,102,241,.34), transparent 62%),
  radial-gradient(760px 560px at 96% 104%, rgba(124,58,237,.38), transparent 60%),
  radial-gradient(520px 380px at 8% 100%, rgba(16,185,129,.16), transparent 62%)}
.orbit{position:absolute;right:-190px;top:-230px;width:760px;height:760px;border-radius:50%;border:1.5px solid rgba(165,180,252,.16)}
.orbit.two{right:-90px;top:-130px;width:560px;height:560px;border-color:rgba(165,180,252,.12)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(148,163,184,.07) 1px, transparent 1px),linear-gradient(90deg, rgba(148,163,184,.07) 1px, transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(700px 480px at 30% 45%, #000 30%, transparent 100%)}
.inner{position:relative;height:100%;padding:0 84px;display:flex;flex-direction:column;justify-content:center;gap:34px}
.brand{display:flex;align-items:center;gap:34px}
.brand img{width:172px;height:172px;display:block}
.word{font-weight:800;font-size:104px;letter-spacing:-2.8px;color:#fff;line-height:1}
.word span{color:#A5B4FC}
.tag{margin-top:20px;font-weight:700;font-size:21px;letter-spacing:6.6px;color:#94A3B8}
.pills{display:flex;gap:14px;flex-wrap:wrap}
.pill{font-weight:600;font-size:21px;color:#CBD5E1;background:rgba(148,163,184,.10);border:1px solid rgba(148,163,184,.22);border-radius:999px;padding:11px 22px}
.pill b{color:#6EE7B7;font-weight:700}
.foot{position:absolute;left:84px;bottom:34px;font-weight:600;font-size:17px;letter-spacing:2.4px;color:#64748B}
</style></head><body><div class="cover">
<div class="bg"></div><div class="grid"></div><div class="orbit"></div><div class="orbit two"></div>
<div class="inner">
  <div class="brand">
    <img src="${u('orbitalpay-icon.svg')}">
    <div><div class="word">Orbital<span>Pay</span></div><div class="tag">ON-CHAIN SPEND LIMITS FOR AI AGENTS</div></div>
  </div>
  <div class="pills">
    <div class="pill"><b>Passkey</b> treasury</div>
    <div class="pill"><b>On-chain</b> guardrails</div>
    <div class="pill"><b>Real x402</b> on Stellar</div>
    <div class="pill"><b>Mobile money</b> payout</div>
  </div>
</div>
<div class="foot">STELLAR HACKS: FULL ORBIT · STELLAR TESTNET DEMO</div>
</div></body></html>`;
await shotHtml(cover, 'orbitalpay-cover-1200x630.png', 1200, 630);

// ---- 6. Brand sheet (preview) ----
const sheet = `<!doctype html><html><body style="margin:0;background:#e9ecf5;font-family:system-ui">
<div style="display:grid;grid-template-columns:1fr 1fr">
  <div style="background:#0A0F1E;padding:40px;display:flex;justify-content:center"><img src="${u('orbitalpay-icon.svg')}" width="440" height="440"></div>
  <div style="background:#ffffff;padding:40px;display:flex;justify-content:center"><img src="${u('orbitalpay-icon.svg')}" width="440" height="440"></div>
</div>
${['#0A0F1E', '#ffffff'].map((bg) => `<div style="background:${bg};padding:36px;display:flex;gap:26px;align-items:flex-end;justify-content:center">
  ${[128, 96, 64, 40, 28, 18].map((s) => `<img src="${u('orbitalpay-icon.svg')}" width="${s}" height="${s}">`).join('')}</div>`).join('')}
<div style="background:#0A0F1E;padding:36px 56px"><img src="${u('orbitalpay-lockup-dark-tagline.svg')}" style="width:100%;display:block"></div>
<div style="background:#ffffff;padding:36px 56px"><img src="${u('orbitalpay-lockup-light.svg')}" style="width:100%;display:block"></div>
<div style="background:#0A0F1E;padding:36px 56px"><img src="${u('orbitalpay-lockup-dark.svg')}" style="width:100%;display:block"></div>
</body></html>`;
await shotHtml(sheet, 'orbitalpay-brand-sheet.png', 1500, 1000, { fullPage: true });

await browser.close();
console.log('all exports done');
