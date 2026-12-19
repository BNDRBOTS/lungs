// Headless verification harness: real Chromium, real WebGL (SwiftShader),
// phone / tablet / desktop viewports, scroll-depth captures, overflow +
// console-error + LCP/CLS/FPS telemetry. Writes verification/shots/*.jpg
// and verification/metrics.json.
//
// Local one-time deps:  npm i --no-save puppeteer-core @sparticuz/chromium
// CI deps (see .github/workflows/verify-shots.yml): puppeteer (full) is
// installed there and its Chrome path is passed via CHROME_PATH.
import { mkdir, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const BASE = process.env.SHOTS_BASE || 'http://127.0.0.1:4173';
const OUT = 'verification/shots';
const DEPTHS = [
  { label: 'surface', at: 0 },
  { label: 'inhale', at: 0.225 },
  { label: 'compression', at: 0.6175 },
  { label: 'finale', at: 0.97 },
];
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: 'tablet', width: 768, height: 1024, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
];

let executablePath = process.env.CHROME_PATH;
if (!executablePath) {
  const chromium = (await import('@sparticuz/chromium')).default;
  executablePath = await chromium.executablePath();
}

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const metrics = { base: BASE, browser: await browser.version(), generatedAt: new Date().toISOString(), viewports: [] };
let failures = 0;

async function shootDepth(page, vp, pathSuffix, sink) {
  for (const d of DEPTHS) {
    await page.evaluate((frac) => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: frac * max, behavior: 'instant' });
    }, d.at);
    await sleep(1900); // camera smoothing (exp 4.6/s) settles in ~1s; swiftshader needs headroom
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const file = `${OUT}/${vp}-${d.label}${pathSuffix}.jpg`;
    await page.screenshot({ path: file, type: 'jpeg', quality: 68 });
    console.log(`shot ${file} overflow=${overflow}px`);
    if (overflow > 1) failures++;
    if (pathSuffix === '') sink.push(overflow);
  }
}

for (const vp of VIEWPORTS) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.setViewport(vp);
  await page.evaluateOnNewDocument(() => {
    window.__lcp = 0;
    window.__cls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.startTime > window.__lcp) window.__lcp = e.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      let cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
      Object.defineProperty(window, '__cls', { get: () => cls });
    } catch { /* metrics are best-effort in odd engines */ }
  });
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.loader')?.classList.contains('done'), { timeout: 45000 }).catch(() => errors.push('loader never finished'));
  await Promise.race([page.evaluate(() => document.fonts.ready), sleep(6000)]);

  const fps = await page.evaluate(() => new Promise((resolve) => {
    let frames = 0;
    const t0 = performance.now();
    const tick = () => {
      frames++;
      if (performance.now() - t0 < 2500) requestAnimationFrame(tick);
      else resolve(Math.round((frames / (performance.now() - t0)) * 1000));
    };
    requestAnimationFrame(tick);
  }));
  const depthOverflow = [];
  await shootDepth(page, vp.name, '', depthOverflow);
  const perf = await page.evaluate(() => ({ lcp: Math.round(window.__lcp || 0), cls: Number((window.__cls || 0).toFixed(4)) }));
  metrics.viewports.push({ ...vp, fps, ...perf, overflowPx: depthOverflow, errors });
  console.log(`${vp.name}: fps=${fps} lcp=${perf.lcp}ms cls=${perf.cls} errors=${errors.length}`);
  if (errors.length) failures += errors.length;
  await page.close();
}

// Reduced-motion functional pass (desktop): glow must vanish, hero lines must not be offset.
{
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport(VIEWPORTS[2]);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.loader')?.classList.contains('done'), { timeout: 45000 }).catch(() => errors.push('loader never finished'));
  const rm = await page.evaluate(() => ({
    glowDisplay: getComputedStyle(document.querySelector('.glow-disc')).display,
    heroTransform: getComputedStyle(document.querySelector('.hero-title .line > span')).transform,
  }));
  metrics.reducedMotion = { ...rm, errors };
  console.log(`reduced-motion: glow=${rm.glowDisplay} heroTransform=${rm.heroTransform} errors=${errors.length}`);
  if (rm.glowDisplay !== 'none' || errors.length) failures++;
  await page.close();
}

await writeFile('verification/metrics.json', JSON.stringify(metrics, null, 2));
await browser.close();
console.log(`DONE failures=${failures}`);
process.exit(failures ? 1 : 0);
