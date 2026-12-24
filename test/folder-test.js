// SI Class Player on Android: the shared SI Dance Files folder, with a stand-in for the SIDanceFolder plugin
// (android/.../SIDanceFolderPlugin.java). Allow the folder once, list it, add a .dance from it, Look elsewhere.
// Run: node test/folder-test.js   (CHROME=/path/to/chrome to use another browser)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const dance = fs.readFileSync(path.join(__dirname, 'media/spotlight.dance')).toString('base64');
let fail = 0;
const ok = (c, msg) => { console.log(c ? '  ok  ' : '  FAIL', msg); if (!c) fail++; };

(async () => {
  const server = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  }).listen(0);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(b64 => {
    const folder = { 'Spotlight - Maya.dance': b64 }; let allowed = false; window.__asked = 0;
    const SIDanceFolder = {
      status: async () => ({ allowed, name: 'SI Dance Files' }),
      allow: async () => { window.__asked++; allowed = true; return { allowed, name: 'SI Dance Files' }; },
      list: async () => ({ name: 'SI Dance Files', files: Object.keys(folder).map(n => ({ name: n.replace(/\.dance$/, ''), uri: 'content://x/tree/d/document/' + encodeURIComponent(n), folder: '', size: atob(folder[n]).length, mtime: Date.now() })) }),
      read: async ({ uri, offset, length }) => { const all = atob(folder[decodeURIComponent(uri.split('/').pop())]), t = all.slice(offset, offset + length); return { data: btoa(t), done: offset + t.length >= all.length }; },
      write: async () => ({})
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', registerPlugin: n => n === 'SIDanceFolder' ? SIDanceFolder : new Proxy({}, { get: () => async () => ({}) }), Plugins: {} };
  }, dance);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.click('.tabs button[data-v="vSongs"]');
  ok(await page.isVisible('#addDance'), 'on Android, Songs has an Add a .dance button');
  await page.click('#addDance');
  await page.waitForSelector('dialog.si-files [data-a="allow"]', { timeout: 5000 });
  ok(/once/.test(await page.textContent('dialog.si-files')), 'the first time it asks to allow the SI Dance Files folder once');
  await page.click('dialog.si-files [data-a="allow"]');
  await page.waitForSelector('dialog.si-files .si-files-row', { timeout: 5000 });
  ok((await page.textContent('dialog.si-files .si-files-row')).includes('Spotlight - Maya'), 'then it lists the .dance files in the folder');
  await page.dblclick('dialog.si-files .si-files-row');
  await page.waitForFunction(() => ClassPlayer.songs.some(s => s.dance), null, { timeout: 10000 });
  ok(true, 'a .dance from the folder is added');
  await page.click('#stepSlot [data-step=dance]'); await page.waitForTimeout(150); await page.click('.si-step-card .si-step-go');
  await page.waitForSelector('dialog.si-files .si-files-row', { timeout: 5000 });
  ok(await page.evaluate(() => window.__asked) === 1, "the step bar's Add a .dance uses the folder too, and the folder is only asked for once");
  const picker = page.waitForEvent('filechooser', { timeout: 5000 }).then(() => true).catch(() => false);
  await page.click('dialog.si-files [data-a="browse"]');
  ok(await picker, '"Look elsewhere…" opens the phone\'s own picker');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
