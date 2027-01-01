// Game smoke test in headless Chromium: it loads and doesn't crash.
//
//     npm run smoke [-- screenshots_dir] [--changed]
//
// Serves the build (dist/, npm run build) on a free port, opens the game, goes through globe, race and every camera view, and fails
// (exit 1) on JavaScript errors, local files that don't load, black screens or a malformed web/public/updates.json.
// Leaves screenshots in the folder (test-results/ by default).
// --changed: only the parts that what has changed since main can break (AREAS); CI always runs them all on a pull request.
import {execSync} from 'node:child_process';
import {readFileSync, mkdirSync} from 'node:fs';
import {setPriority} from 'node:os';
import {chromium} from 'playwright';
import {preview} from 'vite';

const [OUT = 'test-results'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const MAC = process.platform === 'darwin';
const SAVE = {
  money: 150000,
  points: 0,
  base: {n: 'Charlotte', cc: 'US', lat: 35.2, lon: -80.8, road: 900, ap: 'KCLT', apKm: 20, code: 'KCLT'},
  team: 'Smoke Racing',
  boss: 'Test Driver'
};
/* What each file can break, for --changed. A file that is not here can break anything: every part runs. */
const DRIVING =
    'weekend slipsGreen slipsYellow finish solid mishaps litter touches pile queue calm seen still dash cameras sound',
  AREAS = [
    [/^(docs\/|scripts\/|\.github\/|\.githooks\/|[^/]*\.md$|web\/public\/updates\.json$)/, ''],
    [/^web\/(src|public)\/sound(\/|\.ts)/, 'sound dash'],
    [/^web\/src\/dash\.ts$/, 'dash sound'],
    [/^web\/src\/(drive|dust|sparks|springs)\.ts$/, DRIVING],
    [/^web\/src\/damage\.ts$/, DRIVING + ' menu'],
    [/^web\/src\/pitcrew\.ts$/, 'weekend finish menu sound still'],
    [/^web\/src\/(routemap|site|paint)\.ts$/, 'globe city cameras weekend']
  ],
  ALWAYS = ['newGame', 'stale']; // the game starts, and updates itself
/** The parts to run after these changes, or null = all of them. */
function partsFor(files) {
  const parts = new Set(ALWAYS);
  for (const f of files) {
    const area = AREAS.find(([where]) => where.test(f));
    if (!area) return null;
    for (const p of area[1].split(' ').filter(Boolean)) parts.add(p);
  }
  return parts;
}
/** Files changed since this branch left main, those not committed yet included. */
function changed() {
  try {
    const git = c => execSync('git ' + c, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).split('\n');
    const base = git('merge-base origin/main HEAD')[0];
    return [...git('diff --name-only --no-renames ' + base), ...git('ls-files --others --exclude-standard')].filter(
      Boolean
    );
  } catch {
    return ['?']; // no git, no main: everything
  }
}
const ONLY = process.argv.includes('--changed') ? partsFor(changed()) : null;
const errs = [];
const AT_ONCE = 6; // parts at a time: one for each fast core of the Mac that runs this
setPriority(19); // it is also in use, and the browser below inherits it: whatever is on screen goes first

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
  const {cars, R, placeCars, VIS, lineOf, arcAt, VC, TVS, aimTV, cam} = window.PE,
    tv = {tv: VC.tv, zoom: VC.tvs[0].zoom}, // the broadcast must keep your car in the picture
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    worst = {jump: 0, turn: 0, off: 0, late: 0, through: 0, push: 0},
    // the fastest each class goes round its line, units a second
    top = Object.fromEntries(Object.entries(base).map(([k, t]) => [k, Math.max(...lineOf(k).v) / t])),
    // units, degrees a second from one frame to the next, units, seconds, units inside another car (they are 1.2 wide), g
    limit = {jump: 0.1, turn: 8, off: 2, late: 4, through: 0.35, push: 0.8},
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
  VC.tv = 0;
  VC.tvs[0].zoom = 1;
  const me = cars.find(({c}) => c.me);
  let on = -1,
    cut = -999,
    cuts = 0,
    quick = 0,
    lost = 0;
  // on their springs: heights of the body and the wheels over their place at rest, m (the model faces −x, left is +z)
  const ride = {
      up: 0,
      kerb: 0,
      body: 0,
      wheel: 0,
      bends: 0,
      inward: 0,
      brakes: 0,
      noseUp: 0,
      poke: 0,
      before: new Map()
    },
    height = (o, x, z) => {
      const p = o.position.clone().set(x, 0, z);
      return p.applyEuler(o.rotation).y + o.position.y;
    },
    springs = (o, v, slows, rate) => {
      const body = o.w?.m.children.find(m => m.name === 'body');
      if (!body) return;
      const wheels = o.w.m.children.filter(m => m.name.startsWith('wheel_')),
        now = wheels.map(w => [w.position.y - w.userData.home[1], height(body, w.position.x, w.position.z)]),
        old = ride.before.get(o.c),
        side = height(body, 0, 0.8) - height(body, 0, -0.8),
        g = (v.v * 1.607 * rate) / 57.3 / 9.81; // to the right
      ride.before.set(o.c, now);
      for (const w of wheels) {
        // the top of the tyre over where its arch leaves it room
        const e = w.matrix.elements,
          tall = w.matrixAutoUpdate ? 1 : Math.hypot(e[1], e[5], e[9]),
          high = w.userData.home[1];
        ride.poke = Math.max(
          ride.poke,
          w.position.y + high * tall - 2 * high - height(body, w.position.x, w.position.z)
        );
      }
      now.forEach(([w, b], k) => {
        ride.up = Math.max(ride.up, w);
        if (!old || w < 0.02) return;
        ride.kerb++;
        ride.wheel += Math.abs(w - old[k][0]);
        ride.body += Math.abs(b - old[k][1]);
      });
      if (Math.abs(g) > 1.2 && now.every(([w]) => w < 0.02)) {
        ride.bends++;
        if (g * side > 0) ride.inward++; // turning right it leans to the left: that side goes down
      }
      if (slows > 12) {
        ride.brakes++;
        if (height(body, -1.4, 0) > height(body, 1.4, 0)) ride.noseUp++;
      }
    };
  // the front wheels as drawn, rad to the right: the most, on the wrong side of a corner, and how they shake on a straight
  const steer = {most: 0, bends: 0, wrong: 0, straight: 0, shake: 0, before: new Map()},
    flat = lineOf('GTD').k.map((_, i, k) => [-20, -10, 0, 10, 20].every(j => Math.abs(k[(i + j + n) % n]) < 0.0015));
  // tyres that lock or scrub: the marks on the asphalt grow during the lap, and a locked wheel does not turn
  const marks = () =>
      cars[0].g.parent.children
        .filter(m => m.name === 'skids')
        .reduce((s, m) => s + m.geometry.attributes.color.array.reduce((k, x, i) => k + (i % 24 === 3 && x > 0), 0), 0),
    // two bits of dirt, on the racing line and off it: the cars clean only the first
    bits = (() => {
      const {MARKS} = window.PE,
        i = lineOf('GTD').v.indexOf(Math.max(...lineOf('GTD').v)),
        [x, z, x1, z1] = [0, 1, 2, 3].map(k => TERRAIN.loop[(2 * i + k) % (2 * n)]),
        l = Math.hypot(x1 - x, z1 - z),
        lat = lineOf('GTD').lat[i],
        far = Math.abs(TERRAIN.edge[2 * i] - lat) > Math.abs(TERRAIN.edge[2 * i + 1] - lat) ? 0 : 1,
        from = MARKS.meshes[0].geometry.attributes.color.array.findIndex((a, k) => k % 24 === 3 && !a);
      for (const at of [lat - 0.5, lat, lat + 0.5, TERRAIN.edge[2 * i + far] - (far ? 0.3 : -0.3)]) {
        const [px, pz] = [x - ((z1 - z) / l) * at, z + ((x1 - x) / l) * at];
        MARKS.add(px, pz, px + ((x1 - x) / l) * 3, pz + ((z1 - z) / l) * 3, 0.02, 0.2, {r: 1, g: 1, b: 1}, 0.6);
      }
      return () => [0, 1, 2, 3].map(k => MARKS.meshes[0].geometry.attributes.color.array[from + 24 * k]);
    })(),
    skids = {before: marks(), locks: 0, rolls: 0, scrubs: 0, was: new Map()};
  // being lapped by a faster class: how much the slower car moves off its own line, and how much of the time they are side
  // by side is in tight corners
  const lapped = {time: 0, moved: 0, beside: 0, tight: 0},
    bend = lineOf('GTD').k;
  for (let s = 0; s < 125 * 60; s++) {
    for (const {c} of cars) c.dist = (c.dist + dt / base[c.cls] + 1) % 1;
    aimTV(placeCars(dt), dt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const at = me.g.position.clone().project(cam),
      tower = TVS.findIndex(c => c.x === cam.position.x && c.z === cam.position.z);
    if (s > 300 && !(Math.abs(at.x) < 0.9 && Math.abs(at.y) < 0.9 && at.z < 1)) lost++;
    if (tower !== on) {
      if (s - cut < 120) quick++;
      cuts++;
      if (s) cut = s; // the first one may still be a tower from before
      on = tower;
    }
    for (const o of cars) {
      const {c, g} = o,
        {x, z} = g.position,
        h = -g.rotation.y,
        v = VIS.get(c),
        m = was.get(c),
        rate = m ? (wrap(h - m.h, 2 * Math.PI) / dt) * 57.3 : 0;
      was.set(c, {x, z, h, rate, v: v.v});
      if (s < 300) continue; // they settle down first
      springs(o, v, (m.v - v.v) / dt, rate);
      const i = Math.floor(v.a),
        front = o.w?.m.children.find(w => w.name === 'wheel_fl');
      if (front) {
        const a = -front.rotation.y;
        steer.most = Math.max(steer.most, Math.abs(a));
        if (Math.abs(v.k) > 0.02) {
          steer.bends++;
          if (a * v.k < 0) steer.wrong++;
        }
        if (flat[i % n]) {
          steer.straight++;
          steer.shake += Math.abs(a - (steer.before.get(c) ?? a)) / dt;
        }
        steer.before.set(c, a);
        const lock = v.skid?.lock && v.skid.on.includes(0),
          last = skids.was.get(c);
        if (v.skid && !v.skid.lock) skids.scrubs++;
        if (lock) {
          skids.locks++;
          if (last?.lock && front.rotation.z !== last.z) skids.rolls++;
        }
        skids.was.set(c, {lock, z: front.rotation.z});
      }
      const see = (k, y) => (worst[k] = Math.max(worst[k], y || 0));
      if (!isFinite(x + z + h)) return ['a car is nowhere'];
      see('jump', Math.abs(Math.hypot(x - m.x, z - m.z) - v.v * dt));
      // near its top speed a car has little left to speed up with: no boost to get by another
      if (v.v > 0.9 * top[c.cls]) see('push', ((v.v - m.v) / dt) * (1.607 / 9.81));
      see('turn', Math.abs(rate - m.rate));
      see('off', Math.max(TERRAIN.edge[2 * i] - v.lat, v.lat - TERRAIN.edge[2 * i + 1]));
      for (const {g: o} of s % 3 ? [] : cars) if (o !== g) see('through', deep(g, o));
      for (const {c: o} of cars) {
        if (base[o.cls] >= base[c.cls]) continue;
        const gap = (wrap(VIS.get(o).a - v.a, n) * 5917) / 1.607 / n;
        if (gap < -12 || gap > 4) continue;
        lapped.time += dt;
        lapped.moved += Math.abs(v.dOff) * dt;
        if (Math.abs(gap) > 3) continue;
        lapped.beside++;
        if (Math.abs(bend[i]) > 0.02) lapped.tight++;
      }
      see('late', Math.abs(wrap((v.a - arcAt(lineOf(c.cls), c.dist)) / n, 1)) * base[c.cls]);
    }
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  R.t = t;
  VIS.clear();
  VC.tv = tv.tv;
  VC.tvs[0].zoom = tv.zoom;
  const bad = Object.keys(limit)
    .filter(k => worst[k] > limit[k])
    .map(k => `${k} ${worst[k].toFixed(2)}, over ${limit[k]}`);
  if (lost || quick || cuts < TVS.length / 3)
    bad.push(`TV: your car out of the picture ${lost} frames, ${cuts} cuts, ${quick} of them within 2 s`);
  const {up, kerb, body, wheel, bends, inward, brakes, noseUp} = ride;
  if (!(up > 0.04 && kerb > 1000)) bad.push(`wheels do not climb the kerbs: ${up.toFixed(3)} m, ${kerb} times`);
  if (!(body < wheel * 0.5)) bad.push(`on a kerb the body moves ${(body / wheel).toFixed(2)} times what the wheels do`);
  if (!(bends > 1000 && inward < bends * 0.05)) bad.push(`leaning into the corner ${inward} of ${bends} times`);
  if (!(brakes > 1000 && noseUp < brakes * 0.05)) bad.push(`nose up on the brakes ${noseUp} of ${brakes} times`);
  const laid = marks() - skids.before;
  if (!(laid > 200 && laid < 3000 && skids.locks && skids.scrubs))
    bad.push(`${laid} tyre marks in a lap, 200 to 3000 expected`);
  const [d0, d1, d2, d3] = bits();
  if (!(Math.min(d0, d1, d2) < 0.3 && d3 > 0.5))
    bad.push(`dirt after a lap of the field: ${[d0, d1, d2, d3].map(x => x.toFixed(2))}, not cleaned on the line only`);
  if (skids.rolls) bad.push(`a locked wheel keeps turning ${skids.rolls} times`);
  const shake = (steer.shake / steer.straight) * 57.3;
  if (!(steer.most > 0.3 && steer.most < 0.38))
    bad.push(`front wheels turn ${steer.most.toFixed(2)} rad in the hairpin`);
  // a quick flick from side to side may catch the drawn wheel a frame behind
  if (steer.wrong > 5 || !(steer.bends > 1000))
    bad.push(`front wheels the wrong way ${steer.wrong} of ${steer.bends} times`);
  if (!(shake < 0.5)) bad.push(`front wheels shake ${shake.toFixed(2)} degrees a second on the straights`);
  const moved = lapped.moved / lapped.time,
    tight = lapped.tight / lapped.beside;
  if (!(moved < 0.3)) bad.push(`a car being lapped moves ${moved.toFixed(2)} units a second off its line`);
  if (!(tight < 0.1)) bad.push(`${(tight * 100).toFixed(0)} % of the lapping side by side is in tight corners`);
  if (ride.poke > 0.001) bad.push(`a wheel ${(ride.poke * 100).toFixed(1)} cm through its arch`);
  return bad;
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
  let beside = 0, // a moment of it is a car taking its place back in the queue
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
          wrong += a.wave ? a.lat < b.lat : b.lat < a.lat;
        }
      }
    });
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  Object.assign(R, {t, caut, sc});
  VIS.clear();
  return [
    beside > 3 && `${beside} times side by side under yellow`,
    wrong && `${wrong} times waved past the queue on the left`,
    !passes && 'nobody waved past the queue',
    quick > 6.5 && `a car crossing the track at ${quick.toFixed(1)} units/s under yellow`
  ].filter(Boolean);
}

/** Mistakes: some cars are held on the line, as the race engine does. They run wide where there is room, never jump, never
    reach a wall, come back without driving into anybody and end up where the engine has them; nobody else goes off.
    Under yellow nobody runs wide at all. */
function mistakes(under) {
  const {cars, R, placeCars, VIS, lineOf, arcAt} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    kept = cars.map(({c}) => ({...c})),
    {t, caut, sc} = R,
    dt = 1 / 60,
    n = TERRAIN.loop.length / 2,
    {edge, verge} = TERRAIN,
    went = new Set(),
    was = new Map(),
    done = new Set(),
    worst = {jump: 0, wall: -99, out: 0, others: 0, late: 0, hit: 0, slides: 0, into: 0};
  VIS.clear();
  R.t = 100;
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, dist: (i * 0.618) % 1})
  );
  const secs = under ? 100 : 270;
  for (let s = 0; s < secs * 60; s++) {
    R.caut = under && s > 1200 ? [[0, 1000]] : [];
    R.sc = 0.5;
    cars.forEach(({c}, i) => {
      if (c.hold > 0) return void (c.hold = Math.max(0, c.hold - dt));
      const d = c.dist + dt / (under && s > 1200 ? 220 : base[c.cls]);
      c.dist = d % 1;
      // one in six gets it wrong, once; one of them has a puncture
      if (d >= 1 && i % 6 === 1 && s > 300 && !done.has(i)) (done.add(i), (c.hold = i === 7 ? 90 : 8 + (i % 13)));
    });
    placeCars(dt);
    for (const {c, g, w: wheels} of cars) {
      const v = VIS.get(c),
        front = wheels?.m.children.find(w => w.name === 'wheel_fl'),
        i = Math.floor(v.a) % n,
        side = v.lat < 0 ? 0 : 1,
        out = side ? v.lat - edge[2 * i + 1] : edge[2 * i] - v.lat,
        {x, z} = g.position,
        m = was.get(c),
        off = v.slip?.stage === 'off' || v.slip?.stage === 'back',
        late = ((((c.dist - v.a / n) % 1) + 1.5) % 1) - 0.5;
      was.set(c, {x, z});
      if (s < 300) continue;
      if (m) worst.jump = Math.max(worst.jump, Math.abs(Math.hypot(x - m.x, z - m.z) - v.v * dt));
      if (front && Math.abs(v.yaw) > 0.35) {
        worst.slides++;
        if (-front.rotation.y * v.yaw > 0) worst.into++; // not against the slide
      }
      if (off) {
        went.add(c);
        worst.out = Math.max(worst.out, out);
        if (out > 0) worst.wall = Math.max(worst.wall, out - verge.room[2 * i + side]);
      } else worst.others = Math.max(worst.others, out);
      if (off && v.slip.stage === 'back')
        for (const {c: o} of cars)
          if (o !== c) {
            const w = VIS.get(o),
              gap = Math.abs(w.a - v.a - Math.round((w.a - v.a) / n) * n) * (5917 / 1.607 / n);
            if (gap < 2.5 && Math.abs(w.lat - v.lat) < 0.8) worst.hit++;
          }
      if (s > (secs - 5) * 60 && !under && c.hold <= 0)
        worst.late = Math.max(
          worst.late,
          Math.abs((((v.a - arcAt(lineOf(c.cls), c.dist)) / n + 1.5) % 1) - 0.5) * base[c.cls]
        );
    }
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  Object.assign(R, {t, caut, sc});
  VIS.clear();
  const say = {...worst, went: went.size, held: done.size},
    where = under ? 'under yellow' : 'after mistakes';
  return [
    say.jump > 0.3 && `${where} a car jumps ${say.jump.toFixed(2)} units`,
    say.wall > -1 && `a car off the track gets to ${(-say.wall).toFixed(1)} units from something solid`,
    // squeezed out side by side in a corner: up to 3.5 depending on how the field falls (six starts measured)
    say.others > 4 && `${where} a car without a mistake is ${say.others.toFixed(1)} units off the track`,
    say.into > 0 && `front wheels turned into the slide ${say.into} of ${say.slides} times`,
    say.hit > 0 && `a car comes back onto the track into another`,
    say.late > 4 && `${where} a car is ${say.late.toFixed(1)} s from its place`,
    under
      ? say.went > 0 && 'a car runs wide under yellow'
      : say.went < say.held - 1 && `only ${say.went} of ${say.held - 1} mistakes run wide`
  ].filter(Boolean);
}

/** Every car stops for all the jobs, one after another down the pit lane: up on its jacks, its four wheels off and all
    of it back in place, nobody of any crew inside a car, everyone home at the end. */
function stops() {
  const {cars, R, placeCars, crews, pits, yards, VIS, cam} = window.PE,
    M = TERRAIN.scale,
    kept = cars.map(({c}) => ({...c})),
    {t, caut, sc} = R,
    dt = 1 / 30,
    total = 195, // what all the jobs take, with the way through the pit lane
    seen = cars.map(() => ({lift: 0, off: new Set(), wiped: 0, steer: 0, burn: false})),
    wheels = o => (o.w ? o.w.m.children.filter(w => w.name.startsWith('wheel_')) : []),
    hit = new Set(),
    // the four corners of a car, a bit smaller than it, metres
    corners = ({g: {position: q, rotation}}) => {
      const [c, n] = [Math.cos(rotation.y), -Math.sin(rotation.y)];
      return [
        [2.2, 0.9],
        [2.2, -0.9],
        [-2.2, -0.9],
        [-2.2, 0.9]
      ].map(([a, b]) => [q.x * M + a * c - b * n, q.z * M + a * n + b * c]);
    },
    // two cars touch: no side of either has the other wholly beyond it
    touch = (A, B) =>
      [A, B].every(P =>
        [0, 1].every(k => {
          const [x, z] = [P[k + 1][1] - P[k][1], P[k][0] - P[k + 1][0]],
            [a, b] = [A, B].map(Q => Q.map(q => q[0] * x + q[1] * z));
          return Math.max(...a) > Math.min(...b) && Math.max(...b) > Math.min(...a);
        })
      ),
    left = new Set();
  let puffs = 0, // of tyre smoke, at once
    scene = cars[0].g;
  while (scene.parent) scene = scene.parent;
  const cloud = scene.getObjectByName('smoke');
  cam.position.set(pits[27].x, 20, pits[27].z); // smoke is only drawn near the camera
  let slow = 0,
    frames = 0;
  R.t = 2000; // the race is on, no formation lap
  R.caut = [];
  R.sc = null;
  VIS.clear();
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, stop: null, in: true, dnf: false, dist: 0.93 - i * 0.012, wave: false})
  );
  const state = cars.map(() => 0);
  for (let s = 0; s < 330 && !(s > 30 && state.every(x => x === 2) && !yards.some(y => y.busy)); s += dt) {
    R.t += dt;
    cars.forEach(({c}, i) => {
      if (state[i] !== 1) c.dist += dt / 115;
      if (!state[i] && c.dist >= 1) {
        state[i] = 1;
        c.dist = 0;
        c.laps++;
        Object.assign(c, {in: false, out: c.laps, pit: total});
        c.stop = {fuel: 40, tyres: 20, driver: 25, repair: 90, t: total};
      } else if (state[i] === 1 && (c.pit -= dt) <= 0) {
        c.pit = 0;
        state[i] = 2;
      }
    });
    placeCars(dt);
    if (cloud.visible) puffs = Math.max(puffs, cloud.geometry.drawRange.count);
    const a = performance.now();
    crews(dt);
    slow += performance.now() - a;
    frames++;
    const boxes = cars.map(o => (VIS.get(o.c)?.lane ? corners(o) : null));
    // in and out of its stall with the cars beside it standing in theirs
    for (let i = 1; i < boxes.length; i++)
      if (boxes[i] && boxes[i - 1] && touch(boxes[i], boxes[i - 1])) hit.add(`car ${i} in car ${i - 1}`);
    const men = yards.flatMap((y, i) => {
      if (!y.busy) return [];
      const {x, z, h, side} = pits[i];
      return y.men.flatMap(({u, w, tall}, k) => {
        const v = w * side;
        return tall
          ? [[i, k, x + (Math.cos(h) * u - Math.sin(h) * v) / M, z + (Math.sin(h) * u + Math.cos(h) * v) / M]]
          : [];
      });
    });
    cars.forEach((o, i) => {
      seen[i].burn ||= !!VIS.get(o.c)?.skid?.burn;
      if (yards[i].lift > seen[i].lift) seen[i].lift = yards[i].lift;
      seen[i].wiped |= yards[i].wiped;
      wheels(o).forEach((w, k) => {
        const home = w.userData.home;
        if (home && Math.abs(w.position.z - home[2]) > 0.3) seen[i].off.add(k);
        if (VIS.get(o.c)?.lane && w.name === 'wheel_fl')
          seen[i].steer = Math.max(seen[i].steer, Math.abs(w.rotation.y));
      });
      const {x, z} = o.g.position,
        r = o.g.rotation.y;
      for (const [j, k, mx, mz] of men) {
        const [dx, dz] = [(mx - x) * M, (mz - z) * M];
        if (Math.abs(dx) > 4 || Math.abs(dz) > 4) continue;
        const u = dx * Math.cos(r) - dz * Math.sin(r),
          v = dx * Math.sin(r) + dz * Math.cos(r);
        if (Math.abs(u) < 2.2 && Math.abs(v) < 0.9) hit.add(`man ${k} of stall ${j} in car ${i}`);
      }
    });
  }
  const bad = [],
    burns = seen.filter(x => x.burn).length;
  if (puffs < 20) bad.push(`only ${puffs} puffs of smoke from the wheels that spin`);
  if (burns < 20 || burns > 53) bad.push(`${burns} of 55 cars spin their wheels on the way out of the stall`);
  cars.forEach((o, i) => {
    if (seen[i].lift < 0.1) bad.push(`car ${i} never on its jacks`);
    if (o.w && seen[i].wiped !== 15) bad.push(`car ${i} not all cleaned: ${seen[i].wiped}`); // nose, lights, screen
    if (o.w && !(seen[i].steer > 0.25)) bad.push(`car ${i} does not turn its front wheels in the pit lane`);
    if (o.w && seen[i].off.size < 4) bad.push(`car ${i} changed ${seen[i].off.size} wheels`);
    if (
      wheels(o).some(
        // not its height: back on the track it follows the bumps
        w => w.userData.home && [0, 2].some(k => Math.abs(w.position.getComponent(k) - w.userData.home[k]) > 0.01)
      )
    )
      left.add(i);
    if (yards[i].busy || yards[i].tyres.length || yards[i].lift) left.add(i);
  });
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  Object.assign(R, {t, caut, sc});
  VIS.clear();
  crews(dt);
  return {
    ms: slow / frames,
    errs: [
      ...bad.slice(0, 3),
      hit.size && `${hit.size} times someone or another car inside a car: ${[...hit].slice(0, 4).join(', ')}`,
      left.size && `stops not finished: cars ${[...left].slice(0, 5)}`
    ].filter(Boolean)
  };
}

/** Nobody is left standing in the pit lane, in the way of all the others: neither a car that comes late to its stall, fast
    to make up for it, nor one that the engine holds back (a contact) when it has just left. */
function laneClear() {
  const {cars, R, placeCars, VIS} = window.PE,
    kept = cars.map(({c}) => ({...c})),
    {t, caut, sc} = R,
    dt = 1 / 30,
    bad = [];
  for (const how of ['late', 'hit']) {
    R.t = 2000;
    R.caut = [];
    R.sc = null;
    VIS.clear();
    cars.forEach(({c}) =>
      Object.assign(c, {pit: 0, stop: null, in: false, dnf: true, crash: null, hold: 0, stopped: -1e9})
    );
    const {c} = cars[30];
    Object.assign(c, {in: true, dnf: false, dist: 0.93, wave: false, touch: null});
    let stall = 0, // where it stands, units along the lane
      still = 0, // seconds stopped anywhere else
      worst = 0,
      state = 0,
      done = false;
    for (let s = 0; s < 150 && !done; s += dt) {
      R.t += dt;
      if (state !== 1 && !(state === 2 && c.hold > 0)) c.dist += dt / 115;
      else if (state === 2) c.hold = Math.max(0, c.hold - dt);
      if (!state && c.dist >= 1) {
        state = 1;
        c.laps++;
        Object.assign(c, {dist: 0, in: false, out: c.laps, pit: 60});
        c.stop = {fuel: 40, tyres: 0, driver: 0, repair: 0, t: 60};
      } else if (state === 1 && (c.pit -= dt) <= 0) {
        c.pit = 0;
        state = 2;
        if (how === 'hit') c.hold = 15;
      }
      placeCars(dt);
      const v = VIS.get(c);
      if (!v?.lane) {
        done = state === 2;
        continue;
      }
      // held up on the way in, for as long as a full pit lane may take
      if (how === 'late' && v.u > 150 && still < 14) {
        v.du = 0;
        still += dt;
        continue;
      }
      if (v.ready) stall = v.u;
      if (v.du < 0.3 && !v.ready) worst = Math.max(worst, (v.stood = (v.stood ?? 0) + dt));
      else v.stood = 0;
    }
    if (!stall) bad.push(`a car that is ${how} misses its stall`);
    if (worst > 1) bad.push(`a car that is ${how} stands ${worst.toFixed(0)} s in the middle of the pit lane`);
    if (!done) bad.push(`a car that is ${how} does not leave the pits`);
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  Object.assign(R, {t, caut, sc});
  VIS.clear();
  return bad;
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

/** After a release the browser may still have an old data file: the page gets itself again, and if that fails it says so. */
async function stale(pg) {
  const plain = await pg.evaluate(
    "[...document.scripts].map(s => s.getAttribute('src')).filter(s => s && !/[?-]/.test(s))"
  );
  if (plain.length) errs.push(`scripts with no version, that may be old ones: ${plain}`);
  for (const times of [1, 9]) {
    const p = await pg.context().newPage();
    let n = 0;
    // (the update notice asks for its date too: only the script counts)
    await p.route('**/terrain.js*', r =>
      r.request().resourceType() === 'script' && n++ < times
        ? r.fulfill({contentType: 'text/javascript', body: 'window.TERRAIN = {}'})
        : r.continue()
    );
    await p.goto(base, {timeout: 90000});
    await p.waitForFunction(
      times === 1 ? 'window.PE' : "document.getElementById('loadT').textContent.includes('COULD NOT START')",
      null,
      {timeout: 60000}
    );
    if (n !== 2) errs.push(`an old terrain.js: the page loads ${n} times, not 2`);
    await p.close();
  }
}

/** Step 1 of a new game: name the team on a card over the globe. */
async function newGame(pg) {
  await pg.waitForTimeout(2500);
  await shot(pg, '1-new');
  if ((await pg.evaluate('PE.G.step')) !== 'team' || !(await pg.locator('#side.intro #tName').count()))
    errs.push('a new game does not start with the team card over the globe');
  // back on a newer version than the last one seen: it says what changed, once
  if (await pg.locator('#upd').isVisible()) errs.push('a first visit gets an update notice');
  const last = await pg.evaluate("fetch('updates.json').then(r => r.json()).then(l => l[1].v)");
  await pg.evaluate(v => localStorage.setItem('pe-upd', v), last);
  await pg.reload({timeout: 90000});
  await pg.locator('#updGo').click({timeout: 90000});
  await pg.reload({timeout: 90000});
  await pg.waitForFunction('window.BUILD');
  if (await pg.locator('#upd').isVisible()) errs.push('the update notice comes back after OK');
  // offline for a moment is not an update; a new version is
  const look = async () => {
    await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
    await pg.waitForTimeout(1500);
    return pg.locator('#upd').isVisible();
  };
  await pg.route('**/updates.json', r => r.abort());
  if (await look()) errs.push('an update notice with no answer from the server');
  await pg.unroute('**/updates.json');
  await pg.route('**/updates.json', r => r.fulfill({json: [{v: '9999-01-01.1', changes: ['New']}]}));
  if (!(await look())) errs.push('no update notice for a new version');
}

/** TV FIXED: pictures that stand still, each one held a while, with your car in them all round the lap. */
function stills() {
  const {cars, placeCars, VIS, VC, aimTV, cam} = window.PE,
    me = cars.find(o => o.c.me),
    dt = 1 / 60,
    cuts = [];
  let lost = 0,
    at = 0,
    was = '';
  window.requestAnimationFrame = () => 0;
  VIS.clear();
  Object.assign(PE.R, {t: 1000, caut: [], sc: null});
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, dist: (i * 0.618) % 1})
  );
  VC.tv = -1;
  for (let s = 0; s < 125 * 60; s++) {
    for (const {c} of cars) c.dist = (c.dist + dt / 122) % 1;
    aimTV(placeCars(dt), dt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const v = me.g.position.clone().project(cam),
      now = [...cam.position.toArray(), ...cam.quaternion.toArray(), cam.fov].map(n => n.toFixed(6)).join();
    if (s > 300 && !(Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1)) lost++;
    if (now === was) continue;
    if (s > 300) cuts.push((s - at) / 60);
    [was, at] = [now, s];
  }
  // a camera the player picks stays still while the cars go by
  VC.tv = 3;
  let moved = 0;
  for (let s = 0; s < 125 * 10; s++) {
    for (const {c} of cars) c.dist = (c.dist + 0.1 / 122) % 1;
    aimTV(placeCars(0.1), 0.1);
    const now = [...cam.position.toArray(), ...cam.quaternion.toArray(), cam.fov].map(n => n.toFixed(6)).join();
    if (s && now !== was) moved++;
    was = now;
  }
  if (moved) return [`TV MANUAL: the camera moves by itself ${moved} times in a lap`];
  const quick = cuts.filter(t => t < 1).length;
  return lost > 10 || quick > 2 || cuts.length < 10 || cuts.length > 50
    ? [`TV FIXED: your car out of the picture ${lost} frames, ${cuts.length} cuts, ${quick} of them within 1 s`]
    : [];
}

/** Every camera's place as the game saves it (it does when the page hides), rounded. */
const cams = pg =>
  pg.evaluate(() => {
    dispatchEvent(new Event('pagehide'));
    const c = JSON.parse(localStorage.getItem('pe-cam'));
    return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.map(n => +n.toFixed(2)).join()]));
  });
/** Fails when a camera is not where it was left, but for those named in `but`. */
function same(was, now, when, but = []) {
  for (const k in was)
    if (!but.includes(k) && was[k] !== now[k]) errs.push(`camera ${k} moved ${when}: ${was[k]} -> ${now[k]}`);
}
/** Turns and zooms the camera on screen, with the mouse. */
async function turn(pg) {
  await pg.mouse.move(250, 200);
  await pg.mouse.down();
  await pg.mouse.move(280, 215, {steps: 3});
  await pg.mouse.up();
  await pg.mouse.wheel(0, -120);
  await pg.waitForTimeout(200);
}
/** Cameras stay where they are left, also after a reload; only their reset button puts them back. */
async function cameras(pg) {
  await pg.evaluate("Object.assign(PE.G, {phase: 'arrived', view: 'track'}); PE.tickWeekend(); PE.renderAll()");
  await pg.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'); // the loading screen is up
  await pg.waitForFunction("document.getElementById('load').hidden", null, {timeout: 30000}); // it takes the mouse
  const first = await cams(pg),
    views = ['vm=aerial', 'vm=chase', 'vm=tv', 'tv="1"']; // turning the broadcast takes its tower; then another one
  for (const k of views) {
    await click(pg, `[data-${k}]`);
    await turn(pg);
  }
  const was = await cams(pg);
  for (const k of ['aerial', 'chase']) if (was[k] === first[k]) errs.push(`camera ${k} does not turn`);
  const turned = Object.keys(was).filter(k => /^tv\d/.test(k) && was[k] !== first[k]);
  if (turned.length !== 2) errs.push(`2 TV towers turned, but these changed: ${turned}`);
  for (const k of ['aerial', 'map', 'chase', 'tv']) await click(pg, `[data-vm=${k}]`);
  const label = () => pg.locator('[data-vm=tv]').textContent();
  if ((await label()) !== 'TV MANUAL') errs.push('TV does not come back to the camera it was on');
  same(was, await cams(pg), 'on picking other views');
  await pg.evaluate("PE.G.view = 'globe'; PE.renderAll()");
  await turn(pg);
  const all = await cams(pg);
  if (all.globe === was.globe) errs.push('the globe does not turn');
  await pg.reload({timeout: 90000});
  await pg.waitForFunction('window.PE');
  await pg.waitForTimeout(500);
  same(all, await cams(pg), 'on reloading');
  await pg.evaluate("PE.G.view = 'track'; PE.renderAll()");
  await click(pg, '[data-vm=aerial]');
  await click(pg, '#vmenu [data-reset]');
  const back = await cams(pg);
  if (back.aerial !== first.aerial) errs.push('reset does not put AERIAL back');
  // W A S D: the way it looks, and to its right
  const at = () => pg.evaluate('[PE.VC.ax, PE.VC.az, PE.VC.ayaw]');
  for (const [key, side] of [
    ['w', 0],
    ['d', 1]
  ]) {
    const [x, z, a] = await at();
    await pg.keyboard.down(key);
    await pg.waitForTimeout(400);
    await pg.keyboard.up(key);
    const [x1, z1] = await at(),
      [u, v] = side ? [Math.sin(a), -Math.cos(a)] : [-Math.cos(a), -Math.sin(a)],
      went = (x1 - x) * u + (z1 - z) * v;
    if (!(went > 20) || Math.abs(Math.hypot(x1 - x, z1 - z) - went) > 1)
      errs.push(`AERIAL goes the wrong way with ${key}`);
    await pg.waitForTimeout(100);
    if ((await at())[0] !== x1) errs.push(`AERIAL does not stop when ${key} is let go`);
  }
  // right down to the ground, anywhere on the track: near it, and never under it
  await pg.mouse.move(250, 200);
  for (let i = 0; i < 40; i++) await pg.mouse.wheel(0, -400);
  const low = await pg.evaluate(async () => {
    const {VC, cam, cars, groundY} = window.PE,
      out = [];
    for (const {g} of cars.slice(0, 5)) {
      Object.assign(VC, {ax: g.position.x, az: g.position.z, apitch: 0.12});
      for (let i = 0; i < 60; i++) await new Promise(ok => requestAnimationFrame(ok));
      out.push([cam.position.distanceTo(g.position), cam.position.y - groundY(cam.position.x, cam.position.z)]);
    }
    return out;
  });
  if (low.some(([d, up]) => d > 20 || up < 0.5)) errs.push(`AERIAL does not come down well: ${JSON.stringify(low)}`);
  same(all, back, 'on resetting AERIAL', ['aerial', 'view']);
  // saved numbers that make no sense: the first framing
  await pg.addInitScript(() => localStorage.setItem('pe-cam', '{"chase":[0,99,null,1],"tv":[500],"globe":"x"}'));
  await pg.reload({timeout: 90000});
  await pg.waitForFunction('window.PE');
  const fresh = await cams(pg);
  for (const k of ['chase', 'tv', 'tv0']) if (fresh[k] !== first[k]) errs.push(`camera ${k} starts at a bad place`);
}

/** The globe, zooming in until its tiles load. */
async function globe(pg) {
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
async function city(pg) {
  await pg.evaluate("PE.G.view = 'globe'; PE.G.step = 'base'; PE.G.site = true; PE.renderAll()");
  // the map itself, to the horizon (the loading screen is not up yet on the first frame)
  await pg.waitForFunction("PE.siteReady() && document.getElementById('load').hidden", null, {timeout: 120000});
  await shot(pg, '2-site');
  const site = Object.keys(await cams(pg)).find(k => k.startsWith('site:')),
    first = (await cams(pg))[site];
  await turn(pg);
  const was = await cams(pg);
  if (was[site] === first) errs.push('the city map does not turn');
  await pg.reload({timeout: 90000});
  await pg.waitForFunction('window.PE');
  await pg.evaluate("PE.G.view = 'globe'; PE.G.step = 'base'; PE.G.site = true; PE.renderAll()");
  await pg.waitForFunction('PE.siteReady()', null, {timeout: 120000});
  same({[site]: was[site]}, await cams(pg), 'on reloading');
  await pg.evaluate("PE.G.step = 'class'; PE.G.site = false; PE.renderAll()");
  await click(pg, '[data-ib=menu]');
  await pg.waitForTimeout(300);
  await shot(pg, '2-menu');
  await click(pg, '[data-m=""]');
}

/** Runs in the page: nothing on the race screen covers anything else in any view, with the side panel open or closed,
    and the tower shows the first cars of each class in order. */
function panels() {
  const out = [],
    seen = e => e && e.offsetWidth && getComputedStyle(e).visibility !== 'hidden',
    names = ['#race', '#wx', '#tower', '#radio', '#hud', '#mini', '#fps', '#side', '#vmenu', '#sideT', '#dash'],
    look = what => {
      const r = names
        .map(n => [n, document.querySelector(n)])
        .filter(([, e]) => seen(e))
        .map(([n, e]) => [n, e.getBoundingClientRect()]);
      r.forEach(([a, x], i) => {
        if (x.left < 0 || x.top < 0 || x.right > innerWidth + 1 || x.bottom > innerHeight + 1)
          out.push(`${what}: ${a} off the screen`);
        for (const [b, y] of r.slice(i + 1))
          if (
            Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 &&
            Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1
          )
            out.push(`${what}: ${a} covers ${b}`);
      });
    },
    order = what => {
      const secs = document.querySelectorAll('#tower section');
      if (secs.length !== 4) out.push(`${what}: ${secs.length} classes`);
      for (const s of secs) {
        const rows = [...s.querySelectorAll('p:not(.off)')].sort(
            (a, b) => a.style.getPropertyValue('--p') - b.style.getPropertyValue('--p')
          ),
          cars = rows.map(p => PE.R.cars.find(c => c.num == p.dataset.n)),
          far = c => (c.dnf ? -1e6 : 0) + c.laps + c.dist;
        if (rows.length < 3 || rows.length > 5) out.push(`${what}: ${rows.length} cars in a class`);
        cars.forEach((c, i) => {
          if (rows[i].children[0].textContent !== String(i + 1)) out.push(`${what}: #${c.num} has the wrong place`);
          if (i && far(c) > far(cars[i - 1]) + 1e-9) out.push(`${what}: #${c.num} is below a car it leads`);
        });
      }
    },
    was = PE.R.cars.map(c => c.laps);
  for (const k of ['map', 'aerial', 'chase', 'tv']) {
    document.querySelector(`[data-vm=${k}]`).click();
    for (const p of ['closed', 'open']) {
      if (p === 'open') document.querySelector('#bWall').click();
      look(`${innerWidth}x${innerHeight} ${k}, panel ${p}`);
    }
    document.querySelector('#bWall').click();
  }
  order('tower');
  PE.R.cars.forEach((c, i) => (c.laps += i % 3)); // other places
  document.querySelector('[data-vm=chase]').click();
  order('tower, places changed');
  PE.R.cars.forEach((c, i) => (c.laps = was[i]));
  return out;
}
/** Race weekend: at the circuit, the sessions one by one, then the race in every view and a lap of all the cars. */
async function weekend(pg) {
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
  for (const want of ['TV AUTO', 'TV FIXED', 'TV MANUAL']) {
    await click(pg, '[data-vm=tv]');
    if ((await pg.locator('[data-vm=tv]').textContent()) !== want) errs.push(`the TV button does not get to ${want}`);
    await pg.waitForTimeout(300);
    if ((await pg.locator('[data-tv]').count()) !== (want === 'TV MANUAL' ? 2 : 0))
      errs.push(`wrong arrows in ${want}`);
  }
  // all the way round with the arrow, and back to the same camera
  const cameraNo = () => pg.locator('#vmenu .step b').textContent(),
    first = await cameraNo(),
    seen = new Set();
  for (let i = await pg.evaluate('PE.TVS.length'); i--;) {
    await click(pg, '[data-tv="1"]');
    seen.add(await cameraNo());
    await pg.waitForTimeout(300);
  }
  if (seen.size !== (await pg.evaluate('PE.TVS.length')) || (await cameraNo()) !== first)
    errs.push(`the arrow goes through ${seen.size} cameras, from ${first} to ${await cameraNo()}`);
  await shot(pg, '4-tv');
  if ((await pg.evaluate('PE.G.phase')) !== 'race') errs.push('startRace did not start the race');
  const size = pg.viewportSize();
  for (const [width, height] of [
    [1440, 900],
    [1024, 640],
    [800, 600]
  ]) {
    await pg.setViewportSize({width, height});
    for (const e of await pg.evaluate(panels)) errs.push(`race screen: ${e}`);
  }
  await pg.setViewportSize(size);
  for (const e of await pg.evaluate(surface)) errs.push(`asphalt: ${e}`);
  for (const e of await pg.evaluate(lapOf)) errs.push(`cars: ${e}`);
  for (const e of await pg.evaluate(yellow)) errs.push(`cars: ${e}`);
  for (const e of (await pg.evaluate(stops)).errs) errs.push(`pit stops: ${e}`);
  for (const e of await pg.evaluate(laneClear)) errs.push(`pit lane: ${e}`);
}
/** The asphalt of the track and the pit lane gets dark in the rain and dries again; the rubber is on the racing line. */
function surface() {
  const {cars, R, placeCars, lineOf} = window.PE,
    {t, rain} = R,
    all = cars[0].g.parent.children,
    roads = all.filter(m => m.renderOrder <= -6 && m.renderOrder >= -8),
    puddles = all.find(m => m.name === 'puddles'),
    pools = [],
    rubber = all.find(m => m.name === 'rubber'),
    dark = [],
    look = at => {
      R.t = at;
      placeCars(0);
      pools.push(puddles.visible);
      dark.push(rubber.material.opacity);
      return roads.map(m => m.material.color.g);
    };
  R.rain = [[1000, 4000]];
  const [dry, start, wet, drying, after] = [900, 1100, 3000, 4700, 6000].map(look);
  Object.assign(R, {t, rain});
  placeCars(0);
  const {position: p, color: c} = rubber.geometry.attributes,
    {loop, edge} = TERRAIN,
    n = loop.length / 2;
  let off = 0;
  for (let i = 0; i < n; i += 10) {
    // the darkest place across the band is on one of the lines
    let best = [0, 0];
    for (let k = i * 48; k < i * 48 + 48; k++) if (k % 6 === 0 && c.getW(k) > best[0]) best = [c.getW(k), k];
    const j = (i + 1) % n,
      [hx, hz] = [loop[2 * j] - loop[2 * i], loop[2 * j + 1] - loop[2 * i + 1]],
      lat = ((p.getZ(best[1]) - loop[2 * i + 1]) * hx - (p.getX(best[1]) - loop[2 * i]) * hz) / Math.hypot(hx, hz);
    if (!['GTP', 'LMP2', 'GTD'].some(k => Math.abs(lineOf(k).lat[i] - lat) < 0.8)) off++;
    if (lat < edge[2 * i] - 0.2 || lat > edge[2 * i + 1] + 0.2) off++;
  }
  return [
    roads.length !== 6 && `${roads.length} pieces of road get wet, not 6`,
    roads.some((_, k) => !(dry[k] === 1 && after[k] === 1)) && 'the dry asphalt is not its own colour',
    roads.some((_, k) => !(wet[k] < 0.6 && start[k] < 1 && start[k] > wet[k])) &&
      'the asphalt does not darken in the rain',
    roads.some((_, k) => !(drying[k] > wet[k] && drying[k] < 1)) && 'the asphalt does not dry bit by bit',
    off && `the rubber is off the racing line at ${off} places`,
    pools.join() !== 'false,true,true,true,false' && `puddles do not come and go with the rain: ${pools}`,
    !(dark[2] < dark[0] && dark[4] > dark[3]) && `the rubber does not wash off and build up again: ${dark}`
  ].filter(Boolean);
}
/** After the flag nobody jumps to the garages: every car finishes its lap, does another and parks in its own stall. */
function home() {
  const {cars, R, placeCars, VIS, pits} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    dt = 1 / 30,
    n = TERRAIN.loop.length / 2,
    was = new Map(),
    drove = new Map(),
    turn = (a, b) => a - b - Math.round((a - b) / n) * n;
  let jump = 0,
    jumps = 0;
  R.t = 1000;
  R.caut = [];
  R.sc = null;
  VIS.clear();
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: i === 5, dist: (i * 0.618) % 1, wave: false})
  );
  const step = () => {
    placeCars(dt);
    for (const {c, g} of cars) {
      const v = VIS.get(c),
        m = was.get(c),
        {x, z} = g.position;
      if (!v) continue;
      was.set(c, {x, z, a: v.a});
      if (!m) continue;
      const d = Math.hypot(x - m.x, z - m.z);
      if (d > 4) jumps++;
      jump = Math.max(jump, d);
      if (R.done && !v.lane) drove.set(c, (drove.get(c) ?? 0) + turn(v.a, m.a) / n);
    }
  };
  for (let s = 0; s < 300; s++) {
    for (const {c} of cars) c.dist = (c.dist + dt / base[c.cls]) % 1;
    step();
  }
  was.clear();
  const left = new Map(cars.map(({c}) => [c, 1 - c.dist])),
    laps = cars.map(({c}) => c.laps);
  R.done = true;
  for (let s = 0; s < 480 * 30; s++) {
    R.flagMs = Date.now() - s * dt * 1000;
    step();
  }
  const run = cars.filter(({c}) => !c.dnf),
    out = run.filter(({c, g}) => {
      const p = pits[cars.findIndex(o => o.c === c)];
      return !VIS.get(c).lane || Math.hypot(g.position.x - p.x, g.position.z - p.z) > 0.5;
    }),
    short = run.filter(({c}) => !(drove.get(c) > left.get(c) + 0.85 && drove.get(c) < left.get(c) + 1.1));
  return [
    jumps && `after the flag a car jumps ${jump.toFixed(1)} units (${jumps} times)`,
    out.length && `${out.length} cars are not in their stall 8 minutes after the flag`,
    short.length &&
      `${short.length} cars do not do one lap more: ${short.slice(0, 3).map(({c}) => (drove.get(c) - left.get(c)).toFixed(2))}`,
    cars.some(({c}, i) => c.laps !== laps[i]) && 'the lap after the flag counts for the result'
  ].filter(Boolean);
}
/** No car into a wall, a fence or a building, as they are drawn: racing, after a mistake or with a puncture, in and out
    of the pits and on the lap after the flag. */
function walls() {
  const {cars, R, placeCars, VIS} = window.PE,
    M = 1 / TERRAIN.scale, // units a metre
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    dt = 1 / 30,
    [long, wide] = [2.3 * M, 0.95 * M], // half a car
    grid = new Map(), // points along every wall, by squares of 4 units
    hits = new Map(),
    cell = (x, z) => Math.floor(x / 4) * 10000 + Math.floor(z / 4),
    add = (r, half, name) => {
      for (let j = 0; j + 3 < r.length; j += 2) {
        const [dx, dz] = [r[j + 2] - r[j], r[j + 3] - r[j + 1]],
          m = Math.ceil(Math.hypot(dx, dz) * 4) || 1;
        for (let i = 0; i <= m; i++) {
          const [x, z] = [r[j] + (dx * i) / m, r[j + 1] + (dz * i) / m],
            k = cell(x, z);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push([x, z, half, name]);
        }
      }
    };
  // as track.ts draws them: 0 wall, 1 tyres, 2 fence, 3 wall and fence
  for (const [kind, r] of TERRAIN.barriers)
    add(r, [0.25, 0.8, 0, 0.25][kind] * M, ['wall', 'tyres', 'fence', 'wall'][kind]);
  for (const b of TERRAIN.buildings) if (!(b[3] > 0)) add([...b[2], ...b[2].slice(0, 2)], 0, 'building');
  VIS.clear();
  Object.assign(R, {t: 1000, caut: [], sc: null});
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, dist: (i * 0.618) % 1})
  );
  for (let s = 0; s < 420 * 30; s++) {
    if (s === 8100) R.done = true; // the flag, after 270 s
    if (R.done) R.flagMs = Date.now() - (s - 8100) * dt * 1000;
    else
      cars.forEach(({c}, i) => {
        if (c.pit > 0) return void (c.pit = Math.max(0, c.pit - dt));
        if (c.hold > 0) return void (c.hold = Math.max(0, c.hold - dt));
        const d = c.dist + dt / base[c.cls];
        c.dist = d % 1;
        c.in = i % 6 === 2 && d > 0.9 && d < 1;
        if (d < 1) return;
        c.laps++;
        if (i % 3 === 1) Object.assign(c, {hold: i % 12 === 1 ? 60 : 8 + (i % 13), crash: i % 12 === 4});
        if (i % 6 === 2) Object.assign(c, {out: c.laps, pit: 60, stop: {fuel: 40, tyres: 20, t: 60}});
      });
    placeCars(dt);
    if (s < 30) continue;
    for (const {c, g} of cars) {
      const {x, z} = g.position,
        [cos, sin] = [Math.cos(g.rotation.y), -Math.sin(g.rotation.y)];
      for (const i of [-4, 0, 4])
        for (const j of [-4, 0, 4])
          for (const [wx, wz, half, name] of grid.get(cell(x + i, z + j)) ?? []) {
            const [dx, dz] = [wx - x, wz - z],
              [u, w] = [Math.abs(dx * cos + dz * sin) - long, Math.abs(dz * cos - dx * sin) - wide], // out of each side
              deep = half - (u > 0 && w > 0 ? Math.hypot(u, w) : Math.max(u, w));
            if (deep < 0.05) continue;
            const v = VIS.get(c),
              k = `${name} ${v?.lane ? 'in the pit lane' : `at point ${Math.round(v?.a / 20) * 20}`}`;
            hits.set(k, Math.max(hits.get(k) ?? 0, deep));
          }
    }
  }
  return [...hits].map(([k, deep]) => `a car goes ${(deep / M).toFixed(1)} m into the ${k}`);
}

/** What the engine says goes wrong is seen: spins go all the way round, crashes end against the wall and throw bits off,
    and a car that retires stands off the track until the safety car leaves, then is in its garage. */
function crashes() {
  const {cars, R, placeCars, VIS, cam, pits, chassisOf, partsOf, spread} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    dt = 1 / 60,
    n = TERRAIN.loop.length / 2,
    {edge} = TERRAIN,
    seen = new Map(),
    [dead, late] = [cars[10], cars[30]],
    bad = [];
  let scene = cars[0].g,
    bits = 0,
    jump = 0;
  while (scene.parent) scene = scene.parent;
  const pile = scene.getObjectByName('bits');
  VIS.clear();
  Object.assign(R, {t: 1000, caut: [], sc: null});
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, dist: (i * 0.618) % 1})
  );
  const off = ({c}) => {
    const v = VIS.get(c),
      i = Math.floor(v.a) % n;
    return v.lat < 0 ? edge[2 * i] - v.lat : v.lat - edge[2 * i + 1];
  };
  let parked = 0,
    was = null;
  for (let s = 0; s < 260 * 60; s++) {
    R.t += dt;
    cars.forEach((o, i) => {
      const {c} = o;
      if (c.dnf) return;
      if (c.hold > 0) return void (c.hold = Math.max(0, c.hold - dt));
      c.dist += dt / base[c.cls];
      if (c.dist < 1) return;
      c.dist -= 1;
      c.laps++;
      if (o === dead && s > 600) {
        Object.assign(c, {dnf: true, stopped: R.t});
        R.caut = [[R.t, R.t + 90]];
      } else if (i % 5 === 1 && !seen.has(o) && !R.caut.length) {
        const damage = i % 10 === 1 ? [0.3, 0.6, 0.95][((i - 1) / 10) % 3] : 0,
          parts = damage ? spread(partsOf(chassisOf(c).file), -2.1, 0.6, damage) : {};
        Object.assign(c, {hold: 14, crash: !!damage, damage, parts, struck: damage ? [-2.1, 0.6, damage] : null});
        seen.set(o, {crash: c.crash, turned: 0, hit: false, kind: ''});
      }
    });
    const on = [...seen.keys()].find(({c}) => VIS.get(c)?.slip?.stage === 'off');
    if (on) cam.position.copy(on.g.position).y += 5;
    placeCars(dt);
    bits = Math.max(bits, pile.count);
    for (const [{c}, m] of seen) {
      const v = VIS.get(c);
      m.turned = Math.max(m.turned, Math.abs(v.yaw));
      m.kind ||= v.slip?.kind ?? '';
      m.hit ||= v.slip?.hit != null;
    }
    if (dead.c.dnf && R.t < R.caut[0][1]) {
      const {x, z} = dead.g.position;
      if (was) jump = Math.max(jump, Math.hypot(x - was.x, z - was.z));
      was = {x, z};
      if (R.t > R.caut[0][1] - 5) parked = VIS.get(dead.c).v > 0.1 ? -1 : off(dead);
    }
  }
  const all = [...seen.values()],
    spins = all.filter(m => m.kind === 'spin'),
    hits = all.filter(m => m.crash);
  if (!spins.length || spins.some(m => m.turned < 3)) bad.push(`${spins.length} spins, not all of them go round`);
  if (!hits.length || hits.some(m => !m.hit))
    bad.push(`${hits.filter(m => !m.hit).length} of ${hits.length} crashes miss the wall`);
  // a light crash only dents the car, a harder one leaves a part hanging and the worst one tears it off
  for (const [{c, w}, m] of seen) {
    if (!m.crash) continue;
    const {gone, hang} = w.m.userData.hurt ?? {},
      n = gone && [[...gone], hang.map(h => h.name)].map(l => l.filter(p => !p.startsWith('mirror')).length),
      ok = n && (c.damage < 0.5 ? !n[0] && !n[1] : c.damage < 0.75 ? !n[0] && n[1] : n[0]);
    if (!ok)
      bad.push(`a crash of ${c.damage} leaves ${n ? `${n[0]} parts off and ${n[1]} hanging` : 'no damage to see'}`);
    Object.assign(c, {damage: 0, crash: false, blows: [], parts: {}, struck: null});
  }
  placeCars(dt);
  if ([...seen].some(([{w}, m]) => m.crash && w.m.userData.hurt)) bad.push('a repaired car still looks damaged');
  if (bits < 10) bad.push('no bits fly off in a crash');
  if (jump > 1) bad.push(`a car that retires jumps ${jump.toFixed(1)} units`);
  if (!(parked > 1)) bad.push(`a car that retires stands ${parked.toFixed(1)} units off the track`);
  const box = pits[10];
  if (Math.hypot(dead.g.position.x - box.x, dead.g.position.z - box.z) > 0.5)
    bad.push('a car that retired is not in its garage after the safety car');
  // the page opened again in the middle of it
  Object.assign(late.c, {dnf: true, stopped: R.t - 200});
  R.caut = [[R.t - 200, R.t + 500]];
  VIS.clear();
  placeCars(dt);
  const at = off(late);
  if (!(at > 1) || VIS.get(late.c).v > 0)
    bad.push(`back in the game, a retired car stands ${at.toFixed(1)} units off the track`);
  return bad;
}

/** Contact the engine decides is seen: the car behind runs into the one ahead, both are marked, and the one that comes
    off worse goes off from there. */
function contacts() {
  const {cars, R, placeCars, VIS} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    dt = 1 / 60,
    bad = [],
    pairs = [];
  // two cars one on top of the other before the start
  VIS.clear();
  R.t = -100;
  for (let s = 0; s < 30; s++) {
    cars[1].c.dist = cars[0].c.dist;
    placeCars(dt);
  }
  VIS.clear();
  Object.assign(R, {t: 1000, caut: [], sc: null});
  cars.forEach(({c}, i) => {
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, dist: (i * 0.618) % 1});
    Object.assign(c, {damage: 0, crash: false, touch: null, blows: [], parts: {}});
  });
  // the last ones, all of one class, two by two: they touch after the line, where the engine decides it
  for (let i = cars.length - 12; i < cars.length; i += 2) {
    const [a, b] = [cars[i].c, cars[i + 1].c];
    a.dist = 0.85 - 0.07 * pairs.length;
    b.dist = a.dist + 0.005;
    pairs.push({a, b, off: [null, b, a][pairs.length % 3], met: false, spin: 99});
  }
  for (let s = 0; s < 150 * 60; s++) {
    R.t += dt;
    for (const {c} of cars) {
      if (c.hold > 0) c.hold = Math.max(0, c.hold - dt);
      else if ((c.dist += dt / base[c.cls]) >= 1) {
        [c.dist, c.laps] = [c.dist - 1, c.laps + 1];
        const p = pairs.find(p => p.a === c && !c.touch);
        if (!p) continue;
        c.touch = {num: p.b.num, t: R.t, end: -1, off: p.off === c};
        p.b.touch = {num: c.num, t: R.t, end: 1, off: p.off === p.b};
        if (p.off) Object.assign(p.off, {hold: 14, damage: 0.4});
      }
    }
    placeCars(dt);
    for (const p of pairs) {
      if (VIS.get(p.a).met && !p.met) [p.met, p.t] = [true, R.t];
      if (p.met && p.off && VIS.get(p.off).slip?.stage === 'off') p.spin = Math.min(p.spin, R.t - p.t);
    }
  }
  const missed = pairs.filter(p => !p.met).length,
    late = pairs.filter(p => p.off && !(p.spin < 6)).length;
  if (missed > 1) bad.push(`${missed} of ${pairs.length} contacts are not seen`);
  if (late > 1) bad.push(`${late} cars that are hit do not go off there and then`);
  if (pairs.some(({a, b}) => !a.blows.length || !b.blows.length)) bad.push('a contact leaves no mark on the cars');
  return bad;
}

/** Accidents with traffic behind, under green and yellow: hits share out speed, push and turn; nobody stops dead, jumps
    or drives through another, and those behind get by. */
function pileup() {
  const {cars, R, placeCars, VIS} = window.PE,
    dt = 1 / 60,
    bad = [],
    group = cars.slice(-6);
  let turned = 0,
    pushed = 0;
  for (const kind of ['spin', 'crash', 'out', 'spin back', 'crash back', 'out back'])
    for (const yellow of [false, true]) {
      if (kind.startsWith('out') && !yellow) continue; // that always brings out the safety car
      const tag = kind + (yellow ? ' yellow' : '');
      VIS.clear();
      Object.assign(R, {t: 1000, caut: [], local: [], sc: null});
      cars.forEach(({c}) => {
        const k = group.findIndex(o => o.c === c);
        Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, slow: 0, laps: 9});
        Object.assign(c, {damage: 0, crash: false, touch: null, blows: [], parts: {}});
        if (k < 0) Object.assign(c, {dnf: true, stopped: 0}); // in their garages: only these six are needed
        c.dist = 0.95 - Math.max(0, k) * 0.0045;
      });
      const [a, b] = group.map(o => o.c),
        off = kind.endsWith('back') ? b : a,
        past = new Map();
      let hit = 0,
        worst = 0,
        what = '',
        through = 0,
        jump = 0,
        met = false;

      for (let s = 0; s < 45 * 60; s++) {
        R.t += dt;
        for (const {c} of cars) {
          if (c.dnf) continue;
          if (c.hold > 0) c.hold = Math.max(0, c.hold - dt);
          else if ((c.dist += dt / (yellow && hit ? 200 : 122)) >= 1) {
            [c.dist, c.laps] = [c.dist - 1, c.laps + 1];
            if (c !== b || b.touch) continue;
            b.touch = {num: a.num, t: R.t, end: -1, off: off === b};
            a.touch = {num: b.num, t: R.t, end: 1, off: off === a};
            Object.assign(off, {crash: !kind.startsWith('spin'), at: 0.1, hold: 14, damage: 0.4});
            if (kind.startsWith('out')) Object.assign(off, {dnf: true, stopped: R.t, damage: 0.9});
            hit = R.t;
            if (yellow) Object.assign(R, {caut: [[R.t, R.t + 900, 0]], sc: (off.dist + 0.1) % 1});
          }
        }
        if (yellow && hit) R.sc = (R.sc + dt / 200) % 1;
        placeCars(dt);
        if (hit && group.some(({c}) => VIS.get(c)?.knock)) met = true;
        const at = group.map(({c, g}) => ({c, v: VIS.get(c), x: g.position.x, z: g.position.z}));
        at.forEach(({c, v, x, z}, i) => {
          const h = past.get(c) ?? [];
          past.set(c, h);
          if (h.length) jump = Math.max(jump, Math.hypot(x - h.at(-1).x, z - h.at(-1).z) - h.at(-1).v * dt);
          h.push({x, z, v: v.v, near: at.some((o, j) => j !== i && Math.hypot(o.x - x, o.z - z) < 4) || v.rubs});
          if (h.length > 13) h.shift();
          const lost = (h[0].v - v.v) / (h.length * dt);
          if (h.length > 12 && !h.some(p => p.near) && lost > worst)
            [worst, what] = [
              lost,
              `car ${i} ${(h[0].v * 5.79).toFixed(0)} to ${(v.v * 5.79).toFixed(0)} km/h ${v.slip?.kind}/${v.slip?.stage}`
            ];
          if (hit) {
            turned = Math.max(turned, Math.abs(v.yaw));
            pushed = Math.max(pushed, Math.abs(v.slide ?? 0));
          }
          for (const o of at.slice(i + 1)) if (Math.hypot(o.x - x, o.z - z) < 0.9) through++;
        });
      }
      const stuck = group.filter(({c}) => c !== off && !c.dnf && VIS.get(c).v < 8).length;
      if (worst > 24) bad.push(`${tag}: a car stops dead: ${what}`);
      if (through > 6) bad.push(`${tag}: cars go through each other, ${through} frames`);
      if (jump > 1) bad.push(`${tag}: a car jumps ${jump.toFixed(1)} units`);
      if (!met) bad.push(`${tag}: the two cars never touch`);
      if (stuck) bad.push(`${tag}: ${stuck} cars never get by`);
    }
  if (turned < 0.3 || pushed < 0.6)
    bad.push(`hits hardly move the cars: turned ${turned.toFixed(1)}, pushed ${pushed.toFixed(1)}`);
  return bad;
}

/** The end of a full course yellow, on the race engine: the queue runs to the green in file,
    with nobody on the grass and next to no contact, those coming out of the pits included. */
async function lastYellow(seed) {
  const now = Date.now();
  Object.assign(PE.G, {
    phase: 'arrived',
    wk: {start: now, from: now, at: now, seed, done: 3, missed: 0, work: ['pace', 'tyres']}
  });
  PE.startRace();
  const {cars, R, placeCars, VIS, step} = window.PE,
    n = TERRAIN.loop.length / 2,
    {edge} = TERRAIN,
    dt = 1 / 30;
  window.requestAnimationFrame = () => 0; // the game's own clock stands still meanwhile
  Object.assign(R, {t: 1, rain: [], warns: []});
  while (R.t < 5000) {
    step(5);
    Object.assign(R, {caut: [], local: []});
  }
  const from = R.t;
  R.caut = [[from, from + 1100, 0]];
  R.sc = Math.max(...R.cars.filter(c => !c.dnf).map(c => c.laps + c.dist));
  while (R.t < from + 860) step(1); // everybody is back from the pits
  VIS.clear();
  let off = 0,
    knocks = 0;
  while (R.t < from + 1095) {
    step(dt);
    placeCars(dt);
    if (R.t < from + 875) continue; // they settle down first
    for (const {c} of cars) {
      const v = VIS.get(c);
      if (!v || v.lane || c.dnf || c.pit || v.slip) continue;
      const i = Math.floor(v.a) % n;
      if (Math.max(edge[2 * i] - v.lat, v.lat - edge[2 * i + 1]) > 1.2) off += dt;
      if (v.knock) knocks++;
    }
  }
  return [
    off > 1 && `under a full course yellow cars spend ${off.toFixed(1)} s on the grass`,
    knocks > 30 && `cars in the queue run into each other: ${knocks} frames`
  ].filter(Boolean);
}

/** A stop has a screen of its own, with the car from above in the parts of its model: tap one to repair it or leave it. */
function stopMenu() {
  const {R, MODEL, chassisOf, partsOf, renderAll} = window.PE,
    $ = q => document.querySelector(q),
    all = q => [...document.querySelectorAll(q)],
    bad = [];
  for (const [file, m] of Object.entries(MODEL)) {
    const cut = Object.keys(m.userData.parts ?? {}).filter(p => p !== 'shell');
    if (cut.sort().join() !== partsOf(file).sort().join()) bad.push(`${file}: its parts are ${cut}`);
  }
  const c = R.me,
    names = partsOf(chassisOf(c).file),
    [torn, hangs, dent] = names;
  Object.assign(c, {parts: {[torn]: 0.9, [hangs]: 0.6, [dent]: 0.3}, damage: 0.9, noFix: false});
  Object.assign(R, {kit: {body: 1, mech: 0}, plan: {}});
  if (!$('#side .list') || $('#side').hidden) $('#bWall').click();
  renderAll();
  $('[data-stop]').click();
  const rows = () => all('#side .jr[aria-pressed]'),
    on = () => rows().map(e => e.getAttribute('aria-pressed') === 'true'),
    fix = () => Object.values(R.plan)[0]?.fix?.join();
  if ($('#side [data-pace]')) bad.push('the stop is not a screen of its own');
  if (all('.topview > g').length !== names.length)
    bad.push(`${all('.topview > g').length} parts drawn of ${names.length}`);
  if (on().join() !== 'true,false,true') bad.push(`with one spare part: ${on()}`);
  if (!rows()[1].disabled) bad.push('a part can be replaced with no spares');
  rows()[0].click(); // leave the torn one: its spare is free for the other
  if (on().join() !== 'false,false,true' || rows()[1].disabled) bad.push(`after leaving a part: ${on()}`);
  rows()[1].click();
  if (on().join() !== 'false,true,true') bad.push(`after choosing another one: ${on()}`);
  const g = all('.topview g[data-fix]').find(e => e.textContent.includes('30%'));
  g?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
  if (fix() !== hangs) bad.push(`tapping the car orders ${fix()}`);
  const fills = all('.topview > g').map(e => e.querySelector('use:last-child').getAttribute('fill'));
  if (new Set(fills).size !== 4) bad.push(`${new Set(fills).size} colours of damage, 4 expected`);
  const list = $('#side .list');
  const boxes = [...list.children].map(e => e.getBoundingClientRect());
  if (boxes.some((r, i) => i && r.top < boxes[i - 1].bottom - 1))
    bad.push('things on the stop screen cover each other');
  if (list.scrollWidth > list.clientWidth + 1) bad.push('the stop screen is wider than the panel');
  $('[data-stop]').click();
  if (!$('#side [data-pace]')) bad.push('no way back to the pit wall');
  return bad;
}

/** What the car shows is what the menu says: the parts that are bent, hang or are gone are those with damage, and no other. */
function sameDamage() {
  const {cars, R, MODEL, chassisOf, partsOf, spread, placeCars, VIS} = window.PE,
    bad = [];
  Object.assign(R, {t: 1000, caut: [], local: []});
  for (const car of [cars.find(o => o.c.me), cars.find(o => !o.c.me && o.c.cls === 'GTP')]) {
    const {c} = car,
      file = chassisOf(c).file;
    // hours of knocks in traffic leave dents you can see, up to a limit, and none where the menu says nothing
    const knocks = [-2.1, -1.4, 0, 1.4, 1.8, 2.2].flatMap(x => [
      [x, 0.9, 1.5, 2],
      [x, -0.9, 1.5, 2]
    ]);
    for (const [parts, most] of [
      [{}, 0.001],
      [Object.fromEntries(partsOf(file).map(p => [p, 0.3])), 0.27]
    ]) {
      Object.assign(c, {parts, blows: knocks, damage: 0, mech: {}, crash: false, touch: null, hold: 0, pit: 0});
      VIS.delete(c);
      placeCars(1 / 60);
      const [a, b] = [car.w.m, MODEL[file]].map(
        m => m.children.find(o => o.name === 'body').geometry.attributes.position.array
      );
      let deep = a.length === b.length ? 0 : 9; // 9 = parts hang or are gone
      for (let i = 0; i < a.length; i++) deep = Math.max(deep, Math.abs(a[i] - b[i]));
      if (deep > most) bad.push(`#${c.num} ${c.cls}: knocks in traffic bend the car ${deep.toFixed(2)} m`);
      if (most > 0.1 && deep < 0.1) bad.push(`#${c.num} ${c.cls}: knocks in traffic leave no dent`);
    }
    // a broken suspension leans its wheel, and only that one; changed, it stands straight
    for (const mech of [{suspension: {bad: 1, wheel: 2}}, {}]) {
      Object.assign(c, {mech, crash: false, touch: null, hold: 0, pit: 0});
      VIS.delete(c);
      placeCars(1 / 60);
      placeCars(1 / 60);
      const lean = car.w.m.children
        .filter(o => o.name.startsWith('wheel_') && Math.abs(o.rotation.x) > 0.1)
        .map(o => o.name);
      if (lean.join() !== (mech.suspension ? 'wheel_rl' : ''))
        bad.push(`#${c.num} ${c.cls}: wheels that lean: ${lean.join() || 'none'}`);
    }
    for (const [x, z, hard] of [
      [-2.1, 0.6, 0.4],
      [2.1, -0.6, 0.4],
      [-2.1, -0.6, 0.95],
      [2.1, 0.6, 0.95]
    ]) {
      const parts = spread(partsOf(file), x, z, hard),
        // a touch at the other end, which only scratches
        blows = [
          [x, z, hard, 0],
          [-x, z, 0.5, 2]
        ];
      Object.assign(c, {parts, blows, damage: hard, crash: false, touch: null, hold: 0, pit: 0});
      VIS.delete(c);
      placeCars(1 / 60);
      const {gone, hang} = car.w.m.userData.hurt,
        what = `hit ${hard} at ${x}`,
        list = f =>
          Object.keys(parts)
            .filter(p => f(parts[p]))
            .sort()
            .join();
      if ([...gone].sort().join() !== list(v => v >= 0.75))
        bad.push(`#${c.num} ${c.cls}: ${what}: gone ${[...gone]}, not ${list(v => v >= 0.75)}`);
      if (
        hang
          .map(h => h.name)
          .sort()
          .join() !== list(v => v >= 0.5 && v < 0.75)
      )
        bad.push(`#${c.num} ${c.cls}: ${what}: other parts hang`);
      if (gone.size || hang.length) continue;
      for (const name of ['body', 'dark', 'glass']) {
        const mesh = car.w.m.children.find(o => o.name === name),
          whole = MODEL[file].children.find(o => o.name === name);
        if (!mesh || !whole) continue;
        const [a, b] = [mesh, whole].map(m => m.geometry.attributes.position.array);
        for (const [p, [from, count]] of Object.entries(whole.userData.parts ?? {})) {
          let most = 0;
          for (let i = 3 * from; i < 3 * (from + count); i++) most = Math.max(most, Math.abs(a[i] - b[i]));
          if (p !== 'shell' && !parts[p] && most > 0.001)
            bad.push(`#${c.num} ${c.cls}: ${what}: ${p} is bent ${most.toFixed(2)} m with no damage`);
        }
      }
    }
  }
  return bad;
}

/** At night the lamps light the track at the corners and the floor of the pits, not the straights. */
async function lampLight() {
  const {R, FLOODS, pits, cam, cars, renderer} = window.PE,
    gl = renderer.getContext(),
    n = TERRAIN.loop.length / 2,
    raf = window.requestAnimationFrame,
    bad = [];
  let scene = cars[0].g;
  while (scene.parent) scene = scene.parent;
  const far = Array.from({length: n}, (_, i) => i).sort((a, b) => {
      const d = i => Math.min(...FLOODS.map(p => Math.min(Math.abs(p.i - i), n - Math.abs(p.i - i))));
      return d(b) - d(a);
    })[0], // the point of the track furthest from any floodlight
    point = i => ({x: TERRAIN.loop[2 * i], z: TERRAIN.loop[2 * i + 1]}),
    // how bright the ground is there from above, at race time t
    bright = async ({x, z}, t) => {
      R.t = t;
      await new Promise(ok => raf(ok));
      R.t = t;
      await new Promise(ok => raf(ok));
      cars.forEach(({g}) => (g.visible = false));
      cam.position.set(x, 30, z + 0.1);
      cam.lookAt(x, 0, z);
      cam.updateMatrixWorld();
      renderer.render(scene, cam);
      const [w, h] = [40, 40],
        px = new Uint8Array(4 * w * h);
      gl.readPixels(
        (gl.drawingBufferWidth - w) >> 1,
        (gl.drawingBufferHeight - h) >> 1,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        px
      );
      return px.reduce((s, v, i) => s + (i % 4 < 3 ? v : 0), 0) / (3 * w * h);
    };
  R.caut = [];
  R.local = [];
  for (const {c} of cars) Object.assign(c, {dnf: true, stopped: 0}); // no headlights going by the dark straight
  if (FLOODS.length < 8) bad.push(`only ${FLOODS.length} floodlights`);
  const dark = await bright(point(far), 37000),
    corner = await bright(point(FLOODS[2].i), 37000),
    pit = await bright(pits[20], 37000);
  if (corner < dark * 1.4)
    bad.push(`a floodlit corner is no brighter than a dark straight: ${corner.toFixed(0)} and ${dark.toFixed(0)}`);
  if (pit < dark * 1.4)
    bad.push(`the pits are no brighter than a dark straight: ${pit.toFixed(0)} and ${dark.toFixed(0)}`);
  return bad;
}

/** At night the headlights light the track ahead of a car, away from the lamps, and shadows do not break the picture. */
async function beams() {
  const {R, cam, cars, renderer, headlights, FLOODS} = window.PE,
    gl = renderer.getContext(),
    raf = window.requestAnimationFrame,
    n = TERRAIN.loop.length / 2;
  let scene = cars[0].g;
  while (scene.parent) scene = scene.parent;
  const frame = async () => {
      Object.assign(R, {t: 37000, caut: [], local: [], rain: []});
      await new Promise(ok => raf(ok));
    },
    away = c => Math.min(...FLOODS.map(p => Math.abs(p.i / n - c.dist))),
    // how bright the ground is from above
    bright = (x, z) => look([x, 30, z + 0.1], [x, 0, z]),
    // how bright what the camera has in the middle is
    look = (from, to) => {
      cam.position.set(...from);
      cam.lookAt(...to);
      cam.updateMatrixWorld();
      renderer.render(scene, cam);
      const px = new Uint8Array(4 * 100);
      gl.readPixels(
        (gl.drawingBufferWidth - 10) >> 1,
        (gl.drawingBufferHeight - 10) >> 1,
        10,
        10,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        px
      );
      return px.reduce((s, v, i) => s + (i % 4 < 3 ? v : 0), 0) / 300;
    },
    bad = [];
  // the camera low and looking down at one end of the circuit: the cars at the other end light the track all the same
  window.PE.G.cam = 'aerial';
  Object.assign(window.PE.VC, {ax: 0, az: 0, ah: 60, apitch: 1});
  for (let k = 0; k < 90; k++) await frame();
  const on = headlights(),
    far = cars
      .filter(({g}) => Math.hypot(g.position.x, g.position.z) > 200)
      .map(o => o.c)
      .filter(c => !c.dnf && !c.pit)
      .sort((a, b) => away(b) - away(a))[0],
    g = cars.find(o => o.c === far).g,
    h = -g.rotation.y,
    at = d => [g.position.x + Math.cos(h) * d, g.position.z + Math.sin(h) * d];
  if (on.length < 40) bad.push(`only ${on.length} cars with their headlights on`);
  const spot = at(9),
    hide = () => cars.forEach(o => (o.g.visible = false));
  hide();
  const lit = bright(...spot);
  for (const {c} of cars) Object.assign(c, {dnf: true, stopped: 0}); // the same place with no headlights
  for (let k = 0; k < 3; k++) await frame();
  hide();
  const dark = bright(...spot);
  if (lit < dark * 1.3)
    bad.push(`far headlights do not light the track: ${lit.toFixed(0)}, and ${dark.toFixed(0)} without them`);
  // the wall between the pits and the track stops them, both ways
  const box = window.PE.pits[27],
    road = Array.from({length: n}, (_, i) => TERRAIN.loop.slice(2 * i, 2 * i + 2)).sort(
      (a, b) => Math.hypot(a[0] - box.x, a[1] - box.z) - Math.hypot(b[0] - box.x, b[1] - box.z)
    )[0],
    [wx, wz] = [road[0] - box.x, road[1] - box.z],
    gap = Math.hypot(wx, wz),
    walls = TERRAIN.barriers
      .filter(([kind]) => kind !== 2)
      .flatMap(([, r]) =>
        Array.from({length: r.length / 2 - 1}, (_, i) => {
          const [x, z, x1, z1] = r.slice(2 * i, 2 * i + 4),
            [ex, ez] = [x1 - x, z1 - z],
            k = wx * ez - wz * ex,
            t = ((x - box.x) * ez - (z - box.z) * ex) / k,
            u = ((x - box.x) * wz - (z - box.z) * wx) / k;
          return t > 0 && t < 1 && u >= 0 && u <= 1 ? t * gap : NaN;
        }).filter(t => t === t)
      )
      .sort((a, b) => a - b),
    place = t => [box.x + (wx / gap) * t, box.z + (wz / gap) * t];
  if (!walls.length) bad.push('no wall between the pits and the track');
  else
    for (const [name, from, before, past, turn] of [
      ['from the pits', walls[0] - 5, walls[0] - 2, walls[walls.length - 1] + 2.5, 0],
      ['from the track', walls[walls.length - 1] + 5, walls[walls.length - 1] + 2, walls[0] - 2.5, Math.PI]
    ]) {
      const [x, z] = place(from),
        car = {x, z, h: Math.atan2(wz, wx) + turn, reach: 1, g: cars[0].g, lamp: [1.3, 0.4, 0.43]},
        shine = t => {
          const [off, on] = [[], [car]].map(l => {
            window.PE.drawBeams(renderer, l, 1, x, z, 100);
            return bright(...place(t));
          });
          return on - off;
        },
        [here, there] = [shine(before), shine(past)];
      // its two faces, looked at from each side, a little above the ground
      const wall = turn ? [walls[walls.length - 1], walls[0]] : [walls[0], walls[walls.length - 1]],
        s = turn ? -1 : 1,
        face = (t, side) => {
          const [off, on] = [[], [car]].map(l => {
            window.PE.drawBeams(renderer, l, 1, x, z, 100);
            const [a, b] = [place(t + side * 4), place(t)],
              y = window.PE.groundY(...b) + 0.35;
            return look([a[0], y + 0.6, a[1]], [b[0], y, b[1]]);
          });
          return on - off;
        },
        [front, back] = [face(wall[0], -s), face(wall[1], s)];
      if (front < 10) bad.push(`headlights ${name} do not light the wall: ${front.toFixed(0)}`);
      if (back > 3)
        bad.push(
          `headlights ${name} light the far face of the wall: ${back.toFixed(0)}, ${front.toFixed(0)} on the near one`
        );
      if (here < 10) bad.push(`headlights ${name} do not light up to the wall: ${here.toFixed(0)}`);
      if (there > 3)
        bad.push(`headlights ${name} go through the wall: ${there.toFixed(0)}, ${here.toFixed(0)} before it`);
    }
  // nor through another car: one 6 units ahead, on the same stretch of track
  {
    const [x, z] = road,
      p = TERRAIN.loop,
      q = Array.from({length: n}, (_, i) => i).find(i => p[2 * i] === x && p[2 * i + 1] === z),
      h = Math.atan2(p[(2 * q + 5) % (2 * n)] - z, p[(2 * q + 4) % (2 * n)] - x),
      ahead = d => [x + Math.cos(h) * d, z + Math.sin(h) * d],
      car = {x, z, h, reach: 1, g: cars[0].g, lamp: [1.3, 0.4, 0.43]},
      other = {position: {x: ahead(6)[0], z: ahead(6)[1]}, rotation: {y: -h}},
      shine = (d, bodies) => {
        const [off, on] = [[], [car]].map(l => {
          window.PE.drawBeams(renderer, l, 1, x, z, 100, bodies);
          return bright(...ahead(d));
        });
        return on - off;
      },
      [open, shut, gap] = [shine(9, []), shine(9, [other]), shine(3, [other])];
    if (open < 10 || gap < 10) bad.push(`headlights do not reach the car ahead: ${open.toFixed(0)}, ${gap.toFixed(0)}`);
    if (shut > 3) bad.push(`headlights go through the car ahead: ${shut.toFixed(0)}, ${open.toFixed(0)} without it`);
  }
  if (gl.getError()) bad.push('the graphics card complains about the headlights');
  return bad;
}

/** A local yellow: faster cars that catch slower ones there stay behind them on the screen until it ends. */
function localYellow() {
  const {cars, R, placeCars, VIS} = window.PE,
    at = 0.3,
    dt = 1 / 60,
    n = TERRAIN.loop.length / 2,
    wrap = x => x - Math.round(x);
  let passes = 0,
    calm = 0,
    after = 0;
  VIS.clear();
  Object.assign(R, {t: 5000, caut: [], sc: null, local: [{num: -1, at, from: 0, to: 1e6}]});
  const pairs = Array.from({length: 12}, (_, k) => ({slow: cars[2 * k].c, fast: cars[2 * k + 1].c, was: -1})),
    inZone = c => c.dist > at - 0.025 && c.dist < at + 0.008;
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, stop: null, in: false, hold: 0, wave: false, dnf: i >= 24, stopped: 0, dist: 0.9})
  );
  pairs.forEach(({slow, fast}, k) => {
    slow.dist = 0.255 - k * 0.018;
    fast.dist = slow.dist - 0.0045 - k * 0.0033 - (k % 4) * 0.0008; // they meet in the zone
  });
  for (let s = 0; s < 60 * 60; s++) {
    R.t += dt;
    for (const p of pairs) {
      p.slow.dist += (dt / 128) * (inZone(p.slow) ? 0.85 : 1);
      const go = (dt / 108) * (inZone(p.fast) ? 0.85 : 1);
      // as the race engine does it: behind until the zone ends
      p.fast.dist =
        inZone(p.fast) && p.fast.dist < p.slow.dist
          ? Math.max(p.fast.dist, Math.min(p.fast.dist + go, p.slow.dist - 0.0012))
          : p.fast.dist + go;
    }
    placeCars(dt);
    for (const p of pairs) {
      const ahead = Math.sign(wrap((VIS.get(p.fast).a - VIS.get(p.slow).a) / n));
      if (inZone(p.slow) && inZone(p.fast) && p.fast.dist < p.slow.dist) {
        calm++;
        if (p.was < 0 && ahead > 0) passes++;
      }
      if (p.slow.dist > at + 0.02 && ahead > 0) after++;
      p.was = ahead;
    }
  }
  R.local = [];
  VIS.clear();
  return [
    passes && `${passes} cars pass another under a local yellow`,
    !calm && 'no car behind another under the local yellow',
    !after && 'nobody passes once the local yellow ends'
  ].filter(Boolean);
}

/** The light panels show the flags: off in green, all blinking together in a full course yellow, green after it, and only
    those before the trouble in a local one. */
function flagPanels() {
  const {R, PANELS, flagLights, cars} = window.PE,
    n = PANELS.length,
    bad = [];
  let scene = cars[0].g;
  while (scene.parent) scene = scene.parent;
  const col = scene.getObjectByName('panels').instanceColor.array,
    lit = now => {
      flagLights(now);
      return PANELS.map((_, i) => {
        const [r, g] = [col[3 * i], col[3 * i + 1]];
        return col[3 * i + 2] > 0.8 ? 'b' : g < 0.3 ? '' : r > 0.5 ? 'y' : 'g';
      });
    },
    count = (now, f) => lit(now).filter(x => x === f).length;
  Object.assign(R, {t: 5000, caut: [], local: [], sc: null});
  if (n < 20) bad.push(`only ${n} light panels round the circuit`);
  if (count(0, '') !== n) bad.push('light panels on with a green track');
  R.caut = [[4900, 6000, 0]];
  R.sc = 0.5;
  if (count(0, 'y') !== n || count(400, '') !== n)
    bad.push('light panels do not blink together under full course yellow');
  R.t = 6003;
  if (count(0, 'g') !== n) bad.push('light panels are not green at the restart');
  R.t = 6020;
  if (count(0, '') !== n) bad.push('light panels stay on after the restart');
  Object.assign(R, {caut: [], local: [{num: 0, at: 0.2, from: 6000, to: 7000}]});
  const l = lit(0),
    at = l.indexOf('y');
  if (l.join('') !== 'yyg' || l[at + 2] !== 'g') bad.push(`a local yellow lights ${l.join('') || 'nothing'}`);
  R.local = [];
  // the blue one: to a GTD with a GTP less than 2 s behind, on the panel ahead of it
  const {placeCars, VIS} = window.PE,
    [slow, fast] = ['GTD', 'GTP'].map(k => cars.find(({c}) => c.cls === k).c),
    kept = cars.map(({c}) => ({...c}));
  for (const [behind, wanted] of [
    [1.6, true],
    [4, false]
  ]) {
    cars.forEach(({c}) =>
      Object.assign(c, {dnf: true, crash: false, stopped: 0, pit: 0, hold: 0, in: false, wave: false})
    );
    Object.assign(slow, {dnf: false, dist: 0.3});
    Object.assign(fast, {dnf: false, dist: 0.3});
    VIS.clear();
    placeCars(1 / 60);
    const [s, f] = [VIS.get(slow), VIS.get(fast)];
    f.a = s.a - (behind * f.v * 1.607) / (5917 / (TERRAIN.loop.length / 2));
    placeCars(1 / 60);
    const lights = lit(0),
      next = PANELS.findIndex(p => p.i > s.a);
    if (!!s.blue !== wanted || f.blue || lights.join('') !== (wanted ? 'b' : '') || (wanted && lights[next] !== 'b'))
      bad.push(`a GTP ${behind} s behind a GTD: blue flag ${!!s.blue}, panels ${lights.join('') || 'off'}`);
  }
  cars.forEach(({c}, i) => Object.assign(c, kept[i]));
  VIS.clear();
  return bad;
}

/** A part of a car on the racing line: most of the others go round it, one that cannot sends it flying, and it is gone when the safety car goes in. */
function debris() {
  const {cars, R, placeCars, VIS, WRECK} = window.PE,
    base = {GTP: 108.5, LMP2: 111.5, 'GTD PRO': 122, GTD: 122},
    dt = 1 / 60,
    bad = [];
  VIS.clear();
  Object.assign(R, {t: 1000, caut: [], sc: null});
  cars.forEach(({c}, i) =>
    Object.assign(c, {pit: 0, hold: 0, stop: null, in: false, dnf: false, wave: false, dist: (i * 0.618) % 1})
  );
  const run = s => {
    for (let i = 0; i < s * 60; i++) {
      R.t += dt;
      for (const {c} of cars) if ((c.dist += dt / base[c.cls]) >= 1) [c.dist, c.laps] = [c.dist - 1, c.laps + 1];
      placeCars(dt);
    }
  };
  run(20);
  const {g} = cars[7],
    at = g.position.clone(),
    lay = () => {
      WRECK.clear();
      WRECK.add(Object.assign(g.clone(false), {name: 'part'}), at.clone().set(0, 0, 0), 0);
      const [l] = WRECK.live;
      l.o.position.copy(at);
      l.v.set(0, 0, 0);
      l.turn.set(0, 0, 0);
    };
  run(2); // that car has gone by
  lay();
  let hits = 0;
  for (let s = 0; s < 120; s++) {
    run(1);
    if (WRECK.live[0].o.position.distanceTo(at) > 0.01) (hits++, lay());
  }
  if (hits > cars.length / 4) bad.push(`${hits} of ${cars.length} cars run over a part that lies on the track`);
  R.caut = [[R.t, R.t + 2]];
  run(1);
  if (!WRECK.live.length) bad.push('the parts are gone before the safety car goes in');
  run(2);
  if (WRECK.live.length) bad.push('parts stay on the track after the safety car');
  return bad;
}

/** Sound: silent until the player touches the page; then the closest cars, no more than eight, each in the gear for its speed,
    none from far up, and nothing at all once it is off. */
async function sounds() {
  const {G, R, cam, cars, soundNow, SND, renderAll} = window.PE,
    wait = ms => new Promise(ok => setTimeout(ok, ms)),
    until = async f => {
      for (let i = 0; i < 150 && !f(); i++) await wait(100);
      return f();
    },
    bad = [];
  if (soundNow().state) bad.push('sound starts before the player touches the page');
  document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
  if (!(await until(() => soundNow().ready))) return ['the engine sounds do not load'];
  Object.assign(R, {startMs: Date.now() - 100000, t: 100});
  G.cam = 'chase';
  renderAll();
  if (!(await until(() => soundNow().cars.length > 1))) return [`no cars heard (${soundNow().state})`];
  await wait(2000);
  const now = soundNow().cars;
  if (now.length > 8) bad.push(`${now.length} cars heard at once`);
  if (!now.some(c => c.num === R.me.num)) bad.push('your own car is not heard from behind it');
  if (now.some(c => c.speed > 60 && c.gear < 4)) bad.push(`wrong gear: ${JSON.stringify(now)}`);
  // each car is heard from the side it is on, its engine from the end with the exhaust, and the walls beside it answer
  const e = cam.matrixWorldInverse.elements;
  for (const {num, side} of now) {
    const {x, y, z} = cars.find(o => o.c.num === num).g.position,
      right = e[0] * x + e[4] * y + e[8] * z + e[12];
    if (Math.abs(side) > 0.4 && side * right < 0) bad.push(`#${num} heard from the wrong side`);
  }
  const mine = cars.find(o => o.c === R.me).g,
    from = mine.position.clone();
  await wait(300);
  const went = mine.position.clone().sub(from);
  if (went.x * Math.cos(mine.rotation.y) - went.z * Math.sin(mine.rotation.y) < 0)
    bad.push('exhaust at the front of the car');
  let most = 0;
  await until(() => (most = Math.max(most, ...soundNow().cars.map(c => c.room))) > 0.3);
  if (most <= 0.3) bad.push('no wall answers the engines');
  G.cam = 'aerial';
  renderAll();
  if (!(await until(() => !soundNow().cars.length))) bad.push('cars heard from high above the circuit');
  G.menu = 'options';
  renderAll();
  const all = document.querySelector('[data-vol="master"]');
  Object.assign(all, {value: 0}).dispatchEvent(new Event('input'));
  if (!(await until(() => soundNow().level < 0.01))) bad.push('the master volume does nothing');
  document.querySelector('#mSound').click();
  if (SND.on || !(await until(() => soundNow().state === 'suspended'))) bad.push('the sound does not go off');
  return bad;
}

/** Cars that run wide after a mistake: a race of its own, green or under yellow. */
/** Your car's panel: what it shows is what the car does on the track; retired, it goes off. */
async function carPanel() {
  const {G, R, cars, dashNow, renderAll} = window.PE,
    frame = () => new Promise(ok => requestAnimationFrame(ok)),
    g = cars.find(o => o.c === R.me).g,
    bad = [],
    seen = [];
  Object.assign(R, {startMs: Date.now() - 130000, t: 130});
  G.cam = 'chase';
  renderAll();
  for (let i = 0; i < 90; i++) await frame();
  let [x, z, at] = [g.position.x, g.position.z, performance.now()];
  const from = at,
    pedals = () => seen.some(s => s.throttle > 0.5) && seen.some(s => s.brake > 0.2);
  // until it has been on both pedals: it may start at the head of a long straight
  while (performance.now() < from + 8000 || (!pedals() && performance.now() < from + 45000)) {
    for (let i = 0; i < 12; i++) await frame();
    const now = performance.now(),
      gone = (Math.hypot(g.position.x - x, g.position.z - z) * TERRAIN.scale * 3600) / (now - at);
    seen.push({...dashNow(), gone});
    [x, z, at] = [g.position.x, g.position.z, now];
  }
  const off = seen.map(s => Math.abs(s.kmh - s.gone)).sort((a, b) => a - b)[seen.length >> 1];
  if (off > 15) bad.push(`the car panel shows a speed ${off.toFixed(0)} km/h off what the car does`);
  if (!pedals()) bad.push('the pedals of the car panel do not move');
  if (seen.some(s => s.throttle > 0.1 && s.brake > 0.1)) bad.push('the car panel shows both pedals at once');
  if (new Set(seen.map(s => s.gear)).size < 2) bad.push('the car panel never changes gear');
  if (document.querySelector('#dSN').textContent !== String(dashNow().kmh))
    bad.push('the car panel does not show its speed');
  R.me.dnf = true;
  R.me.stopped = 0;
  for (let i = 0; i < 90; i++) await frame();
  const end = dashNow();
  if (end && (end.kmh > 3 || end.rpm > 100 || end.gear !== 'N' || end.throttle))
    bad.push(`retired, the car panel shows ${JSON.stringify(end)}`);
  return bad;
}
const inRace = (test, arg) => async pg => {
    // always the same race: a failure can be looked into
    await pg.evaluate("Object.assign(PE.G, {phase: 'arrived', view: 'track'}); PE.tickWeekend(); PE.G.wk.seed = 1");
    for (let i = 0; i < 3 && (await pg.locator('[data-skip]').count()); i++) await click(pg, '[data-skip]');
    await click(pg, '#cta');
    await pg.waitForTimeout(1500);
    // on a busy computer the ground comes late: what is measured before is the loading screen's world
    await pg.waitForFunction("document.getElementById('load').hidden", null, {timeout: 60000});
    for (const e of await pg.evaluate(test, arg)) errs.push(`cars: ${e}`);
  },
  slipsGreen = inRace(mistakes, false),
  slipsYellow = inRace(mistakes, true),
  finish = inRace(home),
  solid = inRace(walls),
  mishaps = inRace(crashes),
  litter = inRace(debris),
  touches = inRace(contacts),
  pile = inRace(pileup),
  queue = inRace(lastYellow, 87), // in this race they used to run into each other out of the pits
  menu = inRace(stopMenu),
  seen = inRace(sameDamage),
  flags = inRace(flagPanels),
  calm = inRace(localYellow),
  lamps = inRace(lampLight),
  heads = inRace(beams),
  still = inRace(stills),
  sound = inRace(sounds),
  dash = inRace(carPanel);

try {
  // each on its own page, AT_ONCE at a time
  const every = {
      dash,
      newGame,
      stale,
      globe,
      city,
      cameras,
      weekend,
      slipsGreen,
      slipsYellow,
      finish,
      solid,
      mishaps,
      litter,
      touches,
      pile,
      queue,
      menu,
      seen,
      flags,
      calm,
      lamps,
      heads,
      still,
      sound
    },
    parts = Object.entries(every).filter(([name]) => !ONLY || ONLY.has(name)),
    run = async ([name, part]) => {
      const t = Date.now();
      try {
        const pg = await open(name === 'newGame' ? null : SAVE);
        await part(pg);
        await pg.context().close(); // or it keeps drawing, and slows the ones still running
      } catch (e) {
        errs.push(`${name}: ${e.message}`); // the others still get to finish
      }
      console.log(`${name} ${((Date.now() - t) / 1000).toFixed(1)} s`);
    };
  for (const name of AREAS.flatMap(([, l]) => l.split(' ')).concat(ALWAYS))
    if (name && !every[name]) errs.push(`AREAS names a part that does not exist: ${name}`);
  if (ONLY) console.log(`${parts.length} of ${Object.keys(every).length} parts, by what has changed`);
  await Promise.all(
    Array.from({length: AT_ONCE}, async () => {
      while (parts.length) await run(parts.shift());
    })
  );
} finally {
  await b.close();
  await server.close();
}
console.log(errs.join('\n') || `OK: no errors (screenshots in ${OUT})`);
process.exit(errs.length ? 1 : 0);
