// 沙海金途 —— 全部音乐与音效均由 Web Audio 实时合成，无需任何音频文件
const LS = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };

// D 希贾兹音阶（中东风格）：D Eb F# G A Bb C
const HIJAZ = [0, 1, 4, 5, 7, 8, 10];
const D3 = 146.83;
const noteFreq = (deg, base = D3) => {
  const oct = Math.floor(deg / 7), i = ((deg % 7) + 7) % 7;
  return base * Math.pow(2, oct + HIJAZ[i] / 12);
};

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.musicOn = LS('dg_music', '1') === '1';
    this.sfxOn = LS('dg_sfx', '1') === '1';
    this.pluckCache = new Map();
    this.step = 0;
    this.windLevel = 0.08;
    const unlock = () => { this.init(); if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(comp);
    this.musicBus = ctx.createGain(); this.musicBus.gain.value = this.musicOn ? 0.42 : 0; this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain(); this.sfxBus.gain.value = this.sfxOn ? 0.85 : 0; this.sfxBus.connect(this.master);
    this.ambBus = ctx.createGain(); this.ambBus.gain.value = this.sfxOn ? 1 : 0; this.ambBus.connect(this.master);

    // 混响
    this.reverb = ctx.createConvolver();
    const len = ctx.sampleRate * 2.8, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    this.reverb.buffer = ir;
    this.revSend = ctx.createGain(); this.revSend.gain.value = 0.35;
    this.revSend.connect(this.reverb); this.reverb.connect(this.master);

    // 白噪声缓冲
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this._startWind();
    this._startDrone();
    this.nextTime = ctx.currentTime + 0.2;
    this.timer = setInterval(() => this._schedule(), 30);
  }

  /* ---------------------------- 开关 ---------------------------- */
  setMusic(on) {
    this.musicOn = on; try { localStorage.setItem('dg_music', on ? '1' : '0'); } catch { /* */ }
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 0.42 : 0, this.ctx.currentTime, 0.3);
  }
  setSfx(on) {
    this.sfxOn = on; try { localStorage.setItem('dg_sfx', on ? '1' : '0'); } catch { /* */ }
    if (this.ctx) {
      this.sfxBus.gain.setTargetAtTime(on ? 0.85 : 0, this.ctx.currentTime, 0.05);
      this.ambBus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.3);
    }
  }

  /* ---------------------------- 基础构件 ---------------------------- */
  _env(g, t, a, peak, d, sustain = 0) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), t + a + d);
  }
  _osc(type, freq, t, dur, peak, dest, { attack = 0.005, glideTo = null, detune = 0, rev = 0 } = {}) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detune;
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    this._env(g, t, attack, peak, dur);
    o.connect(g); g.connect(dest || this.sfxBus);
    if (rev) { const s = ctx.createGain(); s.gain.value = rev; g.connect(s); s.connect(this.revSend); }
    o.start(t); o.stop(t + attack + dur + 0.05);
    return o;
  }
  _noise(t, dur, peak, { type = 'bandpass', freq = 1000, q = 1, dest, attack = 0.003, sweepTo = null, rev = 0 } = {}) {
    const ctx = this.ctx, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noise; s.loop = true;
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    this._env(g, t, attack, peak, dur);
    s.connect(f); f.connect(g); g.connect(dest || this.sfxBus);
    if (rev) { const r = ctx.createGain(); r.gain.value = rev; g.connect(r); r.connect(this.revSend); }
    s.start(t, Math.random()); s.stop(t + attack + dur + 0.05);
  }
  _pluckBuf(freq) {
    const key = Math.round(freq * 10);
    if (this.pluckCache.has(key)) return this.pluckCache.get(key);
    const sr = this.ctx.sampleRate, N = Math.max(2, Math.round(sr / freq));
    const buf = this.ctx.createBuffer(1, Math.floor(sr * 1.8), sr), d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    for (let i = 0; i < N; i++) ring[i] = Math.random() * 2 - 1;
    let idx = 0;
    for (let i = 0; i < d.length; i++) {
      const a = ring[idx], b = ring[(idx + 1) % N];
      ring[idx] = (a + b) * 0.5 * 0.9965;
      d[i] = a; idx = (idx + 1) % N;
    }
    this.pluckCache.set(key, buf);
    return buf;
  }
  _pluck(freq, t, vol, dest) {
    const ctx = this.ctx, s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    s.buffer = this._pluckBuf(freq);
    f.type = 'lowpass'; f.frequency.value = 2600;
    g.gain.value = vol;
    s.connect(f); f.connect(g); g.connect(dest || this.musicBus);
    const r = ctx.createGain(); r.gain.value = 0.5; g.connect(r); r.connect(this.revSend);
    s.start(t); s.stop(t + 1.8);
  }

  /* ---------------------------- 背景音乐 ---------------------------- */
  _startDrone() {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.value = 0.05;
    [73.42, 73.6, 110, 146.83].forEach((fr, i) => {
      const o = ctx.createOscillator(); o.type = i === 3 ? 'triangle' : 'sawtooth'; o.frequency.value = fr;
      const og = ctx.createGain(); og.gain.value = i === 3 ? 0.35 : 0.6;
      o.connect(og); og.connect(f); o.start();
    });
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = 0.07; lg.gain.value = 180; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    f.connect(g); g.connect(this.musicBus);
    const s = ctx.createGain(); s.gain.value = 0.6; g.connect(s); s.connect(this.revSend);
  }

  _schedule() {
    if (!this.ctx) return;
    const ctx = this.ctx, bpm = 88, eighth = 60 / bpm / 2;
    while (this.nextTime < ctx.currentTime + 0.15) {
      const t = this.nextTime, st = this.step % 16, bar = Math.floor(this.step / 16);
      if (this.musicOn) {
        // 鼓：Maqsum 节奏 D T . T D . T .
        const pat = ['D', 'T', '', 'T', 'D', '', 'T', ''];
        const hit = pat[st % 8];
        const section = Math.floor(bar / 8) % 4;
        if (section !== 3) {
          if (hit === 'D') this._doum(t, 0.55);
          if (hit === 'T') this._tek(t, st % 8 === 1 ? 0.18 : 0.28);
          if (Math.random() < 0.12 && !hit) this._tek(t, 0.08);
        }
        // 乌德琴旋律（随机游走）
        if (section !== 0 || bar % 2 === 1) {
          const play = st % 2 === 0 ? Math.random() < 0.62 : Math.random() < 0.22;
          if (play) {
            this.deg = this.deg ?? 7;
            this.deg += [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)];
            if (this.deg < 3) this.deg = 4; if (this.deg > 15) this.deg = 13;
            if (st === 0 && Math.random() < 0.5) this.deg = 7;
            this._pluck(noteFreq(this.deg), t, 0.32);
            if (Math.random() < 0.15) this._pluck(noteFreq(this.deg - 7), t, 0.18);
          }
        }
        // 偶尔的奈伊笛长音
        if (st === 0 && bar % 4 === 2 && Math.random() < 0.7) {
          const d = [7, 9, 11, 8, 12][Math.floor(Math.random() * 5)];
          this._ney(noteFreq(d, D3 * 2), t, eighth * 10);
        }
      }
      this.nextTime += eighth * (st % 2 === 0 ? 1.04 : 0.96); // 轻微摇摆
      this.step++;
    }
  }
  _doum(t, v) {
    this._osc('sine', 110, t, 0.28, v, this.musicBus, { glideTo: 48 });
    this._noise(t, 0.08, v * 0.25, { type: 'lowpass', freq: 400, dest: this.musicBus });
  }
  _tek(t, v) {
    this._noise(t, 0.05, v, { type: 'highpass', freq: 3200, dest: this.musicBus });
    this._osc('triangle', 900, t, 0.04, v * 0.3, this.musicBus);
  }
  _ney(freq, t, dur) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain(), vib = ctx.createOscillator(), vg = ctx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    vib.frequency.value = 5.2; vg.gain.value = freq * 0.012; vib.connect(vg); vg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + dur * 0.35);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.musicBus);
    const r = ctx.createGain(); r.gain.value = 0.9; g.connect(r); r.connect(this.revSend);
    this._noise(t, dur * 0.8, 0.015, { type: 'bandpass', freq: freq * 2, q: 4, dest: this.musicBus, attack: dur * 0.3 });
    o.start(t); vib.start(t); o.stop(t + dur + 0.1); vib.stop(t + dur + 0.1);
  }

  /* ---------------------------- 风声环境 ---------------------------- */
  _startWind() {
    const ctx = this.ctx, s = ctx.createBufferSource();
    s.buffer = this.noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.value = 0;
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = 0.13; lg.gain.value = 260; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    s.connect(f); f.connect(g); g.connect(this.ambBus); s.start();
    this.windGain = g; this.windFilter = f;
    this.setWind(this.windLevel);
  }
  setWind(level) {
    this.windLevel = level;
    if (!this.ctx) return;
    this.windGain.gain.setTargetAtTime(level, this.ctx.currentTime, 1.2);
    this.windFilter.frequency.setTargetAtTime(380 + level * 1400, this.ctx.currentTime, 1.2);
  }

  /* ---------------------------- 音效 ---------------------------- */
  _ok() { return this.ctx && this.sfxOn; }
  click() { if (!this._ok()) return; const t = this.ctx.currentTime; this._osc('triangle', 660, t, 0.05, 0.12, null, { glideTo: 440 }); }
  hover() { if (!this._ok()) return; this._osc('sine', 1200, this.ctx.currentTime, 0.03, 0.03); }
  coin() {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    this._osc('square', 1318, t, 0.08, 0.06); this._osc('square', 1760, t + 0.07, 0.25, 0.06, null, { rev: 0.4 });
    this._osc('sine', 2637, t + 0.07, 0.3, 0.05, null, { rev: 0.4 });
  }
  error() { if (!this._ok()) return; const t = this.ctx.currentTime; this._osc('sawtooth', 160, t, 0.18, 0.12); this._osc('sawtooth', 120, t + 0.1, 0.2, 0.12); }
  lock() {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    this._osc('sine', 180, t, 0.2, 0.4, null, { glideTo: 90 }); this._noise(t, 0.06, 0.2, { freq: 1500, q: 2 });
    this._osc('triangle', 587, t + 0.05, 0.4, 0.08, null, { rev: 0.5 }); this._osc('triangle', 880, t + 0.12, 0.5, 0.07, null, { rev: 0.5 });
  }
  unlock() { if (!this._ok()) return; const t = this.ctx.currentTime; this._osc('triangle', 660, t, 0.15, 0.08); this._osc('triangle', 440, t + 0.08, 0.2, 0.08); }
  water() {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    for (let i = 0; i < 5; i++) this._osc('sine', 500 + Math.random() * 700, t + i * 0.06, 0.08, 0.08, null, { glideTo: 1400 + Math.random() * 600 });
    this._noise(t, 0.4, 0.12, { type: 'lowpass', freq: 1800, sweepTo: 400 });
  }
  footsteps(n = 4) {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    for (let i = 0; i < n; i++) {
      const tt = t + i * 0.32 + Math.random() * 0.03;
      this._noise(tt, 0.12, 0.25, { type: 'lowpass', freq: 380 });
      this._osc('sine', 70, tt, 0.1, 0.18, null, { glideTo: 45 });
    }
    // 驼铃
    [1, 3].forEach(i => { const tt = t + i * 0.32; this._osc('sine', 1975, tt, 0.6, 0.04, null, { rev: 0.6 }); this._osc('sine', 2960, tt, 0.4, 0.02, null, { rev: 0.6 }); });
  }
  dig() {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.38;
      this._noise(tt, 0.08, 0.35, { freq: 2600, q: 6 });
      this._osc('square', 2100 + Math.random() * 300, tt, 0.12, 0.05, null, { rev: 0.4 });
      this._osc('sine', 120, tt, 0.15, 0.25, null, { glideTo: 60 });
    }
  }
  gold() {
    if (!this._ok()) return; const t = this.ctx.currentTime + 1.1;
    [0, 2, 4, 7].forEach((d, i) => this._osc('triangle', noteFreq(d + 14), t + i * 0.08, 0.5, 0.08, null, { rev: 0.6 }));
    for (let i = 0; i < 6; i++) this._osc('sine', 3000 + Math.random() * 2000, t + 0.3 + i * 0.05, 0.15, 0.03, null, { rev: 0.7 });
  }
  gong() {
    if (!this._ok()) return; const t = this.ctx.currentTime;
    [98, 147.5, 196.3, 263, 331].forEach((f, i) => this._osc('sine', f, t, 2.6 - i * 0.3, 0.12 / (i + 1), null, { attack: 0.01, rev: 0.8 }));
    this._noise(t, 0.3, 0.08, { freq: 300, q: 1 });
  }
  weather(kind) {
    if (!this._ok()) return; const t = this.ctx.currentTime + 0.3;
    if (kind === 'sunny') {
      [7, 9, 11, 14].forEach((d, i) => this._osc('sine', noteFreq(d, D3 * 2), t + i * 0.12, 1.2, 0.06, null, { rev: 0.8 }));
    } else if (kind === 'hot') {
      this._osc('sawtooth', 220, t, 1.6, 0.05, null, { attack: 0.6, glideTo: 233 });
      this._osc('sine', 1760, t, 1.8, 0.03, null, { attack: 0.8, rev: 0.9 });
      this._noise(t, 1.5, 0.05, { type: 'highpass', freq: 5000, attack: 0.6 });
    } else {
      this._noise(t, 2.6, 0.5, { type: 'bandpass', freq: 300, sweepTo: 1600, q: 0.7, attack: 0.5 });
      this._osc('sine', 55, t, 2.2, 0.3, null, { attack: 0.3, glideTo: 40 });
      if (kind === 'hotstorm') this._osc('sawtooth', 110, t, 2, 0.06, null, { attack: 0.5, glideTo: 104 });
    }
  }
  mystery() {
    if (!this._ok()) return; const t = this.ctx.currentTime + 0.6;
    [0, 1, 4, 8].forEach((d, i) => this._osc('triangle', noteFreq(d, D3 / 2), t + i * 0.15, 1.6, 0.07, null, { rev: 0.9 }));
  }
  death() {
    if (!this._ok()) return; const t = this.ctx.currentTime + 0.4;
    [7, 5, 4, 1, 0].forEach((d, i) => this._osc('sawtooth', noteFreq(d, D3 / 2), t + i * 0.32, 0.6, 0.07, null, { rev: 0.7 }));
    this._noise(t, 3, 0.2, { type: 'lowpass', freq: 800, sweepTo: 150, attack: 0.5 });
  }
  victory() {
    if (!this._ok()) return; const t = this.ctx.currentTime + 0.2;
    const seq = [0, 4, 7, 11, 14, 11, 14];
    seq.forEach((d, i) => {
      this._osc('square', noteFreq(d, D3 * 2), t + i * 0.14, 0.3, 0.05, null, { rev: 0.5 });
      this._osc('triangle', noteFreq(d, D3), t + i * 0.14, 0.3, 0.07, null, { rev: 0.5 });
    });
    [0, 4, 7].forEach(d => this._osc('sawtooth', noteFreq(d, D3), t + seq.length * 0.14, 1.6, 0.05, null, { rev: 0.8 }));
    this._doum(t, 0.6); this._doum(t + 0.42, 0.6); this._doum(t + 0.84, 0.8);
  }
  tick(urgent) { if (!this._ok()) return; this._osc('square', urgent ? 1500 : 1000, this.ctx.currentTime, 0.03, 0.05); }
  pop() { if (!this._ok()) return; this._osc('sine', 880, this.ctx.currentTime, 0.08, 0.06, null, { glideTo: 1320 }); }
  join() { if (!this._ok()) return; const t = this.ctx.currentTime; this._pluck(noteFreq(7), t, 0.4, this.sfxBus); this._pluck(noteFreq(11), t + 0.1, 0.4, this.sfxBus); }
}
