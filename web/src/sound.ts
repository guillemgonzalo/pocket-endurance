import {G, R, nightF, raceMs, save, sebHour, showroom, wkNow} from './save';
import {TER, VIS, WRECK, cam, carObjs, groundUnder, groundY, partsHang, pitNow} from './track';
import {queue, raining} from './sim';
import {tripLeg} from './data';
import {yellowAt, type Car} from './race';
import {chassisOf} from './rules';
import {gearing, loadEngines, makeEngine} from './sound/engines';
import {loadTrackside, makeCarNoise, makeRain, oneShot, type ShotName} from './sound/trackside';
import {loadAmbience, makeAmbience, radio, ui, type AlertName, type UiName} from './sound/ambience';
/* ================= sound: what is heard, from where the camera is. The sounds themselves are in sound/ ================= */
const M = 1 / TER.scale, // one metre, in units
  VOICES = 8, // cars heard at once, the closest: the cost of 55 would show
  FAR = 450, // metres from where a car is not heard
  NEAR = 7, // and up to where it is as loud as it gets
  AIR = 343, // m/s
  CUT = 40, // metres the camera jumps in a frame: another camera, not a move
  GROUPS = ['engines', 'track', 'ambience', 'interface'] as const;
type Group = (typeof GROUPS)[number];
/** Sound options (Options menu), this browser's. */
export const SND: Record<Group, number> & {on: boolean} = {
  on: true,
  engines: 0.8,
  track: 0.8,
  ambience: 0.6,
  interface: 0.6,
  ...JSON.parse(localStorage.getItem('pe-snd') || '{}')
};
export const SOUND_GROUPS = GROUPS;
export function setSnd(k: Group | 'on', v: number | boolean) {
  Object.assign(SND, {[k]: v});
  localStorage.setItem('pe-snd', JSON.stringify(SND));
  volumes();
}
type Base = {
  ctx: AudioContext;
  master: GainNode;
  world: GainNode; // all that comes from somewhere: it dips when the camera cuts
  echo: GainNode; // into the echo of the open air
  bus: Record<Group, GainNode>;
  beds: ReturnType<typeof makeAmbience>;
  rain: ReturnType<typeof makeRain>;
  ready: boolean; // the engines can be made
};
let S: Base | undefined;
const slow = (p: AudioParam, v: number, s = 0.06) => p.setTargetAtTime(v, S!.ctx.currentTime, s);
function volumes() {
  if (!S) return;
  slow(S.master.gain, SND.on ? 1 : 0, 0.03);
  for (const k of GROUPS) slow(S.bus[k].gain, SND[k] ** 2); // the ear hears the square as even steps
  wake();
}
const wake = () => (document.hidden || !SND.on ? S?.ctx.suspend() : S?.ctx.resume())?.catch(() => {});
/** The open air answers: the ground and the walls at once, then a short tail that loses its highs. */
function openAir(ctx: AudioContext) {
  const n = Math.floor(ctx.sampleRate * 0.9),
    b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      low += (Math.random() * 2 - 1 - low) * Math.max(0.05, 0.5 - t);
      d[i] = t < 0.012 ? 0 : low * Math.exp(-t * 7) * 0.5;
    }
    for (const [t, v] of [
      [0.013, 0.5],
      [0.031, 0.3],
      [0.067, 0.2]
    ])
      d[Math.floor((t + ch * 0.004) * ctx.sampleRate)] += v;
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
    echo: gain(air),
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
type Place = {input: GainNode; set(at: At, cut: boolean): void; end(): void};
type At = {d: number; pan: number};
/** Where something is from the camera: metres away, −1 left … 1 right. A TV camera's zoom brings the sound closer too. */
function hear(x: number, y: number, z: number): At {
  const e = cam.matrixWorldInverse.elements,
    X = e[0] * x + e[4] * y + e[8] * z + e[12],
    Y = e[1] * x + e[5] * y + e[9] * z + e[13],
    Z = e[2] * x + e[6] * y + e[10] * z + e[14],
    d = Math.hypot(X, Y, Z),
    zoom = G.cam === 'tv' ? Math.min(1, Math.tan((cam.fov * Math.PI) / 360) / 0.52) ** 0.5 : 1;
  return {d: (d / M) * Math.max(0.35, zoom), pan: (X / Math.max(d, 4 * M)) * 0.8};
}
/** The way through the air to the camera: later, quieter and duller with distance. The delay that changes is the Doppler. */
function place(bus: AudioNode): Place {
  const {ctx, echo} = S!,
    input = ctx.createGain(),
    late = ctx.createDelay(3),
    dull = ctx.createBiquadFilter(),
    gain = ctx.createGain(),
    pan = ctx.createStereoPanner(),
    wet = ctx.createGain();
  dull.type = 'lowpass';
  dull.Q.value = 0;
  gain.gain.value = 0;
  input.connect(late).connect(dull).connect(gain).connect(pan).connect(bus);
  gain.connect(wet).connect(echo);
  return {
    input,
    set({d, pan: side}, cut) {
      const now = ctx.currentTime,
        put = (p: AudioParam, v: number, s = 0.06) =>
          cut ? (p.cancelScheduledValues(now), p.setValueAtTime(v, now + 0.03)) : p.setTargetAtTime(v, now, s);
      put(late.delayTime, d / AIR, 0.08);
      put(gain.gain, d > FAR ? 0 : (NEAR / Math.max(NEAR, d)) ** 0.9);
      put(dull.frequency, Math.max(700, 20000 * Math.exp(-d / 130)));
      put(pan.pan, side);
      put(wet.gain, Math.min(0.9, 0.12 + d / 250));
    },
    end() {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
      setTimeout(() => [input, late, dull, gain, pan, wet].forEach(n => n.disconnect()), 400);
    }
  };
}
type Heard = {
  engine: ReturnType<typeof makeEngine>;
  noise: ReturnType<typeof makeCarNoise>;
  ways: Place[]; // of the engine and of the tyres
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
    shot(c, 'fuelon', 0.5);
    h.fuel = shot(c, 'fuel', 0.4);
  }
  if (h.fuel && !(at.fuel < 0.97)) {
    h.fuel.stop();
    h.fuel = undefined;
    shot(c, 'fueloff', 0.5);
  }
  if (at.repair > 0 && at.repair < 1 && Math.random() < dt * 1.3)
    shot(c, Math.random() < 0.7 ? 'hammer' : 'tape', 0.3 + Math.random() * 0.5);
  h.f = at;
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
        ways = [place(S!.bus.engines), place(S!.bus.track)];
      engine.node.connect(ways[0].input);
      noise.node.connect(ways[1].input);
      h = {engine, noise, ways, gear: 1, speed, push: 0, hit: v.knocked?.t ?? -1, f: {}};
      heard.set(c, h);
    }
    h.ways.forEach(p => p.set(at, cut || fresh));
    const a = dt > 0 ? (speed - h.speed) / dt : 0;
    h.speed = speed;
    if (Math.abs(a) < 60) h.push += (a - h.push) * Math.min(1, dt * 12); // more is a skip, not driving
    // the pedals: what the car does, against the air and with the power it has at this speed
    const {gear, rpm} = gearing(key, speed, h.gear),
      need = h.push + 0.4 + 7 * (speed / 85) ** 2,
      throttle = speed < 0.5 ? 0 : Math.max(0, Math.min(1, need / Math.min(11, 336 / Math.max(speed, 1)))),
      brake = Math.max(0, Math.min(1, (-h.push - 3) / 15)),
      stop = pitNow(c),
      // the camera round the car: 0 ahead of it, π behind
      dx = cam.position.x - g.position.x,
      dz = cam.position.z - g.position.z,
      turn = Math.atan2(dz, dx) + g.rotation.y,
      way = Math.atan2(Math.sin(turn), Math.cos(turn)),
      mine = c.me && G.cam !== 'tv' && G.cam !== 'aerial';
    h.gear = gear;
    h.engine.set({
      rpm,
      throttle,
      brake,
      gear,
      limiter: v.lane && speed > 12,
      damage: c.dnf ? 1 : 0,
      on: !(c.dnf && speed < 1) && !(stop?.where === 'box' && speed < 0.3 && stop.jobs.some(j => j.f < 1)),
      angle: Math.abs(way),
      side: Math.sin(way) < 0 ? -1 : 1,
      distance: at.d,
      inside: mine ? Math.max(0, 1 - at.d / 12) : 0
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
  cars: [...heard].map(([c, h]) => ({num: c.num, gear: h.gear, speed: h.speed}))
});
