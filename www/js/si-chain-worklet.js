// SI Class Player – runs the StreamingIdiot effect modules (WebAssembly, built by SI-VST-Plugins) one after the
// other inside ONE audio-thread node, so a phone does one hand-off per 128 samples instead of one per effect.
// Based on the Recital Show Player's si-module-worklet.js (one module per node).
//
// processorOptions: { modules: [{ key, module, params: [[index, value], …], bypass }] }
// Messages from the page: { key, set: [[index, value], …] }, { key, bypass: true|false }, { key, reset: true }.
// An effect that is switched off finishes its own click-free fade (the plugin's bypass), then is skipped entirely, so
// it costs nothing. Switched on again, its memory is cleared and it fades back in.
// After the modules comes Spread (plain JS here, not a module): it widens what the room or the headphones hear, so the
// surround is audible away from the one seat Surround Wrap is made for, and on centred (mostly mono) songs too.
// Message { key: 'spread', amount: 0..1 }; 0 = off (it glides there and then costs nothing).
// If a module ever fails, or puts out invalid numbers three blocks running, it is dropped and the sound passes by it.
'use strict';
const WASI = { wasi_snapshot_preview1: { fd_close: () => 0, fd_seek: () => 0, fd_write: () => 0, proc_exit: () => 0 } };
const FADE_BLOCKS = 16; // 16 × 128 samples ≈ 43 ms at 48 kHz, longer than the plugins' 20 ms bypass crossfade

class SiChain extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = opts.processorOptions || {};
    this.fx = [];
    this.L = new Float32Array(128); this.R = new Float32Array(128);
    for (const m of o.modules || []) {
      const f = { key: m.key, e: null, bypass: !!m.bypass, idle: !!m.bypass, fade: 0, bad: 0 };
      try {
        const e = new WebAssembly.Instance(m.module, WASI).exports;
        if (e._initialize) e._initialize();
        e.si_init(sampleRate);
        for (const [i, v] of m.params || []) e.si_set(i, v);
        if (f.bypass) e.si_bypass(1);
        e.si_init(sampleRate); // start from the given values without gliding from the defaults
        f.e = e; this.views(f);
      } catch (err) { this.port.postMessage({ key: m.key, error: String(err && err.message || err) }); }
      this.fx.push(f);
    }
    // Spread: side boost + a mono-safe "pseudo-stereo" from the centre (Lauridsen): the centre, high-passed and
    // delayed 13 and 23 ms, is added to the left and taken from the right, so left + right still adds up to the song.
    const sr = sampleRate;
    this.sp = { target: +(o.spread || 0), g: 0, d1: Math.round(0.013 * sr), d2: Math.round(0.023 * sr), buf: new Float32Array(4096), w: 0,
      hpA: Math.exp(-2 * Math.PI * 250 / sr), hpX: 0, hpY: 0, lpA: Math.exp(-2 * Math.PI * 6000 / sr), lpY: 0 };
    this.port.onmessage = ev => {
      const d = ev.data || {};
      if (d.key === 'spread') { this.sp.target = Math.max(0, Math.min(1, +d.amount || 0)); return; }
      const f = this.fx.find(x => x.key === d.key);
      if (!f || !f.e) return;
      try {
        if (d.set) for (const [i, v] of d.set) f.e.si_set(i, v);
        if (d.reset) f.e.si_reset();
        if (d.bypass != null && !!d.bypass !== f.bypass) {
          f.bypass = !!d.bypass;
          if (f.bypass) { f.e.si_bypass(1); f.fade = FADE_BLOCKS; }
          else { if (f.idle) f.e.si_reset(); f.idle = false; f.e.si_bypass(0); }
        }
      } catch (err) { this.drop(f, err); }
    };
  }
  views(f) {
    const e = f.e, mem = e.memory.buffer;
    f.mem = mem;
    f.inL = new Float32Array(mem, e.si_in(0), 128); f.inR = new Float32Array(mem, e.si_in(1), 128);
    f.outL = new Float32Array(mem, e.si_out(0), 128); f.outR = new Float32Array(mem, e.si_out(1), 128);
  }
  drop(f, err) { f.e = null; this.port.postMessage({ key: f.key, error: String(err && err.message || err) }); }
  process(inputs, outputs) {
    const inp = inputs[0] || [], out = outputs[0], n = out[0].length, L = this.L, R = this.R;
    // No new objects in here (no subarray, no closures): garbage collection on the audio thread can make the music skip.
    if (inp[0]) { const a = inp[0], b = inp[1] || inp[0]; for (let i = 0; i < n; i++) { L[i] = a[i]; R[i] = b[i]; } } else { L.fill(0); R.fill(0); }
    for (let k = 0; k < this.fx.length; k++) {
      const f = this.fx[k];
      if (!f.e || f.idle) continue;
      try {
        if (f.mem !== f.e.memory.buffer) this.views(f);
        const iL = f.inL, iR = f.inR;
        for (let i = 0; i < n; i++) { iL[i] = L[i]; iR[i] = R[i]; }
        f.e.si_process(n);
        let sum = 0; const oL = f.outL, oR = f.outR;
        for (let i = 0; i < n; i++) sum += oL[i] * 0 + oR[i] * 0;
        if (sum !== 0) { // NaN or infinity: keep the sound before this effect for this block
          try { f.e.si_reset(); } catch (_) {}
          if (++f.bad >= 3) this.drop(f, new Error('the effect put out invalid audio'));
          continue;
        }
        f.bad = 0;
        for (let i = 0; i < n; i++) { L[i] = oL[i]; R[i] = oR[i]; }
        if (f.bypass && f.fade > 0 && --f.fade === 0) f.idle = true;
      } catch (err) { this.drop(f, err); }
    }
    this.spread(n);
    const o0 = out[0], o1 = out[1];
    for (let i = 0; i < n; i++) o0[i] = L[i];
    if (o1) for (let i = 0; i < n; i++) o1[i] = R[i];
    return true;
  }
  spread(n) {
    const p = this.sp, L = this.L, R = this.R;
    if (p.target === 0 && p.g < 1e-4) { p.g = 0; return; }
    const g0 = p.g, g1 = p.g + (p.target - p.g) * 0.05; p.g = g1; // ~60 ms glide
    const buf = p.buf, mask = buf.length - 1;
    for (let i = 0; i < n; i++) {
      const a = g0 + (g1 - g0) * (i / n);
      const l = L[i], r = R[i], m = (l + r) * 0.5, s = (l - r) * 0.5;
      // high-pass then gentle low-pass the centre before delaying it (no bass smear, no fizz)
      const hp = p.hpA * (p.hpY + m - p.hpX); p.hpX = m; p.hpY = hp;
      p.lpY = hp + p.lpA * (p.lpY - hp);
      buf[p.w] = p.lpY;
      const dl = 0.5 * (buf[(p.w - p.d1) & mask] + buf[(p.w - p.d2) & mask]);
      p.w = (p.w + 1) & mask;
      const S = s * (1 + 1.3 * a) + dl * 0.55 * a, M = m * (1 - 0.12 * a);
      L[i] = M + S; R[i] = M - S;
    }
  }
}
registerProcessor('si-chain', SiChain);
