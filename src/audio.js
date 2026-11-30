// Simple synthesized car sounds: engine (with gear changes), wind, tire/road noise,
// and a rumble when the tires are on the lane paint. No audio files needed.

const GEARS = [0, 6, 12, 19, 27, 36, 60]; // m/s gear boundaries

export class CarAudio {
  constructor() { this.ctx = null; this.muted = false; }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(ctx.destination);

    // Engine: two detuned oscillators through a low-pass filter.
    this.engLP = ctx.createBiquadFilter();
    this.engLP.type = 'lowpass';
    this.engLP.frequency.value = 400;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engLP.connect(this.engGain).connect(this.master);
    this.eng = ctx.createOscillator(); this.eng.type = 'sawtooth';
    this.eng2 = ctx.createOscillator(); this.eng2.type = 'square';
    const e2g = ctx.createGain(); e2g.gain.value = 0.35;
    this.eng.connect(this.engLP);
    this.eng2.connect(e2g).connect(this.engLP);
    this.eng.start(); this.eng2.start();

    // Shared noise buffer
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = (type, freq, q = 0.7) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start(Math.random());
      return g;
    };
    this.wind = noise('bandpass', 900, 0.5);
    this.road = noise('lowpass', 350);
    this.rainN = noise('highpass', 2500);
    // Rumble: low noise chopped by a square-wave LFO.
    this.rumble = noise('lowpass', 160);
    this.rumbleAmp = ctx.createGain();
    this.rumbleAmp.gain.value = 0;
    this.rumble.disconnect();
    this.rumble.connect(this.rumbleAmp).connect(this.master);
    this.lfo = ctx.createOscillator(); this.lfo.type = 'square'; this.lfo.frequency.value = 30;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.5;
    this.lfo.connect(lfoGain).connect(this.rumbleAmp.gain);
    this.lfo.start();
  }

  /** v: speed (m/s), throttle: 0..1, touching: tires on paint, active: driving (not paused), rain: raining */
  update(v, throttle, touching, active, rain = false) {
    if (!this.ctx) return;
    if (!active) { if (this.ctx.state === 'running') this.ctx.suspend(); return; }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const t = this.ctx.currentTime, k = 0.08;
    let g = 0;
    while (g < GEARS.length - 2 && v > GEARS[g + 1]) g++;
    const rpm = 850 + 3200 * Math.min(1, (v - GEARS[g]) / (GEARS[g + 1] - GEARS[g])) * (g === 0 ? 1 : 0.7) + (g ? 1000 : 0);
    this.eng.frequency.setTargetAtTime(rpm / 30, t, k);
    this.eng2.frequency.setTargetAtTime(rpm / 60 + 0.7, t, k);
    this.engLP.frequency.setTargetAtTime(250 + rpm * 0.12 + throttle * 300, t, k);
    this.engGain.gain.setTargetAtTime(0.035 + 0.03 * throttle, t, k);
    this.wind.gain.setTargetAtTime(Math.min(0.18, 0.00018 * v * v), t, k);
    this.road.gain.setTargetAtTime(Math.min(0.25, 0.01 + 0.006 * v), t, k);
    this.lfo.frequency.setTargetAtTime(Math.max(8, v * 2.2), t, k);
    this.rumble.gain.setTargetAtTime(touching ? 0.9 : 0, t, 0.03);
    this.rainN.gain.setTargetAtTime(rain ? 0.08 : 0, t, 0.3);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, t, 0.05);
  }
}
