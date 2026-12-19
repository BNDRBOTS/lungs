import { useEffect, useRef, useState } from 'react';
import { Experience } from './three/Experience';
import { LungSound } from './three/audio';
import type { Bus } from './three/types';
import { cn } from './utils/cn';

interface Chapter {
  from: number;
  to: number;
  no: string;
  kicker: string;
  title: string[];
  body: string;
  side: 'left' | 'right' | 'center';
  accent: 'cy' | 'mg';
}

const CHAPTERS: Chapter[] = [
  { from: 0.15, to: 0.3, no: 'I', kicker: 'Inhale', title: ['ENTER', 'THE AIRWAY'], body: 'Sixty metres of ribbed steel. The first breath arrives as a pressure wave — and for the first time you can see it.', side: 'left', accent: 'cy' },
  { from: 0.37, to: 0.5, no: 'II', kicker: 'Carina', title: ['ONE SIGNAL.', 'TWO CHANNELS.'], body: 'The windpipe forks. Left channel runs cyan, right channel runs magenta. Every colour here is a radio wave.', side: 'right', accent: 'mg' },
  { from: 0.545, to: 0.69, no: 'III', kicker: 'Compression', title: ['2,100', 'PISTONS'], body: 'Every piston is a transducer. Every stroke is a frequency. The cage opens and the machine breathes around you.', side: 'left', accent: 'cy' },
  { from: 0.72, to: 0.84, no: 'IV', kicker: 'Exhale', title: ['FALL THROUGH', 'THE BASE'], body: 'Oil, rust and signal drip from the floor of the lung into the open spectrum below.', side: 'right', accent: 'mg' },
];

const MARQUEE = Array.from({ length: 60 }, (_, i) => `${(433.92 + i * 0.013).toFixed(3)}MHz·${((i * 2654435761) >>> 0).toString(16).slice(0, 6).toUpperCase()}·CH${String(i % 24).padStart(2, '0')}·`).join(' ');

/** Scroll positions (0..1) for the surface, each chapter midpoint, and the finale. */
const NAV_TARGETS = [0, ...CHAPTERS.map((c) => (c.from + c.to) / 2), 1];
const NAV_LABELS = ['Surface', 'I · Inhale', 'II · Carina', 'III · Compression', 'IV · Exhale', 'Finale'];

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

function scrollToProgress(p: number) {
  const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: p * max, behavior: instant ? 'auto' : 'smooth' });
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const soundRef = useRef<LungSound>(new LungSound());
  const busRef = useRef<Bus>({ target: 0, progress: 0, level: 0, breath: 0, speed: 0, ready: false, bins: new Array(32).fill(0), px: 0, py: 0, tx: 0, ty: 0 });
  const chapRefs = useRef<(HTMLElement | null)[]>([]);
  const heroRef = useRef<HTMLDivElement>(null);
  const finaleRef = useRef<HTMLElement>(null);
  const finaleBtnRef = useRef<HTMLButtonElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const readoutsRef = useRef<(HTMLElement | null)[]>([]);
  const readoutCache = useRef<string[]>([]);
  const cueRef = useRef<HTMLDivElement>(null);

  const [loaded, setLoaded] = useState(false);
  const [count, setCount] = useState(0);
  const progressStepRef = useRef(-1);
  const [failed, setFailed] = useState(false);
  const [sound, setSound] = useState(false);

  /* scroll -> progress */
  useEffect(() => {
    // Read layout bounds only on resize; the high-frequency scroll callback reads scrollY only.
    let maxScroll = 0;
    const updateRange = () => {
      maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      busRef.current.target = maxScroll > 0 ? clamp(window.scrollY / maxScroll) : 0;
    };
    const onScroll = () => {
      busRef.current.target = maxScroll > 0 ? clamp(window.scrollY / maxScroll) : 0;
    };
    updateRange();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateRange, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', updateRange);
    };
  }, []);

  /* pointer-reactive light: fine pointers only, lerped in rAF, GPU transform only */
  useEffect(() => {
    const el = glowRef.current;
    if (!el || !window.matchMedia('(pointer: fine)').matches) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let tx = window.innerWidth / 2;
    let ty = window.innerHeight / 2;
    let x = tx;
    let y = ty;
    let shown = false;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      tx = e.clientX;
      ty = e.clientY;
      if (!shown && !reduced.matches) {
        shown = true;
        el.classList.add('is-on');
      }
    };
    const loop = () => {
      x += (tx - x) * 0.12;
      y += (ty - y) * 0.12;
      el.style.setProperty('--mx', `${x.toFixed(1)}px`);
      el.style.setProperty('--my', `${y.toFixed(1)}px`);
      raf = requestAnimationFrame(loop);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    raf = requestAnimationFrame(loop);
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  /* WebGL experience + loader */
  useEffect(() => {
    const sound = soundRef.current;
    let exp: Experience | null = null;
    let raf = 0;
    let cancelled = false;
    const t0 = performance.now();
    const boot = window.setTimeout(() => {
      try {
        exp = new Experience(canvasRef.current!, busRef.current, sound);
      } catch (e) {
        console.error(e);
        setFailed(true);
        return;
      }
    }, 120);
    const tick = () => {
      if (cancelled) return;
      const el = performance.now() - t0;
      const ready = busRef.current.ready;
      // Keep the visual loader responsive without rerendering React on every animation frame.
      const progressStep = Math.floor(el / 110) * 5;
      if (!ready && progressStep !== progressStepRef.current) {
        progressStepRef.current = progressStep;
        setCount((c) => Math.min(90, Math.max(c, progressStep)));
      }
      if (ready && progressStepRef.current !== 100) {
        progressStepRef.current = 100;
        setCount(100);
      }
      if (ready && el > 2300) setLoaded(true);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.clearTimeout(boot);
      cancelAnimationFrame(raf);
      exp?.dispose();
      sound.dispose();
    };
  }, []);

  /* HUD loop: direct DOM writes, no React renders */
  useEffect(() => {
    let raf = 0;
    const spectrum = specRef.current?.getContext('2d') ?? null;
    // Match the spectrum backing store to display density instead of upscaling a 192px bitmap on retina.
    const specCanvas = specRef.current;
    if (specCanvas) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      specCanvas.width = Math.round(192 * dpr);
      specCanvas.height = Math.round(44 * dpr);
    }
    const loop = () => {
      if (document.hidden) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const bus = busRef.current;
      const p = bus.progress;

      CHAPTERS.forEach((c, i) => {
        const el = chapRefs.current[i];
        if (!el) return;
        const fi = clamp((p - c.from) / 0.03);
        const fo = clamp((c.to - p) / 0.03);
        const o = Math.min(fi, fo);
        const local = clamp((p - c.from) / (c.to - c.from));
        el.style.opacity = String(o);
        el.style.visibility = o < 0.01 ? 'hidden' : 'visible';
        el.style.transform = `translate3d(0, ${(0.5 - local) * 60}px, 0)`;
        el.style.setProperty('--lp', String(local));
      });

      if (heroRef.current) {
        const o = 1 - clamp(p / 0.07);
        heroRef.current.style.opacity = String(o);
        heroRef.current.style.transform = `translate3d(0, ${p * -900}px, 0)`;
        heroRef.current.style.visibility = o < 0.01 ? 'hidden' : 'visible';
      }
      if (cueRef.current) cueRef.current.style.opacity = String(1 - clamp(p / 0.03));
      if (finaleRef.current) {
        const o = clamp((p - 0.9) / 0.06);
        finaleRef.current.style.opacity = String(o);
        finaleRef.current.style.visibility = o < 0.01 ? 'hidden' : 'visible';
        finaleRef.current.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
        if (finaleBtnRef.current) finaleBtnRef.current.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
        finaleRef.current.style.transform = `translate3d(0, ${(1 - o) * 40}px, 0)`;
      }
      if (railRef.current) railRef.current.style.setProperty('--p', String(p));
      const f = 433.92 + bus.level * 2.4 + p * 12;
      const readoutValues = [
        `${(p * 412).toFixed(1).padStart(6, '0')} m`,
        `${f.toFixed(3)} MHz`,
        `${(101.3 + bus.breath * 4.8).toFixed(1)} kPa`,
        `${(bus.speed * 140).toFixed(0).padStart(3, '0')} L/s`,
      ];
      readoutValues.forEach((value, i) => {
        const output = readoutsRef.current[i];
        if (output && readoutCache.current[i] !== value) {
          output.textContent = value;
          readoutCache.current[i] = value;
        }
      });

      const cv = specRef.current;
      if (cv && spectrum) {
        const g = spectrum;
        const W = cv.width;
        const H = cv.height;
        g.clearRect(0, 0, W, H);
        const n = bus.bins.length;
        const bw = W / n;
        for (let i = 0; i < n; i++) {
          const v = clamp(bus.bins[i]);
          const h = Math.max(2, v * H * 0.95);
          const mix = i / (n - 1);
          g.fillStyle = `rgb(${Math.round(255 * mix)},${Math.round(230 - 200 * mix)},${Math.round(255 - 40 * mix)})`;
          g.fillRect(i * bw + 1, H - h, bw - 2, h);
          g.globalAlpha = 0.25;
          g.fillRect(i * bw + 1, 0, bw - 2, h * 0.35);
          g.globalAlpha = 1;
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggleSound = async () => {
    const s = soundRef.current;
    try {
      if (s.on) {
        s.disable();
      } else {
        await s.enable();
      }
      setSound(s.on);
    } catch (e) {
      console.error(e);
      setSound(false);
    }
  };

  return (
    <div className="relative bg-black text-white">
      <canvas ref={canvasRef} className="experience-canvas fixed inset-0" aria-hidden="true" />
      <div ref={glowRef} className="glow-disc" aria-hidden="true" />

      {/* scroll runway */}
      <div className="scroll-runway" aria-hidden="true" />

      {/* ---------------- HUD ---------------- */}
      <div className="pointer-events-none fixed inset-0 z-10 select-none">
        {/* top bar */}
        <header className="hud-top absolute inset-x-0 top-0 flex items-start justify-between px-5 pt-5 md:px-9 md:pt-7 mono text-[10px] md:text-[11px] tracking-[0.22em] uppercase">
          <div className="leading-relaxed">
            <div className="text-white/90">The Mechanical Lung</div>
            <div className="text-white/60">Transmission 01 / Respirator</div>
          </div>
          <button
            onClick={toggleSound}
            type="button"
            aria-pressed={sound}
            className="hud-btn pointer-events-auto group flex min-h-11 items-center gap-3 border border-white/25 bg-black/40 px-3.5 py-2 backdrop-blur-sm"
          >
            <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <i key={i} className={`block h-3 w-[2px] origin-bottom bg-current ${sound ? 'bar' : ''}`} style={{ transform: sound ? undefined : 'scaleY(.25)', animationDelay: `${i * 0.13}s` }} />
              ))}
            </span>
            Sound {sound ? 'On' : 'Off'}
          </button>
        </header>

        {/* keyboard / screen-reader chapter navigation (revealed on focus) */}
        <nav aria-label="Chapter navigation" className="absolute inset-x-0 top-0 flex justify-center pt-2">
          <div className="sr-only focus-within:not-sr-only">
            <div className="pointer-events-auto flex flex-wrap justify-center gap-2 border border-white/25 bg-black/85 px-3 py-2 backdrop-blur-sm">
              {NAV_TARGETS.map((t, i) => (
                <button
                  key={NAV_LABELS[i]}
                  type="button"
                  onClick={() => scrollToProgress(t)}
                  className="flex min-h-11 items-center px-3 mono text-[10px] tracking-[0.2em] uppercase text-white/85 transition-colors hover:border-white/60 hover:text-white"
                >
                  {NAV_LABELS[i]}
                </button>
              ))}
            </div>
          </div>
        </nav>

        {/* microform columns */}
        <div className="microform micro-l absolute bottom-24 top-24 hidden md:block" aria-hidden>
          <div className="microform-inner">{MARQUEE + MARQUEE}</div>
        </div>
        <div className="microform micro-r absolute bottom-24 top-24 hidden md:block" aria-hidden style={{ ['--dir' as string]: 'reverse' }}>
          <div className="microform-inner" style={{ animationDirection: 'reverse' }}>{MARQUEE + MARQUEE}</div>
        </div>

        <main>
          {/* hero title */}
          <div ref={heroRef} className={`hero-pos absolute will-change-transform ${loaded ? 'is-ready' : ''}`}>
            <h1 className="hero-title font-display uppercase leading-[0.86] tracking-[-0.005em]">
              <span className="line"><span style={{ ['--d' as string]: '0s' }}>The</span></span>
              <span className="line"><span style={{ ['--d' as string]: '0.12s' }}>Mechanical</span></span>
              <span className="line"><span style={{ ['--d' as string]: '0.24s' }}>Lung</span></span>
            </h1>
            <p className="mono mt-5 max-w-sm text-[10px] md:text-[11px] leading-relaxed tracking-[0.18em] uppercase text-white/70">
              A flight into the respirator. <span className="text-cyan-300">Sound</span> is <span className="text-fuchsia-400">colour</span>, colour is a radio wave.
            </p>
          </div>
          <div ref={cueRef} className="cue-pos absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-2 mono text-[10px] tracking-[0.3em] uppercase text-white/75">
            <span>Scroll to inhale</span>
            <span className="cue-line" />
          </div>

          {/* chapters */}
          {CHAPTERS.map((c, i) => (
            <section
              key={c.no}
              ref={(el) => {
                chapRefs.current[i] = el;
              }}
              aria-labelledby={`chap-${c.no}`}
              className={cn(
                'absolute top-1/2 flex max-w-[88vw] -translate-y-1/2 flex-col will-change-transform md:max-w-xl',
                c.side === 'left' ? 'chap-pos-l items-start' : 'chap-pos-r items-end text-right',
              )}
              style={{ opacity: 0, visibility: 'hidden' }}
            >
              <div className={`mono flex items-center gap-3 text-[11px] tracking-[0.3em] uppercase ${c.accent === 'cy' ? 'text-cyan-300' : 'text-fuchsia-400'}`}>
                <span className="chap-rule inline-block h-px w-10 bg-current" aria-hidden="true" />
                <span>{c.no}</span>
                <span className="text-white/75">{c.kicker}</span>
              </div>
              <h2 id={`chap-${c.no}`} className="chap-title font-display uppercase leading-[0.88] mt-4">
                {c.title.map((t, k) => (
                  <span key={k} className="block" style={k === 1 ? { WebkitTextStroke: '1.5px rgba(255,255,255,.9)', color: 'transparent' } : undefined}>
                    {t}
                  </span>
                ))}
              </h2>
              <p className="mono mt-5 max-w-sm text-[11px] md:text-xs leading-relaxed tracking-wide text-white/80">{c.body}</p>
            </section>
          ))}

          {/* finale */}
          <section
            ref={finaleRef}
            aria-labelledby="finale-title"
            className="finale-pos absolute inset-x-0 flex flex-col items-center text-center will-change-transform"
            style={{ opacity: 0, visibility: 'hidden' }}
          >
            <div className="mono text-[11px] tracking-[0.35em] uppercase text-white/70">End of transmission</div>
            <h2 id="finale-title" className="finale-title font-display uppercase leading-[0.85] mt-3">
              <span className="grad-sheen">Breathe.</span>
            </h2>
            <p className="mono mt-4 text-[11px] tracking-[0.2em] uppercase text-white/70">The landscape is the sound.</p>
            <button
              ref={finaleBtnRef}
              onClick={() => scrollToProgress(0)}
              type="button"
              className="hud-btn pointer-events-auto mt-7 flex min-h-11 items-center border border-white/40 bg-black/40 px-7 py-3 mono text-[11px] tracking-[0.3em] uppercase backdrop-blur-sm"
            >
              Re-enter the lung
            </button>
          </section>
        </main>

        {/* readouts: decorative live telemetry, hidden from assistive tech to avoid chatter */}
        <div className="telemetry-pos absolute flex flex-col items-end gap-3" aria-hidden="true">
          <canvas ref={specRef} width={192} height={44} className="h-[44px] w-[192px] opacity-90" aria-hidden="true" />
          <div className="readout mono text-[10px] tracking-[0.2em] uppercase">
            {['DEPTH', 'FREQ', 'PRESS', 'FLOW'].map((label, i) => (
              <div key={label}><span>{label}</span><b ref={(el) => { readoutsRef.current[i] = el; }}>—</b></div>
            ))}
          </div>
        </div>

        {/* progress rail */}
        <nav ref={railRef} aria-label="Descent progress" className="rail absolute top-1/2 hidden -translate-y-1/2 md:block">
          <i className="rail-fill" aria-hidden="true" />
          {['0', 'I', 'II', 'III', 'IV', '∞'].map((l, i) => (
            <button
              key={l}
              type="button"
              aria-label={`Go to ${NAV_LABELS[i]}`}
              onClick={() => scrollToProgress(NAV_TARGETS[i])}
              className="rail-btn"
              style={{ top: `${(i / 5) * 100}%` }}
            >
              {l}
            </button>
          ))}
        </nav>

        {/* corner ticks */}
        <div className="corner corner-l corner-t" aria-hidden="true" /><div className="corner corner-r corner-t rotate-90" aria-hidden="true" />
        <div className="corner corner-l corner-b -rotate-90" aria-hidden="true" /><div className="corner corner-r corner-b rotate-180" aria-hidden="true" />
      </div>

      {/* loader */}
      <div className={`loader fixed inset-0 z-50 flex flex-col items-center justify-center bg-black ${loaded ? 'done' : ''}`}>
        {failed ? (
          <p role="alert" className="mono px-6 text-center text-xs tracking-[0.2em] uppercase text-fuchsia-400">WebGL is required to breathe.</p>
        ) : (
          <div
            role="progressbar"
            aria-label="Loading the mechanical lung"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={count}
            className="flex flex-col items-center"
          >
            <div className="font-display text-[22vw] md:text-[12vw] leading-none tabular-nums grad-text" aria-hidden="true">
              <span key={count} className="loader-count">{String(count).padStart(3, '0')}</span>
            </div>
            <div className="mono mt-4 text-[10px] tracking-[0.4em] uppercase text-white/70">Pressurising the respirator</div>
            <div className="mt-5 h-px w-56 bg-white/15" aria-hidden="true"><div className="h-full bg-gradient-to-r from-cyan-300 to-fuchsia-500" style={{ width: `${count}%` }} /></div>
          </div>
        )}
      </div>
    </div>
  );
}
