// SI Class Player – end-to-end test in Chrome with a phone-sized window: node test/app-test.js
// Adds songs, plays them through the three effects, checks speed keeps the pitch, the loop, the fade, saved settings
// and the song list after a reload. CHROME=/path/to/chrome to use another browser.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  ok  ', msg); } else { fail++; console.log('  FAIL', msg); } };

(async () => {
  const server = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  }).listen(0);
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await page.goto(base);
  const shots = process.env.SHOTS;
  const shot = async name => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, name) }); } };

  console.log('Songs');
  await page.click('.tabs button[data-v="vSongs"]');
  await shot('0-empty.png');
  const bar = await page.evaluate(() => { const n = document.querySelector('#stepSlot .si-steps'); return n && [...n.querySelectorAll('button')].map(b => b.textContent + (b.classList.contains('here') ? '*' : '')).join(); });
  ok(bar === 'Music,Dance,Practise*,Show', `the studio step bar shows step 3, Practise (${bar})`);
  await page.click('#stepSlot [data-step=dance]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => { const c = document.querySelector('.si-step-card'); return !!c && /Workbook/.test(c.textContent) && c.querySelector('.si-step-go').textContent === 'Add a .dance'; }), 'Dance says the teacher sends a .dance, with an Add button');
  await page.keyboard.press('Escape');
  await page.setInputFiles('#addFiles', [path.join(__dirname, 'media/tone-1k.mp3'), path.join(__dirname, 'media/Pink Noise Warm-up.mp3')]);
  await page.waitForFunction(() => document.querySelectorAll('#songList li').length === 2);
  ok(true, 'two songs added');
  await page.waitForFunction(() => ClassPlayer.songs.every(s => s.peaks), null, { timeout: 15000 });
  ok(true, 'waveforms worked out');
  ok(await page.$eval('#npTitle', e => e.textContent) === 'tone-1k', 'first song is loaded');

  console.log('Effects');
  await page.click('.tabs button[data-v="vPlay"]');
  await page.click('#play');
  await page.waitForFunction(() => Engine.ready, null, { timeout: 10000 });
  const fx = await page.evaluate(() => Engine.effects());
  ok(fx.length === 3 && fx.every(e => e.version === '1.12.0' && !e.error), `three effects running: ${fx.map(e => e.name + ' ' + e.version).join(', ')}`);
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => !Engine.audio.paused), 'playing');

  // Measure the output: the strongest frequency and the level, from the player's own analyser.
  const measure = () => page.evaluate(() => new Promise(res => {
    const an = Engine.analyser, d = new Float32Array(an.frequencyBinCount), t = new Float32Array(an.fftSize);
    setTimeout(() => {
      an.getFloatFrequencyData(d); an.getFloatTimeDomainData(t);
      let bi = 0; for (let i = 1; i < d.length; i++) if (d[i] > d[bi]) bi = i;
      let rms = 0, bad = false; for (const v of t) { rms += v * v; if (!isFinite(v)) bad = true; }
      res({ peakHz: bi * Engine.ctx.sampleRate / an.fftSize, rms: Math.sqrt(rms / t.length), bad });
    }, 400);
  }));
  const m1 = await measure();
  ok(Math.abs(m1.peakHz - 1000) < 30 && m1.rms > 0.01 && !m1.bad, `sound at 100%: ${m1.peakHz.toFixed(0)} Hz, rms ${m1.rms.toFixed(3)}`);

  console.log('Speed');
  await page.click('#speedChips .chip[data-p="75"]');
  const t0 = await page.evaluate(() => Engine.audio.currentTime); await page.waitForTimeout(2000);
  const t1 = await page.evaluate(() => Engine.audio.currentTime);
  const rate = (t1 - t0) / 2;
  ok(Math.abs(rate - 0.75) < 0.08, `75% plays at ${(rate * 100).toFixed(0)}% speed`);
  const m2 = await measure();
  ok(Math.abs(m2.peakHz - 1000) < 30, `pitch kept at 75%: ${m2.peakHz.toFixed(0)} Hz (not 750)`);
  await page.click('#faster'); await page.click('#faster');
  ok(await page.$eval('#speedVal', e => e.textContent) === '77%', 'plus button steps by 1%');
  await page.fill('#speed', '120'); await page.dispatchEvent('#speed', 'input');
  await page.waitForTimeout(800);
  const m3 = await measure();
  ok(Math.abs(m3.peakHz - 1000) < 30, `pitch kept at 120%: ${m3.peakHz.toFixed(0)} Hz`);
  // No gaps: record 3 s of the output at 85% and look for any 10 ms stretch where the steady tone drops away.
  await page.click('#speedChips .chip[data-p="85"]'); await page.waitForTimeout(800);
  const gaps = await page.evaluate(() => new Promise(res => {
    const c = Engine.ctx, sp = c.createScriptProcessor(4096, 2, 2), got = [];
    sp.onaudioprocess = e => got.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    Engine.analyser.connect(sp); sp.connect(c.destination);
    setTimeout(() => {
      sp.disconnect(); Engine.analyser.disconnect(sp);
      const all = new Float32Array(got.reduce((a, b) => a + b.length, 0)); let o = 0; for (const g of got) { all.set(g, o); o += g.length; }
      const w = Math.round(c.sampleRate / 100), rms = [];
      for (let i = 0; i + w <= all.length; i += w) { let s = 0; for (let k = i; k < i + w; k++) s += all[k] * all[k]; rms.push(Math.sqrt(s / w)); }
      const med = rms.slice().sort((a, b) => a - b)[rms.length >> 1];
      res({ windows: rms.length, low: rms.filter(r => r < med * 0.5).length, med });
    }, 3000);
  }));
  ok(gaps.windows > 200 && gaps.med > 0.01 && gaps.low === 0, `no gaps at 85% speed: ${gaps.low} of ${gaps.windows} 10 ms windows dropped out`);
  await page.click('#speedChips .chip[data-p="90"]');
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => ClassPlayer.songs[0].speed) === 0.9, 'speed saved with the song');

  console.log('Surround and compare');
  await page.click('.tabs button[data-v="vSound"]');
  await page.click('#fxWrap .switch');
  await page.click('#fxFixer .fx-open'); await page.click('#fxPlayback .fx-open');
  ok(await page.evaluate(() => ClassPlayer.S.wrap.on), 'Surround Wrap on');
  await page.selectOption('#fixerPreset', 'hiphop');
  ok(await page.evaluate(() => ClassPlayer.S.fixer.weight) === 0.45, 'Audio Fixer preset applied');
  { // the Music Editor's layout: tiles with a moving picture over each fader, Live tools under them
    const t = await page.evaluate(() => ({ keys: [...document.querySelectorAll('#fxFixer .fx-sl')].map(e => e.dataset.k).join(), weight: document.querySelector('#fxFixer .fx-sl[data-k=weight] output').textContent,
      mod: getComputedStyle(document.getElementById('fxFixer')).getPropertyValue('--mod').trim() }));
    ok(t.keys === 'weight,air,glue,tone,width,depth,clean,smooth,level' && t.weight === '45%' && t.mod, `the Audio Fixer has the Music Editor's tiles, the preset shows on them (${t.keys}, Weight ${t.weight})`);
    await page.focus('#fxFixer .fx-sl[data-k=air] input'); await page.keyboard.press('ArrowUp');
    ok(await page.evaluate(() => ClassPlayer.S.fixer.preset === '' && document.getElementById('fixerPreset').value === ''), 'moving a tile makes it your own settings');
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => { const c = document.querySelector('#fxFixer .fx-sl[data-k=glue] canvas'); return c.width > 0 && [...c.getContext('2d').getImageData(0, 0, c.width, c.height).data].some((v, i) => i % 4 === 3 && v > 0); }), 'the tiles\' pictures draw');
    await page.click('#fxVerb .fx-open');
    const v = await page.evaluate(() => [...document.querySelectorAll('#fxVerb .fx-sl')].map(e => e.dataset.k).join());
    ok(v === 'mix,length,predelay,width,lo,hi', `Mid Verb has Mix, Length, Pre-delay, Width, Low cut and High cut (${v})`);
    await page.focus('#fxVerb .fx-sl[data-k=hi] input'); await page.keyboard.press('Home');
    ok(await page.evaluate(() => ClassPlayer.S.verb.hi === 2000 && ClassPlayer.S.verb.on), 'High cut moves, and turns the Mid Verb on');
    await page.click('#fxVerb .fx-open');
    await page.selectOption('#fixerPreset', 'hiphop');
  }
  await shot('3-sound.png');
  await page.evaluate(() => document.querySelector('main').scrollTo(0, 9999));
  await shot('4-sound-surround.png');
  // switch to the noise song: wide sound, so Surround Wrap changes it
  await page.evaluate(() => ClassPlayer.load(ClassPlayer.songs[1], true));
  await page.waitForTimeout(800);
  const side = () => page.evaluate(() => new Promise(res => {
    const c = Engine.ctx, sp = c.createChannelSplitter(2), a = c.createAnalyser(), b = c.createAnalyser();
    a.fftSize = b.fftSize = 8192; Engine.analyser.connect(sp); sp.connect(a, 0); sp.connect(b, 1);
    setTimeout(() => { const x = new Float32Array(8192), y = new Float32Array(8192); a.getFloatTimeDomainData(x); b.getFloatTimeDomainData(y);
      let s = 0, m = 0; for (let i = 0; i < x.length; i++) { s += (x[i] - y[i]) ** 2; m += (x[i] + y[i]) ** 2; } Engine.analyser.disconnect(sp); res({ side: Math.sqrt(s / x.length), mid: Math.sqrt(m / x.length) }); }, 500);
  }));
  const withFx = await side();
  await page.dispatchEvent('#compare', 'pointerdown'); await page.waitForTimeout(500);
  const orig = await side();
  await page.dispatchEvent('#compare', 'pointerup');
  ok(withFx.mid > 0.01 && orig.mid > 0.01, `sound with and without effects (mid ${withFx.mid.toFixed(3)} / ${orig.mid.toFixed(3)})`);
  ok(Math.abs(withFx.side - orig.side) / Math.max(orig.side, 1e-6) > 0.05 || Math.abs(withFx.mid - orig.mid) / orig.mid > 0.05, `the effects change the sound (side ${withFx.side.toFixed(3)} vs original ${orig.side.toFixed(3)})`);

  // Surround on its own: louder side (wider) with every speaker setup, and the mono sum (the song) about the same
  const wrapOn = on => page.evaluate(o => { ClassPlayer.S.wrap.on = o; Engine.apply(ClassPlayer.engineSettings()); }, on);
  await page.evaluate(() => ClassPlayer.load(ClassPlayer.songs[0], true)); // the centred test tone song: hardest case
  await page.waitForTimeout(800);
  for (const setup of ['pair', 'one', 'phone', 'headphones']) {
    await page.evaluate(id => { ClassPlayer.S.wrap.setup = id; }, setup);
    await wrapOn(false); await page.waitForTimeout(400); const a = await side();
    await wrapOn(true); await page.waitForTimeout(400); const b = await side();
    const db = 20 * Math.log10((b.side / b.mid + 1e-9) / (a.side / a.mid + 1e-9));
    ok(db > 6, `Surround (${setup}) makes the sound clearly wider: side ${db.toFixed(1)} dB more than off`);
  }
  await wrapOn(true);
  await page.evaluate(() => ClassPlayer.load(ClassPlayer.songs[1], true)); await page.waitForTimeout(600);

  console.log('Loop and fade');
  await page.click('.tabs button[data-v="vPlay"]');
  await page.evaluate(() => { Engine.audio.currentTime = 1; });
  await page.click('#loopBtn');
  await page.evaluate(() => { Engine.audio.currentTime = 2.5; });
  await page.click('#loopBtn');
  ok(await page.$eval('#loopBtn', e => e.textContent) === 'Loop off', 'loop set');
  let maxT = 0; for (let i = 0; i < 20; i++) { await page.waitForTimeout(150); maxT = Math.max(maxT, await page.evaluate(() => Engine.audio.currentTime)); }
  ok(maxT < 2.8, `stays inside the loop (latest ${maxT.toFixed(2)} s)`);
  await shot('1-play.png');
  await page.click('#fade');
  await page.waitForTimeout(4600);
  ok(await page.evaluate(() => Engine.audio.paused), 'fade out ends paused');
  await page.click('#play'); await page.waitForTimeout(700);
  const m4 = await measure();
  ok(m4.rms > 0.01, `plays at full volume after a fade (rms ${m4.rms.toFixed(3)})`);
  await page.evaluate(() => Engine.audio.pause());

  console.log('After a reload');
  await page.reload();
  await page.waitForFunction(() => window.ClassPlayer && ClassPlayer.songs.length === 2);
  const s = await page.evaluate(() => ({ speed: ClassPlayer.songs[0].speed, loop: ClassPlayer.songs[1].loop, wrap: ClassPlayer.S.wrap.on, preset: document.getElementById('fixerPreset').value }));
  ok(s.speed === 0.9 && s.loop && s.wrap && s.preset === 'hiphop', 'songs, speed, loop and effect settings kept');
  ok(await page.$eval('#speedVal', e => e.textContent) === '90%', 'first song opens at its own speed');
  await page.click('.tabs button[data-v="vSongs"]');
  await shot('2-songs.png');
  await page.click('.tabs button[data-v="vPlay"]');
  await page.click('#play'); await page.waitForTimeout(1200);
  await page.click('#speedChips .chip[data-p="85"]'); await page.waitForTimeout(1500);
  await shot('1-play-tone.png');

  console.log('Remove a song');
  await page.click('.tabs button[data-v="vSongs"]');
  await page.click('#songList li:nth-child(2) .del');
  ok(await page.$eval('#songList li:nth-child(2) .del', e => e.textContent) === 'Remove?', 'first tap asks');
  await page.click('#songList li:nth-child(2) .del');
  await page.waitForFunction(() => document.querySelectorAll('#songList li').length === 1);
  ok(true, 'second tap removes it');

  console.log("Phone's own player (no effects)");
  await page.click('.tabs button[data-v="vSound"]');
  await Promise.all([page.waitForNavigation(), page.selectOption('#engineSel', 'simple')]);
  await page.waitForFunction(() => window.ClassPlayer && ClassPlayer.songs.length === 1 && Engine.mode === 'simple');
  ok(await page.$eval('#fxFixer', e => e.hidden), 'effect cards hidden in this mode');
  await page.click('.tabs button[data-v="vPlay"]');
  await page.click('#play'); await page.waitForTimeout(600);
  const st0 = await page.evaluate(() => Engine.audio.currentTime); await page.waitForTimeout(1500);
  const st1 = await page.evaluate(() => ({ t: Engine.audio.currentTime, r: Engine.audio.playbackRate, p: Engine.audio.paused }));
  ok(!st1.p && Math.abs((st1.t - st0) / 1.5 - st1.r) < 0.1, `plays at its saved speed ${Math.round(st1.r * 100)}%`);
  await page.evaluate(() => Engine.audio.pause());
  await page.click('.tabs button[data-v="vSound"]');
  await Promise.all([page.waitForNavigation(), page.selectOption('#engineSel', 'smooth')]);
  await page.waitForFunction(() => window.ClassPlayer && Engine.mode === 'smooth');
  ok(true, 'back to the smooth engine');

  console.log('Large sound buffer (the Android default from 0.13.0)');
  {
    await page.click('.tabs button[data-v="vSound"]');
    await Promise.all([page.waitForNavigation(), page.selectOption('#bufferSel', 'large')]);
    await page.waitForFunction(() => window.ClassPlayer && ClassPlayer.songs.length === 1);
    await page.click('.tabs button[data-v="vPlay"]');
    await page.click('#play'); await page.waitForTimeout(1500);
    const lb = await page.evaluate(() => ({ buffer: Engine.buffer, base: Engine.ctx.baseLatency, stats: Engine.stats() }));
    ok(lb.buffer === 'large' && lb.base >= 0.1, `asks for a large buffer (${Math.round(lb.base * 1000)} ms)`);
    const levels = async () => page.evaluate(async () => { const an = Engine.analyser, b = new Float32Array(an.fftSize); let pk = 0; for (let k = 0; k < 10; k++) { an.getFloatTimeDomainData(b); for (const v of b) pk = Math.max(pk, Math.abs(v)); await new Promise(r => setTimeout(r, 50)); } return pk; });
    for (const r of [0.85, 1]) {
      await page.evaluate(r => ClassPlayer.setSpeed(r), r); await page.waitForTimeout(800);
      const t0 = await page.evaluate(() => Engine.audio.currentTime); await page.waitForTimeout(2000);
      const t1 = await page.evaluate(() => Engine.audio.currentTime), pk = await levels();
      ok(Math.abs((t1 - t0) / 2 - r) < 0.08 && pk > 0.01, `plays at ${Math.round(r * 100)}% with sound out (${((t1 - t0) / 2).toFixed(2)} s per second, peak ${pk.toFixed(2)})`);
    }
    await page.evaluate(() => Engine.audio.pause());
    await page.click('.tabs button[data-v="vSound"]'); await page.waitForTimeout(1300);
    const hint = await page.$eval('#skipHint', e => e.textContent);
    ok(/Buffer \d+ ms/.test(hint) && /gaps in the sound/i.test(hint), `Playback shows the buffer and the gap count ("${hint}")`);
    await Promise.all([page.waitForNavigation(), page.selectOption('#bufferSel', 'normal')]);
    await page.waitForFunction(() => window.ClassPlayer && ClassPlayer.songs.length === 1);
    await page.click('.tabs button[data-v="vPlay"]');
  }

  console.log('High quality: untouched at 100% with effects off');
  {
    const rate = await page.evaluate(() => { const c = new AudioContext(); const r = c.sampleRate; c.close(); return r; });
    const n = rate * 12, wav = Buffer.alloc(44 + n * 4); let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n * 2; i++) wav.writeInt16LE(Math.round(rnd() * 0.6 * 32767), 44 + i * 2);
    const f = path.join(require('os').tmpdir(), 'hq-noise.wav'); fs.writeFileSync(f, wav);
    await page.click('.tabs button[data-v="vSongs"]');
    await page.setInputFiles('#addFiles', [f]);
    await page.waitForFunction(() => ClassPlayer.songs.length === 2);
    await page.evaluate(async () => { const S = ClassPlayer.S; S.fixer.on = S.verb.on = S.wrap.on = false; Engine.apply(ClassPlayer.engineSettings()); await ClassPlayer.load(ClassPlayer.songs[1], true); });
    await page.waitForTimeout(1200);
    const st = await page.evaluate(() => ({ tags: document.getElementById('npTags').textContent, lim: Engine.limiter, path: Engine.audio.path(), playing: !Engine.audio.paused }));
    ok(st.tags.includes(`WAV · 16-bit · ${rate / 1000}`), `file quality shown: ${st.tags}`);
    ok(st.playing && st.path === 'direct' && !st.lim && /untouched/i.test(st.tags), `100% plays straight from the file, no limiter (path ${st.path}, limiter ${st.lim})`);
    const err = await page.evaluate(async () => {
      const a = Engine.analyser, cap = new Float32Array(a.fftSize); a.getFloatTimeDomainData(cap);
      const blob = await Store.file(ClassPlayer.cur.id), buf = await Engine.ctx.decodeAudioData(await blob.arrayBuffer());
      const L = buf.getChannelData(0), R = buf.getChannelData(1), ref = new Float32Array(L.length); for (let i = 0; i < L.length; i++) ref[i] = (L[i] + R[i]) / 2;
      for (let i = 0; i + cap.length <= ref.length; i++) {
        let k = 0; while (k < 16 && Math.abs(ref[i + k] - cap[k]) < 1e-6) k++;
        if (k < 16) continue;
        let m = 0; for (let j = 0; j < cap.length; j++) m = Math.max(m, Math.abs(ref[i + j] - cap[j])); return m;
      }
      return -1;
    });
    ok(err >= 0 && err < 1e-6, `output is sample for sample the file (largest difference ${err})`);
    const rms = () => page.evaluate(() => { const a = Engine.analyser, b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return Math.sqrt(s / b.length); });
    const r1 = await rms(); await page.evaluate(() => ClassPlayer.setVol(0.5)); await page.waitForTimeout(300); const r2 = await rms();
    const dropDb = 20 * Math.log10(r1 / r2);
    ok(Math.abs(dropDb - 12) < 2 && await page.$eval('#volVal', e => e.textContent) === '50%', `volume slider at 50% turns the sound down ${dropDb.toFixed(1)} dB`);
    ok(await page.evaluate(() => localStorage.getItem('cp-volume') === '0.5' && !Engine.untouched), 'volume kept for next time');
    await page.evaluate(() => ClassPlayer.setVol(1));
    await page.evaluate(() => ClassPlayer.setSpeed(0.85, false)); await page.waitForTimeout(800);
    const t0 = await page.evaluate(() => Engine.audio.currentTime); await page.waitForTimeout(1000);
    const s85 = await page.evaluate(() => ({ t: Engine.audio.currentTime, path: Engine.audio.path() }));
    ok(s85.path === 'stretch' && Math.abs((s85.t - t0) - 0.85) < 0.15, `85% switches to the stretcher and keeps time (${(s85.t - t0).toFixed(2)} s per second)`);
    await page.evaluate(() => ClassPlayer.setSpeed(1, false)); await page.waitForTimeout(300);
    ok(await page.evaluate(() => Engine.audio.path() === 'direct' && !Engine.audio.paused), 'back to 100%: straight from the file again');
    await page.evaluate(() => { Engine.audio.currentTime = 4; Engine.audio.setLoop({ a: 4, b: 5 }); });
    let lo = 99, hi = 0; for (let i = 0; i < 16; i++) { await page.waitForTimeout(150); const t = await page.evaluate(() => Engine.audio.currentTime); lo = Math.min(lo, t); hi = Math.max(hi, t); }
    ok(lo >= 3.95 && hi <= 5.05 && await page.evaluate(() => !Engine.audio.paused), `loop at 100% stays inside 4–5 s (${lo.toFixed(2)}–${hi.toFixed(2)})`);
    await page.evaluate(() => Engine.audio.setLoop(null));
    await page.evaluate(() => { const S = ClassPlayer.S; S.fixer.on = true; Engine.apply(ClassPlayer.engineSettings()); });
    ok(await page.evaluate(() => Engine.limiter && !Engine.untouched), 'an effect on puts the safety limiter in');
    await page.evaluate(() => Engine.audio.pause());
  }

  console.log('A .dance file: counts, sections, loop, formations');
  {
    // a 24 s song in a .dance zip: 16 beats at 120 BPM from 0.5 s, then 90 BPM (a tempo change, as in a medley)
    const rate = 22050, n = rate * 24, wav = Buffer.alloc(44 + n * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 0.2 * 32767), 44 + i * 2);
    const beats = []; for (let i = 0; i < 16; i++) beats.push(0.5 + i * 0.5); for (let i = 0; i < 16; i++) beats.push(8.5 + i * 2 / 3);
    const project = { uid: 'test-dance-1', updated: 1, base: 0, title: 'Practice Dance', bpm: 120, offset: 0.5, phrase: 8,
      sections: [{ name: 'Intro', start: 1 }, { name: 'Verse', start: 2 }, { name: 'Chorus', start: 4 }], notes: { 3: 'Step ball change, arms up on 5' },
      dancers: [{ id: 'd1', name: 'Maya', color: '#E8508A' }, { id: 'd2', name: 'Ava', color: '#19A7BC' }],
      formations: [{ id: 'f1', name: 'Line', at: 0, travel: 0, pos: { d1: [-4, 8], d2: [4, 8] } }, { id: 'f2', name: 'Diagonal', at: 16, travel: 8, pos: { d1: [-8, 16], d2: [8, 4] } }],
      stage: { w: 36, d: 24, spike: 4, labels: 'pairs', floor: 'dark' }, audio: { name: 'practice.wav', duration: 24 } };
    const zlib = require('zlib');
    const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
    const zip = entries => { const loc = [], cen = []; let off = 0;
      for (const [name, raw] of entries) { const nm = Buffer.from(name), data = zlib.deflateRawSync(raw), c = crc(raw);
        const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(c, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
        const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(8, 10); e.writeUInt32LE(c, 16); e.writeUInt32LE(data.length, 20); e.writeUInt32LE(raw.length, 24); e.writeUInt16LE(nm.length, 28); e.writeUInt32LE(off, 42);
        loc.push(h, nm, data); cen.push(e, nm); off += 30 + nm.length + data.length; }
      const cd = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
      return Buffer.concat([...loc, cd, end]); };
    const pj = o => Buffer.from(JSON.stringify(o));
    const dir = require('os').tmpdir(), f1 = path.join(dir, 'Practice Dance.dance'), f2 = path.join(dir, 'Practice Dance (plan only).dance');
    fs.writeFileSync(f1, zip([['project.json', pj({ app: 'choreo-workbook', format: 1, project, si: { beats: [0.1, ...beats] }, studio: { kind: 'student', from: 'choreo-workbook', dancer: 'd1' } })], ['media/audio.wav', wav]]));
    await page.click('.tabs button[data-v="vSongs"]');
    const before = await page.evaluate(() => ClassPlayer.songs.length);
    await page.setInputFiles('#addFiles', [f1]);
    await page.waitForFunction(n => ClassPlayer.songs.length === n + 1, before);
    const li = await page.$$eval('#songList li', l => l.map(x => x.textContent));
    ok(li.some(t => /Practice Dance/.test(t) && /practice/.test(t)), 'the .dance file is added as a practice song');
    await page.evaluate(async () => { await ClassPlayer.load(ClassPlayer.songs.find(s => s.dance), true); Engine.audio.pause(); });
    await page.waitForFunction(() => Engine.audio.duration > 20);
    const ui = await page.evaluate(() => ({ panel: !document.getElementById('dancePanel').hidden, chips: [...document.querySelectorAll('#secChips .sec b')].map(b => b.textContent), stage: !document.getElementById('stageCard').hidden, me: document.getElementById('meSel').value }));
    ok(ui.panel && ui.chips.join(',') === 'Intro,Verse,Chorus', `counts panel with the sections: ${ui.chips.join(', ')}`);
    ok(ui.stage && ui.me === 'd1', 'formations shown, with the dancer the copy was made for picked out');
    const at = async t => { await page.evaluate(t => { Engine.audio.currentTime = t; }, t); await page.waitForTimeout(200);
      return page.evaluate(() => ({ count: document.getElementById('dnCount').textContent, eight: document.getElementById('dnEight').textContent, sec: document.getElementById('dnSec').textContent, note: document.getElementById('dnNote').textContent, t: Engine.audio.currentTime, stage: document.getElementById('scName').textContent, me: document.querySelector('#stageSvg circle[stroke="#FFFFFF"]') ? [...document.querySelectorAll('#stageSvg circle[stroke="#FFFFFF"]')].map(c => +c.getAttribute('cx')) : [] })); };
    let w = await at(2.6);
    ok(w.count === '5' && /^8-count 1/.test(w.eight) && w.sec === 'Intro', `2.6 s is count 5 of the first 8-count (${w.count}, ${w.eight})`);
    w = await at(11.2);
    ok(w.count === '5' && /^8-count 3/.test(w.eight) && w.sec === 'Verse', `after the tempo change the counts still fit: 11.2 s is count 5 of 8-count 3 (${w.count}, ${w.eight})`);
    ok(/arms up/.test(w.note), 'the teacher\'s note for that 8-count shows');
    ok(/Diagonal/.test(w.stage), `the stage shows the dancers moving into the next formation (${w.stage})`);
    await page.click('#eightNext'); await page.waitForTimeout(150);
    w = await page.evaluate(() => ({ t: Engine.audio.currentTime, sec: document.getElementById('dnSec').textContent }));
    ok(Math.abs(w.t - (8.5 + 8 * 2 / 3)) < 0.05 && w.sec === 'Chorus', `› goes to the next 8-count (${w.t.toFixed(2)} s, ${w.sec})`);
    await page.click('#secChips .sec[data-i="2"]'); await page.waitForTimeout(150);
    const lp = await page.evaluate(() => ClassPlayer.cur.loop);
    ok(lp && Math.abs(lp.a - (8.5 + 8 * 2 / 3)) < 0.05 && lp.b > 23.9, `tapping the section you're in loops it (${lp && lp.a.toFixed(2)}–${lp && lp.b.toFixed(2)} s)`);
    await page.click('#secChips .sec[data-i="2"]'); await page.waitForTimeout(150);
    ok(await page.evaluate(() => !ClassPlayer.cur.loop), 'tapping it again stops the loop');
    await page.click('#secChips .sec[data-i="1"]'); await page.waitForTimeout(150);
    ok(Math.abs(await page.evaluate(() => Engine.audio.currentTime) - 4.5) < 0.05, 'tapping another section goes to its start');
    await shot('6-dance.png');
    { // the Music Editor's playhead: stars while playing, a magnifying glass above the finger while the waveform is held
      await page.evaluate(() => Engine.audio.play()); await page.waitForTimeout(700);
      const lit = await page.evaluate(() => { const c = document.getElementById('waveFx'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });
      await shot('7-stars.png');
      await page.evaluate(() => Engine.audio.pause());
      ok(lit > 30, `stars fly off the playhead while the song plays (${lit} lit pixels)`);
      const b = await page.locator('#wave').boundingBox(), t0 = await page.evaluate(() => Engine.audio.currentTime);
      const fx = b.x + t0 / 24 * b.width;
      await page.mouse.move(fx, b.y + b.height / 3); await page.mouse.down(); await page.waitForTimeout(250);
      const l = await page.evaluate(() => { const e = document.querySelector('.si-loupe'); if (!e || e.style.display !== 'block') return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
      await shot('8-magnifier.png');
      await page.mouse.up(); await page.waitForTimeout(250);
      const gone = await page.evaluate(() => document.querySelector('.si-loupe').style.display === 'none');
      ok(l && (l.bottom <= b.y || l.top >= b.y + b.height) && gone, `holding the waveform shows the magnifying glass clear of the finger, letting go hides it (${l && Math.round(l.top)}-${l && Math.round(l.bottom)} vs waveform ${Math.round(b.y)}-${Math.round(b.y + b.height)})`);
    }
    // a newer copy, plan only (no music), of the same dance: updates it, doesn't add a second one
    project.updated = 2; project.notes = { 3: 'New: turn on 7' };
    fs.writeFileSync(f2, zip([['project.json', pj({ app: 'choreo-workbook', format: 1, project, studio: { kind: 'student', dancer: 'd1' } })]]));
    await page.click('.tabs button[data-v="vSongs"]');
    await page.setInputFiles('#addFiles', [f2]); await page.waitForTimeout(800);
    const up = await page.evaluate(() => ({ n: ClassPlayer.songs.filter(s => s.dance).length, note: ClassPlayer.songs.find(s => s.dance).dance.notes[3], needs: ClassPlayer.songs.find(s => s.dance).needsAudio }));
    ok(up.n === 1 && /turn on 7/.test(up.note) && !up.needs, 'a newer copy of the same dance updates it and keeps its music');
    // opened from another app (Android/iOS "Open with", Share): the native side calls window.ClassPlayerOpen(url, name)
    project.uid = 'test-dance-2'; project.title = 'Shared Dance';
    const f3 = path.join(dir, 'Shared Dance.dance'); fs.writeFileSync(f3, zip([['project.json', pj({ app: 'choreo-workbook', format: 1, project })], ['media/audio.wav', wav]]));
    await page.route('**/_capacitor_file_/**', r => r.fulfill({ body: fs.readFileSync(f3), contentType: 'application/octet-stream' }));
    await page.evaluate(() => window.ClassPlayerOpen('/_capacitor_file_/data/cache/incoming/1-Shared Dance.dance', 'Shared Dance.dance'));
    await page.waitForFunction(() => ClassPlayer.cur && ClassPlayer.cur.name === 'Shared Dance' && !document.getElementById('vPlay').hidden, null, { timeout: 10000 });
    ok(true, 'a .dance opened from another app is added and opens on the Play screen');
    await page.evaluate(() => Engine.audio.pause());
    // with every effect off, the next song still opens (0.11.0 hung on "Preparing" here: a mono song's buffer was listed
    // twice when the stretcher let go of it, and postMessage refused it)
    const offOk = await page.evaluate(() => Promise.race([new Promise(r => setTimeout(() => r(false), 15000)), (async () => {
      document.getElementById('fixerOn').click(); document.getElementById('verbOn').click();
      const all = !ClassPlayer.S.fixer.on && !ClassPlayer.S.verb.on && !ClassPlayer.S.wrap.on;
      await ClassPlayer.load(ClassPlayer.songs.find(s => s.name === 'Practice Dance'), true); Engine.audio.pause();
      document.getElementById('fixerOn').click(); document.getElementById('verbOn').click(); return all; })()]));
    ok(offOk, 'with every effect off, the next song still opens');
    // a song the SI Music Editor saved with its Audio Fixer and Mid Verb already in it: ours are off for it only
    project.uid = 'test-dance-3'; project.title = 'Editor Song'; project.audio = { name: 'Editor Song.wav', processed: { fixer: 'Gentle Music Master', verb: 'Studio Booth', by: 'si-music-editor' } };
    const f4 = path.join(dir, 'Editor Song.dance'); fs.writeFileSync(f4, zip([['project.json', pj({ app: 'choreo-workbook', format: 1, project })], ['media/audio.wav', wav]]));
    await page.click('.tabs button[data-v="vSongs"]');
    await page.setInputFiles('#addFiles', [f4]); await page.waitForFunction(() => ClassPlayer.songs.some(s => s.name === 'Editor Song'));
    const fx = await page.evaluate(async () => { const s = ClassPlayer.songs.find(s => s.name === 'Editor Song'); await ClassPlayer.load(s, true); Engine.audio.pause();
      const e = ClassPlayer.engineSettings(), note = document.getElementById('fixerSkip');
      const r = { fixer: e.fixer.on, verb: e.verb.on, note: !note.hidden && note.textContent, tag: [...document.querySelectorAll('#songList li')].some(li => /Editor Song/.test(li.textContent) && /fx in song/.test(li.textContent)) };
      await ClassPlayer.load(ClassPlayer.songs.find(s => !s.dance && !s.fileFx && !s.needsAudio), true); Engine.audio.pause(); const o = ClassPlayer.engineSettings();
      return { ...r, after: o.fixer.on && o.verb.on, noteGone: document.getElementById('fixerSkip').hidden }; });
    ok(fx.fixer === false && fx.verb === false && /already put the Audio Fixer \(Gentle Music Master\)/.test(fx.note) && fx.tag, `a song with the Editor's effects already in it plays with ours off, and says so (${JSON.stringify(fx)})`);
    ok(fx.after && fx.noteGone, 'the next song without that note gets the effects back');
    // the same note inside a plain MP3 (ID3 TXXX SI_PROCESSED)
    const j = Buffer.from(JSON.stringify({ verb: true, by: 'si-music-editor' })), body = Buffer.concat([Buffer.from([3]), Buffer.from('SI_PROCESSED\0'), j]);
    const fr = Buffer.concat([Buffer.from('TXXX'), Buffer.from([0, 0, body.length >> 7, body.length & 127]), Buffer.from([0, 0]), body]);
    const mp3 = fs.readFileSync(path.join(__dirname, 'media/tone-1k.mp3')), id3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, fr.length >> 7, fr.length & 127]), fr]);
    const f5 = path.join(dir, 'Verb In Song.mp3'); fs.writeFileSync(f5, Buffer.concat([id3, mp3]));
    await page.setInputFiles('#addFiles', [f5]); await page.waitForFunction(() => ClassPlayer.songs.some(s => /Verb In Song/.test(s.name)));
    const m = await page.evaluate(async () => { await ClassPlayer.load(ClassPlayer.songs.find(s => /Verb In Song/.test(s.name)), true); Engine.audio.pause(); const e = ClassPlayer.engineSettings(); return { fixer: e.fixer.on, verb: e.verb.on }; });
    ok(m.fixer === true && m.verb === false, `an MP3 whose tag says the Verb is in it plays with only the Verb off (${JSON.stringify(m)})`);
    await page.click('.tabs button[data-v="vPlay"]');
  }

  console.log('Without IndexedDB (songs kept in memory)');
  const p2 = await ctx.newPage();
  await p2.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('blocked', 'SecurityError'); } }); });
  p2.on('pageerror', e => errors.push('no-idb: ' + e.message));
  await p2.goto(base);
  await p2.setInputFiles('#addFiles', [path.join(__dirname, 'media/tone-1k.mp3')]);
  await p2.waitForFunction(() => document.querySelectorAll('#songList li').length === 1);
  await p2.click('#play'); await p2.waitForFunction(() => Engine.ready && !Engine.audio.paused, null, { timeout: 10000 });
  ok(await p2.evaluate(() => Store.memoryOnly), 'adds and plays a song with IndexedDB blocked');
  await p2.close();

  const real = errors.filter(e => !/ScriptProcessorNode is deprecated/.test(e));
  ok(real.length === 0, `no page errors${real.length ? ': ' + real.join(' | ') : ''}`);
  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
