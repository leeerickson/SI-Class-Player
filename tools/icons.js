// Renders the app icons (PNG) from www/icons/*.svg with Chrome, for the web app, Android and iOS: node tools/icons.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const R = (...p) => path.join(__dirname, '..', ...p);
const AND = R('android/app/src/main/res');
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const p = await b.newPage();
  async function render(svg, size, out, round) {
    const src = 'data:image/svg+xml;base64,' + fs.readFileSync(R('www/icons', svg)).toString('base64');
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>html,body{margin:0;background:transparent}img{display:block${round ? ';border-radius:50%' : ''}}</style><img src="${src}" width="${size}" height="${size}">`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await p.screenshot({ path: out, omitBackground: true });
  }
  for (const s of [180, 192, 512]) await render('icon.svg', s, R('www/icons', `icon-${s}.png`));
  await render('icon-maskable.svg', 512, R('www/icons', 'icon-maskable-512.png'));
  if (fs.existsSync(AND)) for (const [d, k] of Object.entries(DENS)) {
    await render('icon.svg', 48 * k, path.join(AND, `mipmap-${d}/ic_launcher.png`));
    await render('icon-maskable.svg', 48 * k, path.join(AND, `mipmap-${d}/ic_launcher_round.png`), true);
    await render('icon-foreground.svg', 108 * k, path.join(AND, `mipmap-${d}/ic_launcher_foreground.png`));
  }
  const ios = R('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
  if (fs.existsSync(path.dirname(ios))) await render('icon-maskable.svg', 1024, ios);
  await b.close();
})();
