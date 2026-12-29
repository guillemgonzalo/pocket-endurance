import {G, R, nightF, raceMs, save, sebHour, showroom, wkNow} from './save';
import {TER, VIS, WRECK, cam, carObjs, groundUnder, groundY, partsHang, pitNow, sees} from './track';
import {wallAhead} from './lamps';
import {queue, raining} from './sim';
import {tripLeg} from './data';
import {yellowAt, type Car} from './race';
import {chassisOf} from './rules';
import {driving} from './dash';
import {ENGINES, loadEngines, makeEngine} from './sound/engines';
import {loadTrackside, makeCarNoise, makeRain, oneShot, type ShotName} from './sound/trackside';
import {loadAmbience, makeAmbience, radio, ui, type AlertName, type UiName} from './sound/ambience';
/* ================= sound: what is heard, from where the camera is. The sounds themselves are in sound/ ================= */
const M = 1 / TER.scale, // one metre, in units
  VOICES = 8, // cars heard at once, the closest: the cost of 55 would show
  FAR = 450, // metres from where a car is not heard
  NEAR = 7, // where it is at its own level
  CLOSE = 4, // and up to where it still grows
  AIR = 343, // m/s
  WALL = 45, // metres from a car to a wall that still answers
  CUT = 40, // metres the camera jumps in a frame: another camera, not a move
  GROUPS = ['engines', 'track', 'ambience', 'interface'] as const;
type Group = (typeof GROUPS)[number];
/** Sound options (Options menu), this browser's. */
export const SND: Record<Group | 'master', number> & {on: boolean} = {
  on: true,
  master: 1,
  engines: 0.8,
  track: 0.8,
  ambience: 0.6,
  interface: 0.6,
  ...JSON.parse(localStorage.getItem('pe-snd') || '{}')
};
export const SOUND_GROUPS = ['master', ...GROUPS] as const;
export function setSnd(k: keyof typeof SND, v: number | boolean) {
  Object.assign(SND, {[k]: v});
  localStorage.setItem('pe-snd', JSON.stringify(SND));
  volumes();
}
type Base = {
  ctx: AudioContext;
  master: GainNode;
  world: GainNode; // all that comes from somewhere: it dips when the camera cuts
  echo: Record<'engines' | 'track', GainNode>; // into the echo of the open air
  bus: Record<Group, GainNode>;
  beds: ReturnType<typeof makeAmbience>;
  rain: ReturnType<typeof makeRain>;
  ready: boolean; // the engines can be made
};
let S: Base | undefined;
const slow = (p: AudioParam, v: number, s = 0.06) => p.setTargetAtTime(v, S!.ctx.currentTime, s);
function volumes() {
  if (!S) return;
  slow(S.master.gain, SND.on ? SND.master ** 2 : 0, 0.03);
  for (const k of GROUPS) slow(S.bus[k].gain, SND[k] ** 2); // the ear hears the square as even steps
  for (const k of ['engines', 'track'] as const) slow(S.echo[k].gain, SND[k] ** 2);
  wake();
}
const wake = () => (document.hidden || !SND.on ? S?.ctx.suspend() : S?.ctx.resume())?.catch(() => {});
/** The open air answers: what is close at once, then the stands and the trees far away, one by one and ever duller. The
    walls beside each car are not here: each answers from its own place (bounce()). */
function openAir(ctx: AudioContext) {
  const n = Math.floor(ctx.sampleRate * 1.8),
    b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch),
      far = [0.11, 0.19, 0.31, 0.46, 0.68].map(t => t * (1 + 0.12 * Math.random())); // not the same in both ears
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      low += (Math.random() * 2 - 1 - low) * Math.max(0.04, 0.45 * Math.exp(-t * 2.5));
      let v = t < 0.015 ? 0 : 0.6 * Math.exp(-t * 9) + 0.12 * Math.exp(-t * 2.6);
      for (const f of far) if (t > f) v += 0.3 * Math.exp(-f * 2.2 - (t - f) * 45);
      d[i] = low * v;
    }
  }
  return b;
}
/** Browsers only let a page make sound once the player has touched it. */
function start() {
  if (S) return wake();
  const ctx = new AudioContext({latencyHint: 'interactive'}),
    gain = (to: AudioNode, v = 1) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    },
    limit = ctx.createDynamicsCompressor(),
    air = ctx.createConvolver();
  Object.assign(limit.threshold, {value: -8});
  limit.ratio.value = 12;
  limit.attack.value = 0.003;
  limit.release.value = 0.2;
  limit.connect(ctx.destination);
  const master = gain(limit, 0),
    world = gain(master);
  air.buffer = openAir(ctx);
  air.connect(world);
  S = {
    ctx,
    master,
    world,
    echo: {engines: gain(air, 0), track: gain(air, 0)},
    bus: {engines: gain(world, 0), track: gain(world, 0), ambience: gain(master, 0), interface: gain(master, 0)},
    beds: makeAmbience(ctx),
    rain: makeRain(ctx),
    ready: false
  };
  S.beds.node.connect(S.bus.ambience);
  S.rain.node.connect(S.bus.ambience);
  volumes();
  loadAmbience(ctx, './sound/').catch(() => {});
  loadTrackside(ctx, './sound/track/').catch(() => {});
  loadEngines(ctx).then(
    () => (S!.ready = true),
    () => {} // no worklets here: the rest still sounds
  );
}
for (const e of ['pointerdown', 'keydown']) addEventListener(e, start, {capture: true});
document.addEventListener('visibilitychange', wake);

/* ---- cars ---- */
type Place = {input: GainNode; set(at: At, cut: boolean, room: number, hidden: boolean): void; end(): void};
type At = {d: number; way: [number, number, number]};
/** Where something is from the camera: metres away, and which way (right, up, back). A TV camera's zoom changes nothing:
    the camera stays where it is. */
function hear(x: number, y: number, z: number): At {
  const e = cam.matrixWorldInverse.elements,
    X = e[0] * x + e[4] * y + e[8] * z + e[12],
    Y = e[1] * x + e[5] * y + e[9] * z + e[13],
    Z = e[2] * x + e[6] * y + e[10] * z + e[14],
    d = Math.hypot(X, Y, Z),
    near = Math.max(d, 4 * M); // closer than that it does not jump from ear to ear
  return {d: d / M, way: [X / near, Y / near, Z / near - (1 - d / near)]};
}
const loud = (d: number) => (d > FAR ? 0 : (NEAR / Math.max(CLOSE, d)) ** 0.9),
  bright = (d: number) => Math.max(700, 20000 * Math.exp(-d / 130)),
  put = (p: AudioParam, v: number, cut: boolean, s = 0.06) => {
    const now = S!.ctx.currentTime;
    if (cut) (p.cancelScheduledValues(now), p.setValueAtTime(v, now + 0.03));
    else p.setTargetAtTime(v, now, s);
  },
  aim = (p: PannerNode, [x, y, z]: At['way'], cut: boolean) => {
    put(p.positionX, x, cut);
    put(p.positionY, y, cut);
    put(p.positionZ, z, cut);
  };
/** From a place round the head, which looks the way the camera does; how loud is not its job. */
function around(model: PanningModelType) {
  return new PannerNode(S!.ctx, {panningModel: model, rolloffFactor: 0, positionZ: -1});
}
/** The way through the air to the camera: later, quieter and duller with distance. The delay that changes is the Doppler.
    room: 0 in the open to 1 between walls; hidden: behind a building. */
function place(group: 'engines' | 'track'): Place {
  const {ctx, echo, bus} = S!,
    input = ctx.createGain(),
    late = ctx.createDelay(3),
    dull = ctx.createBiquadFilter(),
    gain = ctx.createGain(),
    head = around('HRTF'),
    wet = ctx.createGain();
  dull.type = 'lowpass';
  dull.Q.value = 0;
  gain.gain.value = 0;
  input.connect(late).connect(dull).connect(gain).connect(head).connect(bus[group]);
  gain.connect(wet).connect(echo[group]);
  return {
    input,
    set({d, way}, cut, room, hidden) {
      put(late.delayTime, d / AIR, cut, 0.08);
      put(gain.gain, loud(d) * (hidden ? 0.45 : 1), cut);
      put(dull.frequency, hidden ? Math.min(900, bright(d)) : bright(d), cut, hidden ? 0.15 : 0.06);
      aim(head, way, cut);
      put(wet.gain, Math.min(1.2, (0.1 + d / 220) * (0.7 + 1.1 * room)), cut, 0.2);
    },
    end() {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
      setTimeout(() => [input, late, dull, gain, head, wet].forEach(n => n.disconnect()), 400);
    }
  };
}
/** What the wall on one side of a car gives back: the engine again, from behind the wall, as far as the way there and back. */
function bounce(from: AudioNode) {
  const {ctx, bus} = S!,
    late = ctx.createDelay(3),
    dull = ctx.createBiquadFilter(),
    gain = ctx.createGain(),
    head = around('equalpower');
  dull.type = 'lowpass';
  dull.Q.value = 0;
  gain.gain.value = 0;
  from.connect(late).connect(dull).connect(gain).connect(head).connect(bus.engines);
  let was = Infinity, // metres to the wall
    quiet = 0; // until when, for the wall to change
  return {
    /** wall: metres from the car to it, Infinity = none that the camera can hear. */
    set(wall: number, at: At | null, cut: boolean) {
      const now = ctx.currentTime,
        other = Math.abs(wall - was) > 4 || (wall === Infinity) !== (was === Infinity);
      was = wall;
      // another wall: its delay is not a move, or the engine would whine
      if (other && !cut) quiet = now + 0.12;
      if (!at || (!cut && now < quiet)) return put(gain.gain, 0, cut, 0.03);
      const jump = cut || now < quiet + 0.05;
      put(late.delayTime, at.d / AIR, jump, 0.08);
      put(dull.frequency, Math.min(5000, bright(at.d)), jump);
      aim(head, at.way, jump);
      put(gain.gain, 0.5 * loud(at.d) * (1 - wall / WALL), cut);
    },
    end() {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
      setTimeout(() => (from.disconnect(late), [late, dull, gain, head].forEach(n => n.disconnect())), 380);
    }
  };
}
type Heard = {
  engine: ReturnType<typeof makeEngine>;
  noise: ReturnType<typeof makeCarNoise>;
  ways: Place[]; // of the engine and of the tyres
  walls: ReturnType<typeof bounce>[]; // on its left and on its right
  room: number; // 0 in the open to 1 between walls
  hidden: boolean; // behind a building
  side: number; // −1 from the left … 1 from the right
  gear: number;
  speed: number;
  push: number; // m/s²
  hit: number; // race time of the last knock played
  f: Record<string, number>; // how far each job of its stop was
  fuel?: ReturnType<typeof oneShot>;
};
const heard = new Map<Car, Heard>();
function drop(c: Car) {
  const h = heard.get(c)!;
  heard.delete(c);
  h.fuel?.stop();
  h.walls.forEach(w => w.end());
  h.ways.forEach(w => w.end());
  setTimeout(() => (h.engine.dispose(), h.noise.dispose()), 300);
}
/** One sound from a car. */
function shot(c: Car, name: ShotName, hard: number) {
  const s = oneShot(S!.ctx, name, hard);
  s.node.connect(heard.get(c)!.ways[1].input);
  s.start();
  return s;
}
/** What the crew does, by how far each job is: the moments of pitcrew.ts. */
const TYRES: [number, ShotName][] = [
  [0.04, 'jackup'],
  [0.09, 'gunoff'],
  [0.12, 'gunoff'],
  [0.41, 'gunon'],
  [0.44, 'gunon'],
  [0.57, 'gunoff'],
  [0.6, 'gunoff'],
  [0.89, 'gunon'],
  [0.92, 'gunon'],
  [0.95, 'jackdown'],
  [0.98, 'drop']
];
function crew(c: Car, h: Heard, stop: ReturnType<typeof pitNow>, dt: number) {
  const at = Object.fromEntries(stop?.where === 'box' ? stop.jobs.map(({k, f}) => [k, f]) : []),
    past = (k: string, f: number) => k in h.f && h.f[k] < f && at[k] >= f;
  for (const [f, name] of TYRES) if (past('tyres', f)) shot(c, name, 0.4 + Math.random() * 0.4);
  if (past('fuel', 0.02)) {
    shot(c, 'fuelon', 0.25);
    h.fuel = shot(c, 'fuel', 0.4);
  }
  if (h.fuel && !(at.fuel < 0.97)) {
    h.fuel.stop();
    h.fuel = undefined;
    shot(c, 'fueloff', 0.25);
  }
  if (at.repair > 0 && at.repair < 1 && Math.random() < dt * 1.3)
    shot(c, Math.random() < 0.7 ? 'hammer' : 'tape', 0.3 + Math.random() * 0.5);
  h.f = at;
}
/** Puts a car in its place: the engine where its exhaust is, or its intake from ahead, the tyres under it, and the walls beside it that answer. */
function surround(
  h: Heard,
  {position: p, rotation}: (typeof carObjs)[number]['g'],
  key: string,
  at: At,
  cut: boolean,
  dt: number
) {
  const [u, v] = [Math.cos(rotation.y), -Math.sin(rotation.y)], // ahead
    [cx, cz] = [cam.position.x - p.x, cam.position.z - p.z],
    front = 0.5 + (0.5 * (cx * u + cz * v)) / Math.max(1e-6, Math.hypot(cx, cz)), // the camera: 1 ahead of it, 0 behind
    out = ((ENGINES[key].place.exhaust === 'rear' ? -2 : 0.3) * (1 - front) + 1.5 * front) * M, // from ahead, what breathes in
    y = p.y + 0.4 * M;
  if (cut || Math.random() < dt * 8) h.hidden = at.d > 15 && !sees(cam.position, p.x, p.z); // a few times a second is enough
  let room = 0;
  h.walls.forEach((b, i) => {
    const [a, c] = i ? [-v, u] : [v, -u],
      wall = wallAhead(p.x, p.z, a, c, WALL * M),
      past = (cam.position.x - p.x) * a + (cam.position.z - p.z) * c > wall; // the camera is behind that wall
    if (wall < Infinity) room += 0.5 * (1 - wall / (WALL * M));
    if (wall === Infinity || past || h.hidden) b.set(Infinity, null, cut);
    else b.set(wall / M, hear(p.x + 2 * wall * a, y, p.z + 2 * wall * c), cut);
  });
  h.room += (room - h.room) * (cut ? 1 : Math.min(1, dt * 5));
  h.ways[0].set(hear(p.x + u * out, y, p.z + v * out), cut, h.room, h.hidden);
  h.ways[1].set(at, cut, h.room, h.hidden);
  h.side = at.way[0];
}
let parts = 0; // lying on the track
function cars(dt: number, cut: boolean) {
  const race = G.view === 'track' && G.cam !== 'map' && G.phase === 'race' && !!R && S!.ready,
    all = !race
      ? []
      : carObjs
          .filter(({c}) => VIS.has(c))
          .map(({g, c, w}) => ({g, c, w, at: hear(g.position.x, g.position.y + 0.4 * M, g.position.z)}))
          .filter(o => o.at.d < FAR)
          // one that is heard already keeps its place against another about as close
          .sort((a, b) => a.at.d * (heard.has(a.c) ? 0.8 : 1) - b.at.d * (heard.has(b.c) ? 0.8 : 1))
          .slice(0, VOICES);
  for (const c of [...heard.keys()]) if (!all.some(o => o.c === c)) drop(c);
  const wet = race && raining(R.t) ? 1 : 0;
  for (const {g, c, w, at} of all) {
    const v = VIS.get(c)!,
      key = chassisOf(c).file,
      speed = (v.lane ? v.du : v.v) / M;
    let h = heard.get(c);
    const fresh = !h;
    if (!h) {
      const engine = makeEngine(S!.ctx, key),
        noise = makeCarNoise(S!.ctx),
        ways = [place('engines'), place('track')],
        walls = [bounce(ways[0].input), bounce(ways[0].input)];
      engine.node.connect(ways[0].input);
      noise.node.connect(ways[1].input);
      h = {
        engine,
        noise,
        ways,
        walls,
        room: 0,
        hidden: false,
        side: 0,
        gear: 1,
        speed,
        push: 0,
        hit: v.knocked?.t ?? -1,
        f: {}
      };
      heard.set(c, h);
    }
    surround(h, g, key, at, cut || fresh, dt);
    const {gear, rpm, throttle, brake, stop, on} = driving(c, h, dt),
      // the camera round the car: 0 ahead of it, π behind
      dx = cam.position.x - g.position.x,
      dz = cam.position.z - g.position.z,
      turn = Math.atan2(dz, dx) + g.rotation.y,
      way = Math.atan2(Math.sin(turn), Math.cos(turn)),
      mine = c.me && G.cam !== 'tv' && G.cam !== 'aerial';
    h.engine.set({
      rpm,
      throttle,
      brake,
      gear,
      limiter: v.lane && speed > 12,
      damage: c.dnf ? 1 : 0,
      on,
      angle: Math.abs(way),
      side: Math.sin(way) < 0 ? -1 : 1,
      distance: at.d,
      inside: mine ? Math.max(0, 1 - at.d / 3) : 0 // the camera behind the car is out of it
    });
    const hard = v.hard === 'turn' ? 0.35 : 0;
    h.noise.set({
      speed,
      slip: v.lane ? 0 : Math.min(1, Math.max(hard, Math.abs(v.yaw) * 2, v.skid && !v.skid.lock ? 0.6 : 0)),
      lock: v.skid?.lock ? 1 : 0,
      spin: v.skid?.burn ? 1 : 0,
      surface: v.lane ? 'asphalt' : groundUnder(v),
      wet,
      scrape: v.rubs && speed > 3 ? Math.min(1, speed / 40) : 0,
      drag: speed > 5 && partsHang(w) ? 0.7 : 0
    });
    // two cars that lean on each other touch on every frame: one sound until they part, unless it gets harder
    const k = v.knocked;
    if (k && k.t > h.hit + 0.35) shot(c, k.hard > 0.75 ? 'crash' : k.hard > 0.3 ? 'hit' : 'touch', k.hard);
    if (k) h.hit = Math.max(h.hit, k.t);
    if (v.slip?.kind === 'crash' && v.slip.hit && !('wall' in h.f)) shot(c, 'crash', Math.min(1, v.slip.hit / 40));
    crew(c, h, stop, dt);
    if (v.slip?.hit) h.f.wall = 1;
  }
  const lie = WRECK.live.length,
    last = WRECK.live.at(-1)?.o.position;
  if (lie > parts && last && all.length) {
    const near = all.reduce((m, o) => (o.g.position.distanceTo(last) < m.g.position.distanceTo(last) ? o : m));
    shot(near.c, 'part', 0.6);
  }
  parts = lie;
}

/* ---- radio, race moments and buttons ---- */
let told = 0; // when the last radio call was, s
function call(name: AlertName, level = 1) {
  if (!S || S.ctx.state !== 'running') return;
  const now = S.ctx.currentTime,
    r = radio(S.ctx, name),
    at = Math.max(now, told + 0.9);
  if (at > now + 3) return; // too many at once
  const g = S.ctx.createGain();
  g.gain.value = level;
  r.node.connect(g).connect(S.bus.interface);
  r.start(at);
  told = at;
}
const was = {of: null as unknown, flag: '', blue: 0, log: '', asks: 0, asked: 0, t: 0, done: false, money: 0};
function moments(now: number) {
  if (save.money !== was.money) {
    if (was.of) click(save.money > was.money ? 'earn' : 'spend');
    was.money = save.money;
  }
  const flag =
      !R || R.done || R.t < 0 ? '' : yellowAt(R, R.t) ? 'sc' : R.local?.some(l => R.t >= l.from) ? 'yellow' : 'green',
    log = R?.log[0] ?? '';
  if (was.of === (R ?? 'none')) {
    if (flag && was.flag && flag !== was.flag) call(flag as AlertName);
    else if (R && R.t >= 0 && was.t < 0) {
      call('green');
      S!.beds.play('cheer', 0.5);
    } else if (R?.done && !was.done) S!.beds.play('applause', 0.6);
    else if (log && log !== was.log) call('message', 0.6);
    const blue = !!R && !!VIS.get(R.me)?.blue;
    if (blue && now - was.blue > 20) call('blue', 0.7);
    if (blue) was.blue = now;
    // a decision to make: again now and then, while it waits
    if (queue.length > was.asks || (queue.length && now - was.asked > 60)) {
      call('decision');
      was.asked = now;
    }
  }
  Object.assign(was, {of: R ?? 'none', flag, log, asks: queue.length, t: R?.t ?? 0, done: !!R?.done});
}
function click(name: UiName) {
  if (!S || S.ctx.state !== 'running') return;
  const s = ui(S.ctx, name);
  s.node.connect(S.bus.interface);
  s.start();
}
addEventListener(
  'click',
  e => {
    const b = (e.target as Element).closest?.('button');
    if (b) click(b.matches('.cta') ? 'confirm' : b.dataset.m === '' ? 'close' : b.matches('.mt') ? 'open' : 'press');
  },
  {capture: true}
);

let eye = cam.position.clone(),
  shown = '',
  garage = false,
  wet = 0;
/** Every frame, once the camera and the cars are where they are drawn. */
export function frameSound(dt: number) {
  if (!S || S.ctx.state !== 'running') return;
  const now = S.ctx.currentTime,
    track = G.view === 'track' && !showroom(),
    view = `${G.view}${G.cam}`,
    cut = view !== shown || eye.distanceTo(cam.position) > CUT * M;
  if (cut) {
    // another camera: a blink of silence, or every car would whine by to its new place
    S.world.gain.cancelScheduledValues(now);
    S.world.gain.setTargetAtTime(0, now, 0.008);
    S.world.gain.setTargetAtTime(1, now + 0.04, 0.03);
  }
  shown = view;
  eye.copy(cam.position);
  cars(dt, cut);
  moments(now);
  const ms = R ? raceMs(R.t) : wkNow(),
    rain = G.phase === 'race' && R && raining(R.t) ? 1 : 0,
    leg = G.phase === 'trip' && G.trip ? tripLeg() : null,
    high = track ? Math.max(0, (cam.position.y - groundY(cam.position.x, cam.position.z)) / M) : 0,
    mine = R && track && G.cam === 'chase' ? VIS.get(R.me) : undefined;
  wet += (rain - wet) * Math.min(1, dt / 2);
  let near = 1e9;
  for (let i = 0; track && i < TER.stands.length; i += 3)
    near = Math.min(near, Math.hypot(TER.stands[i] - cam.position.x, TER.stands[i + 1] - cam.position.z) / M);
  if (showroom() && !garage) S.beds.play('door', 0.5);
  garage = showroom();
  S.beds.set({
    place: garage ? 'garage' : track ? 'circuit' : leg ? (leg.road ? 'truck' : 'flight') : 'globe',
    night: Math.min(1, Math.max(0, nightF(sebHour(ms)))),
    rain: track ? wet : 0,
    crowd: G.phase === 'race' ? Math.max(0, 1 - Math.hypot(near, high) / 250) : 0,
    height: high,
    speed: mine ? (mine.lane ? mine.du : mine.v) / M : 0
  });
  S.rain.set(track ? wet * Math.max(0, 1 - high / 60) : 0);
}
/** For the tests: what is heard now. */
export const soundNow = () => ({
  state: S?.ctx.state,
  ready: S?.ready,
  level: S?.master.gain.value,
  cars: [...heard].map(([c, h]) => ({num: c.num, gear: h.gear, speed: h.speed, room: h.room, hidden: h.hidden}))
});
