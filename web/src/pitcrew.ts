import * as THREE from 'three';
import {ROAD_Y, VIS, carObjs, classMat, paint, pitNow, playerMat, stalls, track} from './track';
import {R} from './save';
/* ================= pit crews: they do the jobs of the stop under way, each one as far as its bar is ================= */
/* Places are in metres from the middle of the stall: u ahead, y up, w towards the garages. */
type Spot = [number, number]; // u, w
type P = [number, number, number]; // u, y, w
const M = 1 / TERRAIN.scale, // one metre
  FLOOR = ROAD_Y - 0.01; // the concrete they stand on
/** From (x, z) turned by h: a place u metres ahead and v to the right. */
export const from =
  (x: number, z: number, h: number) =>
  (u: number, v: number): [number, number] => [
    x + (Math.cos(h) * u - Math.sin(h) * v) * M,
    z + (Math.sin(h) * u + Math.cos(h) * v) * M
  ];
const SKIN = ['#e3b591', '#c98f66', '#8a5a3c', '#f0c8a6', '#6a432c'],
  m4 = new THREE.Matrix4(),
  size = new THREE.Vector3(),
  turn = new THREE.Quaternion(),
  UP = new THREE.Vector3(0, 1, 0),
  at = new THREE.Vector3();
/** n people as two instanced meshes, a body and a head; place(i, x, y, z, heading, tall) puts one: tall < 1 kneels, 0
    is not there. */
export function figures(n: number, shirt: (i: number) => string, head = (i: number) => SKIN[(i * 7) % SKIN.length]) {
  const mat = new THREE.MeshLambertMaterial(),
    parts = [
      new THREE.BoxGeometry(0.3 * M, 1.45 * M, 0.5 * M).translate(0, 0.725 * M, 0),
      new THREE.BoxGeometry(0.26 * M, 0.3 * M, 0.24 * M).translate(0, 0.15 * M, 0)
    ].map(g => new THREE.InstancedMesh(g, mat, n)),
    cc = new THREE.Color();
  for (let i = 0; i < n; i++) {
    parts[0].setColorAt(i, cc.set(shirt(i)));
    parts[1].setColorAt(i, cc.set(head(i)));
  }
  parts.forEach(p => {
    p.castShadow = true;
    p.frustumCulled = false; // the bounds of one of them, not of all
  });
  track.add(...parts);
  return {
    mat,
    dress(i: number, c: THREE.Color) {
      parts[0].setColorAt(i, c);
      parts[0].instanceColor!.needsUpdate = true;
    },
    place(i: number, x: number, y: number, z: number, h: number, tall = 1) {
      turn.setFromAxisAngle(UP, -h);
      parts.forEach((p, k) => {
        const s = tall ? 1 : 0;
        m4.compose(at.set(x, y + k * 1.45 * tall * M, z), turn, size.set(s, k ? s : tall, s));
        p.setMatrixAt(i, m4);
        p.instanceMatrix.needsUpdate = true;
      });
    }
  };
}

const [FRONT, REAR, HELP, FUEL, STOP, CLEAN, NEXT, OLD] = [0, 1, 2, 3, 4, 5, 6, 7], // NEXT and OLD are the drivers
  CREW = 8,
  LINE = 2.68, // u of the line the nose stops at
  HOME: Spot[] = [
    [-0.3, 4.2],
    [-1, 4.3],
    [0.35, 4.45],
    [1.7, 4.1],
    [3.4, 4.2],
    [4.1, 4.3],
    [1, 5.4],
    [1, 5.4]
  ],
  READY: Spot[] = [
    [3.2, 2.6],
    [-3.2, 2.6],
    [0, 2.4],
    [-0.8, 2.4],
    [LINE, 2.3], // on the painted line: it shows the driver where to stop
    [4.1, 4.3], // comes out once the car stands
    [0.9, 2.6],
    [1, 5.4]
  ],
  PILE: Spot = [-1.5, 4.6], // the team's tyres
  TOWER: P = [2.6, 2, 4.4],
  DOOR = 0.35, // u of the driver's door, on the garages' side
  FILL = -0.8, // and of the filler
  RUN = 5, // m/s
  // what gets cleaned, in this order: from which second to which, where they stand and how tall
  WIPE: [number, number, Spot, number][] = [
    [0, 5, [3.2, -0.45], 0.75], // the air intakes on the nose
    [5, 8, [3.2, 0.65], 0.8], // the headlights
    [8, 11, [3.2, -0.65], 0.8],
    [11, 18, [0.75, -1.5], 1] // the windscreen, from the lane: whoever changes the front wheels is on the other side by now
  ],
  AWAY = 3, // s before the car can go: back home
  LIFT = 0.12; // how high the air jacks raise the car
export const TEAM = ['#c8453b', '#2f5f9e', '#e0a63a', '#3d7a4a', '#7a4a8c', '#d9753a', '#2b2e35', '#3f9aa8'],
  /** Every car's stall. */
  pits = stalls();
{
  // the mark painted in every stall: a bar where the nose stops, with two short corners
  const pos = pits.flatMap(({x, z, h}) => {
      const p = from(x, z, h);
      return [
        [LINE - 0.08, LINE + 0.08, -1.35, 1.35],
        [2, 2.6, -1.35, -1.23],
        [2, 2.6, 1.23, 1.35]
      ].flatMap(([u0, u1, v0, v1]) => {
        const q = [p(u0, v0), p(u1, v0), p(u0, v1), p(u1, v1)];
        return [0, 2, 1, 1, 2, 3].flatMap(k => [q[k][0], ROAD_Y, q[k][1]]);
      });
    }),
    g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = paint(new THREE.Mesh(g, new THREE.MeshLambertMaterial({color: '#f2c230'})));
  m.receiveShadow = true;
  track.add(m);
}
const crew = figures(
    pits.length * CREW,
    i => (i % CREW < NEXT ? TEAM[Math.floor(i / CREW) % TEAM.length] : '#e8e6df'),
    i => (i % CREW < NEXT ? SKIN[(i * 3) % SKIN.length] : '#f4f4f0') // the drivers wear their helmets
  ),
  suits = pits.map((_, i) => new THREE.Color(TEAM[i % TEAM.length]));

/* tools, hoses, jacks and doors: boxes drawn anew every frame */
const tools = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), 3000),
  ink = new THREE.Color(),
  [ax, ay, az] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
tools.castShadow = true;
tools.frustumCulled = false;
tools.setColorAt(0, ink); // makes room for the colours
tools.count = 0;
track.add(tools);
/** Materials that the night lights up. */
export const crewMats = [crew.mat, tools.material as THREE.MeshLambertMaterial];

type Man = {u: number; w: number; a: number; tall: number}; // a = the way they face; tall 0 = not there
type Tyre = {o: THREE.Object3D; u: number; y: number; w: number; swapped: boolean}; // a loose wheel, and its corner
type Yard = {
  men: Man[];
  busy: boolean;
  tyres: Tyre[]; // fl, fr, rl, rr
  lift: number;
  sides: number[] | null; // how wide the car is at its door and at its filler
  wiped: number; // which of WIPE got cleaned in this stop, one bit each
};
export const yards: Yard[] = pits.map(() => ({
  men: HOME.map(([u, w], k) => ({u, w, a: -Math.PI / 2, tall: k === OLD ? 0 : 1})),
  busy: true, // to draw them once
  tyres: [],
  lift: 0,
  sides: null,
  wiped: 0
}));
const part = (f: number, a: number, b: number) => Math.max(0, Math.min(1, (f - a) / (b - a))),
  mix3 = (a: P, b: P, k: number): P => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** Does the straight way from a to b cross the car? */
const blocked = (a: Spot, b: Spot) => {
  let [t0, t1] = [0, 1];
  for (const [k, half] of [
    [0, 2.7],
    [1, 1.25]
  ]) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-6) {
      if (Math.abs(a[k]) >= half) return false;
      continue;
    }
    const [p, q] = [(-half - a[k]) / d, (half - a[k]) / d];
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
  }
  return t0 < t1;
};
const CORNERS: Spot[] = [
    [2.75, 1.6],
    [2.75, -1.6],
    [-2.75, 1.6],
    [-2.75, -1.6]
  ],
  far = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Walks towards `to` up to d metres, round the car if it is there. */
function walk(m: Man, to: Spot, d: number, car: boolean) {
  for (let k = 0; k < 4 && d > 0; k++) {
    const me: Spot = [m.u, m.w];
    let goal = to;
    if (car && blocked(me, to)) {
      const cost = (c: Spot) => far(me, c) + far(c, to) + (blocked(c, to) ? 5 : 0),
        ways = CORNERS.filter(c => far(me, c) > 0.01 && !blocked(me, c)).sort((a, b) => cost(a) - cost(b));
      // right against the car, no corner in sight: out by the closest one
      goal = ways[0] ?? CORNERS.reduce((a, b) => (far(me, b) < far(me, a) ? b : a));
    }
    const l = far(me, goal),
      s = Math.min(l, d);
    if (l > 0.02) {
      m.a = Math.atan2(goal[1] - m.w, goal[0] - m.u);
      m.u += ((goal[0] - m.u) * s) / l;
      m.w += ((goal[1] - m.w) * s) / l;
    }
    d -= s;
    if (goal === to) break;
  }
  return far([m.u, m.w], to) < 0.05;
}

/** Steps back from the car of a neighbour on its way in or out: (u, w) and a are its place and heading. */
function dodge(m: Man, [cu, cw]: Spot, a: number) {
  const [c, s] = [Math.cos(a), Math.sin(a)],
    [du, dw] = [m.u - cu, m.w - cw],
    [l, v] = [du * c + dw * s, dw * c - du * s],
    [dl, dv] = [2.55, 1.2];
  if (Math.abs(l) >= dl || Math.abs(v) >= dv) return false;
  // the shortest way out that keeps to their own stall and out of their own car
  const ways = [
      [dl - l, 0],
      [-dl - l, 0],
      [0, dv - v],
      [0, -dv - v]
    ].map(([x, y]): Spot => [m.u + x * c - y * s, m.w + x * s + y * c]),
    cost = (q: Spot) =>
      far(q, [m.u, m.w]) + (Math.abs(q[0]) > 3 ? 5 : 0) + (Math.abs(q[0]) < 2.4 && Math.abs(q[1]) < 1.05 ? 9 : 0);
  [m.u, m.w] = ways.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return true;
}

const ray = new THREE.Raycaster(),
  frame = new THREE.Matrix4(),
  basis = new THREE.Matrix4();
/** What there is to clean on each car model, metres: the nose, a headlight, and the windscreen's bottom and top 0.35 m
 *  to one side and in the middle, where it bulges. */
const fronts = new Map<THREE.BufferGeometry, P[]>();
function frontOf(car: THREE.Object3D) {
  const mesh = (n: string) => car.children.find(c => c.name === n) as THREE.Mesh,
    geo = mesh('light').geometry,
    known = fronts.get(geo);
  if (known) return known;
  car.updateWorldMatrix(true, true);
  const k = car.getWorldScale(size).x,
    skin = [mesh('body'), mesh('glass'), mesh('light')],
    /** The first thing seen from ahead, y up and w to one side: the model faces −x. */
    seen = (y: number, w: number) => {
      ray.set(car.localToWorld(at.set(-4, y, w)), new THREE.Vector3(1, 0, 0).transformDirection(car.matrixWorld));
      const hit = ray.intersectObjects(skin)[0];
      return hit && {what: hit.object, p: [4 - hit.distance / k, y, w] as P};
    },
    screen = (w: number, spare: P[]) => {
      const on: P[] = [];
      for (let y = 0.6; y < 1.3; y += 0.03) {
        const h = seen(y, w);
        if (h?.what === skin[1] && h.p[0] > -0.4 && h.p[0] < 1.6) on.push(h.p);
      }
      return on.length > 1 ? [on[0], on[on.length - 1]] : spare;
    },
    side = screen(0.35, [
      [1, 0.8, 0.35],
      [0.4, 1, 0.35]
    ]);
  // the middle of the lamps on the outer half of one side
  const v = geo.getAttribute('position'),
    lamp: P = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < v.count; i++)
    if (v.getZ(i) > 0.45) [-v.getX(i), v.getY(i), v.getZ(i)].forEach((x, j) => ((lamp[j] += x), j || n++));
  const front = [
    seen(0.35, 0.4)?.p ?? [2.3, 0.35, 0.4],
    lamp.map(x => x / n) as P,
    ...side,
    ...screen(0.02, side)
  ] as P[];
  fronts.set(geo, front);
  return front;
}
let last = 0, // race time of the last frame
  first = true;
/** The crews wait under their tents, come out for the jobs of the stop and go back. */
export function crews(dt: number) {
  const t = R ? R.t : 0,
    step = Math.max(dt, t - last), // Time x60 too
    jump = first || t < last || step > 3; // the page back, a skip: everyone where they should be by now
  last = t;
  first = false;
  let n = 0;
  const about = carObjs.map((o, i) => (o.c.stop && o.g.visible ? i : -1)).filter(i => i >= 0); // cars in the pits
  pits.forEach((s, i) => {
    const o = carObjs[i],
      y = yards[i],
      now = o?.c.stop ? pitNow(o.c) : null;
    if (!now && !y.busy) return;
    const p = from(s.x, s.z, s.h),
      dx = o ? (o.g.position.x - s.x) / M : 1e9,
      dz = o ? (o.g.position.z - s.z) / M : 0,
      ahead = dx * Math.cos(s.h) + dz * Math.sin(s.h), // metres from the car to its place
      off = Math.hypot(dx, dz),
      near = now?.where === 'in' && ahead > -32,
      there = !!now && now.where !== 'in' && off < 0.7 && !(now.where === 'out' && (VIS.get(o.c)?.du ?? 0) > 0.1),
      work = there && now!.where === 'box',
      f = (k: string) => now?.jobs.find(j => j.k === k)?.f ?? -1, // −1 = not in this stop
      [fuel, tyres, change, repair] = ['fuel', 'tyres', 'driver', 'repair'].map(f),
      {men} = y,
      go = jump ? 1e3 : RUN * step,
      shut = off < 3.5; // the car is in the way
    /** A box from a to b, `thick` across and `high` tall. */
    const bar = (a: P, b: P, thick: number, color: THREE.Color | string, high = thick) => {
      if (n >= 3000) return;
      ax.set(b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * s.side);
      const l = ax.length() || 1e-3;
      ax.divideScalar(l);
      az.crossVectors(ax, Math.abs(ax.y) > 0.95 ? az.set(1, 0, 0) : UP).normalize();
      ay.crossVectors(az, ax);
      basis.makeBasis(ax, ay, az).scale(size.set(l, high, thick));
      basis.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ((a[2] + b[2]) / 2) * s.side);
      tools.setMatrixAt(n, m4.multiplyMatrices(frame, basis));
      tools.setColorAt(n++, ink.set(color));
    };
    frame
      .makeRotationY(-s.h)
      .scale(size.set(M, M, M))
      .setPosition(s.x, FLOOR, s.z);
    /** Both arms of someone, out to what they hold. */
    const hands = (k: number, to: P) => {
      const m = men[k];
      for (const e of [-0.24, 0.24])
        bar(
          [m.u - Math.sin(m.a) * e, 1.25 * m.tall, m.w + Math.cos(m.a) * e],
          [to[0] - Math.sin(m.a) * e * 0.3, to[1], to[2] + Math.cos(m.a) * e * 0.3],
          0.11,
          k < NEXT ? suits[i] : '#e8e6df'
        );
    };
    const hose = (a: P, b: P, sag: number, thick: number) => {
      for (let k = 0; k < 8; k++) {
        const q = [k, k + 1].map(j => {
          const c = mix3(a, b, j / 8);
          c[1] = Math.max(0.04, c[1] - sag * 4 * (j / 8) * (1 - j / 8));
          return c;
        });
        bar(q[0], q[1], thick, '#1d2026');
      }
    };
    const near3d = !!o?.w && o.lod?.getCurrentLevel() === 0,
      hubs: THREE.Object3D[] = o?.w ? o.w.m.children.filter(c => c.name.startsWith('wheel_')) : [],
      // where a hub is, seen from above: the model faces −x
      hub = (h: THREE.Object3D): P => {
        const q = (h.userData.home ??= h.position.toArray()) as number[];
        return [-q[0], q[1], -q[2] * s.side];
      };

    /* where everyone goes: ready for their job, on it, or home */
    const nose = o && o.c.num % 2 ? 1 : -1, // the end that is damaged
      goal = HOME.map((h): [Spot, Spot | null, number] => [h, null, 1]), // place, what they look at, how tall
      mend = repair >= 0 && repair < 0.96;
    if (near || work) {
      goal[STOP] = [READY[STOP], [0, 0], 1];
      const waits = (k: number) => (goal[k] = [READY[k], [READY[k][0] * 0.5, 0], 1]);
      if (tyres >= 0 && tyres < 1) [FRONT, REAR].forEach(waits);
      else if (mend) [FRONT, REAR].forEach(waits);
      if (mend || (change >= 0 && change < 1)) waits(HELP);
      if (fuel >= 0 && fuel < 1) waits(FUEL);
      if (change >= 0 && change < 0.6) waits(NEXT);
    }
    if (there && !work) goal[STOP] = [READY[STOP], [0, 0], 1];
    const corner = (k: number) => {
      const h = hubs.map(hub).filter(q => q[0] > 0 === (k === FRONT));
      return h[0] ?? ([k === FRONT ? 1.4 : -1.4, 0.35, 0.8] as P);
    };
    if (work) {
      if (tyres >= 0 && tyres < 0.96)
        for (const k of [FRONT, REAR]) {
          const u = corner(k)[0],
            w = tyres < 0.47 ? -1.8 : 1.8;
          goal[k] = [[u, w], [u, 0], 0.68];
        }
      if (fuel >= 0 && fuel < 1) goal[FUEL] = [[FILL, 1.6], [FILL, 0], 1];
      if (change >= 0) {
        if (change > 0.36 && change < 0.6) goal[NEXT] = [[DOOR, 1.4], [DOOR, 0], 1];
        if (change > 0.56 && change < 0.95) goal[HELP] = [[DOOR + 0.1, 1.5], [DOOR, 0], 0.85];
      }
      if (mend && repair > 0) {
        goal[FRONT] = [[2.2 * nose, 1.6], [2 * nose, 0], 0.68];
        goal[REAR] = [[3.05 * nose, 0.6], [0, 0.6], 0.68];
        goal[HELP] = [[1.35 * nose, 1.65], [1.5 * nose, 0], 0.85];
      }
    }
    // the front of the car, while the others do their jobs: as much of it as there is time for
    const long = work ? {fuel: o.c.stop!.fuel, tyres: o.c.stop!.tyres, driver: o.c.stop!.driver} : {},
      spent = Math.max(0, ...Object.entries(long).map(([k, s]) => f(k) * s)),
      lasts = Math.max(0, ...Object.values(long)),
      wipe = work && spent < lasts - AWAY ? WIPE.findIndex(([a, b]) => spent >= a && spent < b) : -1;
    if (wipe >= 0)
      goal[CLEAN] = [WIPE[wipe][2], [wipe === 3 ? 0.75 : 0, wipe === 3 ? 0 : WIPE[wipe][2][1]], WIPE[wipe][3]];
    // from the windscreen back home: round the front of the stop board
    else if (men[CLEAN].w < -1 && men[CLEAN].u < 3.2) goal[CLEAN] = [[3.3, -1.6], null, 1];
    // the drivers: one gets out, the other gets in; the one who got out is the next to wait
    if (now && change >= 0) {
      if (change < 0.14) Object.assign(men[OLD], {u: DOOR, w: 1.35, tall: 0});
      else if (!men[OLD].tall) men[OLD].tall = 0.6;
      if (change > 0.56) men[NEXT].tall = 0;
    } else if (men[OLD].tall) {
      Object.assign(men[NEXT], men[OLD]);
      men[OLD].tall = 0;
    } else if (!men[NEXT].tall) men[NEXT].tall = 1;
    const others = about.flatMap((j): [Spot, number][] => {
      const {position: q, rotation} = carObjs[j].g,
        [x, z] = [(q.x - s.x) / M, (q.z - s.z) / M],
        u = x * Math.cos(s.h) + z * Math.sin(s.h),
        w = (z * Math.cos(s.h) - x * Math.sin(s.h)) * s.side;
      return j === i || Math.abs(u) > 9 || Math.abs(w) > 5 ? [] : [[[u, w], (-rotation.y - s.h) * s.side]];
    });
    const inPlace = men.map((m, k) => {
      if (!m.tall) return false;
      const [to, look, tall] = goal[k],
        came = walk(m, to, go, shut),
        ok = !others.filter(([c, a]) => dodge(m, c, a)).length && came;
      if (ok) m.a = look ? Math.atan2(look[1] - m.w, look[0] - m.u) : -Math.PI / 2;
      const want = ok ? tall : 1;
      m.tall += (want - m.tall) * (jump ? 1 : Math.min(1, step * 8));
      return ok;
    });

    /* the car: up on its jacks, wheels off and on */
    y.lift = work && tyres >= 0 ? LIFT * part(tyres, 0.03, 0.07) * (1 - part(tyres, 0.95, 0.99)) : 0;
    if (y.lift && o) {
      o.g.position.y += y.lift * M;
      for (const u of [-1.7, 1.7]) for (const w of [-0.45, 0.45]) bar([u, 0, w], [u, 0.2 + y.lift, w], 0.07, '#c9ced3');
    }
    const loose = (near || work) && tyres >= 0 && tyres < 1;
    if (loose && !y.tyres.length)
      y.tyres = hubs.map(h => {
        const c = h.clone(),
          [, r] = hub(h);
        c.position.set(0, 0, 0);
        const g = new THREE.Group();
        g.add(c);
        track.add(g);
        return {o: g, u: PILE[0], y: r, w: PILE[1], swapped: false};
      });
    let rolling = false;
    y.tyres.forEach((q, j) => {
      const h = hubs[j];
      if (!h) return;
      const c = hub(h),
        end = Math.sign(c[0]),
        near_ = Math.sign(c[2]), // 1 = on the garages' side
        k = end > 0 ? FRONT : REAR,
        m = men[k],
        g = near_ < 0 ? part(tyres, 0.08, 0.47) : part(tyres, 0.56, 0.95),
        old: P = [c[0] + 0.72 * end, c[1], 1.75 * near_], // the old wheel is left here
        fresh: P = [c[0] + 1.45 * end, c[1], 1.75 * near_], // and the new one waits here
        carried: P = [m.u + Math.cos(m.a) * 0.45, 0.85, m.w + Math.sin(m.a) * 0.45];
      // the loose wheel: the new one until the old one is off, then the old one
      if (work && g >= 0.5 && !q.swapped) {
        [q.u, q.y, q.w] = old;
        q.swapped = true;
      }
      let to: P = q.swapped ? old : fresh;
      if (!loose) to = [PILE[0], c[1], PILE[1]];
      else if (near_ < 0 && (tyres < 0.08 || (tyres >= 0.47 && tyres < 0.56))) to = carried;
      else if (near_ < 0 && tyres >= 0.56) to = [c[0] + 0.3 * end, c[1], 3];
      const l = Math.hypot(to[0] - q.u, to[2] - q.w),
        e = l ? Math.min(1, (go * 1.3) / l) : 1,
        dir = Math.sign(to[0] - q.u);
      q.u += (to[0] - q.u) * e;
      q.w += (to[2] - q.w) * e;
      q.y += (to[1] - q.y) * Math.min(1, jump ? 1 : step * 9);
      if (l > 0.05) rolling = true;
      if (to === carried && inPlace[k] === false) hands(k, [q.u, q.y, q.w]);
      const [x, z] = p(q.u, q.w * s.side);
      q.o.position.set(x, FLOOR + q.y * M, z);
      q.o.rotation.y = Math.PI - s.h;
      q.o.scale.setScalar(M);
      if (!jump && l > 0.02) q.o.children[0].rotation.z += (dir * l * e) / c[1];
      q.o.visible = near3d && o!.g.visible;
      // the wheel of the car itself: the old one on its way off, then the new one on its way on
      const out: P = [c[0], c[1] + y.lift, c[2] + 0.45 * near_],
        place = (k: number, to: P) =>
          k <= 0 ? null : k < 0.4 ? mix3([c[0], c[1] + y.lift, c[2]], out, k / 0.4) : mix3(out, to, (k - 0.4) / 0.6),
        w = !work || !loose ? null : g < 0.5 ? place(4 * g - 1, old) : place(3 - 4 * g, fresh);
      if (w) h.position.set(-w[0], w[1] - y.lift, -w[2] * s.side);
      else h.position.fromArray(h.userData.home);
      if (work && g > 0 && g < 1 && inPlace[k]) {
        if (w) hands(k, [w[0], w[1] + 0.2, w[2] + 0.12 * near_]);
        else {
          const nut: P = [c[0], c[1] + y.lift, c[2] + 0.2 * near_],
            grip: P = [c[0], c[1] + y.lift, c[2] + 0.5 * near_];
          bar(nut, grip, 0.12, '#e0a63a');
          bar(grip, [grip[0], grip[1] - 0.22, grip[2]], 0.08, '#2b2e35');
          hands(k, grip);
          if (near_ > 0) hose(grip, [0.4, 1.1, 6.1], 1, 0.03);
        }
      }
    });
    if (!loose && y.tyres.length && (!rolling || jump)) {
      y.tyres.forEach(q => track.remove(q.o));
      y.tyres = [];
    }

    /* the sides of this car at its door and its filler */
    if (work && !y.sides && near3d) {
      o!.g.updateMatrixWorld(true);
      y.sides = [DOOR, FILL].map(u => {
        const [x, z] = p(u, 3 * s.side),
          [x1, z1] = p(u, 0);
        ray.set(at.set(x, ROAD_Y + 0.65 * M, z), new THREE.Vector3(x1 - x, 0, z1 - z).normalize());
        const hit = ray.intersectObject(o!.w!.m, true)[0];
        return hit ? 3 - hit.distance / M : 0.95;
      });
    }
    if (!now) {
      y.sides = null;
      y.wiped = 0;
    }
    const [door, fill] = y.sides ?? [0.95, 0.95];
    if (work && fuel >= 0 && fuel < 1 && inPlace[FUEL]) {
      const grip: P = [FILL, 0.85, fill + 0.3];
      bar([FILL, 0.8, fill - 0.05], grip, 0.14, '#c8453b');
      hose(TOWER, grip, 0.5, 0.08);
      hands(FUEL, grip);
    }
    const open = work && change >= 0 ? part(change, 0.03, 0.1) * (1 - part(change, 0.94, 1)) : 0;
    if (open && near3d) {
      const paint = (o!.c.me ? playerMat : classMat[o!.c.cls]).color,
        a = open * 1.15,
        w = door + 0.03,
        y0 = 0.62 + y.lift;
      bar([DOOR + 0.5, y0, w - 0.03], [DOOR - 0.5, y0, w - 0.03], 0.06, '#15181d', 0.5); // the way in
      if (o!.c.cls === 'GTP' || o!.c.cls === 'LMP2')
        bar([DOOR + 0.5, y0, w], [DOOR + 0.5 - Math.cos(a), y0 + Math.sin(a), w + 0.3 * open], 0.05, paint, 0.42);
      else bar([DOOR + 0.5, y0, w], [DOOR + 0.5 - Math.cos(a), y0, w + Math.sin(a)], 0.05, paint, 0.5);
    }
    if (work && change > 0.56 && change < 0.95 && inPlace[HELP]) hands(HELP, [DOOR, 0.75, door]);
    if (work && mend && repair > 0) {
      const spots: [number, P][] = [
        [FRONT, [2.1 * nose, 0.45, 1]],
        [REAR, [2.5 * nose, 0.45, 0.6]],
        [HELP, [1.4 * nose, 0.8, 1]]
      ];
      for (const [k, q] of spots) if (inPlace[k]) hands(k, q);
      if (inPlace[FRONT] && Math.sin(t * 2.1) > 0)
        for (let k = 0; k < 5; k++) {
          const r = (a: number) => ((Math.sin((Math.floor(t * 20) + k * 7.3) * a) * 43758.5) % 1) * 0.35,
            q: P = [2.1 * nose + r(1.3), 0.45 + Math.abs(r(2.7)), 1.1 + Math.abs(r(3.9))];
          bar(q, [q[0] + 0.05, q[1], q[2]], 0.04, '#ffd873');
        }
    }
    if (wipe >= 0 && inPlace[CLEAN] && o.w) {
      const [nose, lamp, low, top, midLow, midTop] = frontOf(o.w.m),
        rub = Math.sin(t * 7), // to and fro
        up = y.lift;
      if (wipe < 3) {
        const [u, h, w] = wipe ? lamp : nose,
          v = wipe ? w * (wipe === 1 ? 1 : -1) + rub * 0.09 : rub * 0.55 - 0.1,
          rag: P = [u + 0.05, h + up + (wipe ? 0 : Math.sin(t * 3) * 0.05), v];
        bar([rag[0], rag[1], v - 0.11], [rag[0], rag[1], v + 0.11], 0.05, '#f2f0e8', 0.16);
        hands(CLEAN, rag);
      } else {
        // a rubber blade on a pole, up and down, working its way across
        const v = -0.35 + 0.7 * part(spent, WIPE[3][0] + 1, Math.min(WIPE[3][1], lasts - AWAY)),
          high = 0.5 + rub * 0.45,
          e = mix3(mix3(midLow, midTop, high), mix3(low, top, high), Math.abs(v) / 0.35),
          tip: P = [e[0] + 0.04, e[1] + up + 0.04, v],
          m = men[CLEAN],
          grip = mix3(tip, [m.u, 1.35, m.w], 0.6);
        bar([tip[0], tip[1], v - 0.17], [tip[0], tip[1], v + 0.17], 0.05, '#2b2e35', 0.07);
        bar(tip, grip, 0.04, '#e0a63a');
        hands(CLEAN, grip);
      }
      y.wiped |= 1 << wipe;
    }
    // the stop board: over the line, across the nose of the car, and up when it can go
    if (near || there) {
      const m = men[STOP],
        end: P = there && !work ? [m.u, 2.9, m.w - 0.4] : [m.u, 1.2, m.w - 2.2];
      if (inPlace[STOP]) {
        bar([m.u, 1.15, m.w - 0.3], end, 0.05, '#c9ced3');
        bar([end[0] - 0.03, end[1], end[2]], [end[0] + 0.03, end[1], end[2]], 0.5, '#c8453b', 0.5);
        hands(STOP, [m.u, 1.15, m.w - 0.4]);
      }
    }
    men.forEach((m, k) => {
      const [x, z] = p(m.u, m.w * s.side);
      crew.place(i * CREW + k, x, FLOOR, z, s.h + Math.atan2(Math.sin(m.a) * s.side, Math.cos(m.a)), m.tall);
    });
    y.busy = !!now || y.tyres.length > 0 || men.some((m, k) => m.tall && far([m.u, m.w], HOME[k]) > 0.05);
  });
  tools.count = n;
  tools.instanceMatrix.needsUpdate = true;
  tools.instanceColor!.needsUpdate = true;
}
/** Your crew wears your colour. */
export function dressCrew(i: number) {
  suits[i].copy(playerMat.color);
  for (let k = 0; k < NEXT; k++) crew.dress(i * CREW + k, playerMat.color);
}
