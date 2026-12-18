// SI Class Player – keeps the app itself on the phone so it opens with no internet (the songs are in IndexedDB).
const CACHE = 'class-player-v0.9.0';
const FILES = ['./', 'index.html', 'style.css', 'si-studio.css', 'js/si-motion.js', 'manifest.webmanifest', 'js/app.js', 'js/engine.js', 'js/store.js', 'js/fileinfo.js', 'js/dance.js', 'js/stagecore.js', 'js/si-chain-worklet.js', 'vendor/SignalsmithStretch.js',
  'modules/si-audio-fixer.wasm', 'modules/si-mid-verb.wasm', 'modules/si-room-eq.wasm',
  'fonts/archivo.woff2', 'fonts/inter.woff2', 'fonts/jetbrains-mono.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
