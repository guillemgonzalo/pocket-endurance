// The bridges of the 3D map, checked in many cities: node tests/bridges.mjs [city …] (with npm run serve on :8000).
// Counts per city: roads cut by the tiles whose whole line was not found, roads that meet at different heights,
// bridges that cross another road at its height, steps where two chunks meet, slopes no road has.
import {chromium} from 'playwright';

const CITIES = process.argv.slice(2);
if (!CITIES.length)
  CITIES.push(
    'Atlanta',
    'Los Angeles',
    'Madrid',
    'Tokyo',
    'Paris',
    'Rio de Janeiro',
    'Rotterdam',
    'Istanbul',
    'Sydney'
  );
const AT_ONCE = 3;

/** In the page: measure every full chunk loaded. */
function measure() {
  const cs = [...PE.chunks.values()].filter(c => c.Y && c.roads && !c.lite),
    out = {
      chunks: cs.length,
      roads: 0,
      raised: 0,
      lost: 0,
      joints: 0,
      crossings: 0,
      seams: 0,
      across: 0,
      steep: 0,
      where: []
    },
    say = (what, x, y, z, more) => {
      out[what]++;
      if (out.where.filter(w => w[0] === what).length < 6)
        out.where.push([what, +x.toFixed(1), +y.toFixed(2), +z.toFixed(1), more]);
    },
    grids = new Map(),
    ends14 = o => {
      const m = new Map();
      for (const {p} of o.roads)
        for (const j of [0, p.length - 3]) {
          const k = `${Math.round(p[j] / 0.05)},${Math.round(p[j + 2] / 0.05)}`;
          (m.get(k) || m.set(k, []).get(k)).push([p[j], p[j + 1], p[j + 2]]);
        }
      return m;
    };
  const cells = (p, i, f) => {
    const [x0, x1] = [p[i * 3 - 3], p[i * 3]].sort((a, b) => a - b),
      [z0, z1] = [p[i * 3 - 1], p[i * 3 + 2]].sort((a, b) => a - b);
    for (let x = Math.floor(x0 / 4); x <= Math.floor(x1 / 4); x++)
      for (let z = Math.floor(z0 / 4); z <= Math.floor(z1 / 4); z++) f(`${x},${z}`);
  };
  for (const c of cs) {
    const g = new Map();
    for (const l of c.roads)
      for (let i = 1; i < l.p.length / 3; i++) cells(l.p, i, k => (g.get(k) || g.set(k, []).get(k)).push([l, i]));
    grids.set(c, g);
  }
  for (const c of cs) {
    out.roads += c.roads.length;
    out.raised += c.decks?.length || 0;
    const pts = new Map(), // the heights at the points of the map's roads
      g = grids.get(c),
      decks = new Map((c.decks || []).map(w => [w.p, w])),
      level = (w, d) => (w ? w.sp.find(([a, b]) => d > a && d < b)?.[2] || 0 : 0),
      ends = ends14(c);
    for (const {p, s, jt} of c.decks || [])
      for (const [k, d] of jt) {
        const j = s.reduce((a, e, i) => (Math.abs(e - d) < Math.abs(s[a] - d) ? i : a), 0) * 3,
          q = pts.get(k) || pts.set(k, [p[j + 1], p[j + 1], p[j], p[j + 2]]).get(k);
        q[0] = Math.min(q[0], p[j + 1]);
        q[1] = Math.max(q[1], p[j + 1]);
        // a road on the ground that ends there
        for (const e of ends.get(`${Math.round(p[j] / 0.05)},${Math.round(p[j + 2] / 0.05)}`) || [])
          if (Math.hypot(e[0] - p[j], e[2] - p[j + 2]) < 2e-3) {
            q[0] = Math.min(q[0], e[1]);
            q[1] = Math.max(q[1], e[1]);
          }
      }
    for (const [lo, hi, x, z] of pts.values()) if (hi - lo > 0.1) say('joints', x, lo, z, +(hi - lo).toFixed(2));
    for (const w of c.decks || []) {
      const {p, s} = w;
      for (let i = 1; i < s.length; i++) {
        const j = i * 3,
          dx = p[j] - p[j - 3],
          dz = p[j + 2] - p[j - 1],
          L = s[i] - s[i - 1];
        if (L > 0.05 && Math.abs(p[j + 1] - p[j - 2]) / L > 0.2 && Math.abs(w.up[i] - w.up[i - 1]) / L > 0.12)
          say('steep', p[j], p[j + 1], p[j + 2], +((p[j + 1] - p[j - 2]) / L).toFixed(2));
        const mid = (s[i] + s[i - 1]) / 2;
        if (!w.sp.some(([a, b]) => mid > a && mid < b)) continue;
        const seen = new Set();
        cells(p, i, k => {
          for (const [m, n] of g.get(k) || []) {
            if (m.p === p || seen.has(m.p)) continue;
            const q = m.p,
              ex = q[n * 3] - q[n * 3 - 3],
              ez = q[n * 3 + 2] - q[n * 3 - 1],
              M = Math.hypot(ex, ez),
              det = dx * ez - dz * ex;
            if (Math.abs(det) < 0.3 * L * M || M < 1e-6) continue;
            const ox = q[n * 3 - 3] - p[j - 3],
              oz = q[n * 3 - 1] - p[j - 1],
              t = (ox * ez - oz * ex) / det,
              u = (ox * dz - oz * dx) / det;
            // (not at a point of either: that is a joint)
            if (t * L < 0.02 || (1 - t) * L < 0.02 || u * M < 0.02 || (1 - u) * M < 0.02) continue;
            const dy = p[j - 2] + t * (p[j + 1] - p[j - 2]) - q[n * 3 - 2] - u * (q[n * 3 + 1] - q[n * 3 - 2]);
            // (the same level in the data: they do cross there; and roads that split a few metres on)
            const o = decks.get(m.p),
              at = o ? o.s[n - 1] + u * M : 0;
            if (level(w, mid) === level(o, at)) continue;
            if (o && w.jt.some(([key, e]) => Math.abs(e - mid) < 3 && o.jt.some(t => t[0] === key))) continue;
            if (Math.abs(dy) < 0.4) {
              seen.add(m.p);
              say('crossings', p[j - 3] + t * dx, p[j - 2], p[j - 1] + t * dz, +dy.toFixed(2));
            }
          }
        });
      }
    }
    // where a raised road goes on in the next chunk
    for (const o of cs) {
      if (o === c || Math.abs(o.tx - c.tx) > 1 || Math.abs(o.ty - c.ty) > 1) continue;
      const ends = ends14(o);
      for (const {p} of c.decks || [])
        for (const j of [0, p.length - 3])
          for (const q of ends.get(`${Math.round(p[j] / 0.05)},${Math.round(p[j + 2] / 0.05)}`) || [])
            if (Math.abs(q[1] - p[j + 1]) > 0.1) say('seams', p[j], p[j + 1], p[j + 2], +(q[1] - p[j + 1]).toFixed(2));
            else out.across++;
    }
  }
  return Promise.all([...PE.wholes.values()]).then(w => {
    out.lost = w.filter(l => !l).length;
    out.cut = w.length;
    return out;
  });
}

// (one profile kept between runs: the game stores the map's tiles in it)
const b = await chromium.launchPersistentContext(new URL('../node_modules/.cache/bridges', import.meta.url).pathname, {
  channel: 'chromium',
  args: ['--use-angle=metal', '--ignore-gpu-blocklist'],
  viewport: {width: 1000, height: 700}
});
let bad = 0;
async function city(name) {
  const pg = await b.newPage(),
    errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.addInitScript(() => localStorage.clear());
  await pg.goto('http://localhost:8000');
  await pg.waitForFunction('window.PE');
  const t = Date.now();
  await pg.evaluate(n => {
    const {G, setBase, save, renderAll} = PE;
    setBase(CITIES.c.find(c => c[0] === n));
    save.team = 'T';
    G.step = 'base';
    G.site = true;
    G.view = 'globe';
    renderAll();
  }, name);
  await pg.waitForFunction(
    '[...PE.chunks.values()].filter(c => c.Y && c.roads && !c.late).length >= 12 && ![...PE.chunks.values()].some(c => c.late)',
    null,
    {
      timeout: +(process.env.T || 100) * 1000
    }
  );
  const load = ((Date.now() - t) / 1000).toFixed(1),
    {where, ...n} = await pg.evaluate(measure);
  console.log(name, `${load}s`, JSON.stringify(n), errs.join('; '));
  if (process.env.V) for (const w of where) console.log('   ', ...w);
  // (the map's data has a few wrong levels, and three roads one over another where two would fit: under 1 % of the
  // raised roads)
  if (n.joints + n.steep + errs.length || n.crossings + n.seams > n.raised / 100) {
    bad++;
    console.log(name, 'FAILED');
  }
  await pg.close();
}
const todo = [...CITIES];
await Promise.all(
  Array.from({length: AT_ONCE}, async () => {
    for (let c = todo.shift(); c; c = todo.shift())
      await city(c).catch(e => (bad++, console.log('failed:', e.message.slice(0, 200))));
  })
);
await b.close();
process.exitCode = bad ? 1 : 0;
