// SI Class Player – sound engine.
// The song plays in an <audio> element, which changes speed without changing pitch (preservesPitch, the
// browser's own time-stretch). Its sound then runs through the StreamingIdiot effect modules, the same
// WebAssembly files the Recital Show Player uses (built by SI-VST-Plugins from the plugins' own DSP code):
//   song -> Audio Fixer -> Mid Verb -> Surround Wrap (Room EQ module) -> safety limiter -> speakers
// All three run on the audio thread in one node (si-chain-worklet.js); an effect that is off is skipped, so it costs
// nothing. If a module fails, the sound passes by it.
'use strict';
const Engine = (() => {
  const MODULES = {
    fixer: { id: 'si.audiofixer', file: 'modules/si-audio-fixer.wasm' },
    verb: { id: 'si.midverb', file: 'modules/si-mid-verb.wasm' },
    wrap: { id: 'si.roomeq', file: 'modules/si-room-eq.wasm' }
  };
  const WASI = { wasi_snapshot_preview1: { fd_close: () => 0, fd_seek: () => 0, fd_write: () => 0, proc_exit: () => 0 } };
  const audio = new Audio();
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  setPreservePitch(true);

  let ctx = null, starting = null, out = null, compare = false;
  const slots = {};
  const cl = (v, a, b, d) => { v = +v; return isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };

  function setPreservePitch(on) {
    audio.preservesPitch = on; audio.mozPreservesPitch = on; audio.webkitPreservesPitch = on;
  }

  // Read a module's name, version and parameters on the page (the worklet gets the compiled module).
  async function loadModule(key) {
    const m = MODULES[key];
    const bytes = await (await fetch(m.file)).arrayBuffer();
    const module = await WebAssembly.compile(bytes);
    const inst = await WebAssembly.instantiate(module, WASI), e = inst.exports;
    if (e._initialize) e._initialize();
    const str = p => { const b = new Uint8Array(e.memory.buffer); let s = ''; while (b[p]) s += String.fromCharCode(b[p++]); return s; };
    if (e.si_abi() !== 1) throw new Error(`${m.file}: unknown module interface ${e.si_abi()}`);
    const id = str(e.si_id());
    if (id !== m.id) throw new Error(`${m.file} is ${id}, expected ${m.id}`);
    const params = [];
    for (let i = 0, n = e.si_param_count(); i < n; i++) params.push({ symbol: str(e.si_param_symbol(i)), flags: e.si_param_flags(i) });
    return { module, id, name: str(e.si_name()), version: str(e.si_version()), params };
  }

  // One effect inside the shared chain node: named parameters and click-free bypass, sent to the audio thread.
  let chain = null;
  function makeSlot(key, mod) {
    const sym = {}; mod.params.forEach((p, i) => { sym[p.symbol] = i; });
    const s = { key, mod, vals: {}, bypass: true, error: '' };
    s.set = vals => {
      const list = [];
      for (const [k, v] of Object.entries(vals)) if (k in sym && s.vals[k] !== v) { s.vals[k] = v; list.push([sym[k], v]); }
      if (list.length && chain) chain.port.postMessage({ key, set: list });
    };
    s.setBypass = on => { on = !!on; if (on !== s.bypass) { s.bypass = on; if (chain) chain.port.postMessage({ key, bypass: on }); } };
    s.reset = () => chain && chain.port.postMessage({ key, reset: true });
    s.info = () => ({ name: mod.name, version: mod.version, error: s.error });
    return s;
  }

  // Start the sound (needs a tap first on phones). Safe to call many times.
  function start() {
    if (ctx) { if (ctx.state !== 'running') ctx.resume(); return starting; }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'playback' });
    ctx.resume();
    starting = (async () => {
      const src = ctx.createMediaElementSource(audio);
      // Safety limiter: Weight, Air and the reverb add level, so nothing clips on the way out.
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
      out = ctx.createGain();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.75;
      lim.connect(out); out.connect(analyser); analyser.connect(ctx.destination);
      Engine.analyser = analyser;
      let chainOk = false;
      try {
        await ctx.audioWorklet.addModule('js/si-chain-worklet.js');
        const mods = await Promise.all(Object.keys(MODULES).map(k => loadModule(k).then(m => [k, m])));
        for (const [k, m] of mods) slots[k] = makeSlot(k, m);
        // Start each effect with its settings already in place, so nothing glides or clicks at the start.
        const want = pending ? { fixer: [fixerVals(pending.fixer), !pending.fixer.on], verb: [verbVals(pending.verb), !pending.verb.on], wrap: [wrapVals(pending.wrap), !pending.wrap.on] } : {};
        const modules = mods.map(([k, m]) => {
          const s = slots[k], [vals, byp] = want[k] || [{}, true], idx = {};
          m.params.forEach((p, i) => { idx[p.symbol] = i; });
          const params = Object.entries(vals).filter(([sym]) => sym in idx).map(([sym, v]) => { s.vals[sym] = v; return [idx[sym], v]; });
          s.bypass = byp;
          return { key: k, module: m.module, params, bypass: byp };
        });
        chain = new AudioWorkletNode(ctx, 'si-chain', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
          channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { modules } });
        chain.port.onmessage = e => { const d = e.data || {}; if (d.error && slots[d.key]) { slots[d.key].error = d.error; console.warn(slots[d.key].mod.name, 'stopped:', d.error); } };
        src.connect(chain); chain.connect(lim);
        chainOk = true;
      } catch (err) {
        console.warn('Effects could not start; playing without them.', err);
        Engine.effectsError = String(err && err.message || err);
        src.connect(lim);
      }
      if (chainOk && pending) apply(pending);
      return chainOk;
    })();
    return starting;
  }

  /* ---------- settings to module parameters ---------- */
  // The Audio Fixer's simple view, mapped as the Recital Show Player does (engine.js applyFx): Glue, Tone and Width
  // scale the four bands; the plugin's own limiter stays off because the player's limiter comes last.
  const FX_BANDS = [{ thr: -24, ratio: 2.5, att: 30, rel: 300, w: 1 }, { thr: -22, ratio: 2.5, att: 15, rel: 200, w: 1 },
    { thr: -22, ratio: 2.5, att: 8, rel: 150, w: 1.15 }, { thr: -24, ratio: 2.5, att: 4, rel: 120, w: 1.3 }];
  function fixerVals(f) {
    const v = { input: 0, output: 0, limiter: 0, ceiling: 0,
      glue: cl(f.glue, 0, 1, 0.5) * 100, tone: cl(f.tone, -1, 1, 0) * 100, width: cl(f.width, 0, 2, 1) * 100,
      sub_amt: cl(f.weight, 0, 1, 0) * 100, sub_freq: 120, depth: cl(f.depth, 0, 1, 0) * 100,
      air_amt: cl(f.air, 0, 1, 0) * 100, air_freq: 5000, xover1: 120, xover2: 1000, xover3: 6000,
      clean: cl(f.clean, 0, 1, 0) * 100, smooth: cl(f.smooth, 0, 1, 0) * 100, level: cl(f.level, 0, 1, 0) * 100,
      lowcut: 80, hum: 0, gate_thr: -50, gate_rel: 150, deess: 6500, lvl_tgt: 1, lvl_spd: 3 };
    FX_BANDS.forEach((b, i) => {
      const n = i + 1;
      Object.assign(v, { [`b${n}_thr`]: b.thr, [`b${n}_ratio`]: b.ratio, [`b${n}_att`]: b.att, [`b${n}_rel`]: b.rel, [`b${n}_gain`]: 0, [`b${n}_width`]: (i === 0 ? 1 : b.w) * 100 });
    });
    return v;
  }
  function verbVals(r) {
    return { mix: cl(r.mix, 0, 1, 0.15) * 100, length: cl(r.length, 0.3, 10, 1.6), predelay: 20, lowcut: 300, highcut: 5000, width: 100 };
  }
  function wrapVals(w) {
    return { wrap: cl(w.amount, 0, 1, 0.6) * 100, wraprear: cl(w.rear, 0, 1, 0.5) * 100, wrapheight: cl(w.height, 0, 1, 0.3) * 100,
      spkangle: Math.round(cl(w.angle, 5, 45, 30)), seat: Math.round(cl(w.seat, 0, 2, 1)) };
  }
  let pending = null;
  function apply(s) {
    pending = s;
    if (!slots.fixer) return;
    slots.fixer.set(fixerVals(s.fixer)); slots.fixer.setBypass(compare || !s.fixer.on);
    slots.verb.set(verbVals(s.verb)); slots.verb.setBypass(compare || !s.verb.on);
    slots.wrap.set(wrapVals(s.wrap)); slots.wrap.setBypass(compare || !s.wrap.on);
  }
  // Hold "Original" to hear the song with every effect off (the speed stays).
  function setCompare(on) { compare = !!on; if (pending) apply(pending); }

  /* ---------- playback ---------- */
  let fadeTimer = null;
  function setVolume(v, secs = 0.05) {
    if (!out) { audio.volume = v; return; }
    const t = ctx.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t);
    out.gain.linearRampToValueAtTime(v, t + secs);
  }
  // Fade out over a few seconds, then pause and put the volume back.
  function fadeOut(secs = 4) {
    return new Promise(res => {
      if (audio.paused) return res();
      clearTimeout(fadeTimer);
      if (!out) { audio.pause(); return res(); }
      setVolume(0, secs);
      fadeTimer = setTimeout(() => { audio.pause(); setVolume(1, 0.02); res(); }, secs * 1000 + 60);
    });
  }
  function cancelFade() { clearTimeout(fadeTimer); setVolume(1, 0.05); }
  function setSpeed(r) { audio.playbackRate = cl(r, 0.5, 2, 1); audio.defaultPlaybackRate = audio.playbackRate; setPreservePitch(true); }
  function effects() { return Object.values(slots).map(s => s.info()); }
  return { audio, start, apply, setCompare, setSpeed, fadeOut, cancelFade, effects, get ready() { return !!slots.fixer; }, get ctx() { return ctx; }, analyser: null, effectsError: '' };
})();
