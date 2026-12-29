/* The driver at the wheel of each car on track, and the car it drives. The race engine (race.ts) says where a car should
   be on the lap; here a driver steers, brakes and accelerates a car with limited grip to be there, going round the
   others on the way. It only draws: lap times and places are the engine's. Lengths in scene units (1.607 m), angles in
   radians, lateral places + to the NOR side. No DOM: the track comes in as a Road. */
export type Road = {
  n: number; // points round the lap
  step: number; // units between two of them
  bend: (a: number) => number; // heading of the track at a float point
  within: (a: number, lat: number, kerbs: boolean) => number; // that lateral place, kept on the asphalt and the kerbs
  room: (a: number, side: number) => number; // units free of anything solid past the edge of the asphalt, −1 left, 1 right
  junk?: {a: number; lat: number}[]; // bodywork lying about, to be steered round
  loose: (a: number, lat: number, h: number) => number; // grip a car there loses to what is under its wheels, 0..1
};
/** A driver's mistake: the engine has stopped the car's clock and it has seconds to lose out here. It drives on to a
    corner with room to run wide, goes off, waits for its time and a gap, comes back and pays what is left. */
export type Slip = {
  stage: 'soon' | 'off' | 'back' | 'pay' | 'limp'; // limp = a puncture: slow, on its edge
  kind?: 'spin' | 'crash' | 'graze' | 'dead'; // all the way round, into the wall, along it, or broken down: it coasts to its place and stays
  hit?: number; // how fast it met the wall, units/s
  tail?: boolean; // it goes into the wall tail first
  out?: boolean; // out of the race: it stays where the crash leaves it
  at: number; // track point where it runs wide
  side: number; // to the left (−1) or the right (1)
  far: number; // how far past the edge it means to end up, units
  t: number; // seconds in this stage
};
/** How far over each edge of the asphalt the kerbs let a car go at each point, units: the wheels of one side run on the
    kerb, and it gets on and off it little by little. Less where a wall stands right behind the kerb. kerbs = [side −1/1,
    from, to] in points of the n round the lap; free = units to anything solid, left and right of each point. */
export function kerbRoom(kerbs: number[][], free: number[], n: number) {
  const room = [new Array<number>(n).fill(0), new Array<number>(n).fill(0)];
  for (const [side, from, to] of kerbs) {
    const long = (to - from + n) % n;
    for (let k = 0; k < long; k++) {
      const x = Math.min(1, (k + 1) / 8, (long - k) / 8),
        r = room[side < 0 ? 0 : 1],
        i = (from + k) % n;
      r[i] = Math.max(r[i], 0.85 * x * x * (3 - 2 * x));
    }
  }
  // the bodywork reaches WIDE / 2 out of the middle, which is 0.85 inside the edge with no kerb; 0.1 to spare
  room.forEach((r, e) =>
    r.forEach((x, i) => {
      for (let j = -9; j <= 9; j++) {
        const wall = free[2 * ((i + j + n) % n) + e] - THICK - WIDE / 2 + 0.85 - 0.1;
        x = Math.min(x, Math.max(0, wall) + 0.1 * Math.abs(j));
      }
      r[i] = x;
    })
  );
  return room;
}
/** What a driver knows of its kind of car: the racing line (place, curvature and units per lap share, by point). */
export type Way = {
  lat: number[];
  k: number[];
  v: number[];
  mu: number;
  down: number;
  power: number; // W/kg
  drag: number; // 1/m
  time: number; // seconds of a lap at these speeds
};
export type Body = {
  a: number; // float track point
  lat: number;
  h: number; // heading
  v: number; // units/s
  k: number; // curvature it is steering, 1/units
  off: number; // how far off the racing line it means to be, and how fast that changes
  dOff: number;
  hold?: number; // the place off the line it keeps while a faster car laps it
  blue?: boolean; // it is shown the blue flag: a faster car is about to lap it
  rate: number; // laps a second the engine is moving it at
  f: number; // the engine's lap share last frame
  way?: Way; // the line it was following last frame
  slip?: Slip;
  rubs?: number; // the side it scrapes a wall with, −1 left, 1 right
  knock?: number[]; // another car has just hit it: where, units ahead and to the right, and how hard 0..1
  yaw: number; // the nose off the way it is going, in a slide, and how fast that changes
  dYaw: number;
  slide?: number; // units/s across the track that a hit has given it: the tyres scrub it off
};
export type Driver = {
  b: Body;
  way: Way;
  f: number; // where the engine has it, lap share
  a: number; // the same as a track point
  place?: number; // a lateral place to go to whatever the line (grid row, pit entry)
  num: number;
  lap: number;
  run: number; // laps done, with the share of this one
  base: number; // lap time of its class: less = the faster cars
  bold: number; // 0-1
  kerbs: boolean; // rides them: not on a wet track, nor behind the safety car
  file?: boolean; // yellow flag: single file, in the engine's order, no fighting
  wave?: boolean; // yellow flag: going by the queue, on the right of it (IMSA 46.2.3)
  local?: boolean; // yellow flags just here: no passing
  cls: string;
  ram?: {num: number; left: number}; // the car ahead it is about to run into, and in how many units: the engine has decided it
  held: boolean; // the engine keeps its clock still, after a mistake
  quick: number; // how readily it turns in, 1 = average (by where its weight is)
};
/** Units from the middle of a car off the track to anything solid, whichever way it points. */
export const CLEAR = 2;
const CAR = 4, // units between the middles of two cars nose to tail (a car is ≈ 3)
  SIDE = 1.9, // and side by side (a car is ≈ 1.25 wide)
  LONG = 3, // the bodywork itself
  WIDE = 1.3,
  HOLD = 40, // from how far behind a faster car makes the one ahead stay where it is across the track
  BLUE = 2, // seconds behind from where it brings out the blue flag: the one ahead goes on along the racing line and does not defend
  TIGHT = 0.02, // curvature of a corner too tight to go into side by side (a radius of 80 m)
  PATIENCE = 1.2, // seconds a driver waits behind for a clean gap
  ROOM = 90, // from how far the queue moves over for a car waved past it
  JUNK = 1.3, // from the middle of a car to that of a part it goes round
  THICK = 0.5, // from the middle line of a tyre wall, where the free room ends, to its face
  M = 1.607, // metres in a unit
  SPARE = 1.15, // power a driver has in hand over what the racing line takes
  TOW = 0.4, // share of the drag a car saves right behind another
  BEND = 0.6, // units more between two cars side by side in a corner, at most
  G = 9.81 / M,
  SCRUB = 9, // units/s² that a car sliding out of control loses, ≈ 1.5 g: less than on the brakes
  BUMP = 1.2, // units/s two cars come together at in an accident, to be a hit and not just leaning
  RUB = 4, // and in normal running, where drivers hold the car
  BOUNCE = 0.15,
  RAM = 9, // units/s faster than the car ahead that one runs into it at
  SPIN = (LONG ** 2 + WIDE ** 2) / 12; // how hard a car is to turn, for its mass
const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
export const wrap = (x: number, n: number) => x - Math.round(x / n) * n;
const at = (l: number[], a: number) => {
    const n = l.length,
      i = Math.floor(a),
      p = l[((i % n) + n) % n];
    return p + (l[(((i + 1) % n) + n) % n] - p) * (a - i);
  },
  clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x)),
  /** The same luck for the same car and lap, 0..1. */
  dice = (a: number, b: number) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;

export {dice};
/** Racing each other for a place: the same class and the same lap. */
const rivals = (o: Driver, d: Driver) => o.cls === d.cls && Math.abs(o.run - d.run) < 0.5;
/** Car o is there to lap d: a faster class, or the same pace in another race and quicker right now. */
const laps = (o: Driver, d: Driver) =>
  o.base < d.base || (o.base === d.base && !rivals(o, d) && o.b.rate > d.b.rate * 1.002);

/** A car put on its line where the engine has it, at racing speed. */
export function put(d: Driver, road: Road, rate: number) {
  const {b, way} = d,
    lat = d.place ?? at(way.lat, d.a);
  Object.assign(b, {
    a: d.a,
    lat,
    k: at(way.k, d.a),
    v: at(way.v, d.a) * rate,
    off: lat - at(way.lat, d.a),
    dOff: 0,
    rate,
    slip: undefined,
    yaw: 0,
    dYaw: 0
  });
  b.h = road.bend(d.a) + (d.place == null ? slope(way, d.a, road) : 0);
}
const slope = (way: Way, a: number, road: Road) =>
  Math.atan((at(way.lat, a + 1) - at(way.lat, a - 1)) / (2 * road.step));

/** How much the track turns at a point, per unit. */
const bendAt = (road: Road, a: number) => wrap(road.bend(a + 2) - road.bend(a - 2), 2 * Math.PI) / (4 * road.step);
/** Off the track after a mistake: nobody on it takes it into account. */
const isOff = (b: Body) => b.slip?.stage === 'off';
/** Off after a mistake and clear of the asphalt: nobody has to go round it. */
const isAway = (b: Body, road: Road) => isOff(b) && Math.abs(b.lat - road.within(b.a, b.lat, false)) > 1.5;
/** Almost standing on the track after an accident: to be gone round, whatever the flags say. */
const isStuck = (b: Body) => b.v < 8 && !!b.slip && b.slip.stage !== 'pay';
/** Where the middle of a car that ran wide is to be at a point, `far` units past the edge: less where a wall is near. */
function outside(road: Road, a: number, {side, far}: Slip) {
  const free = [0, 5, 10, 15, 20, 25, 30].reduce((m, i) => Math.min(m, road.room(a + i, side)), 99);
  return road.within(a, side * 99, false) + side * (0.85 + Math.min(far, free - CLEAR));
}
/** What a car does after a mistake, dt seconds on: where to go (null = its line) and how fast. lag as in tick(). */
function err(d: Driver, all: Driver[], road: Road, pace: number, lag: number, dt: number) {
  const b = d.b,
    s = b.slip!,
    next = (stage: Slip['stage']) => Object.assign(s, {stage, t: 0});
  s.t += dt;
  const edge = road.within(b.a, s.side * 99, false),
    over = b.lat * s.side > edge * s.side + 0.3; // still off the track
  if (s.out && s.stage === 'off' && (s.hit != null || s.t > 4)) return {place: outside(road, b.a, s), v: 0};
  if (s.kind === 'dead') {
    const left = wrap(s.at - b.a, road.n) * road.step;
    if (s.stage === 'soon' && left < 0) next('off');
    if (s.stage === 'soon') return {place: edge, v: Math.max(10, pace * 0.45)};
    const place = outside(road, b.a, s);
    return {place, v: Math.abs(place - b.lat) > 0.6 && s.t < 8 ? 7 : 0};
  }
  if (s.stage === 'soon') {
    // nobody runs wide in the queue, but a crash is what brought the safety car out
    if ((d.file || d.wave) && s.kind !== 'crash') next('pay');
    else if (wrap(b.a - s.at, road.n) >= 0) next('off');
  } else if (s.stage === 'off') {
    // it has lost what it had to, less what getting back up to speed takes, and nobody is coming (or it waited enough)
    const due = lag > -3 && s.t > 2.5 && !d.held;
    if (!due) s.t = Math.min(s.t, 2.5);
    const coming = all.some(({b: o}) => {
      const gap = wrap(o.a - b.a, road.n) * road.step;
      return o !== b && !isOff(o) && gap < 6 && gap > -8 - o.v * 2.5;
    });
    if (due && (!coming || s.t > 10)) next('back');
  } else if (s.stage === 'back') {
    if (!over && b.v > pace * 0.6) next('pay');
  } else if (lag > -1.5 && !d.held) b.slip = undefined;
  // straight on, into the wall
  if (s.stage === 'off' && s.kind === 'crash' && s.hit == null && s.t < 4)
    return {place: edge + s.side * (0.85 + road.room(b.a, s.side)), v: Math.max(14, pace * 0.7)};
  // it leans on the wall and scrapes along it for a while
  if (s.stage === 'off' && s.kind === 'graze' && (s.hit ?? 0) < 1.3 && s.t < 6)
    return {place: edge + s.side * (0.85 + road.room(b.a, s.side)), v: Math.max(14, pace * 0.75)};
  if (s.stage === 'off')
    // too fast at first; then it slows down on the grass, to a crawl until it can come back
    return {place: outside(road, b.a, s), v: s.t < 0.6 && b.v > 8 ? pace : 1.5};
  if (s.stage === 'back') return {place: edge, v: over ? Math.min(12, pace) : pace};
  // limping home on the edge of the track, out of everybody's way
  if (s.stage === 'limp' && lag < -1.5) return {place: edge, v: pace * 0.5};
  return {place: null, v: Infinity};
}

/** Moves every car on track by dt seconds (t = race time, for the drivers' whims). */
export function drive(all: Driver[], road: Road, t: number, dt: number) {
  if (!(dt > 0)) return;
  const {n, step} = road;
  for (const d of all) {
    d.b.rubs = d.b.knock = undefined;
    d.b.blue = false;
    const go = wrap(d.f - d.b.f, 1) / dt;
    d.b.f = d.f;
    // another line to follow (yellow flag, green flag): it closes on it from where it is
    const old = d.b.way;
    if (old && old !== d.way) {
      d.b.off += at(old.lat, d.b.a) - at(d.way.lat, d.b.a);
      d.b.dOff += d.b.v * (slope(old, d.b.a, road) - slope(d.way, d.b.a, road));
    }
    d.b.way = d.way;
    // the engine jumped (a skip, the page back in view) or runs faster than cars can (Time ×60): straight to its place
    const late = wrap(d.a - d.b.a, n) / (n * Math.max(d.b.rate, 1 / 300)); // seconds, near enough
    if (d.b.slip?.kind === 'dead' || d.b.slip?.out) continue; // it stays where it broke down
    if (go > 0.03 || late > 20 || (late < -15 && !d.b.slip)) put(d, road, clamp(go, 0, 1 / 95) || 1 / 120);
    // (its clock stands still after a mistake, the car does not)
    else if (!d.b.slip || go > d.b.rate / 2) d.b.rate += (Math.max(0, go) - d.b.rate) * Math.min(1, dt * 2);
  }
  for (let left = dt; left > 1e-6; left -= 1 / 60) tick(all, road, t, Math.min(left, 1 / 60));
}
/** Giving way, a car goes no slower than this share of its pace: two that wait for each other would end up stopped. */
const YIELD = 0.6,
  CHASED = 0.9; // and no slower than this with a faster car right behind it: nobody brakes in front of it
function tick(all: Driver[], road: Road, t: number, dt: number) {
  const {n, step} = road;
  // the edge of the track to keep to while cars are waved past the queue (−1 left, 1 right), smoothed along the way
  const edge = (side: number, a: number) =>
    [-12, -6, 0, 6, 12].reduce((x, u) => x + road.within(a + u / step, side * 99, false) / 5, 0);
  const plans = all.map(d => {
    const {b, way} = d,
      calm = d.file || d.wave,
      // under yellow the queue keeps left for those waved past it, who go by on the right
      side = !calm
        ? 0
        : all.some(o => {
              const gap = wrap(o.b.a - b.a, n) * step * (d.wave ? 1 : -1); // from the waved car forward to the other
              return (d.wave ? o.file : o.wave) && gap > -10 && gap < ROOM;
            })
          ? d.wave
            ? 1
            : -1
          : 0,
      aim = (a: number) => (side ? edge(side, a) : at(way.lat, a)),
      line = at(way.lat, b.a),
      pace = at(way.v, b.a) * b.rate,
      late = (wrap(d.a - b.a, n) * step) / Math.max(4, pace), // seconds behind where the engine has it
      oops = b.slip && err(d, all, road, pace, late, dt),
      lag = b.slip?.stage === 'soon' ? 0 : late,
      ahead = at(way.k, b.a + (b.v * 1.6) / step); // the corner it is coming to
    // cars around it, in units ahead of it
    const near = [];
    if (oops && isOff(b)) {
      const p = b.a + 1,
        drift = (b.v * (outside(road, p, b.slip!) - outside(road, b.a, b.slip!))) / step;
      return {want: oops.place!, v: oops.v, line, slip: drift - b.v * Math.sin(slope(way, b.a, road)), w: 1.6};
    }
    for (const o of all) {
      if (o === d || isAway(o.b, road)) continue;
      const gap = wrap(o.b.a - b.a, n) * step;
      if (gap > -Math.max(HOLD, o.b.v * BLUE) && gap < 8 + b.v * (isStuck(o.b) ? 1.8 : 0.9))
        near.push({o, gap, wish: wrap(o.a - d.a, n) * step});
    }
    // it does not see it in time: up to the back of the other one, a bit to one side
    const prey = !d.ram || isOff(b) ? undefined : all.find(o => o.num === d.ram!.num && !isOff(o.b)),
      to = prey ? wrap(prey.b.a - b.a, n) * step : 0;
    if (prey && to > -LONG && to < 80) {
      // it waits on its tail until there is just time to run into it; alongside, it closes the door on it
      const beside = to < LONG && Math.abs(prey.b.lat - b.lat) > WIDE,
        want = road.within(b.a, prey.b.lat + (beside ? 0 : 0.45 * (d.num % 2 ? 1 : -1)), d.kerbs),
        time = d.ram!.left / Math.max(10, prey.b.v),
        now = time < 2,
        shut = now ? RAM : (to - LONG - 1.5) / Math.max(0.4, time - 2);
      return {want, v: Math.max(0, prey.b.v + (beside ? 0 : shut)), line, slip: 0, w: now ? 4 : 2.5};
    }
    // about to be lapped: it keeps its line (IMSA 30.2.2: no moving in reaction to the car behind)
    b.blue = !calm && d.place == null && near.some(({o, gap}) => gap < CAR && laps(o, d));
    const lapped = b.blue && near.some(({o, gap}) => gap > -HOLD && gap < CAR && laps(o, d));
    if (!lapped) b.hold = undefined;
    else {
      // back to the racing line little by little, never while the other one is close: then it stays where it is
      const close = near.some(({gap}) => Math.abs(gap) < 3 * CAR);
      b.hold = b.hold == null || close ? b.off : b.hold * Math.exp(-dt / 3);
    }
    // each driver's own line: a slow drift, now and then a corner taken too wide, the inside covered from a rival
    let want = aim(b.a) + (side ? 0 : 0.22) * Math.sin(t * 0.21 + d.num * 2.1);
    const part = Math.floor((b.a / n) * 17);
    if (b.hold != null) want = line + b.hold;
    else if (!calm && !b.blue && dice(d.num + part, d.lap) < 0.05 && Math.abs(at(way.k, b.a)) > 0.01)
      want -= Math.sign(at(way.k, b.a)) * 0.9;
    if (
      !calm &&
      !b.blue &&
      d.bold > 0.5 &&
      Math.abs(ahead) > 0.012 &&
      Math.abs(at(way.k, b.a)) < 0.006 &&
      near.some(x => x.gap < -CAR && x.gap > -14 && rivals(x.o, d) && x.wish > -10)
    )
      want += Math.sign(ahead) * 1.1;
    if (d.place != null) want = d.place;
    if (oops?.place != null) want = oops.place;
    // side by side in a corner the cars stand at an angle to each other: more room between them
    const apart =
      SIDE + Math.min(BEND, 25 * Math.max(Math.abs(at(way.k, b.a)), Math.abs(at(way.k, b.a + (b.v * 0.5) / step))));
    // on the asphalt here and in a moment: the edges move in and out
    const room = (x: number) => [0, 0.25, 0.5].reduce((y, s) => road.within(b.a + (b.v * s) / step, y, d.kerbs), x);
    // that side of a slower car has asphalt for both all the way past it
    const fits = (o: Driver, way: number) =>
      [0.5, 1, 1.5].every(s => {
        const p = b.a + (b.v * s) / step,
          y = at(o.way.lat, p) + o.b.off + way * SIDE;
        return Math.abs(road.within(p, y, d.kerbs) - y) < 0.3;
      });
    // going by takes a clean gap: not into a tight corner, nor out from behind a car while being lapped itself; once
    // PATIENCE seconds late it goes anyway
    const tightAhead = [0, 0.4, 0.8, 1.2].some(s => Math.abs(at(way.k, b.a + (b.v * s) / step)) > TIGHT),
      waits = ({o, gap}: {o: Driver; gap: number}) =>
        !calm &&
        d.place == null &&
        !isStuck(o.b) &&
        gap >= CAR &&
        (d.local || lag < PATIENCE) &&
        (d.local || lapped || (tightAhead && laps(d, o)));
    // which of them are in the way: those alongside, and those ahead that it should be past by now
    const by = near.filter(
        ({o, gap, wish}) =>
          (gap > -CAR && gap < CAR) ||
          (gap > 0 &&
            d.place == null &&
            !waits({o, gap}) &&
            (wish < (d.file ? 0 : 3) || isStuck(o.b)) &&
            gap < 8 + Math.max(0, b.v - o.b.v) * 3)
      ),
      // the parts ahead, as far off its line as they will be when it gets there
      junk = (road.junk ?? []).flatMap(j => {
        const gap = wrap(j.a - b.a, n) * step;
        if (gap < -2 || gap > 10 + b.v * 2.5) return [];
        const by = d.place == null ? aim(b.a) - aim(j.a) : 0,
          // the sides of it with asphalt for the car
          ways = [-JUNK, JUNK].map(x => j.lat + x).filter(y => Math.abs(road.within(j.a, y, d.kerbs) - y) < 0.1);
        return [{lat: j.lat + by, ways: ways.map(y => y + by)}];
      }),
      clear = (x: number) =>
        by.every(({o}) => Math.abs(x - o.b.lat) >= SIDE - 0.05) && junk.every(j => Math.abs(x - j.lat) >= JUNK - 0.05);
    want = room(want);
    // how fast that place moves across the track: with the line, or with the car it keeps clear of
    const slide = (o: Driver) => o.b.v * Math.sin(o.b.h - road.bend(o.b.a)),
      swing = b.v * Math.sin(slope(way, b.a, road)),
      flow = d.place != null ? 0 : side ? (b.v * (aim(b.a + 1) - aim(b.a - 1))) / (2 * step) : swing;
    let drift = flow;
    if (by.length || junk.some(j => Math.abs(want - j.lat) < JUNK)) {
      const spots = [
          [want, drift],
          ...junk.flatMap(j => j.ways.map(y => [y, flow])),
          ...by
            .flatMap(({o}) => [-apart, -SIDE, SIDE, apart].map(x => [o.b.lat + x, slide(o)]))
            .filter(([x]) => Math.abs(room(x) - x) < 0.01)
        ].filter(([x]) => clear(x)),
        cost = ([x]: number[]) => {
          // changing sides behind a car is cheap, through one that is alongside it cannot be done
          const cross = by.some(({o, gap}) => Math.abs(gap) < CAR && (o.b.lat - b.lat) * (o.b.lat - x) < 0);
          const shut = by.some(({o, gap}) => gap >= CAR && laps(d, o) && !fits(o, Math.sign(x - o.b.lat)));
          const close = by.some(({o}) => Math.abs(x - o.b.lat) < apart - 0.05);
          return Math.abs(x - want) * 0.6 + Math.abs(x - b.lat) + (cross ? 50 : 0) + (shut ? 8 : 0) + (close ? 3 : 0);
        };
      [want, drift] = spots.length ? spots.reduce((m, x) => (cost(x) < cost(m) ? x : m)) : [room(b.lat), 0];
    }
    // the line swings across the track and the edges move: keep to what still fits a moment ahead
    const held = drift !== flow || d.place != null,
      now = aim(b.a);
    for (const s of [1.2, 0.9, 0.6, 0.3, 0]) {
      const p = b.a + (b.v * s) / step,
        x = held ? want + drift * Math.min(s, 0.3) : aim(p) + want - now;
      want += road.within(p, x, d.kerbs) - x;
      // racing room (IMSA 30.2.1): whoever is alongside also needs asphalt
      if (calm) continue;
      for (const {o, gap} of near)
        if (Math.abs(gap) < CAR && Math.abs(o.b.lat - b.lat) > SIDE / 2) {
          const y = x + Math.sign(o.b.lat - b.lat) * apart;
          want += road.within(p, y, d.kerbs) - y;
        }
    }
    // speed: the line's at this point, a bit more or less to be where the engine wants it, never into the car ahead
    // slower inside the line, where the corner is tighter
    const tow = calm
      ? 0
      : near.reduce(
          (m, {o, gap}) => (gap >= LONG && Math.abs(o.b.lat - b.lat) < 1 ? Math.max(m, 1 - gap / (b.v * 0.9)) : m),
          0
        );
    const inside = Math.max(0, at(way.k, b.a + (b.v * 0.4) / step) * b.off);
    const chased =
        !calm && near.some(({o, gap}) => gap < 0 && gap > -HOLD && laps(o, d) && Math.abs(o.b.lat - b.lat) < SIDE),
      least = pace * (chased ? CHASED : YIELD);
    let v =
      pace *
      (1 + clamp(lag * 0.3, chased ? CHASED - 1 : -0.35, (lag > 3 ? 0.07 : 0.05) + 0.05 * tow)) *
      (1 - Math.min(0.15, inside * 0.8));
    if (oops) v = Math.min(v, oops.v);
    for (const {o, gap, wish} of near) {
      // single file: a car it belongs behind goes first, even from alongside
      if (calm && d.file === o.file && d.wave === o.wave && wish > 0 && gap > -2 * CAR) {
        // still right in front of it, it lifts but does not brake: the other one has to get out from behind first
        const least =
          gap < 0 && Math.abs(o.b.lat - b.lat) < SIDE - 0.4 ? Math.max(pace * 0.4, o.b.v * 0.85) : pace * 0.4;
        v = Math.min(v, Math.max(least, o.b.v + (gap - CAR - b.v * 0.06) * 1.4));
      }
      // two cars side by side with a faster one behind: the one that belongs behind tucks in and leaves it room
      if (lapped && wish > 0 && Math.abs(gap) < CAR && !laps(o, d) && !laps(d, o))
        v = Math.min(v, Math.max(least, o.b.v * 0.96));
      // side by side into a corner that the other one leaves by this side of the track: no room for both, and
      // the one that belongs behind gives way
      const by = Math.sign(b.lat - o.b.lat);
      if (
        !calm &&
        wish > 0 &&
        lag < PATIENCE &&
        Math.abs(gap) < CAR &&
        Math.abs(o.b.lat - b.lat) > SIDE / 2 &&
        tightAhead &&
        !fits(o, by)
      )
        v = Math.min(v, Math.max(least, o.b.v * 0.9));
      if (gap < 0 || (gap === 0 && o.num > d.num)) continue;
      const side = Math.abs(o.b.lat - b.lat);
      // going by a slower car, and both its own plan and the way the two are moving close the gap: it lifts in time
      if (!calm && laps(d, o) && gap >= LONG && gap < CAR + b.v * 0.3 && side >= SIDE - 0.4) {
        const way = Math.sign(b.lat - o.b.lat),
          soon = side + way * (b.dOff + swing - slide(o)) * 0.4;
        if (Math.max((want - o.b.lat) * way, soon) < SIDE - 0.4)
          v = Math.min(v, Math.max(pace * YIELD, o.b.v + (gap - CAR) * 1.4));
      }
      if (side < SIDE - 0.4 || (wish < 3 && gap < CAR + b.v * 0.3 && waits({o, gap})))
        v = Math.min(v, Math.max(0, o.b.v + (gap - CAR - b.v * 0.06) * 1.4));
    }
    // side by side and too close: quick hands
    const tight = near.some(({o, gap}) => Math.abs(gap) < CAR + 1 && Math.abs(o.b.lat - b.lat) < SIDE);
    return {want, v, line, slip: drift - swing, w: tight ? 4 : calm ? 1 : 1.9, tow};
  });
  all.forEach((d, i) => {
    const {b, way} = d,
      {want, v, line, slip, w, tow = 0} = plans[i],
      hold = 1 - road.loose(b.a, b.lat, b.h + b.yaw),
      grip = (way.mu + way.down * (b.v * M) ** 2) * G * 1.25 * hold,
      // with wheels on the grass it lifts: no faster than what grip is left lets it turn with the track, here and ahead
      bends = hold < 1 ? Math.max(0.01, ...[0, 6, 12].map(j => Math.abs(bendAt(road, b.a + j)))) : 0,
      top = hold < 1 ? Math.min(v, Math.sqrt((0.7 * grip) / bends)) : v;
    // brakes and engine
    const wild = isOff(b) || b.slip?.kind === 'dead';
    // what the engine has left at this speed once the air has taken its part, less of it behind another car; the one
    // about to run into another has to hit it as hard as the race has decided
    const fast = Math.max(5, b.v * M),
      push =
        ((way.power * SPARE * Math.max(1, b.rate * way.time) ** 3) / fast - way.drag * (1 - TOW * tow) * fast ** 2) / M;
    b.v = Math.max(
      0,
      b.v +
        clamp(
          (top - b.v) * 6,
          -Math.min(grip, wild ? SCRUB : 22),
          (d.ram ? 9 : Math.max(0, Math.min(9, push))) * hold
        ) *
          dt
    );
    if (b.slide) {
      b.lat += b.slide * dt;
      b.off += b.slide * dt;
      b.slide = Math.sign(b.slide) * Math.max(0, Math.abs(b.slide) - SCRUB * dt);
    }
    // moving off the line and back, smoothly
    const move = clamp((want - line - b.off) * w * w + 2 * w * (slip - b.dOff), -12, 12);
    b.dOff += move * dt;
    b.dOff = clamp(b.dOff, -5, 5) * Math.min(1, b.v / 6 + 0.2);
    b.off += b.dOff * dt;
    // the wheel: the curve of the line a moment ahead and of the move off it, plus what brings the car back to its path
    const reach = Math.max(4, b.v * 0.3),
      path = road.bend(b.a) + slope(way, b.a, road) + Math.atan2(b.dOff, Math.max(6, b.v)),
      turn = wrap(b.h - path, 2 * Math.PI),
      // with no mistake it only brushes the grass: it slows, but the wheels on the asphalt still turn it back
      most = Math.min(0.22, grip / (b.slip ? 1 : hold) / Math.max(1, b.v * b.v)),
      k =
        at(way.k, b.a + (b.v * 0.07) / step) +
        move / Math.max(60, b.v * b.v) -
        (b.lat - line - b.off) / reach ** 2 -
        (2 * turn) / reach;
    // hands turn the wheel only so fast
    const hands = (5 * dt) / Math.max(8, b.v);
    b.k += clamp((clamp(k, -most, most) - b.k) * Math.min(1, dt * 14 * d.quick), -hands, hands);
    b.h += b.v * b.k * dt;
    // where that takes it
    const off = b.h - road.bend(b.a),
      curve = wrap(road.bend(b.a + 0.5) - road.bend(b.a - 0.5), 2 * Math.PI) / step;
    b.a = (b.a + (b.v * Math.cos(off) * dt) / (step * Math.max(0.3, 1 - curve * b.lat)) + n) % n;
    b.lat += b.v * Math.sin(off) * dt;
    const s = b.slip;
    // the tail steps out as it runs wide and swings until the tyres bite again
    const round = s?.stage === 'off' && s.kind === 'spin',
      aim =
        s?.stage !== 'off' || s.kind === 'dead' || s.kind === 'graze'
          ? 0
          : round
            ? -s.side * 2 * Math.PI * ease(s.t / 1.8)
            : s.tail && s.hit == null
              ? -s.side * 2.5 * ease(s.t / 0.8)
              : -s.side * (0.5 + 0.35 * dice(d.num, d.lap)) * clamp((b.v - 5) / 10, 0, 1);
    b.dYaw += round ? ((aim - b.yaw) * 90 - b.dYaw * 18) * dt : ((aim - b.yaw) * 14 - b.dYaw * 3) * dt;
    b.yaw += b.dYaw * dt;
    if (!round) b.yaw = wrap(b.yaw, 2 * Math.PI); // all the way round is straight again
    solid(b, road, dt);
    if (!s && Math.abs(b.yaw) + Math.abs(b.dYaw) < 1e-3) b.yaw = b.dYaw = 0;
  });
  touch(all, road, dt);
}
/** The last resort: no car goes through a wall, however it stands. It scrapes along it and loses speed. */
function solid(b: Body, road: Road, dt: number) {
  const side = Math.sign(b.lat) || 1,
    turned = b.h + b.yaw - road.bend(b.a),
    reach = (Math.abs(Math.sin(turned)) * LONG + Math.abs(Math.cos(turned)) * WIDE) / 2,
    free = [-2, -1, 0, 1, 2].reduce((m, i) => Math.min(m, road.room(b.a + i, side)), 99),
    wall = road.within(b.a, side * 99, false) * side + 0.85 + free - THICK - reach;
  if (b.lat * side <= wall) return;
  const s = b.slip,
    leans = s?.kind === 'graze' && s.stage === 'off';
  b.rubs = side;
  if (leans) s!.hit = (s!.hit ?? 0) + dt;
  if (b.slip?.kind === 'crash' && b.slip.stage === 'off' && b.slip.hit == null) {
    // what goes into the wall is lost, but for a small bounce; the rest slides on along it
    const into = Math.abs(b.v * Math.sin(b.h - road.bend(b.a)) + (b.slide ?? 0));
    b.slip.hit = b.v;
    b.v = Math.sqrt(Math.max(0, b.v ** 2 - into ** 2)) * 0.85;
    b.slide = -side * into * 0.25;
    b.dYaw += side * clamp(into * 0.5, 1, 4);
  }
  b.off += side * wall - b.lat;
  b.lat = side * wall;
  if (b.dOff * side > 0) b.dOff = 0;
  b.v *= Math.exp(-dt * (leans ? 0.25 : 1.2));
}
/** How car p's body cuts into q's as they really stand, on a bend too: how deep, and the way out for p along the track
    and across it (null = they do not touch). */
function clash(p: Body, q: Body, road: Road) {
  const s = wrap(p.a - q.a, road.n) * road.step;
  if (Math.abs(s) > 2 * LONG || Math.abs(p.lat - q.lat) > LONG) return null;
  // q's place on the track is the origin; the track between them is an arc
  const h = road.bend(q.a),
    t = wrap(road.bend(p.a) - h, 2 * Math.PI) || 1e-6,
    x = (s * Math.sin(t)) / t - p.lat * Math.sin(t),
    y = (s * (1 - Math.cos(t))) / t + p.lat * Math.cos(t) - q.lat,
    axes = [p.h + p.yaw - h, q.h + q.yaw - h].flatMap(a => [
      [Math.cos(a), Math.sin(a), LONG / 2],
      [-Math.sin(a), Math.cos(a), WIDE / 2]
    ]);
  let deep = Infinity,
    out = [0, 0];
  for (const [u, w] of axes) {
    const d = x * u + y * w,
      cut = axes.reduce((m, [a, b, half]) => m + Math.abs(a * u + b * w) * half, 0) - Math.abs(d);
    if (cut <= 0) return null;
    if (cut < deep) [deep, out] = [cut, d < 0 ? [-u, -w] : [u, w]];
  }
  return {deep, along: out[0], across: out[1]};
}
/** Two cars that touch: how hard, by the speed they come together at, and where on each. */
function knock(p: Body, q: Body, road: Road, least: number) {
  const [ph, qh] = [p, q].map(b => b.h - road.bend(b.a)),
    ahead = wrap(q.a - p.a, road.n) * road.step,
    beside = q.lat - p.lat,
    l = Math.hypot(ahead, beside) || 1,
    shut = ((p.v * Math.cos(ph) - q.v * Math.cos(qh)) * ahead + (p.v * Math.sin(ph) - q.v * Math.sin(qh)) * beside) / l,
    hard = clamp((shut - 1.2) / 14, least, 0.6);
  if (hard < 0.04) return;
  for (const [b, h, s] of [
    [p, ph, 1],
    [q, qh, -1]
  ] as const) {
    const [c, n] = [Math.cos(h + b.yaw), Math.sin(h + b.yaw)],
      [x, y] = [ahead * s, beside * s];
    if (!((b.knock?.[2] ?? 0) > hard)) b.knock = [x * c + y * n, y * c - x * n, hard];
  }
}
/** A hit shares out the speed two cars of the same mass come together at: the one behind slows down and the one ahead is
    pushed on, both are thrown apart, and off centre they turn. */
function bump(p: Body, q: Body, {along: x, across: y}: {along: number; across: number}, road: Road, crash: boolean) {
  const vel = (b: Body) => {
      const h = b.h - road.bend(b.a);
      return [b.v * Math.cos(h), b.v * Math.sin(h) + (b.slide ?? 0)];
    },
    [[px, py], [qx, qy]] = [vel(p), vel(q)],
    shut = -((px - qx) * x + (py - qy) * y);
  if (shut < (crash ? BUMP : RUB)) return false;
  const push = (shut * (1 + BOUNCE)) / 2,
    // where they touch, from the middle of p: halfway
    [ax, ay] = [(wrap(q.a - p.a, road.n) * road.step) / 2, (q.lat - p.lat) / 2],
    turn = (ax * y - ay * x) * push;
  for (const [b, s] of [
    [p, 1],
    [q, -1]
  ] as const) {
    b.v = Math.max(0, b.v + s * push * x);
    b.slide = clamp((b.slide ?? 0) + s * push * y, -12, 12);
    // the arm and the push are both the other way round for q: they turn the same way
    if (crash) b.dYaw = clamp(b.dYaw + turn / SPIN, -5, 5);
  }
  return true;
}
/** Bodywork is solid: a car that reaches the one ahead stays behind it, two that touch side by side lean each other apart. */
function touch(all: Driver[], road: Road, dt: number) {
  for (let i = 0; i < all.length; i++)
    for (let j = i; j--;) {
      const p = all[i].b,
        q = all[j].b,
        hit = clash(p, q, road);
      if (!hit) continue;
      // the contact the engine has decided counts however soft it is
      const meant = all[i].ram?.num === all[j].num || all[j].ram?.num === all[i].num;
      knock(p, q, road, meant ? 0.1 : 0);
      const crash = [all[i], all[j]].some(d => d.ram || d.b.slide || (d.b.slip && d.b.slip.stage !== 'pay')),
        thrown = bump(p, q, hit, road, crash);
      if (Math.abs(hit.along) > Math.abs(hit.across)) {
        const [front, back] = hit.along > 0 ? [p, q] : [q, p];
        if (!thrown) back.v = Math.min(back.v, front.v);
        back.a = (back.a - Math.min((2 + 6 * hit.deep) * dt, hit.deep) / road.step + road.n) % road.n;
      } else {
        // half each; what one cannot give for lack of asphalt, the other one does
        const s = Math.sign(hit.across);
        let left = Math.min(hit.deep, (3 + 10 * hit.deep) * dt);
        const lean = (b: Body, way: number, by: number) => {
          const moved = clamp((road.within(b.a, b.lat + way * by, true) - b.lat) * way, 0, by);
          b.lat += way * moved;
          b.off += way * moved;
          if (b.dOff * way < 0) b.dOff = 0;
          left -= moved;
        };
        lean(p, s, left / 2);
        lean(q, -s, left);
        if (left > 1e-6) lean(p, s, left);
      }
    }
}
