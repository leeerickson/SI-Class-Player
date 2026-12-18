// Renders the app icons (PNG) and splash screens with Chrome, for the web app, Android and iOS: node tools/icons.js
// The SVGs come from the studio icon family (tools/studio-icons.js: teal lead strip, music note, step 3 of 4).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const R = (...p) => path.join(__dirname, '..', ...p);
const AND = R('android/app/src/main/res');
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const Studio = require('./studio-icons.js');
(async () => {
  fs.writeFileSync(R('www/icons/icon.svg'), Studio.tile('class'));
  fs.writeFileSync(R('www/icons/icon-maskable.svg'), Studio.maskable('class'));
  fs.writeFileSync(R('www/icons/icon-foreground.svg'), Studio.foreground('class'));
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const p = await b.newPage();
  async function render(svg, size, out, round) {
    const src = 'data:image/svg+xml;base64,' + (svg.startsWith('<') ? Buffer.from(svg) : fs.readFileSync(R('www/icons', svg))).toString('base64');
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>html,body{margin:0;background:transparent}img{display:block${round ? ';border-radius:50%' : ''}}</style><img src="${src}" width="${size}" height="${size}">`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await p.screenshot({ path: out, omitBackground: true });
  }
  for (const s of [180, 192, 512]) await render('icon.svg', s, R('www/icons', `icon-${s}.png`));
  await render('icon-maskable.svg', 512, R('www/icons', 'icon-maskable-512.png'));
  if (fs.existsSync(AND)) for (const [d, k] of Object.entries(DENS)) {
    await render(48 * k < 64 ? Studio.tile('class', { nodots: true }) : 'icon.svg', 48 * k, path.join(AND, `mipmap-${d}/ic_launcher.png`));
    await render(48 * k < 96 ? Studio.maskable('class', 0.8, { nodots: true }) : 'icon-maskable.svg', 48 * k, path.join(AND, `mipmap-${d}/ic_launcher_round.png`), true);
    await render('icon-foreground.svg', 108 * k, path.join(AND, `mipmap-${d}/ic_launcher_foreground.png`));
  }
  const ios = R('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
  if (fs.existsSync(path.dirname(ios))) await render('icon-maskable.svg', 1024, ios);
  // Splash screens (Android drawable*/splash.png, iOS Splash.imageset): keep each file's size, navy, the art in the middle.
  const splash = async f => {
    const buf = fs.readFileSync(f), w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), s = Math.round(Math.min(w, h) * 0.42);
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(`<style>html,body{margin:0;background:#1A1F33;width:${w}px;height:${h}px;display:grid;place-items:center}</style><svg viewBox="0 0 512 512" width="${s}" height="${s}">${Studio.art('class')}</svg>`);
    await p.screenshot({ path: f });
  };
  if (fs.existsSync(AND)) for (const d of fs.readdirSync(AND).filter(n => n.startsWith('drawable'))) { const f = path.join(AND, d, 'splash.png'); if (fs.existsSync(f)) await splash(f); }
  const iosSplash = R('ios/App/App/Assets.xcassets/Splash.imageset');
  if (fs.existsSync(iosSplash)) for (const f of fs.readdirSync(iosSplash).filter(n => n.endsWith('.png'))) await splash(path.join(iosSplash, f));
  await b.close();
})();
