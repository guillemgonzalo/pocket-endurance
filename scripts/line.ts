/* Racing lines of Sebring: `npm run line` writes web/src/line.json. Run it again after `npm run data -- terrain`.
   A point car with the grip, downforce, power and drag of each kind of car "test-drives" the measured track: every
   change to the line that makes the lap faster stays. Its grip is then set so the lap takes the game's time. */
import {readFileSync, writeFileSync} from 'node:fs';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {kerbRoom} from '../web/src/drive.ts';
import {CLASSES} from '../web/src/rules.ts';

const T = new Function('window', readFileSync('web/public/terrain.js', 'utf8') + ';return window.TERRAIN')({}),
  M: number = T.scale, // metres a unit
  N: number = T.loop.length / 2,
  MARGIN = 0.85, // units from the asphalt's edge to the middle of the car: the same as within() in track.ts
  KERB: number[][] = kerbRoom(T.kerbs, T.verge.room, N), // and how much further out where there is a kerb to ride
  X = new Float64Array(N),
  Z = new Float64Array(N),
  NX = new Float64Array(N),
  NZ = new Float64Array(N),
  lo = new Float64Array(N),
  hi = new Float64Array(N),
  at = (i: number) => (i + N) % N;
for (let i = 0; i < N; i++) {
  const [ax, az, bx, bz] = [at(i - 1), at(i + 1)].flatMap(k => [T.loop[2 * k], T.loop[2 * k + 1]]),
    l = Math.hypot(bx - ax, bz - az);
  [X[i], Z[i]] = [T.loop[2 * i], T.loop[2 * i + 1]];
  [NX[i], NZ[i]] = [-(bz - az) / l, (bx - ax) / l];
  [lo[i], hi[i]] = [T.edge[2 * i] + MARGIN - KERB[0][i], T.edge[2 * i + 1] - MARGIN + KERB[1][i]];
}
/** Metres a second squared: tyre grip × (weight + downforce·v²), power (W/kg) / v, drag·v². Typical of each kind of car. */
type Kind = {cls: string; mu: number; down: number; power: number; drag: number; brake: number};
const KINDS: Record<string, Kind> = {
  GTP: {cls: 'GTP', mu: 1.6, down: 0.0021, power: 400, drag: 0.0007, brake: 1},
  LMP2: {cls: 'LMP2', mu: 1.6, down: 0.002, power: 370, drag: 0.0007, brake: 1},
  GT3: {cls: 'GTD', mu: 1.5, down: 0.0009, power: 262, drag: 0.0006, brake: 0.95}
};
const H = 3, // points to each side the curvature is measured over
  px = new Float64Array(N),
  pz = new Float64Array(N),
  kap = new Float64Array(N),
  seg = new Float64Array(N),
  v = new Float64Array(N);
/** Places, curvature and lengths of the line `lat` from point a to b. */
function shape(lat: Float64Array, a = 0, b = N - 1) {
  for (let j = a; j <= b; j++) {
    const i = at(j);
    px[i] = (X[i] + NX[i] * lat[i]) * M;
    pz[i] = (Z[i] + NZ[i] * lat[i]) * M;
  }
  for (let j = a - H; j <= b + H; j++) {
    const i = at(j),
      p = at(j - H),
      q = at(j + H),
      n = at(j + 1),
      ux = px[i] - px[p],
      uz = pz[i] - pz[p],
      wx = px[q] - px[i],
      wz = pz[q] - pz[i];
    kap[i] =
      (2 * (ux * wz - uz * wx)) /
      Math.sqrt((ux * ux + uz * uz) * (wx * wx + wz * wz) * ((ux + wx) ** 2 + (uz + wz) ** 2));
    seg[i] = Math.hypot(px[n] - px[i], pz[n] - pz[i]);
  }
}
/** Lap time of the line in `kap` and `seg`: as fast as the corners allow, then what the engine and the brakes can do. */
function drive(c: Kind) {
  const {mu, down, power, drag, brake} = c;
  for (let i = 0; i < N; i++) {
    const d = Math.abs(kap[i]) - mu * down;
    v[i] = d > 1e-5 ? Math.min(100, Math.sqrt((mu * 9.81) / d)) : 100;
  }
  let s = 0;
  for (let i = 1; i < N; i++) if (v[i] < v[s]) s = i; // the slowest corner: nothing before it matters
  for (let j = 0; j < N; j++) {
    const i = (s + j) % N,
      n = (i + 1) % N,
      q = v[i] * v[i],
      g = mu * (9.81 + down * q),
      side = q * kap[i],
      left = Math.sqrt(Math.max(0, g * g - side * side)); // what cornering leaves of the grip
    v[n] = Math.min(v[n], Math.sqrt(q + 2 * seg[i] * (Math.min(left * 0.6, power / v[i]) - drag * q))); // rear wheels only
  }
  for (let j = 0; j < N; j++) {
    const n = (s - j + N) % N,
      i = (n - 1 + N) % N,
      q = v[n] * v[n],
      g = mu * (9.81 + down * q),
      side = q * kap[n],
      left = Math.sqrt(Math.max(0, g * g - side * side));
    v[i] = Math.min(v[i], Math.sqrt(q + 2 * seg[i] * (left * brake + drag * q)));
  }
  let t = 0;
  for (let i = 0; i < N; i++) t += (2 * seg[i]) / (v[i] + v[(i + 1) % N]);
  return t;
}
/** Seconds a line is worth to its driver: lap time, plus a little for jerky steering. */
function worth(c: Kind) {
  let r = 0;
  for (let i = 0; i < N; i++) r += (kap[(i + 1) % N] - kap[i]) ** 2;
  return drive(c) + STEER * r;
}
const STEER = 150,
  bump = (w: number) => Array.from({length: 2 * w + 1}, (_, k) => Math.cos(((k - w) / (w + 1)) * (Math.PI / 2)) ** 2);

/** The roundest line inside the track: the start of the search, and it irons out the measuring noise. */
function roundest() {
  const lat = Float64Array.from(lo, (l, i) => Math.max(l, Math.min(hi[i], 0))),
    bend = (i: number, p: Float64Array) => p[at(i - 1)] - 2 * p[at(i)] + p[at(i + 1)];
  shape(lat);
  for (let r = 0; r < 150; r++)
    for (const w of [96, 48, 24, 12, 6, 3, 1, 0]) {
      const b = bump(w),
        by = (k: number) => (k < 0 || k > 2 * w ? 0 : b[k]);
      for (let c = r % Math.max(1, w >> 1); c < N; c += Math.max(1, w >> 1)) {
        let a = 0,
          g = 0,
          min = -1e9,
          max = 1e9;
        for (let k = -1; k <= 2 * w + 1; k++) {
          const i = at(c - w + k),
            [p, n] = [at(i - 1), at(i + 1)],
            dx = (NX[p] * by(k - 1) - 2 * NX[i] * by(k) + NX[n] * by(k + 1)) * M,
            dz = (NZ[p] * by(k - 1) - 2 * NZ[i] * by(k) + NZ[n] * by(k + 1)) * M;
          a += dx * dx + dz * dz;
          g += dx * bend(i, px) + dz * bend(i, pz);
          if (by(k) > 0) {
            min = Math.max(min, (lo[i] - lat[i]) / by(k));
            max = Math.min(max, (hi[i] - lat[i]) / by(k));
          }
        }
        const s = Math.max(min, Math.min(max, -g / a));
        for (let k = 0; k <= 2 * w; k++) {
          const i = at(c - w + k);
          lat[i] += s * b[k];
          px[i] = (X[i] + NX[i] * lat[i]) * M;
          pz[i] = (Z[i] + NZ[i] * lat[i]) * M;
        }
      }
    }
  return lat;
}
/** Tries the line a little to each side, here and there round the lap, and keeps what is faster. */
function practise(c: Kind, lat: Float64Array, step: number, round: number) {
  shape(lat);
  let best = worth(c);
  for (const w of [60, 30, 15, 8]) {
    const b = bump(w),
      old = new Float64Array(2 * w + 1);
    for (let m = (round * 7) % (w >> 1); m < N; m += w >> 1)
      for (const s of [step, -step]) {
        for (let k = 0; k <= 2 * w; k++) {
          const i = at(m - w + k);
          old[k] = lat[i];
          lat[i] = Math.max(lo[i], Math.min(hi[i], lat[i] + s * b[k]));
        }
        shape(lat, m - w, m + w);
        const t = worth(c);
        if (t < best) {
          best = t;
          break;
        }
        for (let k = 0; k <= 2 * w; k++) lat[at(m - w + k)] = old[k];
        shape(lat, m - w, m + w);
      }
  }
}
/** Sets the tyre grip that makes the lap take `goal` seconds. */
function tune(c: Kind, lat: Float64Array, goal: number) {
  shape(lat);
  let [a, b] = [0.8, 3];
  for (let k = 0; k < 30; k++) {
    c.mu = (a + b) / 2;
    if (drive(c) > goal) a = c.mu;
    else b = c.mu;
  }
}
const rd = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
/** The fastest line of a kind of car, and what to print about it. */
function best(name: string) {
  const c = KINDS[name],
    start = roundest(),
    lat = start.slice(),
    goal = CLASSES[c.cls].base;
  tune(c, lat, goal);
  for (let r = 0; r < 40; r++) {
    practise(c, lat, 1.2 * 0.9 ** r, r);
    if (r % 10 === 9) tune(c, lat, goal);
  }
  shape(lat);
  const t = drive(c),
    kmh = [Math.min(...v), Math.max(...v)].map(x => (x * 3.6).toFixed(0)),
    side = Math.max(...v.map((x, i) => (x * x * Math.abs(kap[i])) / 9.81)),
    line = {lat: [...lat].map(x => rd(x, 3)), v: [...v].map(x => rd(x, 1))};
  shape(start);
  const log =
    `${name}: ${t.toFixed(2)} s, ${kmh.join('-')} km/h, ${side.toFixed(2)} g in corners, ` +
    `grip ${c.mu.toFixed(2)}; the roundest line ${drive(c).toFixed(2)} s`;
  return {line, log};
}
if (isMainThread) {
  // each kind of car on its own thread
  const done = await Promise.all(
    Object.keys(KINDS).map(
      name =>
        new Promise<ReturnType<typeof best>>((ok, no) =>
          new Worker(new URL(import.meta.url), {workerData: name}).once('message', ok).once('error', no)
        )
    )
  );
  for (const {log} of done) console.log(log);
  const out = Object.fromEntries(Object.keys(KINDS).map((name, i) => [name, done[i].line]));
  writeFileSync('web/src/line.json', JSON.stringify(out) + '\n');
} else parentPort!.postMessage(best(workerData));
