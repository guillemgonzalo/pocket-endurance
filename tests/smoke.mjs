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
    {edge, kerbs} = new Function('window', read('../web/public/terrain.js') + ';return window.TERRAIN')({}),
    n = edge.length / 2,
    // half a car inside the asphalt; on a kerb, its middle over the edge at most
    room = (side, i) => (kerbs.some(([d, a, b]) => d === side && (i - a + n) % n < (b - a + n) % n) ? -0.01 : 0.84);
  for (const [kind, {lat, v}] of Object.entries(JSON.parse(read('../web/src/line.json')))) {
    const off = lat.filter((x, i) => !(x >= edge[2 * i] + room(-1, i) && x <= edge[2 * i + 1] - room(1, i))).length;
    if (off || 2 * lat.length !== edge.length || v.length !== lat.length || !v.every(x => x > 10 && x < 100))
      errs.push(`line.json: ${kind} leaves the track at ${off} points or is not for it: npm run line`);
  }
}

/** Every car once round the track in one go, at its class's pace: no jumps in place or heading, on the asphalt, on time.
    The classes start mixed up, so they lap each other all the way, and no car may go through another. */
function lapOf() {
  const {cars, R, placeCars, VIS, lineOf, arcAt} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 121.5, GTD: 122},
    worst = {jump: 0, turn: 0, off: 0, late: 0, through: 0},
    // units, degrees a second from one frame to the next, units, seconds, units inside another car (they are 1.2 wide)
    limit = {jump: 0.1, turn: 8, off: 2, late: 4, through: 0.35},
    // how deep two cars as drawn, 2.9 × 1.2, are into each other
    deep = (a, b) => {
      const d = [b.position.x - a.position.x, b.position.z - a.position.z];
      if (Math.hypot(...d) > 3.2) return 0;
      const axes = [a, b].flatMap(({rotation: {y}}) => [
          [Math.cos(y), -Math.sin(y), 1.45],
          [Math.sin(y), Math.cos(y), 0.6]
        ]),
        on = (u, w) => Math.abs(u[0] * w[0] + u[1] * w[1]);
      return Math.min(...axes.map(u => axes.reduce((m, w) => m + on(u, w) * w[2], -on(u, d))));
    },
    kept = cars.map(({c}) => ({...c})),
    wrap = (x, n) => x - Math.round(x / n) * n,
    was = new Map(),
    t = R.t,
    dt = 1 / 60,
    n = TERRAIN.loop.length / 2;
  R.t = 100;
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, stop: null, in: false, dnf: false, dist: ((i * 7919) % cars.length) / cars.length})
  );
  VIS.clear();
  for (let s = 0; s < 125 * 60; s++) {
    for (const {c} of cars) c.dist = (c.dist + dt / base[c.cls] + 1) % 1;
    placeCars(dt);
    for (const {c, g} of cars) {
      const {x, z} = g.position,
        h = -g.rotation.y,
        v = VIS.get(c),
        m = was.get(c),
        rate = m ? (wrap(h - m.h, 2 * Math.PI) / dt) * 57.3 : 0;
      was.set(c, {x, z, h, rate});
      if (s < 300) continue; // they settle down first
      const i = Math.floor(v.a),
        see = (k, y) => (worst[k] = Math.max(worst[k], y || 0));
      if (!isFinite(x + z + h)) return ['a car is nowhere'];
      see('jump', Math.abs(Math.hypot(x - m.x, z - m.z) - v.v * dt));
      see('turn', Math.abs(rate - m.rate));
      see('off', Math.max(TERRAIN.edge[2 * i] - v.lat, v.lat - TERRAIN.edge[2 * i + 1]));
      for (const {g: o} of s % 3 ? [] : cars) if (o !== g) see('through', deep(g, o));
      see('late', Math.abs(wrap((v.a - arcAt(lineOf(c.cls), c.dist)) / n, 1)) * base[c.cls]);
    }
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  R.t = t;
  VIS.clear();
  return Object.keys(limit)
    .filter(k => worst[k] > limit[k])
    .map(k => `${k} ${worst[k].toFixed(2)}, over ${limit[k]}`);
}

/* Yellow flag: a mixed pack running two by two falls in line within 25 s, then does a lap with nobody beside anybody.
   A minute in, some are waved past the queue: they go by on its left, and nobody jumps across the track. */
function yellow() {
  const {cars, R, placeCars, VIS} = window.PE,
    kept = cars.map(({c}) => ({...c})),
    {t, caut, sc} = R,
    dt = 1 / 60,
    n = TERRAIN.loop.length / 2,
    unit = 5917 / 1.607 / n; // units a point
  let beside = 0,
    wrong = 0,
    passes = 0,
    quick = 0;
  const was = new Map();
  VIS.clear();
  R.t = 100;
  for (let s = 0; s < 255 * 60; s++) {
    const green = s < 600;
    R.caut = green ? [] : [[0, 1000]];
    R.sc = 0.6025 + Math.min(s, 600) * (dt / 120) + Math.max(0, s - 600) * (dt / 220);
    cars.forEach(({c}, i) => {
      const k = (i * 23) % cars.length, // place in the queue
        dist =
          0.6 - (green ? k - (k % 2) : k) * 0.0025 + Math.min(s, 600) * (dt / 120) + Math.max(0, s - 600) * (dt / 220),
        gain = k % 9 === 4 ? Math.max(0, s - 3600) * dt * (1 / 170 - 1 / 220) : 0,
        wave = gain > 0 && gain < (k + 1.01) * 0.0025;
      Object.assign(c, {pit: 0, stop: null, in: false, dnf: false, wave, dist: (dist + gain) % 1});
    });
    placeCars(dt);
    if (s < 35 * 60 || s % 6) continue;
    const at = cars.map(({c}) => ({...VIS.get(c), wave: VIS.get(c).by}));
    at.forEach((a, i) => {
      quick = Math.max(quick, Math.abs(a.lat - (was.get(i) ?? a.lat)) / 0.1); // units/s across the track
      was.set(i, a.lat);
      for (const b of at.slice(i + 1)) {
        if (Math.abs(a.a - b.a - Math.round((a.a - b.a) / n) * n) * unit >= 2.5) continue;
        if (a.wave === b.wave) beside++;
        else {
          passes++;
          wrong += a.wave ? a.lat > b.lat : b.lat > a.lat;
        }
      }
    });
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  Object.assign(R, {t, caut, sc});
  VIS.clear();
  return [
    beside && `${beside} times side by side under yellow`,
    wrong && `${wrong} times waved past the queue on the right`,
    !passes && 'nobody waved past the queue',
    quick > 6.5 && `a car crossing the track at ${quick.toFixed(1)} units/s under yellow`
  ].filter(Boolean);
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

/** A page of its own on the game, with the saved team already in it (null = a new player). */
async function open(save) {
  const cx = await b.newContext({
    viewport: MAC ? {width: 960, height: 600} : {width: 640, height: 400}, // CPU: fewer pixels
    storageState: {
      cookies: [],
      origins: save ? [{origin: base, localStorage: [{name: 'pe-save', value: JSON.stringify(save)}]}] : []
    }
  });
  const pg = await cx.newPage();
  pg.on('pageerror', e => errs.push(`JS: ${e.message}`));
  pg.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errs.push(`console: ${m.text()}`); // network: "response"
  });
  pg.on('response', r => {
    if (r.url().startsWith(base) && r.status() >= 400) errs.push(`HTTP ${r.status()} ${r.url().slice(base.length)}`);
  });
  await pg.goto(base);
  await pg.waitForFunction('window.PE', null, {timeout: 20000});
  return pg;
}

/** Step 1 of a new game: name the team on a card over the globe. */
async function newGame() {
  const pg = await open(null);
  await pg.waitForTimeout(2500);
  await shot(pg, '1-new');
  if ((await pg.evaluate('PE.G.step')) !== 'team' || !(await pg.locator('#side.intro #tName').count()))
    errs.push('a new game does not start with the team card over the globe');
}

/** The globe, zooming in until its tiles load. */
async function globe() {
  const pg = await open(SAVE);
  await pg.evaluate("PE.G.view = 'globe'; PE.renderAll()");
  await pg.mouse.move(300, 200);
  for (let i = 0; i < 25; i++) {
    await pg.mouse.wheel(0, -400);
    await pg.waitForTimeout(120);
  }
  await pg.waitForTimeout(2500);
  await shot(pg, '2-globe');
}

/** Base step, 2nd part: the city map, and out of it to the menu. */
async function city() {
  const pg = await open(SAVE);
  await pg.evaluate("PE.G.view = 'globe'; PE.G.step = 'base'; PE.G.site = true; PE.renderAll()");
  // the map itself, to the horizon (the loading screen is not up yet on the first frame)
  await pg.waitForFunction("PE.siteReady() && document.getElementById('load').hidden", null, {timeout: 120000});
  await shot(pg, '2-site');
  await pg.evaluate("PE.G.step = 'class'; PE.G.site = false; PE.renderAll()");
  await click(pg, '[data-ib=menu]');
  await pg.waitForTimeout(300);
  await shot(pg, '2-menu');
  await click(pg, '[data-m=""]');
}

/** Race weekend: at the circuit, the sessions one by one, then the race in every view and a lap of all the cars. */
async function weekend() {
  const pg = await open(SAVE);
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
  for (const e of await pg.evaluate(lapOf)) errs.push(`cars: ${e}`);
  for (const e of await pg.evaluate(yellow)) errs.push(`cars: ${e}`);
}

try {
  // each on its own page, all at once
  await Promise.all(
    [newGame, globe, city, weekend].map(async part => {
      const t = Date.now();
      await part().catch(e => errs.push(`${part.name}: ${e.message}`)); // the others still get to finish
      console.log(`${part.name} ${((Date.now() - t) / 1000).toFixed(1)} s`);
    })
  );
} finally {
  await b.close();
  await server.close();
}
console.log(errs.join('\n') || `OK: no errors (screenshots in ${OUT})`);
process.exit(errs.length ? 1 : 0);
