/**
 * Procedural sound for the lung: a sub drone, a breathing noise bed locked to the
 * visual breath cycle, piston clicks and a faint radio carrier. Everything is
 * synthesised - no assets. The analyser feeds the visuals ("colours are sounds").
 */
export class LungSound {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  on = false;
  bins = new Uint8Array(64);
  private master!: GainNode;
  private droneLP!: BiquadFilterNode;
  private breathGain!: GainNode;
  private staticGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private progress = 0;
  private timer: number | null = null;

  private makeNoise(ctx: AudioContext) {
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  async enable() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AC();
      this.ctx = ctx;
      this.noiseBuf = this.makeNoise(ctx);
      const comp = ctx.createDynamicsCompressor();
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.8;
      this.master.connect(comp).connect(this.analyser);
      comp.connect(ctx.destination);

      // sub drone
      this.droneLP = ctx.createBiquadFilter();
      this.droneLP.type = 'lowpass';
      this.droneLP.frequency.value = 140;
      this.droneLP.Q.value = 6;
      const dg = ctx.createGain();
      dg.gain.value = 0.2;
      [41.2, 41.55, 82.5].forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 2 ? 'sine' : 'sawtooth';
        o.frequency.value = f;
        o.connect(this.droneLP);
        o.start();
      });
      this.droneLP.connect(dg).connect(this.master);

      // breath: band-passed noise swelling at the visual cycle (0.9 rad/s)
      const ns = ctx.createBufferSource();
      ns.buffer = this.noiseBuf;
      ns.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.9;
      bp.frequency.value = 520;
      this.breathGain = ctx.createGain();
      this.breathGain.gain.value = 0.12;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.9 / (Math.PI * 2);
      const lfoDepthG = ctx.createGain();
      lfoDepthG.gain.value = 0.11;
      const lfoDepthF = ctx.createGain();
      lfoDepthF.gain.value = 420;
      lfo.connect(lfoDepthG).connect(this.breathGain.gain);
      lfo.connect(lfoDepthF).connect(bp.frequency);
      lfo.start();
      ns.connect(bp).connect(this.breathGain).connect(this.master);
      ns.start();

      // radio static
      const ss = ctx.createBufferSource();
      ss.buffer = this.noiseBuf;
      ss.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 5200;
      this.staticGain = ctx.createGain();
      this.staticGain.gain.value = 0.0;
      ss.connect(hp).connect(this.staticGain).connect(this.master);
      ss.start();

      // radio carrier with FM warble
      const car = ctx.createOscillator();
      car.type = 'sine';
      car.frequency.value = 1320;
      const fm = ctx.createOscillator();
      fm.frequency.value = 0.37;
      const fmg = ctx.createGain();
      fmg.gain.value = 380;
      fm.connect(fmg).connect(car.frequency);
      const cg = ctx.createGain();
      cg.gain.value = 0.012;
      const pan = ctx.createStereoPanner();
      const pl = ctx.createOscillator();
      pl.frequency.value = 0.11;
      pl.connect(ctx.createGain()).connect(pan.pan);
      car.connect(cg).connect(pan).connect(this.master);
      car.start();
      fm.start();
      pl.start();

      if (this.timer === null) this.timer = window.setInterval(() => this.tick(), 230);
    }
    await this.ctx.resume();
    this.on = true;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(0.9, this.ctx.currentTime + 1.6);
  }

  disable() {
    if (!this.ctx) return;
    this.on = false;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.6);
  }

  /** Stop the scheduler and release the context. A later enable() rebuilds it. */
  dispose() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.on = false;
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.analyser = null;
      void ctx.close().catch(() => undefined);
    }
  }

  private tick() {
    const ctx = this.ctx;
    if (!ctx || !this.on) return;
    const now = ctx.currentTime;
    const r = Math.random();
    if (r < 0.55) {
      // piston click
      const s = ctx.createBufferSource();
      s.buffer = this.noiseBuf;
      s.playbackRate.value = 0.5 + Math.random() * 2;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 600 + Math.random() * 4200;
      f.Q.value = 4 + Math.random() * 6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.1 + Math.random() * 0.12, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05 + Math.random() * 0.08);
      s.connect(f).connect(g).connect(this.master);
      s.start(now, Math.random());
      s.stop(now + 0.2);
    } else if (r < 0.65) {
      // hydraulic thud
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(95, now);
      o.frequency.exponentialRampToValueAtTime(28, now + 0.25);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.45, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      o.connect(g).connect(this.master);
      o.start(now);
      o.stop(now + 0.4);
    }
  }

  setProgress(p: number) {
    this.progress = p;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.droneLP.frequency.setTargetAtTime(110 + p * 420, now, 0.3);
    this.staticGain.gain.setTargetAtTime(0.004 + Math.max(0, p - 0.6) * 0.03, now, 0.4);
  }

  /** 0..1 loudness of the mix */
  level() {
    if (!this.analyser || !this.on) return 0;
    this.analyser.getByteFrequencyData(this.bins);
    let s = 0;
    for (let i = 0; i < this.bins.length; i++) s += this.bins[i];
    return Math.min(1, s / this.bins.length / 140);
  }

  get p() {
    return this.progress;
  }
}
