import { useEffect, useRef, useState } from 'react';
import { Experience } from './three/Experience';
import { LungSound } from './three/audio';
import type { Bus } from './three/types';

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

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);
  const soundRef = useRef<LungSound>(new LungSound());
  const busRef = useRef<Bus>({ target: 0, progress: 0, level: 0, breath: 0, speed: 0, ready: false, bins: new Array(32).fill(0), px: 0, py: 0 });
  const chapRefs = useRef<(HTMLDivElement | null)[]>([]);
  const heroRef = useRef<HTMLDivElement>(null);
  const finaleRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const readRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLDivElement>(null);

  const [loaded, setLoaded] = useState(false);
  const [count, setCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const [sound, setSound] = useState(false);

  /* scroll -> progress */
  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      busRef.current.target = max > 0 ? clamp(window.scrollY / max) : 0;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  /* WebGL experience + loader */
  useEffect(() => {
    let exp: Experience | null = null;
    let raf = 0;
    let cancelled = false;
    const t0 = performance.now();
    const boot = window.setTimeout(() => {
      try {
        exp = new Experience(canvasRef.current!, busRef.current, soundRef.current);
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
      setCount((c) => Math.min(ready ? 100 : 92, Math.max(c, Math.floor((el / 2200) * 100))));
      if (ready && el > 2300) setLoaded(true);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.clearTimeout(boot);
      cancelAnimationFrame(raf);
      exp?.dispose();
    };
  }, []);

  /* HUD loop: direct DOM writes, no React renders */
  useEffect(() => {
    let raf = 0;
    const loop = () => {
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
        el.style.filter = o < 0.98 ? `blur(${(1 - o) * 10}px)` : 'none';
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
        finaleRef.current.style.transform = `translate3d(0, ${(1 - o) * 40}px, 0)`;
      }
      if (railRef.current) railRef.current.style.setProperty('--p', String(p));
      if (readRef.current) {
        const f = 433.92 + bus.level * 2.4 + p * 12;
        readRef.current.innerHTML =
          `<div><span>DEPTH</span><b>${(p * 412).toFixed(1).padStart(6, '0')} m</b></div>` +
          `<div><span>FREQ</span><b>${f.toFixed(3)} MHz</b></div>` +
          `<div><span>PRESS</span><b>${(101.3 + bus.breath * 4.8).toFixed(1)} kPa</b></div>` +
          `<div><span>FLOW</span><b>${(bus.speed * 140).toFixed(0).padStart(3, '0')} L/s</b></div>`;
      }

      const cv = specRef.current;
      if (cv) {
        const g = cv.getContext('2d')!;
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
    if (s.on) {
      s.disable();
      setSound(false);
    } else {
      await s.enable();
      setSound(true);
    }
  };

  return (
    <div className="relative bg-black text-white">
      <canvas ref={canvasRef} className="fixed inset-0 h-full w-full" aria-hidden="true" />

      {/* scroll runway */}
      <div style={{ height: '1150vh' }} aria-hidden />

      {/* ---------------- HUD ---------------- */}
      <div className="pointer-events-none fixed inset-0 z-10 select-none">
        {/* top bar */}
        <header className="absolute inset-x-0 top-0 flex items-start justify-between px-5 pt-5 md:px-9 md:pt-7 mono text-[10px] md:text-[11px] tracking-[0.22em] uppercase">
          <div className="leading-relaxed">
            <div className="text-white/90">The Mechanical Lung</div>
            <div className="text-white/40">Transmission 01 / Respirator</div>
          </div>
          <button
            onClick={toggleSound}
            type="button"
            aria-pressed={sound}
            className="pointer-events-auto group flex min-h-11 items-center gap-3 border border-white/25 bg-black/40 px-3.5 py-2 backdrop-blur-sm transition hover:border-cyan-300 hover:text-cyan-200"
          >
            <span className="flex h-3 items-end gap-[2px]">
              {[0, 1, 2, 3].map((i) => (
                <i key={i} className={`block w-[2px] bg-current ${sound ? 'bar' : ''}`} style={{ height: sound ? undefined : 3, animationDelay: `${i * 0.13}s` }} />
              ))}
            </span>
            Sound {sound ? 'On' : 'Off'}
          </button>
        </header>

        {/* microform columns */}
        <div className="microform absolute left-2 top-24 bottom-24 hidden md:block" aria-hidden>
          <div className="microform-inner">{MARQUEE + MARQUEE}</div>
        </div>
        <div className="microform absolute right-2 top-24 bottom-24 hidden md:block" aria-hidden style={{ ['--dir' as string]: 'reverse' }}>
          <div className="microform-inner" style={{ animationDirection: 'reverse' }}>{MARQUEE + MARQUEE}</div>
        </div>

        {/* hero title */}
        <div ref={heroRef} className={`absolute bottom-[7vh] left-5 md:left-12 will-change-transform ${loaded ? 'is-ready' : ''}`}>
          <h1 className="hero-title font-display uppercase leading-[0.86] tracking-[-0.005em]">
            <span className="line"><span style={{ ['--d' as string]: '0s' }}>The</span></span>
            <span className="line"><span style={{ ['--d' as string]: '0.12s' }}>Mechanical</span></span>
            <span className="line"><span style={{ ['--d' as string]: '0.24s' }}>Lung</span></span>
          </h1>
          <p className="mono mt-5 max-w-sm text-[10px] md:text-[11px] leading-relaxed tracking-[0.18em] uppercase text-white/55">
            A flight into the respirator. <span className="text-cyan-300">Sound</span> is <span className="text-fuchsia-400">colour</span>, colour is a radio wave.
          </p>
        </div>
        <div ref={cueRef} className="absolute bottom-7 left-1/2 -translate-x-1/2 mono text-[10px] tracking-[0.3em] uppercase text-white/60 flex flex-col items-center gap-2">
          <span>Scroll to inhale</span>
          <span className="cue-line" />
        </div>

        {/* chapters */}
        {CHAPTERS.map((c, i) => (
          <div
            key={c.no}
            ref={(el) => {
              chapRefs.current[i] = el;
            }}
            className={`absolute top-1/2 -translate-y-1/2 max-w-[88vw] md:max-w-xl will-change-transform ${c.side === 'left' ? 'left-5 md:left-16' : 'right-5 md:right-16 text-right md:items-end'} flex flex-col ${c.side === 'right' ? 'items-end' : 'items-start'}`}
            style={{ opacity: 0, visibility: 'hidden' }}
          >
            <div className={`mono flex items-center gap-3 text-[11px] tracking-[0.3em] uppercase ${c.accent === 'cy' ? 'text-cyan-300' : 'text-fuchsia-400'}`}>
              <span className="inline-block h-px w-10 bg-current" />
              <span>{c.no}</span>
              <span className="text-white/60">{c.kicker}</span>
            </div>
            <h2 className="chap-title font-display uppercase leading-[0.88] mt-4">
              {c.title.map((t, k) => (
                <span key={k} className="block" style={k === 1 ? { WebkitTextStroke: '1.5px rgba(255,255,255,.9)', color: 'transparent' } : undefined}>
                  {t}
                </span>
              ))}
            </h2>
            <p className="mono mt-5 max-w-sm text-[11px] md:text-xs leading-relaxed tracking-wide text-white/65">{c.body}</p>
          </div>
        ))}

        {/* finale */}
        <div ref={finaleRef} className="absolute inset-x-0 bottom-[9vh] flex flex-col items-center text-center" style={{ opacity: 0, visibility: 'hidden' }}>
          <div className="mono text-[11px] tracking-[0.35em] uppercase text-white/55">End of transmission</div>
          <h2 className="finale-title font-display uppercase leading-[0.85] mt-3">
            <span className="grad-text">Breathe.</span>
          </h2>
          <p className="mono mt-4 text-[11px] tracking-[0.2em] uppercase text-white/55">The landscape is the sound.</p>
          <button
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="pointer-events-auto mt-7 border border-white/40 bg-black/40 px-7 py-3 mono text-[11px] tracking-[0.3em] uppercase backdrop-blur-sm transition hover:bg-white hover:text-black"
          >
            Re-enter the lung
          </button>
        </div>

        {/* readouts */}
        <div className="absolute bottom-5 right-5 md:bottom-8 md:right-9 flex flex-col items-end gap-3">
          <canvas ref={specRef} width={192} height={44} className="h-[44px] w-[192px] opacity-90" />
          <div ref={readRef} className="readout mono text-[10px] tracking-[0.2em] uppercase" />
        </div>

        {/* progress rail */}
        <div ref={railRef} className="rail absolute right-3 md:right-5 top-1/2 hidden -translate-y-1/2 md:block">
          <i className="rail-fill" />
          {['0', 'I', 'II', 'III', 'IV', '∞'].map((l, i) => (
            <span key={l} style={{ top: `${(i / 5) * 100}%` }}>{l}</span>
          ))}
        </div>

        {/* corner ticks */}
        <div className="corner left-3 top-3" /><div className="corner right-3 top-3 rotate-90" />
        <div className="corner left-3 bottom-3 -rotate-90" /><div className="corner right-3 bottom-3 rotate-180" />
      </div>

      {/* loader */}
      <div className={`loader fixed inset-0 z-50 flex flex-col items-center justify-center bg-black ${loaded ? 'done' : ''}`}>
        {failed ? (
          <p className="mono text-xs tracking-[0.2em] uppercase text-fuchsia-400">WebGL is required to breathe.</p>
        ) : (
          <>
            <div className="font-display text-[22vw] md:text-[12vw] leading-none tabular-nums grad-text">{String(count).padStart(3, '0')}</div>
            <div className="mono mt-4 text-[10px] tracking-[0.4em] uppercase text-white/60">Pressurising the respirator</div>
            <div className="mt-5 h-px w-56 bg-white/15"><div className="h-full bg-gradient-to-r from-cyan-300 to-fuchsia-500" style={{ width: `${count}%` }} /></div>
          </>
        )}
      </div>
    </div>
  );
}
