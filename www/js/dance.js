// SI Class Player – .dance files (see DANCE-FORMAT.md): a dance from the Choreography Workbook or the SI Music Editor,
// opened for practice. Reads the zip (project.json + media/audio.*), and works out where in the dance a moment of the
// song is: which section, 8-count and count. Nothing here changes the dance.
'use strict';
const Dance = (() => {
  /* ---------- the zip ---------- */
  // A small zip reader: the central directory, then each entry stored (0) or deflated (8, through the browser's own
  // DecompressionStream). Enough for .dance files, which only hold a few entries.
  async function unzip(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let e = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not a zip file');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const td = new TextDecoder(), out = new Map();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('broken zip file');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = td.decode(buf.subarray(p + 46, p + 46 + nl));
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      out.set(name, { method, data: buf.subarray(start, start + csize) });
      p += 46 + nl + xl + cl;
    }
    return out;
  }
  async function inflate(entry) {
    if (entry.method === 0) return new Blob([entry.data]);
    if (entry.method !== 8) throw new Error('this zip uses a packing the app can\'t read');
    if (typeof DecompressionStream === 'undefined') throw new Error('this phone is too old to open .dance files');
    return new Response(new Blob([entry.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }
  const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm', mp4: 'audio/mp4' };
  const isDance = f => /\.dance$/i.test(f.name || '');

  // -> { dance (what the player keeps), title, audio: Blob|null, audioName }
  async function read(file) {
    const z = await unzip(file), pj = z.get('project.json');
    if (!pj) throw new Error('there is no dance in this file');
    const data = JSON.parse(await (await inflate(pj)).text());
    const p = data && data.project;
    if (!p || typeof p !== 'object') throw new Error('there is no dance in this file');
    let audio = null, audioName = '';
    for (const [name, entry] of z) {
      const m = /^media\/audio\.([a-z0-9]+)$/i.exec(name);
      if (m) { const b = await inflate(entry), type = AUDIO_TYPES[m[1].toLowerCase()] || 'audio/mpeg'; audio = new Blob([b], { type }); audioName = (p.audio && p.audio.name) || name; break; }
    }
    return { dance: keep(data), title: p.title || file.name.replace(/\.dance$/i, ''), audio, audioName };
  }
  // The parts of the dance the player uses; the waveform peaks are left out (the player makes its own).
  function keep(data) {
    const p = data.project, num = (v, d) => (isFinite(+v) && +v > 0 ? +v : d);
    let beats = Array.isArray(p.beats) ? p.beats.map(Number) : null;
    if (!beats && data.si && Array.isArray(data.si.beats)) { // from the SI Music Editor: the beats from count 1 on
      const off = +p.offset || 0; beats = data.si.beats.map(Number).filter(x => isFinite(x) && x >= off - 0.002);
    }
    if (beats && (beats.length < 8 || beats.some((x, i) => i && !(x > beats[i - 1])))) beats = null;
    const studio = data.studio && typeof data.studio === 'object' ? data.studio : {};
    const SIP = typeof SIProcessed !== 'undefined' ? SIProcessed : null;
    return {
      processed: SIP ? SIP.normalize(p.audio && p.audio.processed) : null,
      uid: p.uid || '', updated: +p.updated || 0, title: p.title || '', style: p.style || '',
      bpm: num(p.bpm, 120), offset: +p.offset || 0, beats, phrase: num(p.phrase, 8),
      sections: Array.isArray(p.sections) && p.sections.length ? p.sections.filter(s => s && s.name).map(s => ({ name: String(s.name), start: Math.max(1, Math.round(+s.start || 1)) })) : [],
      notes: p.notes && typeof p.notes === 'object' ? p.notes : {},
      dancers: Array.isArray(p.dancers) ? p.dancers : [], formations: Array.isArray(p.formations) ? p.formations : [],
      props: Array.isArray(p.props) ? p.props : [], stage: p.stage && typeof p.stage === 'object' ? p.stage : null,
      lyrics: data.si && Array.isArray(data.si.lyrics) ? data.si.lyrics.filter(l => l && l.text).map(l => ({ t: +l.t || 0, text: String(l.text) })) : [],
      key: data.si && data.si.key ? String(data.si.key) : '',
      studio: { kind: ['teacher', 'student', 'show'].includes(studio.kind) ? studio.kind : 'teacher', from: studio.from || (data.si ? 'si-music-editor' : 'choreo-workbook'), teacher: studio.teacher || '', dancer: studio.dancer || '', message: studio.message || '' }
    };
  }

  /* ---------- counts ---------- */
  // Beat b (0 = count 1 of the first 8-count) and the time it falls on. Exact beats win over the tempo, so songs that
  // change tempo keep their counts; past either end the edge spacing carries on.
  function grid(d) {
    const B = d.beats;
    if (!B) { const L = 60 / d.bpm; return { beatAt: t => (t - d.offset) / L, timeOfBeat: b => d.offset + b * L }; }
    const n = B.length, first = B[1] - B[0], last = B[n - 1] - B[n - 2];
    return {
      timeOfBeat(b) { if (b <= 0) return B[0] + b * first; if (b >= n - 1) return B[n - 1] + (b - (n - 1)) * last; const i = Math.floor(b); return B[i] + (b - i) * (B[i + 1] - B[i]); },
      beatAt(t) {
        if (t <= B[0]) return (t - B[0]) / first; if (t >= B[n - 1]) return n - 1 + (t - B[n - 1]) / last;
        let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (B[m] <= t) lo = m; else hi = m; }
        return lo + (t - B[lo]) / (B[lo + 1] - B[lo]);
      }
    };
  }
  const grids = new WeakMap();
  const gridOf = d => { let g = grids.get(d); if (!g) grids.set(d, g = grid(d)); return g; };
  const beatAt = (d, t) => gridOf(d).beatAt(t);
  const timeOfBeat = (d, b) => gridOf(d).timeOfBeat(b);
  const timeOfEight = (d, e) => timeOfBeat(d, (e - 1) * d.phrase);
  // Sections with their times; the last runs to the end of the song.
  function sections(d, dur) {
    const S = d.sections.length ? d.sections : [{ name: 'Dance', start: 1 }];
    return S.map((s, i) => ({ name: s.name, start: s.start, end: S[i + 1] ? S[i + 1].start - 1 : null, t0: i === 0 ? 0 : Math.max(0, timeOfEight(d, s.start)), t1: S[i + 1] ? timeOfEight(d, S[i + 1].start) : dur }));
  }
  // Where the dance is at time t: 8-count (1 = first; 0 = before it), count (1..phrase), section index.
  function where(d, t, dur) {
    const b = beatAt(d, t), bi = Math.floor(b + 1e-6), eight = Math.floor(bi / d.phrase) + 1, count = ((bi % d.phrase) + d.phrase) % d.phrase + 1;
    const S = sections(d, dur); let si = 0; while (si + 1 < S.length && t >= S[si + 1].t0 - 1e-3) si++;
    return { beat: b, eight: b < 0 ? 0 : eight, count: b < 0 ? 0 : count, section: si, sections: S, inSection: b < 0 ? 0 : eight - S[si].start + 1 };
  }
  // The lyric line being sung at t, if the dance has lyrics.
  function lyricAt(d, t) { let l = null; for (const x of d.lyrics) { if (x.t <= t + 0.05) l = x; else break; } return l; }

  return { isDance, read, keep, unzip, grid, beatAt, timeOfBeat, timeOfEight, sections, where, lyricAt };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Dance;
