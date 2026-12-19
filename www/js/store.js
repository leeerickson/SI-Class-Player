// SI Class Player – the song list, kept on the phone in IndexedDB (the music files and each song's speed, loop and
// waveform), so class music plays with no internet.
'use strict';
const Store = (() => {
  let dbp = null;
  // Where IndexedDB isn't allowed (some embedded viewers), songs are kept in memory until the page closes.
  const mem = { songs: new Map(), files: new Map() };
  let memOnly = false;
  function db() {
    if (dbp) return dbp;
    let idb = null; try { idb = window.indexedDB; } catch (_) {}
    if (!idb) { memOnly = true; return (dbp = Promise.resolve(null)); }
    dbp = new Promise((res, rej) => {
      const r = idb.open('si-class-player', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('songs', { keyPath: 'id' }); // info: name, duration, speed, loop, peaks, order
        d.createObjectStore('files');                    // id -> Blob
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch(() => { memOnly = true; return null; });
    return dbp;
  }
  const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function list() {
    const d = await db();
    if (memOnly) return [...mem.songs.values()].sort((a, b) => a.order - b.order);
    const all = await req(d.transaction('songs').objectStore('songs').getAll());
    return all.sort((a, b) => a.order - b.order);
  }
  async function add(file, order) {
    const d = await db();
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const song = { id, name: file.name.replace(/\.[a-z0-9]{2,5}$/i, ''), type: file.type, size: file.size, added: Date.now(), order, speed: 1, loop: null, peaks: null, duration: 0 };
    if (memOnly) { mem.songs.set(id, song); mem.files.set(id, file); return song; }
    const t = d.transaction(['songs', 'files'], 'readwrite');
    t.objectStore('files').put(file.slice(0, file.size, file.type || 'audio/mpeg'), id);
    t.objectStore('songs').put(song);
    await done(t);
    return song;
  }
  // A dance from a .dance file (Dance.read): a song with its counts, sections and formations. A dance already in the
  // app (the same uid) is updated instead of added again; its speed and loop stay. audio may be null (a "plan only"
  // copy): then the song waits for its music.
  async function addDance(r, order) {
    const all = await list(), old = r.dance.uid && all.find(s => s.dance && s.dance.uid === r.dance.uid);
    if (old) {
      old.dance = r.dance; old.name = r.title || old.name;
      if (r.audio) { old.needsAudio = false; old.peaks = null; old.duration = 0; old.fmt = ''; delete old.fileFx; await setFile(old.id, r.audio); }
      await save(old); return { song: old, updated: true };
    }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const song = { id, name: r.title, type: r.audio ? r.audio.type : '', size: r.audio ? r.audio.size : 0, added: Date.now(), order, speed: 1, loop: null, peaks: null, duration: 0, dance: r.dance, needsAudio: !r.audio };
    await save(song); if (r.audio) await setFile(id, r.audio);
    return { song, updated: false };
  }
  async function setFile(id, blob) {
    const d = await db(); if (memOnly) { mem.files.set(id, blob); return; }
    const t = d.transaction('files', 'readwrite');
    t.objectStore('files').put(blob, id); await done(t);
  }
  async function save(song) {
    const d = await db(); if (memOnly) { mem.songs.set(song.id, song); return; }
    const t = d.transaction('songs', 'readwrite');
    t.objectStore('songs').put(song); await done(t);
  }
  async function file(id) {
    const d = await db(); if (memOnly) return mem.files.get(id);
    return req(d.transaction('files').objectStore('files').get(id));
  }
  async function remove(id) {
    const d = await db(); if (memOnly) { mem.songs.delete(id); mem.files.delete(id); return; }
    const t = d.transaction(['songs', 'files'], 'readwrite');
    t.objectStore('songs').delete(id); t.objectStore('files').delete(id); await done(t);
  }
  // Ask the phone to keep the songs even when space runs low.
  function persist() { try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {} }
  return { list, add, addDance, setFile, save, file, remove, persist, get memoryOnly() { return memOnly; } };
})();
