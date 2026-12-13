// SI Class Player – sound engine.
//
// Smooth engine (the default): the song is decoded once into memory and played inside Web Audio, with no <audio>
// element in the path. The speed change that keeps the pitch is Signalsmith Stretch (MIT, vendor/SignalsmithStretch.js,
// WebAssembly on the audio thread), then the StreamingIdiot effect modules, the same WebAssembly files the Recital Show
// Player uses (built by SI-VST-Plugins from the plugins' own DSP code):
//   song -> Signalsmith Stretch -> [Audio Fixer -> Mid Verb -> Surround Wrap] -> fade/volume -> safety limiter -> speakers
// The three effects run in one audio-thread node (si-chain-worklet.js); an effect that is off is skipped.
// (0.2.1 and earlier played an <audio> element through createMediaElementSource; on Android phones that bridge made the
// music skip, so it's no longer used.)
//
// Simple engine (Sound > Playback): the phone's own player, a plain <audio> element with its own speed change and no
// Web Audio at all, so no effects. For phones the smooth engine is too much for, and to tell where a problem comes from.
//
// Both engines give the page the same small player object: paused, currentTime, duration, playbackRate, play(),
// pause(), loadBlob(), setLoop(), and the events play, pause, ended, loadedmetadata.
'use strict';
const Engine = (() => {
  const MODULES = {
    fixer: { id: 'si.audiofixer', file: 'modules/si-audio-fixer.wasm' },
    verb: { id: 'si.midverb', file: 'modules/si-mid-verb.wasm' },
    wrap: { id: 'si.roomeq', file: 'modules/si-room-eq.wasm' }
  };
  const WASI = { wasi_snapshot_preview1: { fd_close: () => 0, fd_seek: () => 0, fd_write: () => 0, proc_exit: () => 0 } };
  const cl = (v, a, b, d) => { v = +v; return isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
  let mode = 'smooth';
  try { if (localStorage.getItem('cp-engine') === 'simple') mode = 'simple'; } catch (_) {}

  let ctx = null, starting = null, out = null, compare = false, chain = null, stretch = null;
  const slots = {};

  /* ---------- the effect modules ---------- */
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
  function makeSlot(key, mod) {
    const sym = {}; mod.params.forEach((p, i) => { sym[p.symbol] = i; });
    const s = { key, mod, sym, vals: {}, bypass: true, error: '' };
    s.set = vals => {
      const list = [];
      for (const [k, v] of Object.entries(vals)) if (k in sym && s.vals[k] !== v) { s.vals[k] = v; list.push([sym[k], v]); }
      if (list.length && chain) chain.port.postMessage({ key, set: list });
    };
    s.setBypass = on => { on = !!on; if (on !== s.bypass) { s.bypass = on; if (chain) chain.port.postMessage({ key, bypass: on }); } };
    s.info = () => ({ name: mod.name, version: mod.version, error: s.error });
    return s;
  }

  // Start Web Audio (needs a tap first on phones). Safe to call many times. Resolves true when the effects run.
  function start() {
    if (mode === 'simple') return Promise.resolve(false);
    if (ctx) { if (ctx.state !== 'running') ctx.resume(); return starting; }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'playback' });
    ctx.resume();
    starting = (async () => {
      const lim = ctx.createDynamicsCompressor(); // safety limiter: Weight, Air and the reverb add level
      lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
      out = ctx.createGain();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.75;
      out.connect(lim); lim.connect(analyser); analyser.connect(ctx.destination);
      Engine.analyser = analyser;
      // the stretcher (needed to play at all)
      await ctx.audioWorklet.addModule('vendor/SignalsmithStretch.js');
      stretch = await SignalsmithStretch(ctx);
      if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) await stretch.configure({ preset: 'cheaper' });
      stretch.setUpdateInterval(0.05, t => player._time(t));
      // the effects (if they fail, the music plays without them)
      let chainOk = false;
      try {
        await ctx.audioWorklet.addModule('js/si-chain-worklet.js');
        const mods = await Promise.all(Object.keys(MODULES).map(k => loadModule(k).then(m => [k, m])));
        for (const [k, m] of mods) slots[k] = makeSlot(k, m);
        const want = pending ? { fixer: [fixerVals(pending.fixer), compare || !pending.fixer.on], verb: [verbVals(pending.verb), compare || !pending.verb.on], wrap: [wrapVals(pending.wrap), wrapOff(pending.wrap)] } : {};
        const modules = mods.map(([k, m]) => {
          const s = slots[k], [vals, byp] = want[k] || [{}, true];
          const params = Object.entries(vals).filter(([sym]) => sym in s.sym).map(([sym, v]) => { s.vals[sym] = v; return [s.sym[sym], v]; });
          s.bypass = byp;
          return { key: k, module: m.module, params, bypass: byp };
        });
        chain = new AudioWorkletNode(ctx, 'si-chain', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
          channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { modules, spread: pending ? spreadOf(pending.wrap) : 0 } });
        chain.port.onmessage = e => { const d = e.data || {}; if (d.error && slots[d.key]) { slots[d.key].error = d.error; console.warn(slots[d.key].mod.name, 'stopped:', d.error); } };
        stretch.connect(chain); chain.connect(out);
        chainOk = true;
      } catch (err) {
        console.warn('Effects could not start; playing without them.', err);
        Engine.effectsError = String(err && err.message || err);
        stretch.connect(out);
      }
      return chainOk;
    })();
    starting.catch(err => { Engine.startError = String(err && err.message || err); });
    return starting;
  }

  /* ---------- the player the page uses ---------- */
  const player = (() => {
    if (mode === 'simple') {
      const a = new Audio(); a.preload = 'auto';
      a.preservesPitch = a.mozPreservesPitch = a.webkitPreservesPitch = true;
      let url = '', loopAB = null;
      a.loadBlob = async blob => { if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(blob); a.src = url; a.load(); };
      a.setLoop = (lp) => { loopAB = lp; };
      a.addEventListener('timeupdate', () => { if (loopAB && a.currentTime >= loopAB.b) a.currentTime = loopAB.a; });
      a._time = () => {};
      return a;
    }
    // Smooth engine: song decoded in memory, played by the stretcher.
    const p = new EventTarget();
    let paused = true, dur = 0, rate = 1, pos = 0, posAt = 0, loaded = null, loopAB = null, token = 0;
    const emit = n => p.dispatchEvent(new Event(n));
    // Where the song is now: the stretcher reports its input time 20 times a second; between reports, count on.
    const now = () => paused ? pos : Math.min(dur, pos + (ctx ? Math.max(0, ctx.currentTime - posAt) * rate : 0));
    p._time = t => {
      if (paused) return;
      pos = t; posAt = ctx.currentTime;
      if (loopAB && t >= loopAB.a && t <= loopAB.b + 0.05) return; // the stretcher loops by itself
      if (dur && t >= dur - 0.02) { paused = true; pos = dur; stretch.schedule({ active: false }); emit('pause'); emit('ended'); }
    };
    Object.defineProperties(p, {
      paused: { get: () => paused },
      duration: { get: () => dur },
      currentTime: { get: now, set: t => {
        t = cl(t, 0, dur || 0, 0); pos = t; posAt = ctx ? ctx.currentTime : 0;
        if (stretch && loaded) stretch.schedule({ input: t, output: ctx.currentTime });
      } },
      playbackRate: { get: () => rate, set: r => {
        pos = now(); posAt = ctx ? ctx.currentTime : 0; rate = r;
        if (stretch && loaded) stretch.schedule(paused ? { rate: r } : { rate: r, input: pos, output: ctx.currentTime });
      } }
    });
    p.defaultPlaybackRate = 1;
    // Decode the song (once) and hand it to the stretcher. A newer load cancels an older one still decoding.
    p.loadBlob = async blob => {
      const my = ++token;
      if (!paused) p.pause();
      pos = 0; dur = 0; loaded = null; loopAB = null;
      const ok = await start().catch(() => false);
      if (!stretch) throw new Error(Engine.startError || 'the player could not start');
      const data = await blob.arrayBuffer();
      if (my !== token) return;
      const buf = await new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
      if (my !== token) return;
      await stretch.dropBuffers();
      const chans = []; for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
      if (chans.length === 1) chans.push(chans[0]);
      await stretch.addBuffers(chans.slice(0, 2));
      if (my !== token) return;
      loaded = blob; dur = buf.duration;
      stretch.schedule({ active: false, input: 0, rate, loopStart: 0, loopEnd: 0 });
      emit('loadedmetadata');
      return ok;
    };
    p.play = async () => {
      await start();
      if (!stretch) throw new Error(Engine.startError || 'the player could not start');
      if (!loaded) throw new Error('the song is still being prepared');
      if (ctx.state !== 'running') await ctx.resume();
      if (pos >= dur - 0.05) pos = 0;
      paused = false; posAt = ctx.currentTime;
      stretch.schedule({ active: true, input: pos, rate, output: ctx.currentTime });
      emit('play');
    };
    p.pause = () => {
      if (paused) return;
      pos = now(); paused = true;
      if (stretch) stretch.schedule({ active: false });
      emit('pause');
    };
    // Loop A to B, done by the stretcher itself (seamless). null turns it off.
    p.setLoop = lp => {
      loopAB = lp;
      if (stretch && loaded) stretch.schedule(lp ? { loopStart: lp.a, loopEnd: lp.b } : { loopStart: 0, loopEnd: 0 });
    };
    p._time = p._time.bind(p);
    return p;
  })();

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
    slots.wrap.set(wrapVals(s.wrap)); slots.wrap.setBypass(wrapOff(s.wrap));
    if (chain) chain.port.postMessage({ key: 'spread', amount: spreadOf(s.wrap) });
  }
  // Surround = the Room EQ plugin's Surround Wrap (virtual speakers for one seat; not for headphones) plus Spread
  // (a wider sound the whole room hears). w.spread is how much Spread this speaker setup gets, 0..1.
  function wrapOff(w) { return compare || !w.on || w.module === false; }
  function spreadOf(w) { return compare || !w.on ? 0 : cl(w.amount, 0, 1, 0.6) * cl(w.spread, 0, 1, 0.5); }
  // Hold "Original" to hear the song with every effect off (the speed stays).
  function setCompare(on) { compare = !!on; if (pending) apply(pending); }

  /* ---------- fade ---------- */
  let fadeTimer = null;
  function setVolume(v, secs = 0.05) {
    if (!out) return;
    const t = ctx.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t);
    out.gain.linearRampToValueAtTime(v, t + secs);
  }
  // Fade out over a few seconds, then pause and put the volume back.
  function fadeOut(secs = 4) {
    return new Promise(res => {
      if (player.paused) return res();
      clearTimeout(fadeTimer);
      if (!out) { // simple engine: step the element's volume
        const t0 = performance.now();
        const stepV = () => { const k = (performance.now() - t0) / (secs * 1000); if (k >= 1) { player.pause(); player.volume = 1; return res(); } player.volume = Math.max(0, 1 - k); fadeTimer = setTimeout(stepV, 50); };
        return stepV();
      }
      setVolume(0, secs);
      fadeTimer = setTimeout(() => { player.pause(); setVolume(1, 0.02); res(); }, secs * 1000 + 60);
    });
  }
  function cancelFade() { clearTimeout(fadeTimer); if (mode === 'simple') player.volume = 1; else setVolume(1, 0.05); }
  function setSpeed(r) { r = cl(r, 0.5, 2, 1); player.playbackRate = r; if (mode === 'simple') player.defaultPlaybackRate = r; }
  function effects() { return Object.values(slots).map(s => s.info()); }
  function setMode(m) { try { localStorage.setItem('cp-engine', m); } catch (_) {} }
  return { audio: player, start, apply, setCompare, setSpeed, fadeOut, cancelFade, effects, setMode, get mode() { return mode; },
    get ready() { return !!slots.fixer; }, get ctx() { return ctx; }, analyser: null, effectsError: '', startError: '' };
})();
