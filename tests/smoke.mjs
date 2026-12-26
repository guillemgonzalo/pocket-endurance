// Game smoke test in headless Chromium: it loads and doesn't crash.
//
//     npm run smoke [-- screenshots_dir]
//
// Serves the build (dist/, npm run build) on a free port, opens the game, goes through globe, race and every camera view, and fails
// (exit 1) on JavaScript errors, local files that don't load, black screens or a malformed web/public/updates.json.
// Leaves screenshots in the folder (test-results/ by default).
import {readFileSync, mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {preview} from 'vite';

const OUT = process.argv[2] || 'test-results';
const MAC = process.platform === 'darwin';
const SAVE = {
  money: 150000,
  points: 0,
  base: {n: 'Charlotte', cc: 'US', lat: 35.2, lon: -80.8, road: 900, ap: 'KCLT', apKm: 20, code: 'KCLT'},
  team: 'Smoke Racing',
  boss: 'Test Driver'
};
const errs = [];

function checkUpdates() {
  const ups = JSON.parse(readFileSync(new URL('../web/public/updates.json', import.meta.url), 'utf8'));
  for (const u of ups)
    if (
      !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(u.v) ||
      !u.changes?.length ||
      !u.changes.every(c => typeof c === 'string' && c)
    )
      errs.push(`updates.json: malformed entry ${u.v}`);
  const key = ups.map(u => u.v.split('.')[0] + String(u.v.split('.')[1]).padStart(6, '0'));
  if (key.some((k, i) => i && k >= key[i - 1]))
    errs.push('updates.json: duplicate or unsorted versions (newest at the top)');
}

/** The racing lines (npm run line) belong to this track and stay on its asphalt, a car's half width inside. */
function checkLines() {
  const read = f => readFileSync(new URL(f, import.meta.url), 'utf8'),
    {edge} = new Function('window', read('../web/public/terrain.js') + ';return window.TERRAIN')({});
  for (const [kind, {lat, v}] of Object.entries(JSON.parse(read('../web/src/line.json')))) {
    const off = lat.filter((x, i) => !(x >= edge[2 * i] + 0.84 && x <= edge[2 * i + 1] - 0.84)).length;
    if (off || 2 * lat.length !== edge.length || v.length !== lat.length || !v.every(x => x > 10 && x < 100))
      errs.push(`line.json: ${kind} leaves the track at ${off} points or is not for it: npm run line`);
  }
}

// via JS: without a GPU each frame takes ~1 s and Playwright's click times out
const click = (pg, sel) => pg.evaluate(s => document.querySelector(s).click(), sel);

async function shot(pg, name) {
  const png = await pg.screenshot({path: `${OUT}/${name}.png`, timeout: 90000});
  const sd = await pg.evaluate(async b64 => {
    const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    let s = 0,
      s2 = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      s += l;
      s2 += l * l;
    }
    const n = d.length / 4;
    return Math.sqrt(s2 / n - (s / n) ** 2);
  }, png.toString('base64'));
  if (sd < 8) errs.push(`${name}: blank screen`); // all one colour: nothing was drawn
}

checkUpdates();
checkLines();
mkdirSync(OUT, {recursive: true});
const server = await preview({preview: {port: 0, open: false}, logLevel: 'warn'});
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
// Mac: GPU via Metal (≈ 16 ms/frame). No GPU (CI Linux): SwiftShader on CPU (≈ 1 s/frame)
const b = await chromium.launch(
  MAC
    ? {channel: 'chromium', args: ['--use-angle=metal', '--ignore-gpu-blocklist']}
    : {args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']}
);
try {
  const pg = await b.newPage({viewport: MAC ? {width: 960, height: 600} : {width: 640, height: 400}}); // CPU: fewer pixels
  pg.on('pageerror', e => errs.push(`JS: ${e.message}`));
  pg.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errs.push(`console: ${m.text()}`); // network: "response"
  });
  pg.on('response', r => {
    if (r.url().startsWith(base) && r.status() >= 400) errs.push(`HTTP ${r.status()} ${r.url().slice(base.length)}`);
  });

  await pg.goto(base); // new game: step 1, name the team on a card over the globe
  await pg.waitForFunction('window.PE', null, {timeout: 20000});
  await pg.waitForTimeout(2500);
  await shot(pg, '1-new');
  if ((await pg.evaluate('PE.G.step')) !== 'team' || !(await pg.locator('#side.intro #tName').count()))
    errs.push('a new game does not start with the team card over the globe');

  await pg.evaluate(s => localStorage.setItem('pe-save', JSON.stringify(s)), SAVE);
  await pg.reload();
  await pg.waitForFunction('window.PE', null, {timeout: 20000});
  await pg.evaluate("PE.G.view = 'globe'; PE.renderAll()"); // globe, zoom in until tiles load
  await pg.mouse.move(300, 200);
  for (let i = 0; i < 25; i++) {
    await pg.mouse.wheel(0, -400);
    await pg.waitForTimeout(120);
  }
  await pg.waitForTimeout(2500);
  await shot(pg, '2-globe');
  await pg.evaluate("PE.G.step = 'base'; PE.G.site = true; PE.renderAll()"); // base step, 2nd part: the city map
  // the map itself, to the horizon (the loading screen is not up yet on the first frame)
  await pg.waitForFunction("PE.siteReady() && document.getElementById('load').hidden", null, {timeout: 120000});
  await shot(pg, '2-site');
  await pg.evaluate("PE.G.step = 'class'; PE.G.site = false; PE.renderAll()");
  await click(pg, '[data-ib=menu]');
  await pg.waitForTimeout(300);
  await shot(pg, '2-menu');
  await click(pg, '[data-m=""]');

  // race weekend: at the circuit, the sessions one by one and then the race
  await pg.evaluate("Object.assign(PE.G, {phase: 'arrived', view: 'track'}); PE.tickWeekend()");
  for (let i = 0; i < 3 && (await pg.locator('[data-skip]').count()); i++) await click(pg, '[data-skip]');
  await shot(pg, '3-weekend');
  if ((await pg.evaluate('PE.G.wk.done')) !== 3) errs.push('the weekend sessions did not run');
  await click(pg, '#cta');
  await pg.waitForTimeout(1500);
  for (const k of ['map', 'aerial', 'chase']) {
    await click(pg, `[data-vm=${k}]`);
    await pg.waitForTimeout(1200);
    await shot(pg, `3-${k}`);
    if (k !== 'map') await click(pg, '[data-reset]');
  }
  for (let i = await pg.evaluate('PE.TVS.length'); i--;) {
    await click(pg, '[data-vm=tv]');
    await pg.waitForTimeout(300);
  }
  await shot(pg, '4-tv');
  if ((await pg.evaluate('PE.G.phase')) !== 'race') errs.push('startRace did not start the race');
} finally {
  await b.close();
  await server.close();
}
console.log(errs.join('\n') || `OK: no errors (screenshots in ${OUT})`);
process.exit(errs.length ? 1 : 0);
