// SI Class Player – runs the StreamingIdiot effect modules (WebAssembly, built by SI-VST-Plugins) one after the
// other inside ONE audio-thread node, so a phone does one hand-off per 128 samples instead of one per effect.
// Based on the Recital Show Player's si-module-worklet.js (one module per node).
//
// processorOptions: { modules: [{ key, module, params: [[index, value], …], bypass }] }
// Messages from the page: { key, set: [[index, value], …] }, { key, bypass: true|false }, { key, reset: true }.
// An effect that is switched off finishes its own click-free fade (the plugin's bypass), then is skipped entirely, so
// it costs nothing. Switched on again, its memory is cleared and it fades back in.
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
    this.port.onmessage = ev => {
      const d = ev.data || {}, f = this.fx.find(x => x.key === d.key);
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
    if (inp[0]) { L.set(inp[0].subarray(0, n)); R.set((inp[1] || inp[0]).subarray(0, n)); } else { L.fill(0); R.fill(0); }
    for (const f of this.fx) {
      if (!f.e || f.idle) continue;
      try {
        if (f.mem !== f.e.memory.buffer) this.views(f);
        f.inL.set(L.subarray(0, n)); f.inR.set(R.subarray(0, n));
        f.e.si_process(n);
        let sum = 0; const oL = f.outL, oR = f.outR;
        for (let i = 0; i < n; i++) sum += oL[i] * 0 + oR[i] * 0;
        if (sum !== 0) { // NaN or infinity: keep the sound before this effect for this block
          try { f.e.si_reset(); } catch (_) {}
          if (++f.bad >= 3) this.drop(f, new Error('the effect put out invalid audio'));
          continue;
        }
        f.bad = 0;
        L.set(oL.subarray(0, n)); R.set(oR.subarray(0, n));
        if (f.bypass && f.fade > 0 && --f.fade === 0) f.idle = true;
      } catch (err) { this.drop(f, err); }
    }
    out[0].set(L.subarray(0, n)); if (out[1]) out[1].set(R.subarray(0, n));
    return true;
  }
}
registerProcessor('si-chain', SiChain);
