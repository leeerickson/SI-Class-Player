// SI Class Player – the page: songs, transport, speed, loop and the three effects.
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const A = Engine.audio;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60), x = Math.floor(s % 60); return `${m}:${String(x).padStart(2, '0')}`; };
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) { if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
    for (const c of kids.flat()) if (c != null) el.append(c);
    return el;
  }
  const icon = id => { const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); u.setAttribute('href', `#i-${id}`); svg.append(u); return svg; };
  // Each song gets its own pair of tape colours for its tile, from its name.
  const TAPES = ['#F2C200', '#E8508A', '#19A7BC', '#45A852', '#F07B24', '#9A6BF7'];
  const hash = str => { let x = 0; for (const c of str) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
  const tapesFor = s => { const k = hash(s.name || s.id); const a = k % 6, b = ((k >>> 3) % 5 + a + 1) % 6, c = ((k >>> 6) % 4 + b + 1) % 6; return [TAPES[a], TAPES[b], TAPES[c === a ? (c + 1) % 6 : c]]; };
  const initial = s => ((s.name || '').match(/[A-Za-z0-9]/) || ['♪'])[0].toUpperCase();
  let toastTimer;
  function toast(msg, ms = 3000) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms); }

  /* ---------- settings ---------- */
  // Audio Fixer starting points: the Recital Show Player's presets (same values), worded for class.
  const FX_KEYS = ['weight', 'air', 'depth', 'glue', 'tone', 'width', 'clean', 'smooth', 'level'];
  const FX_PRESETS = [
    { id: 'small', name: 'Phone or Bluetooth speaker', desc: 'Depth makes the bass heard on speakers that can\'t go low', v: [0, 0.2, 0.6, 0.55, 0.1, 1, 0.3, 0.25, 0.4] },
    { id: 'recital', name: 'All-round', desc: 'A bit of everything: fuller bass, a touch of air, even levels', v: [0.2, 0.25, 0.25, 0.5, 0, 1.1, 0.3, 0.2, 0.4] },
    { id: 'gentle', name: 'Gentle polish', desc: 'Light touch for music that already sounds good', v: [0.1, 0.15, 0.1, 0.3, 0, 1.05, 0.15, 0.1, 0.2] },
    { id: 'subs', name: 'Studio system with a subwoofer', desc: 'Weight\'s sub octave for speakers that reach 40 Hz', v: [0.35, 0.25, 0.1, 0.5, 0, 1.15, 0.3, 0.2, 0.4] },
    { id: 'gym', name: 'Echoey room', desc: 'Less boom and sizzle to bounce around, narrower, cleaner', v: [0.1, 0.1, 0.25, 0.45, -0.15, 0.85, 0.5, 0.4, 0.4] },
    { id: 'hiphop', name: 'Hip hop / jazz funk', desc: 'Punchy, heavy bass and tight levels', v: [0.45, 0.3, 0.35, 0.65, 0, 1.1, 0.2, 0.2, 0.5] },
    { id: 'ballet', name: 'Ballet / lyrical', desc: 'Natural and open: little compression, wide', v: [0.1, 0.2, 0.1, 0.25, 0, 1.2, 0.2, 0.15, 0.3] },
    { id: 'tap', name: 'Tap / acro', desc: 'Keeps the taps crisp: light compression, more air', v: [0.1, 0.35, 0.15, 0.3, 0.1, 1, 0.2, 0.1, 0.3] },
    { id: 'old', name: 'Old or dull recordings', desc: 'Brings back the top and bottom of tired tracks', v: [0.25, 0.45, 0.3, 0.6, 0.25, 1.1, 0.45, 0.3, 0.6] }
  ];
  const presetVals = p => Object.fromEntries(FX_KEYS.map((k, i) => [k, p.v[i]]));
  // Surround Wrap needs to know how far apart the speakers look from where you stand (Speaker Angle) and how wide
  // a space should hear it (Seat Width: 0 Focused, 1 Normal, 2 Wide).
  // angle/seat go to Surround Wrap (seat 0 = focused, strongest; 2 = wide, gentlest); spread = how much Spread (the
  // wider sound the whole room hears) this setup gets; module false = no Surround Wrap (it is made for speakers).
  const WRAP_SETUPS = [
    { id: 'pair', name: 'Two speakers at the front', angle: 30, seat: 1, spread: 0.4, hint: 'The full surround is for the middle of the room, facing the speakers. Everywhere else the music sounds wider.' },
    { id: 'far', name: 'Speakers far apart (room corners)', angle: 45, seat: 1, spread: 0.3, hint: 'For speakers well apart. The full surround is for the middle of the room.' },
    { id: 'one', name: 'One Bluetooth speaker or a laptop', angle: 10, seat: 1, spread: 0.85, hint: 'Works on a stereo Bluetooth speaker or a laptop. A speaker that plays in mono cannot play surround at all.' },
    { id: 'phone', name: 'This phone\'s own speakers', angle: 5, seat: 0, spread: 0.85, hint: 'Hold the phone sideways so both of its speakers play, facing you.' },
    { id: 'headphones', name: 'Headphones', module: false, spread: 0.75, hint: 'On headphones the music spreads out around you instead of sitting in the middle of your head.' }
  ];
  const DEFAULTS = {
    fixer: { on: true, preset: 'small', ...presetVals(FX_PRESETS[0]) },
    verb: { on: true, mix: 0.12, length: 1.4 },
    wrap: { on: false, setup: 'one', amount: 0.75, rear: 0.5, height: 0.3 },
    autoNext: false
  };
  let S;
  try { S = JSON.parse(localStorage.getItem('cp-settings')); } catch (_) {}
  S = { ...DEFAULTS, ...(S || {}) };
  for (const k of ['fixer', 'verb', 'wrap']) S[k] = { ...DEFAULTS[k], ...(S[k] || {}) };
  const save = () => { try { localStorage.setItem('cp-settings', JSON.stringify(S)); } catch (_) {} };
  // A song the SI Music Editor saved with its Audio Fixer or Mid Verb already in the sound (DANCE-FORMAT.md, "Sound
  // already processed"): from the .dance, or from the note inside an MP3 or WAV (read once, kept as s.fileFx).
  const processedOf = s => (s && ((s.dance && s.dance.processed) || s.fileFx)) || null;
  function engineSettings() {
    const setup = WRAP_SETUPS.find(w => w.id === S.wrap.setup) || WRAP_SETUPS[0], p = processedOf(cur) || {};
    return { fixer: p.fixer ? { ...S.fixer, on: false } : S.fixer, verb: p.verb ? { ...S.verb, on: false } : S.verb, wrap: { ...S.wrap, angle: setup.angle || 10, seat: setup.seat ?? 1, module: setup.module !== false, spread: setup.spread } };
  }
  function applyFx() { Engine.apply(engineSettings()); save(); badge(); tags(); fxSkip(); }
  // Says on the Sound tab when the song already has the Fixer or Verb in it, so this app's is off for it.
  function fxSkip() {
    const p = processedOf(cur) || {};
    for (const [k, name] of [['fixer', 'Audio Fixer'], ['verb', 'Mid Verb']]) {
      const el = $(`${k}Skip`); if (!el) continue; el.hidden = !p[k];
      if (p[k]) el.textContent = `Off for "${cur.name}": the SI Music Editor already put the ${name}${typeof p[k] === 'string' ? ` (${p[k]})` : ''} into this song. It's back on for songs without it.`;
    }
  }

  /* ---------- tabs ---------- */
  function show(v) {
    document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== v; });
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    miniPlayer();
  }
  // Mini player on the Songs and Sound tabs: the song, where it is, play/pause; tap it to go back to Play.
  function miniPlayer() {
    const mp = $('miniPlayer'); mp.hidden = !cur || !$('vPlay').hidden;
    if (mp.hidden) return;
    const d = A.duration || cur.duration || 0, t = A.currentTime || 0;
    $('mpTitle').textContent = cur.name;
    $('mpSub').textContent = `${fmt(t)} / ${fmt(d)}${Math.abs(A.playbackRate - 1) > 0.004 ? `  ${Math.round(A.playbackRate * 100)}%` : ''}`;
    $('mpProg').style.width = `${d ? clamp(t / d, 0, 1) * 100 : 0}%`;
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));
  $('fxBadge').addEventListener('click', () => show('vSound'));
  function badge() {
    const e = engineSettings(), n = ['fixer', 'verb', 'wrap'].filter(k => e[k].on).length;
    $('fxBadgeText').textContent = n ? `${n} effect${n > 1 ? 's' : ''}` : 'Effects off';
    document.querySelectorAll('.cd, #flow span[data-k]').forEach(d => d.classList.toggle('on', !!e[d.dataset.k].on));
  }

  /* ---------- songs ---------- */
  let songs = [], cur = null, url = '';
  async function refreshSongs() {
    songs = await Store.list();
    const ol = $('songList'); ol.replaceChildren();
    $('songsEmpty').hidden = songs.length > 0;
    const total = songs.reduce((a, s) => a + (s.duration || 0), 0);
    $('songCount').textContent = songs.length ? `${songs.length} song${songs.length > 1 ? 's' : ''}${total ? ` · ${fmt(total)}` : ''}` : 'No songs yet';
    songs.forEach((s, i) => {
      const [c1] = tapesFor(s);
      const num = h('span', { class: 'num mono' }, h('b', null, String(i + 1)), h('span', { class: 'eq' }, h('i'), h('i'), h('i')));
      const meta = h('small', { class: 'mono' }, s.duration ? fmt(s.duration) : '…');
      if (s.fmt) meta.append(h('span', { class: s.lossless ? 'f hq' : 'f' }, s.fmt.split(' · ')[0]));
      if (s.speed && Math.abs(s.speed - 1) > 0.004) meta.append(h('span', { class: 's' }, `${Math.round(s.speed * 100)}%`));
      if (s.loop) meta.append(h('span', { class: 'l' }, 'loop'));
      if (s.dance) meta.append(h('span', { class: 'd' }, s.dance.studio && s.dance.studio.kind === 'student' ? 'practice' : 'dance'));
      if (s.needsAudio) meta.append(h('span', { class: 'w' }, 'needs its music'));
      if (processedOf(s)) meta.append(h('span', { class: 'p', title: 'The SI Music Editor already put its effects into this song' }, 'fx in song'));
      const li = h('li', { class: cur && cur.id === s.id ? 'cur' : '' },
        h('button', { type: 'button', class: 'song', onclick: () => load(s, true) }, num, h('span', { class: 'sname' }, h('b', null, s.name), meta)),
        h('button', { type: 'button', class: 'mini', 'aria-label': `Move ${s.name} up`, disabled: i === 0 ? true : null, onclick: () => move(i, -1) }, icon('up')),
        h('button', { type: 'button', class: 'mini del', 'aria-label': `Remove ${s.name}`, onclick: e => del(s, e.currentTarget) }, icon('x')));
      li.style.setProperty('--c1', c1);
      ol.append(li);
    });
  }
  async function move(i, d) {
    const j = i + d; if (j < 0 || j >= songs.length) return;
    [songs[i], songs[j]] = [songs[j], songs[i]];
    await Promise.all(songs.map((s, k) => { s.order = k; return Store.save(s); }));
    refreshSongs();
  }
  // First tap asks (the button turns into "Remove?"), a second tap within 4 s removes it.
  async function del(s, btn) {
    if (!btn.classList.contains('ask')) {
      btn.classList.add('ask'); btn.textContent = 'Remove?';
      toast(`Tap Remove? again to take "${s.name}" out of the app. The file on your phone is not touched.`, 4000);
      setTimeout(() => { if (btn.isConnected) { btn.classList.remove('ask'); btn.replaceChildren(icon('x')); } }, 4000);
      return;
    }
    if (cur && cur.id === s.id) { A.pause(); cur = null; setNow(); }
    await Store.remove(s.id); refreshSongs();
  }
  $('autoNext').checked = !!S.autoNext;
  $('autoNext').addEventListener('change', e => { S.autoNext = e.target.checked; save(); });
  // Android: .dance files from the shared SI Dance Files folder (Documents), where every SI app saves them. The phone
  // asks once to allow the folder; "Look elsewhere…" is the phone's own picker. (iPhone and the web page: the picker.)
  async function addDance() {
    const A = window.SIFiles && SIFiles.android();
    if (!A) { $('addFiles').click(); return; }
    const r = await SIFiles.pick({ title: 'Add a .dance file', list: A.list, note: 'A .dance your teacher sends you: save it in Documents › SI Dance Files and it shows here. SI apps on this phone save there too.' });
    if (!r) return;
    if (r.browse) { $('addFiles').click(); return; }
    try { await addPicked([await A.file(r.file)], true); } catch (err) { toast(`Couldn't open it: ${err && err.message ? err.message : err}`); }
  }
  if (window.SIFiles && SIFiles.android()) { $('addDance').hidden = false; $('addDance').addEventListener('click', addDance); }
  $('addFiles').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; addPicked(files); });
  // Files that come from another app ("Open with" or "Share" on the phone, or opening a .dance on a computer where
  // the web app is installed) are added the same way as files picked in Songs, then the first one opens.
  window.ClassPlayerOpen = async (url, name) => {
    try {
      const blob = await (await fetch(url)).blob(), f = new File([blob], name || 'shared.dance', { type: blob.type });
      const n = await addPicked([f], true); if (!n) toast(`Couldn't open ${name}.`, 5000);
    } catch (err) { toast(`Couldn't open ${name}: ${err.message}`, 5000); }
  };
  // Files shared to the installed web app on Android wait in the service worker's cache (see sw.js).
  (async () => {
    if (!/[?&]shared=/.test(location.search) || !('caches' in window)) return;
    history.replaceState(null, '', location.pathname);
    const c = await caches.open('class-player-shared'), files = [];
    for (const req of await c.keys()) { const r = await c.match(req); if (r) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') || 'shared.dance'), { type: r.headers.get('content-type') || '' })); await c.delete(req); }
    if (files.length) addPicked(files, true);
  })().catch(() => {});
  if ('launchQueue' in window) launchQueue.setConsumer(async p => { const files = []; for (const h of p.files || []) { try { files.push(await h.getFile()); } catch (_) {} } if (files.length) addPicked(files, true); });
  async function addPicked(files, open) {
    if (!files.length) return 0;
    Store.persist();
    let order = songs.length ? Math.max(...songs.map(s => s.order)) + 1 : 0, added = [], dances = 0, updated = 0, waiting = 0;
    for (const f of files) {
      try {
        if (Dance.isDance(f)) {
          const r = await Store.addDance(await Dance.read(f), order);
          if (r.updated) updated++; else { added.push(r.song); order++; dances++; }
          if (r.song.needsAudio) waiting++;
          if (r.updated && cur && cur.id === r.song.id) { cur.dance = r.song.dance; cur.name = r.song.name; if (!r.song.needsAudio) load(r.song, false); }
        } else added.push(await Store.add(f, order++));
      } catch (err) { toast(`Couldn't add ${f.name}: ${err.message}`, 5000); }
    }
    await refreshSongs();
    const songsN = added.length - dances, parts = [];
    if (songsN) parts.push(`${songsN} song${songsN === 1 ? '' : 's'}`);
    if (dances) parts.push(`${dances} dance${dances === 1 ? '' : 's'}`);
    let msg = parts.length ? `Added ${parts.join(' and ')}.` : '';
    if (updated) msg += ` Updated ${updated} dance${updated === 1 ? '' : 's'} you already had (speed and loop kept).`;
    if (waiting) msg += ` ${waiting === 1 ? 'One dance came' : `${waiting} dances came`} without the music: tap it to add the song.`;
    toast(msg.trim() || 'Nothing added.', waiting || updated ? 6000 : 3000);
    if (open && added[0] && !added[0].needsAudio) load(added[0], true);
    else if (!cur && added[0] && !added[0].needsAudio) load(added[0], false);
    queueWaves();
    return added.length + updated;
  }
  // A small waveform (and the length) for each song, worked out once when it's added.
  // Waveforms are worked out one song at a time, and only while nothing is playing: decoding a whole song is heavy
  // work for a phone and could make the music skip.
  let waving = false;
  async function queueWaves() {
    if (waving) return; waving = true;
    try {
      for (;;) {
        if (!A.paused) break;
        const s = songs.find(x => !x.peaks && !x.noWave); if (!s) break;
        await analyse(s);
      }
    } finally { waving = false; }
  }
  async function analyse(s) {
    try {
      const blob = await Store.file(s.id); if (!blob) return;
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const buf = await new OAC(1, 1, 8000).decodeAudioData(await blob.arrayBuffer()); // 8 kHz is plenty for a picture
      const N = 400, peaks = new Array(N).fill(0), chs = [];
      for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
      const step = buf.length / N;
      for (let i = 0; i < N; i++) {
        let m = 0; const a = Math.floor(i * step), b = Math.floor((i + 1) * step);
        for (const d of chs) for (let k = a; k < b; k += 2) { const v = Math.abs(d[k]); if (v > m) m = v; }
        peaks[i] = Math.round(m * 1000) / 1000;
      }
      s.peaks = peaks; s.duration = buf.duration; await Store.save(s);
      if (cur && cur.id === s.id) { cur.peaks = peaks; cur.duration = buf.duration; drawWave(true); tags(); }
      refreshSongs();
    } catch (err) { console.warn('waveform', s.name, err); s.noWave = true; }
  }

  /* ---------- playback ---------- */
  // Open a song. The smooth engine decodes it into memory first (a second or two); play waits for that.
  let loading = null;
  async function load(s, play) {
    Engine.cancelFade();
    if (s.needsAudio) { // a dance that came without its music: ask for the song (needs the tap, so only when tapped)
      if (play) { attachTo = s; $('attachFile').click(); }
      else toast(`"${s.name}" needs its music. Tap it in Songs to add the song.`, 5000);
      return;
    }
    cur = s;
    applyFx();
    setSpeed(s.speed || 1, false);
    loop = s.loop ? { ...s.loop } : null; loopStage = loop ? 2 : 0; loopUi();
    setNow(); danceSetup(); drawWave(true); refreshSongs();
    if (play) show('vPlay');
    document.body.classList.add('preparing'); $('npSub').textContent = 'Preparing the song…';
    const my = loading = (async () => {
      const blob = await Store.file(s.id);
      if (!s.fmt && blob) FileInfo.probe(blob, s.duration).then(r => { s.fmt = FileInfo.label(r); s.lossless = r.lossless; s.alac = r.codec === 'ALAC'; Store.save(s); if (cur === s) tags(); }).catch(() => {});
      if (s.fileFx === undefined && blob) { // the Music Editor's note inside the file, read once
        s.fileFx = await blob.slice(0, SIProcessed.HEAD).arrayBuffer().then(b => SIProcessed.fromBytes(new Uint8Array(b))).catch(() => null);
        Store.save(s); if (s.fileFx && cur === s) { applyFx(); refreshSongs(); }
      }
      await A.loadBlob(blob);
      if (s.fmt && !s.lossless && /kbps/.test(s.fmt) && A.duration) { // bit rate needs the real length
        const r = await FileInfo.probe(blob, A.duration).catch(() => null); if (r) { s.fmt = FileInfo.label(r); Store.save(s); }
      }
    })();
    try { await my; } catch (err) {
      if (loading === my) toast(s.alac ? 'This is an Apple Lossless (ALAC) file, which Android can\'t play. Convert it to FLAC: same quality.' : `Can't open this song: ${err.message}`, 7000);
    }
    if (loading !== my || cur !== s) return; // another song was picked meanwhile
    loading = null; document.body.classList.remove('preparing'); setNow();
    A.setLoop(loop && loopStage === 2 ? loop : null);
    if (play) await playNow();
  }
  function setNow() {
    miniPlayer();
    $('npTitle').textContent = cur ? cur.name : 'No song yet';
    const i = cur ? songs.findIndex(x => x.id === cur.id) : -1;
    $('npSub').textContent = cur ? `Song ${i + 1} of ${songs.length}` : 'Add your class music in Songs';
    $('artInitial').textContent = cur ? initial(cur) : '♪';
    const art = $('art'), tp = cur ? tapesFor(cur) : TAPES.slice(0, 3);
    ['--c1', '--c2', '--c3'].forEach((k, j) => art.style.setProperty(k, tp[j]));
    $('prev').disabled = !cur || i <= 0; $('next').disabled = !cur || i < 0 || i >= songs.length - 1;
    tags();
    if ('mediaSession' in navigator && cur) navigator.mediaSession.metadata = new MediaMetadata({ title: cur.name, artist: 'SI Class Player' });
  }
  // Under the title: the file's quality, and "untouched" when nothing changes the sound. Speed and loop show in their own controls.
  function tags() {
    const t = $('npTags'); t.replaceChildren();
    if (!cur) return;
    if (cur.fmt) t.append(h('span', { class: 'tag' + (cur.lossless ? ' hq' : ''), title: cur.lossless ? 'Lossless file' : 'Compressed file' }, cur.fmt));
    if (Engine.mode === 'smooth' && Engine.untouched) t.append(h('span', { class: 'tag pure', title: '100% speed, full volume and every effect off: the song plays exactly as it is in the file' }, 'Untouched'));
  }
  const step = d => { const i = songs.findIndex(x => cur && x.id === cur.id); const s = songs[i + d]; if (s) load(s, !A.paused); };
  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  async function playNow() {
    if (!cur) { show('vSongs'); toast('Add a song first.'); return; }
    const started = Engine.start(); // must start from the tap
    if (loading) { try { await loading; } catch (_) { return; } }
    try { await A.play(); } catch (err) { toast(`Can't play this song: ${err.message}`, 5000); return; }
    const ok = await started;
    if (ok) applyFx(); else if (Engine.effectsError) toast('The effects could not start, so the music plays without them.', 5000);
    fxVersions(); engineHint(); tags();
  }
  function toggle() { if (A.paused) playNow(); else { Engine.cancelFade(); A.pause(); } }
  $('play').addEventListener('click', toggle);
  $('mpPlay').addEventListener('click', toggle);
  $('mpOpen').addEventListener('click', () => show('vPlay'));
  $('back').addEventListener('click', () => { A.currentTime = Math.max(0, A.currentTime - 10); });
  $('fwd').addEventListener('click', () => { A.currentTime = Math.min(A.duration || 0, A.currentTime + 10); });
  $('restart').addEventListener('click', () => { A.currentTime = loop && loopStage === 2 ? loop.a : 0; if (A.paused) playNow(); });
  $('fade').addEventListener('click', async () => { if (A.paused) return; const b = $('fade'); b.disabled = true; b.classList.add('busy'); await Engine.fadeOut(4); b.disabled = false; b.classList.remove('busy'); });
  // Keep the screen on while music plays, so the phone doesn't lock in the middle of class (where the phone allows it).
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (_) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !A.paused) keepAwake(true); });
  A.addEventListener('play', () => { document.body.classList.add('playing'); keepAwake(true); });
  A.addEventListener('pause', () => { document.body.classList.remove('playing'); keepAwake(false); setTimeout(queueWaves, 1500); });
  A.addEventListener('loadedmetadata', () => {
    if (cur && !cur.duration && isFinite(A.duration)) { cur.duration = A.duration; Store.save(cur); }
    tick();
  });
  A.addEventListener('ended', () => {
    if (!S.autoNext || !cur) return;
    const i = songs.findIndex(x => x.id === cur.id);
    if (songs[i + 1]) load(songs[i + 1], true);
  });
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession, act = (a, f) => { try { ms.setActionHandler(a, f); } catch (_) {} };
    act('play', playNow); act('pause', () => A.pause());
    act('seekbackward', () => { A.currentTime = Math.max(0, A.currentTime - 10); });
    act('seekforward', () => { A.currentTime = Math.min(A.duration || 0, A.currentTime + 10); });
    act('previoustrack', () => { const i = songs.findIndex(x => cur && x.id === cur.id); if (i > 0) load(songs[i - 1], true); });
    act('nexttrack', () => { const i = songs.findIndex(x => cur && x.id === cur.id); if (songs[i + 1]) load(songs[i + 1], true); });
  }

  /* ---------- seek bar, waveform and loop ---------- */
  let loop = null, loopStage = 0; // 0 none, 1 A set, 2 looping
  // The waveform: bars in the theme's muted grey, and the part already played in the accent colour.
  let waveSize = '', lastF = -1;
  // The waveform, drawn like a scanner readout: a grid with time marks, the song's outline as a hollow wireframe
  // ahead of the playhead and a glowing hologram behind it, and a scan beam with a trail at the playhead.
  // The grid, wireframe and hologram are drawn once per song and size into two off-screen layers; each update
  // only copies them and draws the beam, so it costs next to nothing while the music plays.
  let waveLayers = null;
  function buildWave(W, H, dpr, p, d, dn) {
    const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    const dim = mk(), lit = mk(), gd = dim.getContext('2d'), gl = lit.getContext('2d'), mid = H / 2;
    // grid: fine verticals, a dashed centre line, quarter marks with times, corner brackets
    gd.fillStyle = 'rgba(143,137,255,.05)';
    for (let x = 0; x < W; x += 12 * dpr) gd.fillRect(Math.round(x), 0, 1, H);
    gd.fillStyle = 'rgba(143,137,255,.06)';
    for (let y = mid % (12 * dpr); y < H; y += 12 * dpr) gd.fillRect(0, Math.round(y), W, 1);
    gd.strokeStyle = 'rgba(25,167,188,.35)'; gd.lineWidth = dpr; gd.setLineDash([3 * dpr, 4 * dpr]);
    gd.beginPath(); gd.moveTo(0, mid); gd.lineTo(W, mid); gd.stroke(); gd.setLineDash([]);
    gd.font = `600 ${8.5 * dpr}px "JetBrains Mono", monospace`; gd.textBaseline = 'top';
    for (let q = 1; q < 4; q++) {
      const x = Math.round(W * q / 4);
      gd.fillStyle = 'rgba(25,167,188,.28)'; gd.fillRect(x, 0, 1, H);
      if (d) { gd.fillStyle = 'rgba(127,214,227,.55)'; gd.fillText(fmt(d * q / 4), x + 3 * dpr, 3 * dpr); }
    }
    if (dn && d) danceMarks(gd, W, H, dpr, d, dn);
    const k = 9 * dpr; gd.strokeStyle = 'rgba(127,214,227,.6)'; gd.lineWidth = 1.5 * dpr; gd.beginPath();
    [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]].forEach(([x, y, sx, sy]) => {
      const ox = x + sx * 3 * dpr, oy = y + sy * 3 * dpr; gd.moveTo(ox, oy + sy * k); gd.lineTo(ox, oy); gd.lineTo(ox + sx * k, oy);
    });
    gd.stroke();
    // the song's outline, mirrored about the centre, as a smooth path
    const n = Math.max(60, Math.floor(W / (3 * dpr))), amp = H / 2 - 7 * dpr, ys = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      let v = 0.03;
      if (p) { const a = Math.floor(i / n * (p.length - 1)), b = Math.min(p.length, a + Math.max(1, Math.ceil(p.length / n))); for (let j = a; j < b; j++) v = Math.max(v, p[j] || 0); }
      ys[i] = Math.min(1, v) * amp;
    }
    const shape = g => {
      g.beginPath(); g.moveTo(0, mid - ys[0]);
      for (let i = 1; i <= n; i++) { const x0 = (i - 1) / n * W, x1 = i / n * W, xm = (x0 + x1) / 2; g.quadraticCurveTo(x0, mid - ys[i - 1], xm, mid - (ys[i - 1] + ys[i]) / 2); }
      g.lineTo(W, mid - ys[n]); g.lineTo(W, mid + ys[n]);
      for (let i = n; i >= 1; i--) { const x0 = i / n * W, x1 = (i - 1) / n * W, xm = (x0 + x1) / 2; g.quadraticCurveTo(x0, mid + ys[i], xm, mid + (ys[i] + ys[i - 1]) / 2); }
      g.closePath();
    };
    // ahead: hollow wireframe
    shape(gd); gd.fillStyle = 'rgba(58,67,96,.22)'; gd.fill(); gd.strokeStyle = p ? 'rgba(151,160,184,.45)' : 'rgba(95,104,128,.35)'; gd.lineWidth = dpr; gd.stroke();
    // behind: hologram, cyan at the edges, violet in the middle, with scan lines and a glow
    const grad = gl.createLinearGradient(0, mid - amp, 0, mid + amp);
    grad.addColorStop(0, '#19A7BC'); grad.addColorStop(0.5, '#8F89FF'); grad.addColorStop(1, '#19A7BC');
    gl.save(); shape(gl); gl.shadowColor = 'rgba(143,137,255,.75)'; gl.shadowBlur = 14 * dpr; gl.fillStyle = grad; gl.globalAlpha = 0.55; gl.fill(); gl.restore();
    gl.save(); shape(gl); gl.clip();
    gl.fillStyle = 'rgba(10,13,20,.45)'; for (let y = 0; y < H; y += 3 * dpr) gl.fillRect(0, Math.round(y), W, Math.max(1, Math.round(dpr)));
    gl.restore();
    shape(gl); gl.strokeStyle = '#C9C6FF'; gl.lineWidth = 1.2 * dpr; gl.shadowColor = '#8F89FF'; gl.shadowBlur = 6 * dpr; gl.stroke();
    return { dim, lit };
  }
  function drawWave(force) {
    const cv = $('wave'), r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr), size = `${W}x${H}`;
    const d = A.duration || (cur && cur.duration) || 0, f = d ? clamp((A.currentTime || 0) / d, 0, 1) : 0;
    const px = Math.round(f * r.width); // redraw when the playhead moves a whole screen point
    if (size === waveSize && px === lastF && force !== true) return;
    if (W < 80 || H < 20) { waveSize = ''; return; }
    const key = `${size}|${cur ? cur.id : ''}|${cur && cur.peaks ? 1 : 0}|${Math.round(d)}|${cur && cur.dance ? cur.dance.updated + ':' + cur.dance.sections.length : ''}`;
    if (size !== waveSize) { cv.width = W; cv.height = H; waveSize = size; }
    if (!waveLayers || waveLayers.key !== key) { waveLayers = buildWave(W, H, dpr, cur && cur.peaks, d, cur && cur.dance); waveLayers.key = key; }
    lastF = px;
    const g = cv.getContext('2d'), x = f * W;
    g.clearRect(0, 0, W, H);
    g.drawImage(waveLayers.dim, 0, 0);
    if (x > 0) g.drawImage(waveLayers.lit, 0, 0, x, H, 0, 0, x, H);
    if (!cur) return;
    // scan beam: a trail behind, a bright core, and markers at the top and bottom
    const tw = 46 * dpr, tg = g.createLinearGradient(x - tw, 0, x, 0);
    tg.addColorStop(0, 'rgba(25,167,188,0)'); tg.addColorStop(1, 'rgba(127,214,227,.28)');
    g.fillStyle = tg; g.fillRect(x - tw, 0, tw, H);
    g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(Math.round(x - dpr), 0, Math.max(2, Math.round(2 * dpr)), H);
    const m = 5 * dpr; g.beginPath(); g.moveTo(x - m, 0); g.lineTo(x + m, 0); g.lineTo(x, m * 1.2); g.closePath();
    g.moveTo(x - m, H); g.lineTo(x + m, H); g.lineTo(x, H - m * 1.2); g.closePath(); g.fillStyle = '#7FD6E3'; g.fill();
  }
  // A small live level display on the song's tile, from the player's output.
  let meterBuf = null;
  // Output level under the volume slider: segments from -48 to 0 dBFS, green, then yellow from -12, pink from -3,
  // with a peak hold that falls back slowly.
  let peakHold = 0, peakAt = 0;
  function drawMeter() {
    const cv = $('meter'), an = Engine.analyser; if (!cv) return;
    const dpr = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'); g.clearRect(0, 0, W, H);
    let lvl = 0;
    if (an && !A.paused) {
      if (!meterBuf || meterBuf.length !== an.fftSize) meterBuf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(meterBuf);
      let pk = 0; for (let i = 0; i < meterBuf.length; i++) { const v = Math.abs(meterBuf[i]); if (v > pk) pk = v; }
      lvl = pk > 0 ? clamp((20 * Math.log10(pk) + 48) / 48, 0, 1) : 0;
    }
    const now = performance.now();
    if (lvl >= peakHold) { peakHold = lvl; peakAt = now; } else if (now - peakAt > 900) peakHold = Math.max(lvl, peakHold - 0.02);
    const N = 32, gap = 2 * dpr, sw = (W - gap * (N - 1)) / N;
    for (let i = 0; i < N; i++) {
      const at = (i + 0.5) / N, dB = at * 48 - 48, lit = at <= lvl, hold = Math.abs(at - peakHold) < 0.5 / N && peakHold > 0.02;
      const c = dB > -3 ? '#E8508A' : dB > -12 ? '#F2C200' : '#45A852';
      g.fillStyle = lit || hold ? c : 'rgba(255,255,255,.07)';
      g.fillRect(i * (sw + gap), 0, sw, H);
    }
  }
  window.addEventListener('resize', drawWave);
  function tick() {
    const d = A.duration || (cur && cur.duration) || 0, t = A.currentTime || 0, f = d ? clamp(t / d, 0, 1) : 0;
    $('head').style.left = `${f * 100}%`; drawWave();
    $('tNow').textContent = fmt(t); $('tLeft').textContent = `-${fmt(d - t)}`;
    if (loop && d) {
      const b = $('loopBand'); b.hidden = false;
      const a = loop.a / d, e = loopStage === 2 ? loop.b / d : f;
      b.style.left = `${Math.min(a, e) * 100}%`; b.style.width = `${Math.abs(e - a) * 100}%`;
      b.classList.toggle('pending', loopStage === 1);
    } else $('loopBand').hidden = true;
  }
  // Screen updates are kept light so the phone has time for the music: the times, playhead and waveform about
  // 8 times a second, the level display about 20, and nothing at all while the Play screen isn't showing.
  let lastTick = 0, lastMeter = 0, seeking = false;
  // The screen updates on a 20 Hz timer, not every display frame (the S25's screen runs at 120 Hz): less work on the
  // phone while the music plays.
  setInterval(() => frame(performance.now()), 50);
  function frame(now) {
    if (document.hidden) return;
    if ($('vPlay').hidden) { if (now - lastTick > 250) { lastTick = now; miniPlayer(); } return; }
    if (now - lastTick > 120 || seeking) { lastTick = now; tick(); }
    if (now - lastMeter > 90) { lastMeter = now; drawMeter(); }
    if (cur && cur.dance) danceTick();
    waveFx();
  }
  // The Music Editor's playhead (si-motion.js): stars fly off the scan beam while the song plays, in the colour of the
  // .dance section (a burst on each count, a big one on 1), and a magnifying glass above your finger while you hold the
  // waveform. Drawn on their own layer so the waveform itself isn't redrawn for them.
  const playFx = window.SIMotion && SIMotion.playhead ? SIMotion.playhead() : null, FX_TAPES = ['#F2C200', '#E8508A', '#19A7BC', '#45A852', '#F07B24', '#9A6BF7'];
  let fxShown = false;
  function waveFx() {
    if (!playFx) return;
    const cv = $('waveFx'), playing = !!cur && !A.paused;
    if (!playing && !playFx.busy() && !seeking) { if (fxShown) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); playFx.loupe($('wave'), { show: false }); fxShown = false; } return; }
    fxShown = true;
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (W < 20 || H < 20) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'), d = A.duration || (cur && cur.duration) || 0, t = A.currentTime || 0, f = d ? clamp(t / d, 0, 1) : 0;
    g.clearRect(0, 0, W, H);
    let color = '#7FD6E3', beat = null, one = false;
    if (cur && cur.dance) { const w = Dance.where(cur.dance, t, d || 1e6); if (w.count) { beat = `${w.eight}:${w.count}`; one = w.count === 1; if (w.section >= 0) color = FX_TAPES[w.section % 6]; } }
    playFx.sparkles(g, { x: f * W, top: 0, h: H, W, d: dpr, playing, color, beat, one, maxSparks: 60, glow: false });
    playFx.loupe($('wave'), { x: f * r.width, top: 0, h: r.height, show: seeking, lift: 10, label: fmt(t) });
  }
  const track = $('track');
  function seekAt(ev) { const r = track.getBoundingClientRect(), d = A.duration || 0; if (d) A.currentTime = clamp((ev.clientX - r.left) / r.width, 0, 1) * d; }
  track.addEventListener('pointerdown', ev => { track.setPointerCapture(ev.pointerId); seekAt(ev); track.onpointermove = seekAt; seeking = true; });
  track.addEventListener('pointerup', () => { track.onpointermove = null; seeking = false; });
  track.addEventListener('pointercancel', () => { track.onpointermove = null; seeking = false; });
  function loopUi() {
    $('loopLabel').textContent = loopStage === 0 ? 'Loop A' : loopStage === 1 ? 'Loop B' : 'Loop off'; tags();
    $('loopBtn').classList.toggle('active', loopStage > 0);
  }
  $('loopBtn').addEventListener('click', () => {
    if (!cur) return;
    if (loopStage === 0) { loop = { a: A.currentTime, b: 0 }; loopStage = 1; toast('Loop start set. Tap Loop B where it should go back.'); }
    else if (loopStage === 1) {
      const t = A.currentTime;
      if (t < loop.a + 1) { toast('The loop end must be after the start.'); return; }
      loop.b = t; loopStage = 2; cur.loop = { ...loop }; Store.save(cur); toast(`Looping ${fmt(loop.a)} to ${fmt(loop.b)}.`);
      A.setLoop(loop);
      A.currentTime = loop.a;
    } else { loop = null; loopStage = 0; cur.loop = null; Store.save(cur); A.setLoop(null); toast('Loop off.'); }
    loopUi(); refreshSongs();
  });

  /* ---------- a .dance file: counts, sections, notes, formations ---------- */
  // Songs that came in a .dance file know their counts. The Play screen then shows where the dance is (section,
  // 8-count and the count, big), the teacher's note for that 8-count, the sections to jump to or loop, and the
  // formations as a small stage seen from the audience, with "me" picked out.
  let attachTo = null, lastWhere = '', lastStage = '', lastSec = -1;
  const SEC_COLORS = ['#19A7BC', '#E8508A', '#F2C200', '#45A852', '#F07B24', '#9A6BF7'];
  $('attachFile').addEventListener('change', async e => {
    const f = e.target.files[0], s = attachTo; e.target.value = ''; attachTo = null;
    if (!f || !s) return;
    try {
      await Store.setFile(s.id, f.slice(0, f.size, f.type || 'audio/mpeg'));
      s.needsAudio = false; s.type = f.type; s.size = f.size; s.peaks = null; s.duration = 0; await Store.save(s);
      toast(`Added the music for "${s.name}".`); await refreshSongs(); load(s, true); queueWaves();
    } catch (err) { toast(`Couldn't add the music: ${err.message}`, 5000); }
  });
  function danceMarks(g, W, H, dpr, d, dn) {
    const S = Dance.sections(dn, d), xOf = t => clamp(t / d, 0, 1) * W;
    // 8-count ticks along the bottom, taller on each section's first
    g.fillStyle = 'rgba(233,235,244,.22)';
    const last = Math.floor(Dance.beatAt(dn, d) / dn.phrase) + 1;
    for (let e = 1; e <= last; e++) { const x = Math.round(xOf(Dance.timeOfEight(dn, e))); g.fillRect(x, H - 5 * dpr, Math.max(1, dpr), 5 * dpr); }
    // sections: a coloured band along the bottom and the name at its start
    g.font = `700 ${8.5 * dpr}px Inter, sans-serif`; g.textBaseline = 'bottom';
    S.forEach((s, i) => {
      const x0 = xOf(s.t0), x1 = xOf(s.t1), c = SEC_COLORS[i % SEC_COLORS.length];
      g.globalAlpha = 0.85; g.fillStyle = c; g.fillRect(x0, H - 2.5 * dpr, Math.max(1, x1 - x0 - dpr), 2.5 * dpr);
      if (i) { g.globalAlpha = 0.45; g.fillRect(Math.round(x0), 0, Math.max(1, dpr), H); }
      g.globalAlpha = 1;
      if (x1 - x0 > 26 * dpr) { g.fillStyle = c; g.fillText(s.name.length > 14 ? s.name.slice(0, 13) + '…' : s.name, x0 + 3 * dpr, H - 7 * dpr, x1 - x0 - 6 * dpr); }
    });
  }
  function danceSetup() {
    const dn = cur && cur.dance;
    $('dancePanel').hidden = !dn; document.body.classList.toggle('has-dance', !!dn);
    lastWhere = lastStage = ''; lastSec = -1;
    if (!dn) { $('stageCard').hidden = true; return; }
    const d = cur.duration || A.duration || 0;
    $('secChips').replaceChildren(...Dance.sections(dn, d || 1e6).map((s, i) => {
      const b = h('button', { type: 'button', class: 'sec', 'data-i': i, onclick: () => secTap(i) }, h('b', null, s.name), h('small', { class: 'mono' }, s.end ? (s.end > s.start ? `${s.start}–${s.end}` : String(s.start)) : `${s.start}+`));
      b.style.setProperty('--c', SEC_COLORS[i % SEC_COLORS.length]); return b;
    }));
    const forms = dn.formations.length > 0 && dn.dancers.length > 0;
    $('stageCard').hidden = !forms;
    if (forms) {
      const me = cur.me !== undefined ? cur.me : dn.studio.dancer || '';
      $('meSel').replaceChildren(h('option', { value: '' }, 'No one'), ...dn.dancers.map(x => h('option', { value: x.id }, x.name)));
      $('meSel').value = dn.dancers.some(x => x.id === me) ? me : '';
    }
    if (dn.studio.message) toast(dn.studio.message, 6000);
    danceTick();
  }
  function danceTick() {
    const dn = cur.dance, d = A.duration || cur.duration || 0, t = A.currentTime || 0, w = Dance.where(dn, t, d || 1e6);
    const key = `${w.eight}|${w.count}|${w.section}`;
    if (key !== lastWhere) {
      lastWhere = key;
      const sec = w.sections[w.section];
      $('dnSec').textContent = sec ? sec.name : '';
      $('dnEight').textContent = w.eight ? `8-count ${w.eight}${sec && w.sections.length > 1 ? ` · ${w.inSection} of the ${sec.name.toLowerCase()}` : ''}` : 'Before count 1';
      const c = $('dnCount'); c.textContent = w.count ? String(w.count) : '–'; c.classList.toggle('one', w.count === 1);
      if (!A.paused && window.SIMotion) SIMotion.pop(c);
      const note = w.eight ? String(dn.notes[w.eight] || dn.notes[String(w.eight)] || '').trim() : '', ly = Dance.lyricAt(dn, t);
      $('dnNote').hidden = !note && !ly; $('dnNote').replaceChildren(...(note ? [h('span', null, note)] : []), ...(ly ? [h('i', null, `♪ ${ly.text}`)] : []));
      if (w.section !== lastSec) { lastSec = w.section; document.querySelectorAll('#secChips .sec').forEach(b => b.classList.toggle('on', +b.dataset.i === w.section)); }
      document.querySelectorAll('#secChips .sec').forEach(b => { const s = w.sections[+b.dataset.i]; b.classList.toggle('looping', !!(loop && loopStage === 2 && Math.abs(loop.a - s.t0) < 0.05 && Math.abs(loop.b - s.t1) < 0.05)); });
    }
    if (!$('stageCard').hidden && !$('stageCard').classList.contains('folded')) drawStage(dn, w.beat);
  }
  function drawStage(dn, b) {
    const q = Math.round(b * 8) / 8, me = $('meSel').value, key = `${q}|${me}`;
    if (key === lastStage) return; lastStage = key;
    const st = StageCore.stageOf(dn), g = StageCore.geom(st, 'aud'), S = StageCore.stateAt(dn, Math.max(0, q)), F = dn.formations;
    const f = F[Math.max(0, S.idx)], n = S.moving ? F[S.next] : null;
    $('scName').textContent = n ? `to ${n.name}` : f ? f.name : '';
    let out = StageCore.svgStatic(dn, { view: 'aud', markerId: 'cp' });
    const dots = [];
    dn.dancers.forEach(x => {
      const p = S.pos[x.id]; if (!p) return;
      const [X, Y] = g.toS(p[0], p[1]), mine = x.id === me, dim = me && !mine;
      dots.push({ mine, s: `<g${dim ? ' opacity=".55"' : ''}><circle cx="${X.toFixed(1)}" cy="${Y.toFixed(1)}" r="${mine ? 11 : 8}" fill="${esc(x.color || '#19A7BC')}" stroke="${mine ? '#FFFFFF' : 'rgba(0,0,0,.45)'}" stroke-width="${mine ? 2.4 : 1}"/>`
        + (S.face && StageCore.usesFacing(dn) ? StageCore.svgFacing(g, X, Y, S.face[x.id] || 0, mine ? 11 : 8) : '')
        + `<text x="${X.toFixed(1)}" y="${(Y + (mine ? 24 : 20)).toFixed(1)}" text-anchor="middle" font-family="Inter, sans-serif" font-size="${mine ? 11 : 9}" font-weight="${mine ? 800 : 600}" fill="#FFFFFF" stroke="rgba(8,10,20,.7)" stroke-width="2.4" paint-order="stroke">${esc(x.name)}</text></g>` });
    });
    dots.sort((a, z) => a.mine - z.mine); // me on top
    $('stageSvg').innerHTML = out + dots.map(x => x.s).join('');
    $('stageSvg').setAttribute('viewBox', `${(g.left - 24).toFixed(0)} ${(g.top - 16).toFixed(0)} ${(g.right - g.left + 48).toFixed(0)} ${(g.bottom - g.top + 48).toFixed(0)}`); // just the floor and its labels
  }
  const esc = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('meSel').addEventListener('change', e => { if (!cur) return; cur.me = e.target.value; Store.save(cur); lastStage = ''; danceTick(); });
  $('stageFold').addEventListener('click', () => {
    const card = $('stageCard'), f = !card.classList.contains('folded'); card.classList.toggle('folded', f);
    $('stageFold').setAttribute('aria-expanded', String(!f)); try { localStorage.setItem('cp-stage-folded', f ? '1' : ''); } catch (_) {}
    lastStage = ''; if (!f && cur && cur.dance) danceTick();
  });
  try { if (localStorage.getItem('cp-stage-folded')) { $('stageCard').classList.add('folded'); $('stageFold').setAttribute('aria-expanded', 'false'); } } catch (_) {}
  function goTime(t) { const d = A.duration || 0; A.currentTime = clamp(t, 0, d || t); lastWhere = ''; tick(); if (cur && cur.dance) danceTick(); }
  // ‹ goes to count 1 of this 8-count, or of the one before when already near its start; › to the next one.
  function stepEight(dir) {
    if (!cur || !cur.dance) return; const dn = cur.dance, w = Dance.where(dn, A.currentTime || 0, A.duration || 1e6);
    const here = Math.max(1, w.eight), atStart = (A.currentTime || 0) - Dance.timeOfEight(dn, here) < 0.35;
    const e = dir > 0 ? (w.eight < 1 ? 1 : here + 1) : (atStart || w.eight < 1 ? here - 1 : here);
    goTime(e < 1 ? 0 : Dance.timeOfEight(dn, e));
  }
  $('eightPrev').addEventListener('click', () => stepEight(-1));
  $('eightNext').addEventListener('click', () => stepEight(1));
  // Tap a section to go there; tap the section you're in to loop it; tap it again to stop looping.
  function secTap(i) {
    if (!cur || !cur.dance) return;
    const S = Dance.sections(cur.dance, A.duration || cur.duration || 1e6), s = S[i]; if (!s) return;
    const w = Dance.where(cur.dance, A.currentTime || 0, A.duration || 1e6);
    const looping = loop && loopStage === 2 && Math.abs(loop.a - s.t0) < 0.05 && Math.abs(loop.b - s.t1) < 0.05;
    if (looping) { loop = null; loopStage = 0; cur.loop = null; A.setLoop(null); toast('Loop off.'); }
    else if (w.section === i && s.t1 - s.t0 > 1) {
      loop = { a: s.t0, b: s.t1 }; loopStage = 2; cur.loop = { ...loop }; A.setLoop(loop); goTime(s.t0);
      toast(`Looping the ${s.name.toLowerCase()}. Tap it again to stop.`);
    } else { goTime(s.t0); lastWhere = ''; return; }
    Store.save(cur); loopUi(); refreshSongs(); lastWhere = ''; danceTick();
  }

  /* ---------- speed ---------- */
  const CHIPS = [75, 85, 90, 100, 110, 120];
  $('speedChips').replaceChildren(...CHIPS.map(p => h('button', { type: 'button', class: 'chip mono', 'data-p': p, onclick: () => setSpeed(p / 100, true) }, `${p}%`)));
  function setSpeed(r, keep) {
    r = Math.round(clamp(r, 0.5, 1.5) * 100) / 100;
    Engine.setSpeed(r);
    $('speed').value = Math.round(r * 100); $('speedVal').textContent = `${Math.round(r * 100)}%`;
    $('speedNote').textContent = r === 1 ? 'Normal speed' : `${r < 1 ? 'Slower' : 'Faster'}, same pitch`;
    $('speedNote').classList.toggle('on', r !== 1); fillRange($('speed')); tags();
    document.querySelectorAll('#speedChips .chip').forEach(c => c.classList.toggle('on', +c.dataset.p === Math.round(r * 100)));
    if (keep && cur) { cur.speed = r; clearTimeout(setSpeed.t); setSpeed.t = setTimeout(() => { Store.save(cur); refreshSongs(); }, 400); }
  }
  $('speed').addEventListener('input', e => setSpeed(e.target.value / 100, true));
  $('slower').addEventListener('click', () => setSpeed(A.playbackRate - 0.01, true));
  $('faster').addEventListener('click', () => setSpeed(A.playbackRate + 0.01, true));

  /* ---------- compare ---------- */
  const cmp = $('compare');
  const cmpOn = e => { e.preventDefault(); Engine.setCompare(true); cmp.classList.add('on'); cmp.lastElementChild.textContent = 'No effects'; document.body.classList.add('comparing'); };
  const cmpOff = () => { Engine.setCompare(false); cmp.classList.remove('on'); cmp.lastElementChild.textContent = 'Original'; document.body.classList.remove('comparing'); };
  cmp.addEventListener('pointerdown', cmpOn); cmp.addEventListener('pointerup', cmpOff); cmp.addEventListener('pointercancel', cmpOff); cmp.addEventListener('pointerleave', cmpOff);

  /* ---------- Sound tab ---------- */
  function fillRange(inp) { const a = +inp.min, b = +inp.max; inp.style.setProperty('--p', `${((+inp.value - a) / (b - a)) * 100}%`); }
  function slider(o) {
    const val = h('span', { class: 'sv mono' });
    const inp = h('input', { type: 'range', min: o.min, max: o.max, step: o.step || 0.01, 'aria-label': o.label });
    const refresh = () => { const v = o.get(); inp.value = v; fillRange(inp); val.textContent = o.fmt ? o.fmt(v) : `${Math.round(v * 100)}%`; };
    inp.addEventListener('input', () => { o.set(+inp.value); refresh(); });
    refresh();
    const el = h('label', { class: 'slider' }, h('span', { class: 'sl-top' }, h('b', null, o.label), val), inp, o.desc ? h('small', { class: 'muted' }, o.desc) : null);
    el.refresh = refresh;
    return el;
  }
  function fxCard(key, on) {
    $(`${key}On`).checked = !!S[key].on;
    $(`fx${key[0].toUpperCase()}${key.slice(1)}`).classList.toggle('off', !S[key].on);
    $(`${key}On`).onchange = e => { S[key].on = e.target.checked; fxCard(key); applyFx(); };
  }
  // Moving a slider of an effect that's off turns it on, so the change can be heard.
  const wake = key => { if (!S[key].on) { S[key].on = true; fxCard(key); toast(`${{ fixer: 'Audio Fixer', verb: 'Mid Verb', wrap: 'Surround Wrap' }[key]} turned on.`); } };
  // The Audio Fixer and Mid Verb as in the SI Music Editor's Sound tab: tiles with a moving picture of what each does
  // (kit si-fx.js). Moving one of an effect that's off turns it on.
  const pct = v => `${Math.round(v * 100)}%`;
  const fxT = (key, art, o) => SIFx.tile({ key, art, min: 0, max: 1, step: 0.01, def: 0, fmt: pct, ...o });
  const fx1 = (k, art, label, desc, o = {}) => fxT(k, art, { label, desc, get: () => S.fixer[k] ?? (o.def || 0), set: v => { wake('fixer'); S.fixer[k] = v; S.fixer.preset = ''; presetSync(); applyFx(); }, ...o });
  const fixerSl = [
    fx1('weight', 'fixer.sub_amt', 'Weight', 'Deeper bass: an octave below plus its harmonics'),
    fx1('air', 'fixer.air_amt', 'Air', 'Sparkle and clarity on top'),
    fx1('glue', 'fixer.glue', 'Glue', 'Evens out loud and quiet parts', { def: 0.5 }),
    fx1('tone', 'fixer.tone', 'Tone', 'Tilts the overall balance', { min: -1, max: 1, step: 0.02, ends: ['Darker', 'Brighter'], fmt: v => Math.abs(v) < 0.01 ? 'even' : `${v > 0 ? '+' : '−'}${(Math.abs(v) * 4).toFixed(1)} dB` }),
    fx1('width', 'fixer.width', 'Width', 'Spreads the stereo image', { max: 2, def: 1, zeroAt: 0, fmt: v => v === 0 ? 'mono' : pct(v) }),
    fx1('depth', 'fixer.depth', 'Depth', 'Bass you can hear on small speakers')];
  const fixerLive = [
    fx1('clean', 'fixer.clean', 'Clean', 'Takes out rumble, hum and hiss'),
    fx1('smooth', 'fixer.smooth', 'Smooth', 'Softens harsh S sounds'),
    fx1('level', 'fixer.level', 'Level', 'Keeps every song about as loud as the last')];
  $('fixerSliders').replaceChildren(...fixerSl.map(t => t.el));
  $('fixerLive').replaceChildren(h('h4', null, 'Live tools', h('small', null, 'No delay. Each does nothing at 0%.')), ...fixerLive.map(t => t.el));
  fixerSl.push(...fixerLive);
  function presetSync() {
    const sel = $('fixerPreset');
    if (!sel.options.length) sel.replaceChildren(h('option', { value: '' }, 'Your own settings'), ...FX_PRESETS.map(p => h('option', { value: p.id }, p.name)));
    const p = FX_PRESETS.find(q => FX_KEYS.every(k => Math.abs((+S.fixer[k] || 0) - presetVals(q)[k]) < 0.006));
    sel.value = p ? p.id : '';
  }
  $('fixerPreset').addEventListener('change', e => {
    const p = FX_PRESETS.find(q => q.id === e.target.value); if (!p) return;
    Object.assign(S.fixer, presetVals(p), { preset: p.id }); wake('fixer');
    fixerSl.forEach(t => t.refresh()); applyFx(); toast(p.desc);
  });
  const vb1 = (k, art, label, desc, o) => fxT(k, art, { label, desc, get: () => S.verb[k] ?? o.def, set: v => { wake('verb'); S.verb[k] = v; applyFx(); }, ...o });
  $('verbSliders').replaceChildren(...[
    vb1('mix', 'verb.mix', 'Mix', 'How much room sound is added', { max: 0.5, def: 0.12 }),
    vb1('length', 'verb.length', 'Length', 'How long the room sound rings on', { min: 0.5, max: 4, step: 0.1, def: 1.4, fmt: v => `${(+v).toFixed(1)} s` }),
    vb1('predelay', 'verb.predelay', 'Pre-delay', 'The gap before it starts', { max: 200, step: 1, def: 20, fmt: v => `${Math.round(v)} ms` }),
    vb1('width', 'verb.width', 'Width', 'Stereo spread of the room sound', { max: 1.5, def: 1 }),
    vb1('lo', 'verb.lowcut', 'Low cut', 'Keeps the bass out of the room sound', { log: true, min: 100, max: 1000, step: 1, def: 300, fmt: v => `${Math.round(v)} Hz` }),
    vb1('hi', 'verb.highcut', 'High cut', 'Darker or brighter room sound', { log: true, min: 2000, max: 12000, step: 10, def: 5000, fmt: v => `${(v / 1000).toFixed(1)}k Hz` })].map(t => t.el));
  // the tiles' pictures move while the Sound tab is open, with the music while it plays
  const fxBins = new Uint8Array(512);
  (function fxArtLoop(ms) {
    requestAnimationFrame(fxArtLoop);
    if ($('vSound').hidden || !(document.getElementById('fxFixer').classList.contains('open') || document.getElementById('fxVerb').classList.contains('open'))) return;
    let live = null; const an = Engine.analyser;
    if (an && !A.paused) {
      an.getByteFrequencyData(fxBins); const hz = an.context.sampleRate / an.fftSize, band = (a, b) => { let s = 0, n = 0; for (let i = Math.max(1, Math.round(a / hz)); i < Math.min(fxBins.length, Math.round(b / hz)); i++) { s += fxBins[i]; n++; } return n ? s / n / 255 : 0; };
      const bass = band(30, 250), mid = band(250, 4000), high = band(4000, 14000); live = { bass, mid: Math.min(1, mid * 1.3), high: Math.min(1, high * 2), level: Math.max(bass, mid, high) };
    }
    FxArt.frame(ms, live);
  })(performance.now());
  $('wrapSliders').replaceChildren(
    slider({ label: 'Surround', desc: 'How much the sound wraps around the room', min: 0, max: 1, get: () => S.wrap.amount, set: v => { wake('wrap'); S.wrap.amount = v; applyFx(); } }),
    slider({ label: 'Behind', desc: 'Sound from behind you', min: 0, max: 1, get: () => S.wrap.rear, set: v => { wake('wrap'); S.wrap.rear = v; applyFx(); } }),
    slider({ label: 'Above', desc: 'Sound from above (the subtlest)', min: 0, max: 1, get: () => S.wrap.height, set: v => { wake('wrap'); S.wrap.height = v; applyFx(); } }));
  $('wrapSetup').replaceChildren(...WRAP_SETUPS.map(w => h('option', { value: w.id }, w.name)));
  $('wrapSetup').value = S.wrap.setup;
  const wrapHint = () => { $('wrapHint').textContent = (WRAP_SETUPS.find(w => w.id === S.wrap.setup) || WRAP_SETUPS[0]).hint; };
  $('wrapSetup').addEventListener('change', e => { S.wrap.setup = e.target.value; wrapHint(); applyFx(); });
  wrapHint();
  function fxVersions() {
    const list = Engine.effects();
    $('fxVersions').textContent = list.length ? list.map(e => `${e.name} ${e.version}${e.error ? ' (stopped)' : ''}`).join(' · ') + ' · from the StreamingIdiot plugins'
      : Engine.effectsError ? `The effects could not start: ${Engine.effectsError}` : 'Effects start when you first play a song.';
  }
  $('engineSel').value = Engine.mode;
  $('qualitySel').value = Engine.stretchQuality || (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'standard' : 'high');
  $('qualitySel').addEventListener('change', e => { Engine.setQuality(e.target.value); toast('Restarting the player with the new setting…', 3000); setTimeout(() => location.reload(), 900); });
  const engineHint = () => { $('engineHint').textContent = Engine.mode === 'simple' ? 'The phone\'s own player: no effects, and the speed change is the phone\'s.'
    : 'Songs play from memory at full precision. At 100% they play straight from the file\'s samples; other speeds use Signalsmith Stretch'
      + (Engine.stretchQuality ? ` (${Engine.stretchQuality === 'high' ? 'high quality' : 'standard setting'})` : '')
      + '. With every effect off nothing else touches the sound; with effects on, a safety limiter catches peaks.'
      + (Engine.ctx ? ` Output ${(Engine.ctx.sampleRate / 1000).toFixed(1).replace('.0', '')} kHz.` : ''); };
  engineHint();
  $('bufferSel').value = Engine.buffer || (/Android/i.test(navigator.userAgent) ? 'large' : 'normal');
  $('bufferSel').addEventListener('change', e => { Engine.setBuffer(e.target.value); toast('Restarting the player with the new setting…', 3000); setTimeout(() => location.reload(), 900); });
  // Skips since the player started, so a teacher can tell us if the music still breaks up, and on which setting.
  setInterval(() => {
    if ($('vSound').hidden) return;
    const st = Engine.stats(), el = $('skipHint');
    if (!st) { el.textContent = ''; return; }
    const ms = v => `${Math.round(v * 1000)} ms`;
    el.textContent = `Buffer ${ms(st.buffer)}${st.output ? `, speaker delay ${ms(st.output)}` : ''}. `
      + (st.skips ? `Gaps in the sound since the player started: ${st.skips} (${ms(st.skipTime)} in all).` : 'No gaps in the sound since the player started.')
      + (st.counted === 'clock' ? ' (counted from the clocks)' : '');
  }, 1000);
  $('fxFixer').hidden = $('fxVerb').hidden = $('fxWrap').hidden = $('flow').hidden = Engine.mode === 'simple';
  $('engineSel').addEventListener('change', e => { Engine.setMode(e.target.value); A.pause(); location.reload(); });
  ['fixer', 'verb', 'wrap'].forEach(k => fxCard(k));
  presetSync(); badge(); Engine.apply(engineSettings());

  /* ---------- start ---------- */
  refreshSongs().then(() => { if (songs[0]) load(songs[0], false); queueWaves(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Capacitor) navigator.serviceWorker.register('sw.js').catch(() => {});
  /* ---------- volume ---------- */
  let vol = 1, volBefore = 1;
  try { const v = parseFloat(localStorage.getItem('cp-volume')); if (isFinite(v)) vol = clamp(v, 0, 1); } catch (_) {}
  function setVol(v, keep = true) {
    vol = clamp(v, 0, 1); Engine.setMaster(vol);
    $('volume').value = Math.round(vol * 100); fillRange($('volume'));
    $('volVal').textContent = vol === 0 ? 'Muted' : `${Math.round(vol * 100)}%`;
    $('mute').classList.toggle('on', vol === 0); $('mute').setAttribute('aria-label', vol === 0 ? 'Unmute' : 'Mute');
    if (keep) try { localStorage.setItem('cp-volume', String(vol)); } catch (_) {}
    tags();
  }
  $('volume').addEventListener('input', e => setVol(e.target.value / 100));
  $('mute').addEventListener('click', () => { if (vol > 0) { volBefore = vol; setVol(0); } else setVol(volBefore || 0.8); });
  setVol(vol, false);

  /* ---------- effect cards open and close (remembered) ---------- */
  let openCards = [];
  try { openCards = JSON.parse(localStorage.getItem('cp-open') || '[]'); } catch (_) {}
  document.querySelectorAll('.fx').forEach(card => {
    const btn = card.querySelector('.fx-open');
    const set = o => { card.classList.toggle('open', o); btn.setAttribute('aria-expanded', String(o)); };
    set(openCards.includes(card.id));
    btn.addEventListener('click', () => {
      const o = !card.classList.contains('open'); set(o);
      openCards = openCards.filter(x => x !== card.id).concat(o ? [card.id] : []);
      try { localStorage.setItem('cp-open', JSON.stringify(openCards)); } catch (_) {}
    });
  });

  window.ClassPlayer = { S, Engine, load, engineSettings, setVol, get cur() { return cur; }, setSpeed, get songs() { return songs; } }; // for tests
  // the studio tools' shared motion (si-motion.js): sliders fill with teal, pages slide in
  if (window.SIMotion) { SIMotion.faders(); SIMotion.watchPages('.view'); }
  // the studio step bar: Music, Dance, Practise, Show. The Class Player is step 3.
  if (window.SIMotion && SIMotion.stepBar && document.getElementById('stepSlot')) {
    const add = () => addDance();
    document.getElementById('stepSlot').append(SIMotion.stepBar('practise', {
      music: { text: 'Your teacher makes and cuts the music in SI Music Editor, then makes the dance from it.', label: 'Add a .dance', run: add },
      dance: { text: 'Your teacher makes the counts and formations in the Choreography Workbook and sends you a .dance file. Add it here to practise.', label: 'Add a .dance', run: add },
      practise: { text: "You're here: step 3 of 4. Slow it down, loop a section and watch where you stand." },
      show: { text: 'On the night, the show computer plays every number in Recital Show Player.' }
    }));
  }
})();
