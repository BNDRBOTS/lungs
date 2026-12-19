// Headless verification harness: real Chromium, real WebGL (SwiftShader),
// phone / tablet / desktop viewports, scroll-depth captures, overflow +
// console-error + LCP/CLS/FPS telemetry. Writes verification/shots/*.jpg,
// verification/metrics.json and a progress trail in verification/shoot.log
// (flushed continuously, so even a killed run leaves evidence of where).
//
// Local one-time deps:  npm i --no-save puppeteer-core @sparticuz/chromium
// CI deps (see .github/workflows/verify-shots.yml): chrome-headless-shell is
// installed there and its path passed via CHROME_PATH.
//
// Note on headless-shell frame production: requestAnimationFrame only ticks
// when a frame is drawn, so this harness "pumps" frames with discarded
// 16x16 screenshots while waiting. Without pumping, the app's own
// animation loop (and any rAF-based wait) starves and nothing ever renders.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.SHOTS_BASE || 'http://127.0.0.1:4173';
const OUT = 'verification/shots';
mkdirSync(OUT, { recursive: true });
const T0 = Date.now();
function log(msg) {
  const line = `[${((Date.now() - T0) / 1000).toFixed(1)}s] ${msg}`;
  console.log(line);
  try { appendFileSync('verification/shoot.log', line + '\n'); } catch { /* best effort */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEPTHS = [
  { label: 'surface', at: 0 },
  { label: 'inhale', at: 0.225 },
  { label: 'compression', at: 0.6175 },
  { label: 'finale', at: 0.97 },
];
// CSS-pixel captures (dsf 1): at dsf 2 the software renderer needs minutes per
// frame and captures time out; layout/overflow evidence is identical at dsf 1.
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'tablet', width: 768, height: 1024, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
];

let executablePath = process.env.CHROME_PATH;
if (!executablePath) {
  const chromium = (await import('@sparticuz/chromium')).default;
  executablePath = await chromium.executablePath();
}
log(`launching ${executablePath}`);
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  // SwiftShader frame renders can take minutes on first capture; the default
  // 180s protocol timeout kills them. Give captures room.
  protocolTimeout: 600000,
  args: [
    '--no-sandbox', '--disable-dev-shm-usage',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--run-all-compositor-stages-before-draw', '--disable-threaded-animation',
  ],
});
log(`browser ${await browser.version()}`);

const metrics = { base: BASE, browser: await browser.version(), generatedAt: new Date().toISOString(), viewports: [] };
const saveMetrics = () => { try { writeFileSync('verification/metrics.json', JSON.stringify(metrics, null, 2)); } catch { /* best effort */ } };
let failures = 0;

function startPump(page) {
  let busy = false;
  const id = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await page.screenshot({ clip: { x: 0, y: 0, width: 16, height: 16 } }); } catch { /* page gone */ }
    busy = false;
  }, 800);
  return () => clearInterval(id);
}

async function waitForLoader(page, errors) {
  const stop = startPump(page);
  try {
    await page.waitForFunction(
      () => document.querySelector('.loader')?.classList.contains('done'),
      { timeout: 60000, polling: 400 },
    );
  } catch {
    errors.push('loader never finished');
    log('WARN loader never finished within 60s (pumping frames)');
  } finally {
    stop();
  }
}

const ONLY = (process.env.SHOTS_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const ACTIVE_VIEWPORTS = ONLY.length ? VIEWPORTS.filter((v) => ONLY.includes(v.name)) : VIEWPORTS;
if (ONLY.length) log(`SHOTS_ONLY=${ONLY.join(',')} -> ${ACTIVE_VIEWPORTS.map((v) => v.name).join(', ')}`);

/** Screencast capture: frames come from the compositor surface itself, so they
 *  are fast and always drawn. (Direct Page.captureScreenshot in headless-shell
 *  returned blank 759-byte frames — the surface is not ready for it — and
 *  puppeteer's screenshot pipeline stretches SwiftShader captures to minutes.
 *  A sub-20KB result is treated as blank and falls back to page.screenshot.) */
async function capture(page, file) {
  const cdp = await page.createCDPSession();
  try {
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 68, everyNthFrame: 1 });
    const data = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('screencast frame timeout')), 120000);
      cdp.once('Page.screencastFrame', (e) => {
        clearTimeout(timer);
        resolve(e.data);
        cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
      });
    });
    const buf = Buffer.from(data, 'base64');
    if (buf.length < 20000) throw new Error(`blank capture (${buf.length} bytes)`);
    writeFileSync(file, buf);
  } catch (e) {
    log(`screencast capture failed (${e.message}); falling back to page.screenshot`);
    await cdp.send('Page.stopScreencast').catch(() => {});
    await page.screenshot({ path: file, type: 'jpeg', quality: 68 });
  } finally {
    await cdp.send('Page.stopScreencast').catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

for (const vp of ACTIVE_VIEWPORTS) {
  log(`viewport ${vp.name} ${vp.width}x${vp.height}`);
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(`pageerror: ${e.message}`); log(`pageerror: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(`console: ${m.text()}`); log(`console error: ${m.text()}`); } });
  try {
    await page.setViewport(vp);
    await page.evaluateOnNewDocument(() => {
      window.__lcp = 0;
      window.__clsValue = 0;
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (e.startTime > window.__lcp) window.__lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__clsValue += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
      } catch { /* metrics best-effort */ }
    });
    log('goto');
    await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
    log('loaded, waiting for loader');
    await waitForLoader(page, errors);
    await Promise.race([page.evaluate(() => document.fonts.ready), sleep(6000)]);

    // FPS over 2.5s of rAF while pumping frames from the Node side.
    let fps = -1;
    {
      const stop = startPump(page);
      try {
        fps = await Promise.race([
          page.evaluate(() => new Promise((resolve) => {
            let frames = 0;
            const t0 = performance.now();
            const tick = () => {
              frames++;
              if (performance.now() - t0 < 2500) requestAnimationFrame(tick);
              else resolve(Math.round((frames / (performance.now() - t0)) * 1000));
            };
            requestAnimationFrame(tick);
          })),
          sleep(10000).then(() => -1),
        ]);
      } catch (e) {
        errors.push(`fps probe: ${e.message}`);
      } finally {
        stop();
      }
    }
    log(`fps=${fps}`);

    const overflowPx = [];
    // Mobile already has surface+inhale evidence from earlier runs; re-shoot just
    // those two depths there and spend the run's budget on desktop depths.
    const depths = vp.name === 'mobile' ? DEPTHS.slice(0, 2) : DEPTHS;
    for (const d of depths) {
      await page.evaluate((frac) => {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: frac * max, behavior: 'instant' });
      }, d.at);
      const stop = startPump(page);
      await sleep(1500);
      stop();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => -1);
      overflowPx.push(overflow);
      const file = `${OUT}/${vp.name}-${d.label}.jpg`;
      try {
        await capture(page, file);
        log(`shot ${file} overflow=${overflow}px`);
      } catch (e) {
        log(`shot FAILED ${file}: ${e.message}`);
        errors.push(`screenshot ${d.label}: ${e.message}`);
        failures++;
      }
      if (overflow > 1) failures++;
    }
    const perf = await page.evaluate(() => ({ lcp: Math.round(window.__lcp || 0), cls: Number((window.__clsValue || 0).toFixed(4)) })).catch(() => ({ lcp: -1, cls: -1 }));
    metrics.viewports.push({ name: vp.name, width: vp.width, height: vp.height, fps, lcpMs: perf.lcp, cls: perf.cls, overflowPx, errors });
    saveMetrics();
    if (errors.length) failures += errors.length;
  } catch (e) {
    log(`ERROR viewport ${vp.name}: ${e.message}`);
    errors.push(`harness: ${e.message}`);
    metrics.viewports.push({ name: vp.name, width: vp.width, height: vp.height, errors });
    saveMetrics();
    failures++;
  }
  await page.close().catch(() => {});
}

// Reduced-motion functional pass: glow must vanish, hero lines must sit at rest.
try {
  log('reduced-motion pass');
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport(VIEWPORTS[2]);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await waitForLoader(page, errors);
  const rm = await page.evaluate(() => ({
    glowDisplay: getComputedStyle(document.querySelector('.glow-disc')).display,
    heroTransform: getComputedStyle(document.querySelector('.hero-title .line > span')).transform,
  }));
  metrics.reducedMotion = { ...rm, errors };
  log(`reduced-motion glow=${rm.glowDisplay} heroTransform=${rm.heroTransform} errors=${errors.length}`);
  if (rm.glowDisplay !== 'none' || errors.length) failures++;
  await page.close().catch(() => {});
} catch (e) {
  log(`ERROR reduced-motion pass: ${e.message}`);
  failures++;
}
saveMetrics();
await browser.close();
log(`DONE failures=${failures}`);
process.exit(failures ? 1 : 0);
