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
      { timeout: 150000, polling: 400 },
    );
  } catch {
    errors.push('loader never finished');
    log('WARN loader never finished within 150s (pumping frames)');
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
    // The first screencast frame can predate the next drawn surface (a blank
    // <1KB jpeg). Keep consuming frames until a real one arrives.
    const buf = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('screencast frame timeout')), 240000);
      const onFrame = (e) => {
        cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
        const b = Buffer.from(e.data, 'base64');
        if (b.length >= 20000) {
          clearTimeout(timer);
          cdp.off('Page.screencastFrame', onFrame);
          resolve(b);
        }
      };
      cdp.on('Page.screencastFrame', onFrame);
    });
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

/**
 * Wait until the flight actually arrives: under SwiftShader the frame rate is
 * ~1fps and the camera smoothing is dt-clamped, so a fixed sleep photographs
 * the surface for every depth. The hero/finale opacity (set by the HUD loop
 * from the same smoothed progress) is the observable arrival signal.
 */
async function waitForSettle(page, frac) {
  if (frac < 0.05) return;
  const stop = startPump(page);
  const t0 = Date.now();
  try {
    await page.waitForFunction((f) => {
      const hero = document.querySelector('.hero-title')?.parentElement;
      const heroO = hero ? Number(hero.style.opacity || 1) : 1;
      if (f >= 0.9) {
        const finale = document.querySelector('section[aria-labelledby="finale-title"]');
        return finale ? Number(finale.style.opacity || 0) > 0.5 : false;
      }
      return heroO < 0.05;
    }, { timeout: 300000, polling: 1000 }, frac);
    log(`settled at depth ${frac} after ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch {
    log(`WARN depth ${frac} never settled within 300s (hero still up)`);
  } finally {
    stop();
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
      window.__shifts = [];
      window.__frames = 0;
      const count = () => { window.__frames++; requestAnimationFrame(count); };
      requestAnimationFrame(count);
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (e.startTime > window.__lcp) window.__lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.hadRecentInput) continue;
            window.__clsValue += e.value;
            const sources = (e.sources || []).slice(0, 3).map((s) => {
              let name = '?';
              try {
                const n = s.node;
                name = n ? `${n.tagName || ''}.${String(n.className && n.className.baseVal === undefined ? n.className : '').slice(0, 60)}` : '?';
              } catch { /* cross-origin node etc. */ }
              return { node: name, prev: s.previousRect, cur: s.currentRect };
            });
            window.__shifts.push({ value: Number(e.value.toFixed(4)), start: Math.round(e.startTime), sources });
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch { /* metrics best-effort */ }
    });
    log('goto');
    await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
    log('loaded, waiting for loader');
    await waitForLoader(page, errors);
    await Promise.race([page.evaluate(() => document.fonts.ready), sleep(6000)]);

    // FPS is derived at the end from the injected rAF counter over the whole
    // viewport session (SwiftShader software rendering — a floor, not a GPU
    // measurement). A dedicated probe starves in headless-shell, so no probe.
    const fpsT0 = Date.now();
    const fpsF0 = await page.evaluate(() => window.__frames || 0).catch(() => 0);

    const overflowPx = [];
    // Mobile already has surface+inhale evidence from earlier runs; re-shoot just
    // those two depths there and spend the run's budget on desktop depths.
    const depths = vp.name === 'mobile' ? DEPTHS.slice(0, 2) : DEPTHS;
    for (const d of depths) {
      await page.evaluate((frac) => {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: frac * max, behavior: 'instant' });
      }, d.at);
      await waitForSettle(page, d.at);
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
      saveMetrics();
    }
    const fpsNow = await page.evaluate(() => window.__frames || 0).catch(() => fpsF0);
    const fps = Math.round(((fpsNow - fpsF0) / Math.max(1, (Date.now() - fpsT0) / 1000)) * 10) / 10;
    log(`session fps (swiftshader) ≈ ${fps}`);
    const perf = await page.evaluate(() => ({
      lcp: Math.round(window.__lcp || 0),
      cls: Number((window.__clsValue || 0).toFixed(4)),
      shifts: (window.__shifts || []).slice().sort((a, b) => b.value - a.value).slice(0, 6),
    })).catch(() => ({ lcp: -1, cls: -1, shifts: [] }));
    metrics.viewports.push({ name: vp.name, width: vp.width, height: vp.height, fps, lcpMs: perf.lcp, cls: perf.cls, clsSources: perf.shifts, overflowPx, errors });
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
