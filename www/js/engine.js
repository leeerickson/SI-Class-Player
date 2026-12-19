// SI Class Player – sound engine.
//
// Smooth engine (the default): the song is decoded once into memory and played inside Web Audio, with no <audio>
// element in the path. The speed change that keeps the pitch is Signalsmith Stretch (MIT, vendor/SignalsmithStretch.js,
// WebAssembly on the audio thread), then the StreamingIdiot effect modules, the same WebAssembly files the Recital Show
// Player uses (built by SI-VST-Plugins from the plugins' own DSP code):
//   song -> Signalsmith Stretch -> [Audio Fixer -> Mid Verb -> Surround Wrap + Spread] -> fade/volume -> safety limiter -> speakers
// At 100% speed the song does not go through the stretcher at all: it plays straight from memory (an AudioBufferSource),
// sample for sample. And with every effect off, the effects node passes the samples through untouched and the limiter
// is taken out of the path, so the song reaches the phone exactly as decoded (0.4.0, "high quality").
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

  let master = 1, masterGain = 1, ctx = null, starting = null, out = null, compare = false, chain = null, stretch = null, bus = null, lim = null, post = null, limOn = null;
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
    // How much sound is computed ahead. Chrome's 'playback' setting is only about 20 ms on Android (1024 samples), so
    // any hiccup longer than that on the phone (another app, the screen, the phone saving power) is a skip you hear.
    // 'Large' asks for about 170 ms, the most Chrome allows (8192 samples): the music rides over hiccups 8 times longer.
    // The cost is that a tap reaches the sound about a sixth of a second later. Default on Android (0.13.0).
    let b = ''; try { b = localStorage.getItem('cp-buffer') || ''; } catch (_) {}
    Engine.buffer = b === 'large' || b === 'normal' ? b : /Android/i.test(navigator.userAgent) ? 'large' : 'normal';
    try { ctx = new AC({ latencyHint: Engine.buffer === 'large' ? 0.17 : 'playback' }); } catch (_) { ctx = new AC({ latencyHint: 'playback' }); }
    watchSkips();
    ctx.resume();
    starting = (async () => {
      // safety limiter, only in the path while an effect is on (Weight, Air and the reverb add level); it catches peaks
      // only, so it doesn't pump. With the effects off it's taken out and the song plays untouched.
      lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -1; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.25;
      out = ctx.createGain(); bus = ctx.createGain();
      post = ctx.createGain(); post.gain.value = masterGain; // the volume slider: after the limiter, or straight from out
      const analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.75;
      lim.connect(post); post.connect(analyser); analyser.connect(ctx.destination);
      routeLimiter();
      Engine.analyser = analyser;
      // the stretcher (needed to play at all)
      await ctx.audioWorklet.addModule('vendor/SignalsmithStretch.js');
      stretch = await SignalsmithStretch(ctx);
      // The stretcher's full-quality setting on phones with 8 or more cores (Galaxy S2x, recent iPhones report 6+: iPhones
      // get full quality too); the lighter one on smaller phones, where full quality could make the music skip.
      // Phones get the lighter setting unless 'High' is picked in Sound > Playback: 0.4.0 to 0.7.0 used the full
      // setting on fast phones and the music skipped on a Galaxy S25 Ultra.
      const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
      let q = ''; try { q = localStorage.getItem('cp-quality') || ''; } catch (_) {}
      Engine.stretchQuality = q === 'high' || q === 'standard' ? q : phone ? 'standard' : 'high';
      if (Engine.stretchQuality !== 'high') await stretch.configure({ preset: 'cheaper' });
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
        stretch.connect(bus); bus.connect(chain); chain.connect(out);
        chainOk = true;
      } catch (err) {
        console.warn('Effects could not start; playing without them.', err);
        Engine.effectsError = String(err && err.message || err);
        stretch.connect(bus); bus.connect(out);
      }
      routeLimiter();
      return chainOk;
    })();
    starting.catch(err => { Engine.startError = String(err && err.message || err); });
    return starting;
  }

  /* ---------- skip counter (Sound > Playback shows it) ---------- */
  // Chrome's own count of gaps in the sound (AudioContext.playbackStats) where the phone has it; otherwise a count
  // from the clocks: if the audio clock falls behind the real clock while a song plays, the sound had a gap.
  let skipsOwn = 0, skipTimeOwn = 0, lastTs = null;
  function watchSkips() {
    setInterval(() => {
      if (!ctx || ctx.state !== 'running' || player.paused || !ctx.getOutputTimestamp) { lastTs = null; return; }
      const ts = ctx.getOutputTimestamp();
      if (!ts || !ts.performanceTime) { lastTs = null; return; }
      if (lastTs) {
        const lag = (ts.performanceTime - lastTs.performanceTime) / 1000 - (ts.contextTime - lastTs.contextTime);
        if (lag > 0.025) { skipsOwn++; skipTimeOwn += lag; }
      }
      lastTs = ts;
    }, 1000);
  }
  function stats() {
    if (!ctx) return null;
    const ps = ctx.playbackStats;
    const own = !ps || typeof ps.underrunEvents !== 'number';
    return { buffer: ctx.baseLatency || 0, output: ctx.outputLatency || 0, skips: own ? skipsOwn : ps.underrunEvents,
      skipTime: own ? skipTimeOwn : ps.underrunDuration || 0, counted: own ? 'clock' : 'browser' };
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
    let abuf = null, src = null, srcGain = null, onPath = null; // onPath: 'direct' or 'stretch' while playing
    const emit = n => p.dispatchEvent(new Event(n));
    const direct = () => Math.abs(rate - 1) < 1e-6; // 100%: straight from memory, no stretcher
    // Where the song is now. Stretcher: it reports its input time 20 times a second; between reports, count on.
    // Direct: count from the start, wrapping round the loop as the AudioBufferSource does.
    const now = () => {
      if (paused) return pos;
      let t = pos + (ctx ? Math.max(0, ctx.currentTime - posAt) * rate : 0);
      if (onPath === 'direct' && loopAB && pos <= loopAB.b && t > loopAB.b) t = loopAB.a + (t - loopAB.b) % (loopAB.b - loopAB.a);
      return Math.min(dur, t);
    };
    p._time = t => {
      if (paused || onPath !== 'stretch') return;
      pos = t; posAt = ctx.currentTime;
      if (loopAB && t >= loopAB.a && t <= loopAB.b + 0.05) return; // the stretcher loops by itself
      if (dur && t >= dur - 0.02) ended();
    };
    function ended() { stopPath(); paused = true; pos = dur; emit('pause'); emit('ended'); }
    const RAMP = 0.012; // short fades when switching paths or seeking, so there's no click
    function startPath() {
      // start on a whole sample, from a whole sample, so the source copies samples instead of interpolating between them
      const sr = ctx.sampleRate, t = Math.ceil((ctx.currentTime + 0.005) * sr) / sr;
      pos = Math.round(pos * sr) / sr; posAt = t;
      if (direct()) {
        onPath = 'direct';
        const sN = ctx.createBufferSource(), g = ctx.createGain();
        sN.buffer = abuf; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + RAMP);
        if (loopAB) { sN.loop = true; sN.loopStart = loopAB.a; sN.loopEnd = loopAB.b; }
        sN.connect(g); g.connect(bus);
        sN.onended = () => { if (src === sN && !paused) ended(); };
        sN.start(t, Math.min(pos, Math.max(0, dur - 0.001)));
        src = sN; srcGain = g;
      } else {
        onPath = 'stretch';
        stretch.schedule({ active: true, input: pos, rate, output: t });
      }
    }
    function stopPath() {
      if (src) {
        const sN = src, g = srcGain, t = ctx.currentTime;
        src = null; srcGain = null; sN.onended = null;
        g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + RAMP);
        try { sN.stop(t + RAMP + 0.005); } catch (_) {}
        setTimeout(() => { try { g.disconnect(); } catch (_) {} }, 200);
      }
      if (onPath === 'stretch' && stretch) stretch.schedule({ active: false });
      onPath = null;
    }
    Object.defineProperties(p, {
      paused: { get: () => paused },
      duration: { get: () => dur },
      currentTime: { get: now, set: t => {
        t = cl(t, 0, dur || 0, 0);
        if (!paused && loaded) { stopPath(); pos = t; startPath(); return; }
        pos = t; posAt = ctx ? ctx.currentTime : 0;
      } },
      playbackRate: { get: () => rate, set: r => {
        if (r === rate) return;
        const wasDirect = direct();
        pos = now(); posAt = ctx ? ctx.currentTime : 0; rate = r;
        if (stretch && loaded) stretch.schedule({ rate: r });
        if (!paused && loaded) {
          if (wasDirect !== direct()) { stopPath(); startPath(); }
          else if (onPath === 'stretch') stretch.schedule({ rate: r, input: pos, output: ctx.currentTime });
        }
      } }
    });
    p.defaultPlaybackRate = 1;
    // Decode the song (once) and hand it to the stretcher. A newer load cancels an older one still decoding.
    p.loadBlob = async blob => {
      const my = ++token;
      if (!paused) p.pause();
      pos = 0; dur = 0; loaded = null; loopAB = null; abuf = null;
      const ok = await start().catch(() => false);
      if (!stretch) throw new Error(Engine.startError || 'the player could not start');
      const data = await blob.arrayBuffer();
      if (my !== token) return;
      const buf = await new Promise((res, rej) => ctx.decodeAudioData(data, res, err => rej(new Error('this file type can\'t be played on this phone' + (err && err.message ? ` (${err.message})` : '')))));
      if (my !== token) return;
      await stretch.dropBuffers();
      const chans = []; for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
      if (chans.length === 1) chans.push(chans[0]);
      await stretch.addBuffers(chans.slice(0, 2));
      if (my !== token) return;
      loaded = blob; abuf = buf; dur = buf.duration;
      stretch.schedule({ active: false, input: 0, rate, loopStart: 0, loopEnd: 0 });
      emit('loadedmetadata');
      return ok;
    };
    p.play = async () => {
      await start();
      if (!stretch) throw new Error(Engine.startError || 'the player could not start');
      if (!loaded) throw new Error('the song is still being prepared');
      if (ctx.state !== 'running') await ctx.resume();
      if (!paused) return;
      if (pos >= dur - 0.05) pos = 0;
      paused = false;
      startPath();
      emit('play');
    };
    p.pause = () => {
      if (paused) return;
      pos = now(); paused = true;
      stopPath();
      emit('pause');
    };
    // Loop A to B: the stretcher loops by itself, and so does the direct path (both seamless). null turns it off.
    p.setLoop = lp => {
      if (!paused) { pos = now(); posAt = ctx.currentTime; }
      loopAB = lp;
      if (stretch && loaded) stretch.schedule(lp ? { loopStart: lp.a, loopEnd: lp.b } : { loopStart: 0, loopEnd: 0 });
      if (src) { src.loop = !!lp; if (lp) { src.loopStart = lp.a; src.loopEnd = lp.b; } }
    };
    // What the song is going through now, for the screen
    p.path = () => onPath || (direct() ? 'direct' : 'stretch');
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
    return { mix: cl(r.mix, 0, 1, 0.15) * 100, length: cl(r.length, 0.3, 10, 1.6), predelay: cl(r.predelay, 0, 200, 20), lowcut: cl(r.lo, 100, 1000, 300), highcut: cl(r.hi, 2000, 12000, 5000), width: cl(r.width, 0, 1.5, 1) * 100 };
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
    routeLimiter();
  }
  // The limiter is only in the path while an effect is on: the effects add level, the song on its own doesn't need it.
  function anyEffect() { const s = pending; return !!s && !compare && (s.fixer.on || s.verb.on || s.wrap.on); }
  function routeLimiter() {
    if (!out) return;
    const want = anyEffect() && !!chain;
    if (want === limOn) return;
    limOn = want;
    // the change happens at a block edge; the limiter is idle below -1 dBFS, so switching it is silent in practice
    try { out.disconnect(); } catch (_) {}
    out.connect(want ? lim : post);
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
        const stepV = () => { const k = (performance.now() - t0) / (secs * 1000); if (k >= 1) { player.pause(); player.volume = master * master; return res(); } player.volume = master * master * Math.max(0, 1 - k); fadeTimer = setTimeout(stepV, 50); };
        return stepV();
      }
      setVolume(0, secs);
      fadeTimer = setTimeout(() => { player.pause(); setVolume(1, 0.02); res(); }, secs * 1000 + 60);
    });
  }
  function cancelFade() { clearTimeout(fadeTimer); if (mode === 'simple') player.volume = master * master; else setVolume(1, 0.05); }
  // The volume slider (0..1, a gentle curve so the low end isn't crowded). Kept apart from the fade.
  function setMaster(v) {
    master = cl(v, 0, 1, 1);
    const g = master * master; // perceptual: 50% on the slider is about -12 dB
    if (mode === 'simple') { player.volume = g; return; }
    if (post) { const t = ctx.currentTime; post.gain.cancelScheduledValues(t); post.gain.setValueAtTime(post.gain.value, t); post.gain.linearRampToValueAtTime(g, t + 0.04); }
    masterGain = g;
  }
  function setSpeed(r) { r = cl(r, 0.5, 2, 1); player.playbackRate = r; if (mode === 'simple') player.defaultPlaybackRate = r; }
  function effects() { return Object.values(slots).map(s => s.info()); }
  function setMode(m) { try { localStorage.setItem('cp-engine', m); } catch (_) {} }
  function setQuality(q) { try { localStorage.setItem('cp-quality', q); } catch (_) {} }
  function setBuffer(b) { try { localStorage.setItem('cp-buffer', b); } catch (_) {} }
  return { audio: player, start, apply, get limiter() { return !!limOn; }, get untouched() { return mode === 'smooth' && player.path() === 'direct' && !anyEffect() && !!chain && master === 1; }, setMaster, get volume() { return master; }, setCompare, setSpeed, fadeOut, cancelFade, effects, setMode, setQuality, setBuffer, stats, get mode() { return mode; },
    get ready() { return !!slots.fixer; }, get ctx() { return ctx; }, analyser: null, effectsError: '', startError: '', stretchQuality: '', buffer: '' };
})();
