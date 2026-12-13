// Phone screenshots for the README: node tools/screenshots.js <folder with a few mp3s> <out folder>
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
(async () => {
  const [media, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
  const server = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })).newPage();
  await p.goto(`http://localhost:${server.address().port}/`);
  const shot = async n => { await p.waitForTimeout(350); await p.screenshot({ path: path.join(out, n), type: 'jpeg', quality: 88 }); };
  const order = ['Jazz Warm-up.mp3', 'Across the Floor - Turns.mp3', 'Petit Allegro.mp3', 'Cool-down Stretch.mp3'];
  await p.setInputFiles('#addFiles', order.map(f => path.join(media, f)));
  await p.waitForFunction(() => ClassPlayer.songs.length === 4 && ClassPlayer.songs.every(s => s.peaks), null, { timeout: 60000 });
  await p.evaluate(() => ClassPlayer.load(ClassPlayer.songs[1], false));
  await p.click('#play'); await p.waitForFunction(() => Engine.ready);
  await p.evaluate(() => { Engine.audio.currentTime = 31; });
  await p.click('#loopBtn'); await p.evaluate(() => { Engine.audio.currentTime = 47; }); await p.click('#loopBtn');
  await p.evaluate(() => { Engine.audio.currentTime = 39; });
  await p.click('#speedChips .chip[data-p="85"]');
  await p.waitForTimeout(1500); await p.evaluate(() => { document.getElementById('toast').hidden = true; });
  await shot('class-player-play.jpg');
  await p.click('.tabs button[data-v="vSongs"]'); await shot('class-player-songs.jpg');
  await p.click('.tabs button[data-v="vSound"]'); await shot('class-player-sound.jpg');
  await p.click('#fxWrap .switch'); await p.evaluate(() => { document.getElementById('toast').hidden = true; document.getElementById('fxWrap').scrollIntoView(); });
  await shot('class-player-surround.jpg');
  await b.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
