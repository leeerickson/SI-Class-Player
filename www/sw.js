// SI Class Player – keeps the app itself on the phone so it opens with no internet (the songs are in IndexedDB).
const CACHE = 'class-player-v0.15.1';
const FILES = ['./', 'index.html', 'style.css', 'si-studio.css', 'js/si-motion.js', 'js/si-fx.js', 'si-fx.css', 'manifest.webmanifest', 'js/app.js', 'js/engine.js', 'js/store.js', 'js/fileinfo.js', 'js/dance.js', 'js/si-processed.js', 'js/si-files.js', 'js/stagecore.js', 'js/si-chain-worklet.js', 'vendor/SignalsmithStretch.js',
  'modules/si-audio-fixer.wasm', 'modules/si-mid-verb.wasm', 'modules/si-room-eq.wasm',
  'fonts/archivo.woff2', 'fonts/inter.woff2', 'fonts/jetbrains-mono.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
const SHARED = 'class-player-shared'; // files shared to the installed app (Android "Share"), until the page takes them
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== SHARED).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.origin === location.origin && u.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      let n = 0;
      try {
        const form = await e.request.formData(), c = await caches.open(SHARED);
        for (const f of form.getAll('files')) if (f && f.name) { await c.put(`shared/${Date.now()}-${n++}`, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) } })); }
      } catch (_) {}
      return Response.redirect(`./?shared=${n}`, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
