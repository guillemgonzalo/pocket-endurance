import * as THREE from 'three';
import {N, PTS, TVS, canvasTex, carObjs, groundY, inShot, playerMat, solids, track} from './track';
import {stand} from './lights';
import {bakeLamps, bakeWalls, lamp, setLamps} from './lamps';
import {TEAM, dressCrew, figures, from, pits} from './pitcrew';
/* ================= race weekend: public, campers, pit crews, signs and lights at night ================= */
const TER = TERRAIN,
  {M, block, each, add} = solids();
let seed = 23; // its own dice: the trees keep theirs
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  pick = <T>(l: T[]) => l[Math.floor(rnd() * l.length)];

/* people: a body and a head */
const SHIRTS = ['#c8453b', '#2f5f9e', '#e8e6df', '#e0a63a', '#3d7a4a', '#2b2e35', '#8d9296', '#d9753a', '#6fa8c9'],
  people: {x: number; y: number; z: number; h: number; shirt: string}[] = [];
/** Someone standing at (x, z); up = metres over the ground there. */
const person = (x: number, z: number, h: number, up = 0, shirt = pick(SHIRTS)) =>
  people.push({x, y: groundY(x, z) + up * M, z, h, shirt});

/* lights: the lamps, that glow; what they light is in lamps.ts */
const lamps = solids();
/** A mast with a lamp on top. */
const post = (x: number, z: number, h: number, high: number) => {
  block(x, z, h, 0.2 * M, 0.2 * M, 0, high * M, '#8d9296');
  block(x, z, h, 0.5 * M, 1.6 * M, high * M, (high + 0.5) * M, '#5a5f66');
  lamps.block(x, z, h, 0.6 * M, 1.5 * M, (high + 0.05) * M, (high + 0.4) * M, '#fff4d6');
};
/** One that lights r metres around its foot. */
const mast = (x: number, z: number, h: number, high: number, r: number) => {
  post(x, z, h, high);
  lamp(x, z, r * M, true);
};
export const FLOODS: {i: number; x: number; z: number; h: number}[] = [];

/* grandstands: rows of seats facing the track, on their left */
const ROWS = 9,
  DEEP = 0.8, // metres a row, and its rise
  RISE = 0.42;
each(TER.stands, (x, z, h, i) => {
  const l = TER.rows[i],
    p = from(x, z, h);
  for (let r = 0; r < ROWS; r++) {
    const y = 0.9 + r * RISE,
      v = (r - ROWS / 2) * DEEP;
    block(...p(0, v), h, l, DEEP * M, (y - 0.3) * M, y * M, '#a9aeb4');
    block(...p(0, v + 0.2), h, l, 0.3 * M, y * M, (y + 0.35) * M, '#c9ced3');
    for (let u = -l / M / 2 + 0.6; u < l / M / 2 - 0.4; u += 0.62)
      if (rnd() < 0.72 && Math.abs(u % 15) > 0.8) person(...p(u, v), h - Math.PI / 2, y); // aisles every 15 m
  }
  for (let u = -l / M / 2 + 0.3; u < l / M / 2; u += 5)
    for (const v of [-ROWS / 2 + 0.5, 0, ROWS / 2 - 1])
      block(...p(u, v * DEEP), h, 0.15 * M, 0.15 * M, 0, (0.6 + (v + ROWS / 2) * RISE) * M, '#6d737a');
  const back = (ROWS / 2 - 0.4) * DEEP,
    top = 0.9 + ROWS * RISE;
  block(...p(0, back), h, l, 0.08 * M, (top + 0.5) * M, (top + 0.6) * M, '#8d9296');
  for (const u of [-l / M / 2 + 1, l / M / 2 - 1]) mast(...p(u, back + 1.2), h, 11, 22);
});

/* campers: motorhomes, tents and cars, with their people */
each(TER.camps, (x, z, h) => {
  const kind = rnd(),
    p = from(x + (rnd() - 0.5) * 2 * M, z + (rnd() - 0.5) * 2 * M, h + (rnd() - 0.5) * 0.12);
  if (kind > 0.86 || inShot(x, z)) return; // an empty pitch
  const bright = pick(['#c8453b', '#2f5f9e', '#e0a63a', '#3d7a4a', '#e8e6df', '#d9753a']);
  if (kind < 0.4) {
    const l = 7 + rnd() * 3;
    block(...p(0, -1.5), h, l * M, 2.5 * M, 0.5 * M, 3.2 * M, pick(['#eceae4', '#dcd8cc', '#e4e6e8', '#cfc8ba']));
    block(
      ...p(0, -1.5),
      h,
      (l + 0.05) * M,
      2.56 * M,
      1.1 * M,
      1.4 * M,
      pick(['#2f5f9e', '#a84a3c', '#6d5a48', '#3a3d42'])
    );
    block(...p(0, -1.5), h, (l - 1.6) * M, 2.2 * M, 0, 0.5 * M, '#1d2026'); // wheels
    block(...p(0, -1.5), h, 1.2 * M, 1 * M, 3.2 * M, 3.5 * M, '#b9bcc0');
    block(...p(0.3, 1), h, 4 * M, 2.4 * M, 2.5 * M, 2.6 * M, bright); // awning
    for (const u of [-1.6, 2.2]) block(...p(u, 2.1), h, 0.08 * M, 0.08 * M, 0, 2.5 * M, '#c9ced3');
    if (rnd() < 0.7) {
      lamps.block(...p(-l / 4, -1.5), h, 1.3 * M, 2.62 * M, 1.7 * M, 2.4 * M, '#ffcf87');
      lamps.block(...p(0.3, 2.2), h, 3.8 * M, 0.08 * M, 2.4 * M, 2.5 * M, '#ffb35c');
      lamp(...p(0.3, 1.6), 6 * M);
    }
  } else if (kind < 0.62) {
    const [a, b] = [p(0, -1.6), p(0, 1.6)]; // a ridge tent: its two sides lean on each other
    for (let k = 0; k < 4; k++) {
      const w = 3.2 - k * 0.8;
      block((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, h, 3.6 * M, w * M, k * 0.5 * M, (k + 1) * 0.5 * M, bright);
    }
  } else {
    block(
      ...p(0, -1),
      h,
      4.6 * M,
      1.8 * M,
      0.35 * M,
      1 * M,
      pick(['#3a3d42', '#a84a3c', '#d4d6d8', '#2f5f9e', '#6d737a'])
    );
    block(...p(-0.3, -1), h, 2.4 * M, 1.6 * M, 1 * M, 1.55 * M, '#23272d');
    block(...p(0, -1), h, 3.6 * M, 1.86 * M, 0, 0.4 * M, '#1d2026');
    if (rnd() < 0.6) {
      block(...p(0, 2.4), h, 3 * M, 3 * M, 2.3 * M, 2.7 * M, bright); // pop-up canopy
      for (const u of [-1.4, 1.4])
        for (const v of [1, 3.8]) block(...p(u, v), h, 0.08 * M, 0.08 * M, 0, 2.3 * M, '#c9ced3');
    }
  }
  for (let k = Math.floor(rnd() * 4); k > 0; k--) person(...p((rnd() - 0.5) * 6, 1 + rnd() * 3.5), rnd() * 6.3);
});

/* pit stalls: the team's tent, trolley and tyres against the garages; the crews are in pitcrew.ts */
pits.forEach((s, i) => {
  const q = from(s.x, s.z, s.h),
    p = (u: number, v: number) => q(u, v * s.side), // v metres towards the garages
    c = TEAM[i % TEAM.length];
  block(...p(0, 6), s.h, 4.4 * M, 2.6 * M, 2.5 * M, 2.8 * M, c);
  for (const u of [-2.1, 2.1])
    for (const v of [4.8, 7.2]) block(...p(u, v), s.h, 0.1 * M, 0.1 * M, 0, 2.5 * M, '#c9ced3');
  block(...p(0.4, 6.4), s.h, 1.8 * M, 0.7 * M, 0.1 * M, 1.1 * M, '#3a3d42'); // trolley and its screens
  block(...p(0.4, 6.6), s.h, 1.6 * M, 0.1 * M, 1.3 * M, 1.8 * M, '#15181d');
  lamps.block(...p(0.4, 6.53), s.h, 1.5 * M, 0.1 * M, 1.35 * M, 1.75 * M, '#7fc4e8');
  for (const v of [5, 5.75]) block(...p(-1.5, v), s.h, 0.7 * M, 0.7 * M, 0, 1.2 * M, '#1d2026'); // tyres
  block(...p(2.6, 4.4), s.h, 0.7 * M, 0.7 * M, 0, 2.1 * M, '#d4d6d8'); // fuel tower
  lamps.block(...p(0, 4.75), s.h, 4 * M, 0.08 * M, 2.4 * M, 2.5 * M, '#fff4d6');
  lamp(...p(0, 3.5), 9 * M);
});
const mine = new THREE.Mesh(new THREE.BoxGeometry(4.5 * M, 0.34 * M, 2.7 * M), playerMat); // your tent, in your colour
track.add(mine);
/** Your tent and your crew, in your colour, at your stall. */
export function yours() {
  const i = carObjs.findIndex(o => o.c.me);
  if (i < 0 || mine.userData.at === i + playerMat.color.getHexString()) return;
  const s = pits[i],
    [x, z] = from(s.x, s.z, s.h)(0, 6 * s.side);
  mine.userData.at = i + playerMat.color.getHexString();
  dressCrew(i);
  mine.position.set(x, groundY(x, z) + 2.65 * M, z);
  mine.rotation.y = -s.h;
}

/* the garages' doors, on the side of the long building that faces the pit lane */
{
  const q = (TER.buildings as [number, string, number[], number][])
      .map(b => b[2])
      .reduce((a, b) => (Math.abs(b[2] - b[0]) > Math.abs(a[2] - a[0]) ? b : a)),
    [x0, z0, x1, z1] = q,
    l = Math.hypot(x1 - x0, z1 - z0),
    h = Math.atan2(z1 - z0, x1 - x0),
    p = from(x0, z0, h);
  for (let u = 4; u < l / M - 4; u += 6.5) {
    const open = rnd() < 0.6;
    block(...p(u, 0), h, 5 * M, 0.3 * M, 0, 3.4 * M, open ? '#23272d' : '#e4e6e8');
    if (open) lamps.block(...p(u, -0.12), h, 4.4 * M, 0.2 * M, 0.2 * M, 3 * M, '#c9b98f');
    block(...p(u, -0.6), h, 5.6 * M, 1.2 * M, 3.6 * M, 3.8 * M, '#2f5f9e');
    if (open) lamp(...p(u, -2), 7 * M);
  }
}

/* floodlights at the main corners and where the pit lane leaves the track and comes back; the straights stay dark */
{
  const W = 20, // points before and after, ≈ 45 m
    turn = PTS.map((p, i) => {
      const [a, b] = [PTS[(i - W + N) % N], PTS[(i + W) % N]],
        d = Math.atan2(b.z - p.z, b.x - p.x) - Math.atan2(p.z - a.z, p.x - a.x);
      return Math.atan2(Math.sin(d), Math.cos(d));
    }),
    far = (i: number, j: number) => Math.min(Math.abs(i - j), N - Math.abs(i - j)),
    nearest = (x: number, z: number) =>
      PTS.reduce((m, p, i) => (Math.hypot(p.x - x, p.z - z) < Math.hypot(PTS[m].x - x, PTS[m].z - z) ? i : m), 0),
    spots = [nearest(TER.pit[0], TER.pit[1]), nearest(TER.pit.at(-2)!, TER.pit.at(-1)!)];
  for (const i of turn.map((_, i) => i).sort((a, b) => Math.abs(turn[b]) - Math.abs(turn[a])))
    if (Math.abs(turn[i]) > 0.35 && spots.every(j => far(i, j) > 45)) spots.push(i);
  for (const i of spots) {
    const p = stand(i, 24, turn[i] > 0 ? [-1, 1] : [1, -1]); // outside the corner if there is room
    if (!p) continue;
    post(p.x, p.z, p.h, 14);
    lamp(PTS[p.i].x, PTS[p.i].z, 38 * M, true); // aimed at the track
    FLOODS.push(p);
  }
}
/* signs: made-up brands on the bridges and along the walls next to the track */
const BRANDS = [
    ['SKYVAULT CARGO', '#16305c', '#ffffff'],
    ['MERIDIAN AIR', '#e8e6df', '#a8322c'],
    ['RIDGELINE HAULAGE', '#2b2e35', '#e0a63a'],
    ['NORTHSTAR FREIGHT', '#e0a63a', '#1d2026'],
    ['PALMETTO TIRES', '#1d2026', '#f2f2f2'],
    ['CORAL MOTOR OIL', '#d9593a', '#ffffff'],
    ['HERON ENERGY', '#1f6f68', '#ffffff'],
    ['CYPRESS TOOLS', '#f2f2f2', '#2b5c97']
  ],
  signs: number[] = [],
  signUv: number[] = [];
/** A sign from a to b (left to right as it is read) between two heights. */
const sign = (a: [number, number], b: [number, number], y0: number, y1: number, k: number) => {
  const v = 1 - (k % BRANDS.length) / BRANDS.length,
    w = v - 1 / BRANDS.length,
    c = [
      [a[0], y0, a[1], 0, w],
      [b[0], y0, b[1], 1, w],
      [b[0], y1, b[1], 1, v],
      [a[0], y1, a[1], 0, v]
    ];
  for (const i of [0, 1, 2, 0, 2, 3]) {
    signs.push(...c[i].slice(0, 3));
    signUv.push(...c[i].slice(3));
  }
};
(TER.bridges as [number, number, number, number[]][]).forEach(([w, a, b, r], k) => {
  const [p, q] = [a, b].map(i => [r[3 * i], r[3 * i + 1]]),
    top = groundY(p[0], p[1]) + 0.05 + r[3 * a + 2],
    l = Math.hypot(q[0] - p[0], q[1] - p[1]),
    [ux, uz] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l],
    half = Math.min(l / 2 - 1, 5.5 * M);
  for (const s of [-1, 1]) {
    const o = s * (w / 2 + 0.2),
      e = (d: number): [number, number] => [
        (p[0] + q[0]) / 2 + ux * d * s - uz * o,
        (p[1] + q[1]) / 2 + uz * d * s + ux * o
      ];
    sign(e(-half), e(half), top - 0.5 * M, top + 1.2 * M, 2 * k + (s > 0 ? 1 : 0));
  }
});
{
  let k = 0;
  for (const [kind, r] of TER.barriers as [number, number[]][])
    if (kind === 0 || kind === 3)
      for (let i = 4; i < r.length - 4; i += 14) {
        const [x0, z0, x1, z1] = r.slice(i, i + 4),
          l = Math.hypot(x1 - x0, z1 - z0),
          x = (x0 + x1) / 2,
          z = (z0 + z1) / 2,
          t = PTS.reduce((b, c) => (Math.hypot(c.x - x, c.z - z) < Math.hypot(b.x - x, b.z - z) ? c : b)),
          s = (t.x - x) * -(z1 - z0) + (t.z - z) * (x1 - x0) > 0 ? 1 : -1, // the track's side
          [nx, nz] = [(-(z1 - z0) / l) * s * 0.3 * M, ((x1 - x0) / l) * s * 0.3 * M];
        if (l < 2 || Math.hypot(t.x - x, t.z - z) > 22) continue;
        const [a, b]: [number, number][] = [
            [x0 + nx, z0 + nz],
            [x1 + nx, z1 + nz]
          ],
          y = groundY(x, z);
        sign(...((s > 0 ? [a, b] : [b, a]) as [[number, number], [number, number]]), y + 0.15 * M, y + 1.05 * M, k++);
      }
}

/* the glass floor of the control tower and the podium's floodlights, high on their masts */
for (const [top, colour, q, low] of TER.buildings as [number, string, number[], number][]) {
  const flood = low > 8 && colour === '#f0f0ec';
  if (!flood && !(low && colour === '#26303c')) continue;
  const [x0, z0, x1, z1, x2, z2] = q,
    [x, z] = [(x0 + x2) / 2, (z0 + z2) / 2],
    size = [Math.hypot(x1 - x0, z1 - z0) + 0.1, Math.hypot(x2 - x1, z2 - z1) + 0.1];
  lamps.block(
    x,
    z,
    Math.atan2(z1 - z0, x1 - x0),
    size[0],
    size[1],
    low + 0.2,
    top - 0.2,
    flood ? '#fff4d6' : '#ffe2a8'
  );
  if (flood) lamp(x, z - 7 * M, 17 * M, true); // the podium is north of them
}
const flat = (g: THREE.BufferGeometry, p: number[], uv: number[]) => {
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
};
const board = new THREE.MeshLambertMaterial({
  side: THREE.DoubleSide,
  map: canvasTex(256, 48 * BRANDS.length, (g, w) => {
    BRANDS.forEach(([name, back, ink], i) => {
      g.fillStyle = back;
      g.fillRect(0, 48 * i, w, 48);
      g.fillStyle = ink;
      g.font = 'bold 30px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(name, w / 2, 48 * i + 25, w - 16);
    });
  })
});
track.add(new THREE.Mesh(flat(new THREE.BufferGeometry(), signs, signUv), board));
const public_ = figures(people.length, i => people[i].shirt);
people.forEach(({x, y, z, h}, i) => public_.place(i, x, y, z, h));
const things = add(),
  bulbs = lamps.add(new THREE.MeshBasicMaterial({vertexColors: true}));
bakeLamps(groundY);
// headlights stop at walls, tyres and buildings; a fence lets them through
bakeWalls([
  ...(TER.barriers as [number, number[]][]).flatMap(([kind, r]) => (kind === 2 ? [] : [r])),
  ...(TER.buildings as [number, string, number[], number][]).flatMap(([, , l, base]) =>
    base > 0 ? [] : [[...l, l[0], l[1]]]
  )
]);
/** How dark it is, 0 to 1: the lamps and what they light. */
export function lightUp(night: number) {
  setLamps(night);
  bulbs.color.setScalar(0.25 + night * 0.75); // by day, dark glass
}
