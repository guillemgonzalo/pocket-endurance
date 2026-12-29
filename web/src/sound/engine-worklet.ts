/* One engine, synthesized: every cylinder fires at its own crank angle into the pipe of its bank, and the pipes ring.
   Five parts, each heard more from its own side of the car: exhaust, intake, block, gearbox and turbo.
   Built apart by Vite (`?worker&url`). Runs on the audio thread: no allocation in process(). */
import type {Box, Part, Place, Voice} from './engines';

declare const sampleRate: number;
declare const registerProcessor: (name: string, c: unknown) => void;
declare class AudioWorkletProcessor {
  port: MessagePort;
}
export type Options = Voice & {
  box: Box;
  place: Place;
  mute: Part[];

  fire: [number, number][];
  idle: number;
  limit: number;
  top?: number;
  gears: number[];
  seed: number;
};
type Params = Record<
  'rpm' | 'throttle' | 'brake' | 'gear' | 'limiter' | 'damage' | 'on' | 'angle' | 'side' | 'distance' | 'inside',
  Float32Array
>;

const RING = 256, // samples ahead a cylinder can fire (its runner is longer than the others)
  PIPE = 2048,
  TAU = 2 * Math.PI,
  /** Close to a sine, 28 dB clean; x in turns, 0–1. */
  wave = (x: number) => 8 * (0.5 - x) * (1 - Math.abs(1 - 2 * x)),
  mix = (a: number, b: number, t: number) => a + (b - a) * t,
  soft = (x: number) => (x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x)), // ≈ tanh
  /** Per-sample coefficient of a one-pole filter: by time constant (s) or by corner (Hz). */
  hold = (s: number) => Math.exp(-1 / (s * sampleRate)),
  pole = (hz: number) => 1 - Math.exp((-TAU * Math.min(hz, sampleRate * 0.45)) / sampleRate),
  ms = (t: number) => Math.max(1, Math.min(PIPE - 1, Math.round((t * sampleRate) / 1000)));

/** Band-pass (state variable filter). */
class Band {
  lo = 0;
  bp = 0;
  f = 0;
  constructor(
    hz: number,
    public q: number
  ) {
    this.tune(hz);
  }
  tune(hz: number) {
    this.f = 2 * Math.sin((Math.PI * Math.min(hz, sampleRate / 7)) / sampleRate);
  }
  run(x: number) {
    this.lo += this.f * this.bp;
    this.bp += this.f * (x - this.lo - this.q * this.bp);
    return this.bp * this.q;
  }
}

class Engine extends AudioWorkletProcessor {
  static parameterDescriptors = [
    ['rpm', 0],
    ['throttle', 0],
    ['brake', 0],
    ['gear', 1],
    ['limiter', 0],
    ['damage', 0],
    ['on', 1],
    ['angle', 2.36],
    ['side', 1],
    ['distance', 8],
    ['inside', 0]
  ].map(([name, defaultValue]) => ({name, defaultValue, automationRate: 'k-rate'}));

  o: Options;
  alive = true;
  rnd: number;
  // crank
  phase = 0;
  next = 0;
  rpm = -1;
  rpm1 = 0;
  load = 0;
  gear = 1;
  running = true;
  crank = 0; // s left of starter motor
  flare = 0; // revs above idle just after it catches
  hunt = 0;
  speed = 0;
  // where the listener is, twice smoothed: ahead, to the right, metres, in the car
  ear = [0, 0, 0, 0];
  ear1 = [0, 0, 0, 0];
  /** Levels of the parts: exhaust low and high, intake low and high, block, gearbox, turbo. */
  lev = new Float64Array(7);
  aim = new Float64Array(7);
  heard = false;
  low = 0;
  inlow = 0;
  clunk = 0;
  zip = 0;
  engage = 0;
  grip = 1; // of the teeth: little while the torque is cut
  mgu = 0;
  mesh = new Float64Array(4); // turns: bevel, gears, final drive, and the shafts
  bang = 0; // firings left with the fuel of the cut
  cut = 0; // s without spark (upshift, limiter)
  gate = 0; // s until the limiter changes its mind
  firing = true;
  skip = false; // the pit limiter is on
  blip = 0;
  // cylinders: firing point in the cycle, pipe, level, delay of its runner (samples)
  cyl: {at: number; bank: number; amp: number; late: number}[];
  // banks
  ring = [new Float32Array(RING), new Float32Array(RING)];
  w = 0;
  atk = [0, 0];
  dec = [0, 0];
  prim = [new Float32Array(PIPE), new Float32Array(PIPE)];
  tail = [new Float32Array(PIPE), new Float32Array(PIPE)];
  l1 = [0, 0];
  l2 = [0, 0];
  pop = 0; // noise of an explosion in the exhaust
  // after the pipes
  h1 = 0;
  h2 = 0;
  dc = 0;
  b1 = 0;
  b2 = 0;
  boost = 0;
  sigh = 0; // pressure let out when lifting
  flut = 0;
  in1: Band;
  in2: Band;
  air: Band;
  rattle = new Band(2700, 0.25);
  ph = new Float64Array(5);
  knock: Band;
  ping: Band;
  casing: Band;
  clank = new Band(2300, 0.06);

  constructor({processorOptions: o}: {processorOptions: Options}) {
    super();
    this.o = o;
    this.rnd = o.seed | 0;
    let s = 1234567 + Math.round(o.limit * o.pipe[0]); // the same for all cars of a model
    const r = () => (s = Math.imul(s, 1664525) + 1013904223) / 2 ** 31;
    r();
    this.cyl = o.fire.map(([deg, bank], i) => ({
      at: deg / 720,
      bank,
      amp: o.runners?.[i][0] ?? 1 + o.uneven * r(),
      late: o.runners ? ms(o.runners[i][1]) : ms(0.35) * (1 + r()) * o.uneven * 4
    }));
    this.in1 = new Band(o.intake[1], 0.35);
    this.in2 = new Band(o.intake[2], 0.3);
    this.air = new Band(3000, 0.7);
    this.knock = new Band(o.block[1], 0.22);
    this.ping = new Band(o.block[2], 0.3);
    this.casing = new Band(o.box.ring, 0.08);
    this.phase = Math.abs(this.white());
    this.next = this.cyl.findIndex(c => c.at > this.phase);
    if (this.next < 0) this.next = 0;
    this.port.onmessage = () => (this.alive = false);
  }

  white() {
    this.rnd = (Math.imul(this.rnd, 1664525) + 1013904223) | 0;
    return this.rnd / 2 ** 31;
  }

  /** A cylinder opens its exhaust valve `ago` samples ago. */
  fire(c: Engine['cyl'][number], ago: number, damage: number) {
    const {o, load} = this,
      rev = Math.min(1, this.rpm / o.limit),
      sick = damage > 0.05 && Math.abs(this.white()) < (c === this.cyl[2] ? 0.4 + damage : damage * 0.22);
    // uneven at idle and with a closed throttle; steady when it pulls
    let a = c.amp * (1 + (this.white() + this.white()) * (o.rough + 0.16 * (1 - load) * (1 - rev * 0.5)));
    a *= (0.3 + 0.7 * load) * (0.45 + 0.55 * rev) * (1 + Math.max(0, 1.2 - (0.6 * this.rpm) / o.idle));
    if (this.skip && Math.abs(this.white()) < 0.3) a *= 0.45;
    if (!this.firing || this.crank > 0 || sick) {
      a *= 0.12; // only air
      if (Math.abs(this.white()) < o.crackle * 0.12 && !this.crank) a = 0.9; // the fuel burns in the pipe
    } else if (load < 0.12 && rev > 0.42) {
      a *= 0.55 + Math.abs(this.white());
      if (Math.abs(this.white()) < o.crackle * 0.1) a = 0.5 + 0.9 * Math.abs(this.white());
      if (a > 0.6) this.pop = a * 0.8;
    }
    if (this.bang > 0 && this.firing) {
      this.bang--;
      a *= 1.7;
      this.pop = 0.5 * o.crackle;
    }
    const at = c.late * (1 + 0.1 * this.white()) + 1 - ago,
      i = at | 0,
      f = at - i,
      b = this.ring[c.bank];
    b[(this.w + i) & (RING - 1)] += a * (1 - f);
    b[(this.w + i + 1) & (RING - 1)] += a * f;
  }

  /** Once a block: where the revs, the load and the turbo go. Returns the revs at its end. */
  control(p: Params, dt: number) {
    const {o} = this,
      on = p.on[0] > 0.5,
      limiter = p.limiter[0] > 0.5,
      gear = Math.max(1, Math.round(p.gear[0]));
    if (this.rpm < 0) {
      this.rpm = this.rpm1 = on ? Math.max(o.idle, p.rpm[0]) : 0; // first block: no start-up
      this.running = on;
      this.gear = gear;
      this.speed = (this.rpm / o.limit) * o.gears[Math.min(gear, o.gears.length) - 1];
    }
    if (on && !this.running) this.crank = 0.7 + 0.2 * Math.abs(this.white());
    this.running = on;
    if (gear !== this.gear) {
      if (gear > this.gear) this.cut = o.shift;
      else this.blip = 0.13;
      this.clunk = 0.4; // the dogs let go
      this.zip = 1;
      this.engage = o.shift;
    }
    if (this.engage > 0 && (this.engage -= dt) <= 0) this.clunk = 1; // and bite
    this.zip *= Math.exp(-dt / 0.03);
    this.gear = gear;
    this.hunt += (this.white() - this.hunt) * 0.01;
    let want = Math.max(o.idle * (1 + 0.12 * this.hunt), p.rpm[0]),
      tau = 0.022,
      thr = p.throttle[0];
    if (!on) ((want = 0), (tau = 0.28), (thr = 0));
    else if (this.crank > 0) {
      ((this.crank -= dt), (want = 260), (tau = 0.05), (thr = 0));
      if (this.crank <= 0) ((this.crank = 0), (this.flare = 1));
    } else if (this.flare > 0.01) {
      this.flare *= Math.exp(-dt / 0.35);
      ((want += o.idle * 0.9 * this.flare), (tau = 0.07), (thr = Math.max(thr, 0.5 * this.flare)));
    }
    const k = 1 - Math.exp(-dt / tau);
    this.rpm1 += (want - this.rpm1) * k; // two poles: no steps from the frames of the game
    const rpm = this.rpm + (this.rpm1 - this.rpm) * k;
    this.speed +=
      ((want / o.limit) * o.gears[Math.min(gear, o.gears.length) - 1] - this.speed) * (1 - Math.exp(-dt / 0.06));
    if (this.blip > 0) ((this.blip -= dt), (thr = Math.max(thr, 0.65)));
    // the one of the pits skips a cylinder here and there (fire()); the one of the revs cuts the spark in bursts
    const top = this.gear >= o.gears.length ? (o.top ?? o.limit) : o.limit;
    this.skip = limiter;
    if (limiter) ((this.firing = true), (this.gate = 0), (thr = Math.max(thr, 0.4)));
    else if (rpm > top * 1.004 && thr > 0.5) {
      if ((this.gate -= dt) <= 0) {
        this.firing = !this.firing;
        this.gate = (this.firing ? 0.026 : 0.016) * (1 + 0.3 * this.white());
      }
      thr = Math.max(thr, 0.55);
    } else ((this.firing = true), (this.gate = 0));
    if (this.cut > 0) {
      this.cut -= dt;
      this.firing = false;
      if (this.cut <= 0) this.bang = 3;
    }
    this.load += (thr - this.load) * (1 - Math.exp(-dt / (thr > this.load ? 0.03 : 0.022)));
    if (o.turbo) {
      const b = this.load * Math.min(1, (rpm / o.limit) * 1.5);
      if (this.boost > 0.45 && thr < 0.2 && this.sigh < 0.05) this.sigh = this.boost;
      this.boost += (b - this.boost) * (1 - Math.exp(-dt / (b > this.boost ? 0.3 : 0.22)));
      this.sigh *= Math.exp(-dt / 0.13);
      this.air.tune(this.sigh > 0.05 ? 1500 + 1800 * this.sigh : 2500 + 2500 * this.boost);
    }
    return rpm;
  }

  /** Where each part is heard from. All levels are 1 for a camera 8 m away on the side of the exhaust. */
  listen(p: Params, dt: number) {
    const {place, box, mute} = this.o,
      {ear, ear1, aim, lev} = this,
      a = p.angle[0],
      now = [
        Math.cos(a),
        Math.sin(a) * (p.side[0] < 0 ? -1 : 1),
        Math.max(0.5, p.distance[0]),
        Math.min(1, Math.max(0, p.inside[0]))
      ],
      k = this.heard ? 1 - Math.exp(-dt / 0.014) : 1;
    for (let i = 0; i < 4; i++) ear[i] += ((ear1[i] += (now[i] - ear1[i]) * k) - ear[i]) * k;
    const [x, y, d, inside] = ear,
      /** 0–1: from the far side of a part to straight in front of it. */
      face = (deg: number, side = Math.abs(y)) =>
        0.5 + 0.5 * (x * Math.cos((deg * Math.PI) / 180) + side * Math.sin((deg * Math.PI) / 180)),
      far = (m: number) => (1 + 8 / m) / (1 + d / m), // over the 1/r of all: soon lost among the rest
      out = place.exhaust === 'rear' ? face(180) : face(100, place.exhaust === 'right' ? y : undefined),
      ref = place.exhaust === 'rear' ? 0.854 : 1,
      deep = (f: number) => 0.35 + 0.65 * f,
      sharp = (f: number) => 0.1 + 0.9 * f * f,
      front = face(place.intake[0]),
      suck = 1 + (place.intake[1] - 1) * front ** 3;
    aim[0] = mix(deep(out) / deep(ref), 0.5, inside);
    aim[1] = mix(sharp(out) / sharp(ref), 0.16, inside);
    // straight ahead the intake carries as far as the exhaust does behind
    aim[2] = mix(suck, place.intake[2], inside) * far(60 + 400 * front ** 6);
    aim[3] = mix(suck, place.intake[2] * 0.8, inside) * far(35 + 200 * front ** 6);
    aim[4] = mix(0.08 + 0.92 * face(place.engine) ** 6, 0.8, inside) * far(14);
    aim[5] = mix(0.016 * (0.5 + 0.5 * face(place.box) ** 2) * far(14), 0.1 * place.cabin, inside) * box.level;
    aim[6] = mix(0.4 + 1.3 * front, 1.6, inside) * far(18);
    if (mute.length) {
      if (mute.includes('exhaust')) aim[0] = aim[1] = 0;
      if (mute.includes('intake')) aim[2] = aim[3] = 0;
      if (mute.includes('block')) aim[4] = 0;
      if (mute.includes('gearbox')) aim[5] = 0;
      if (mute.includes('turbo')) aim[6] = 0;
    }
    if (!this.heard) lev.set(aim);
    this.heard = true;
  }

  process(_: unknown, [[out]]: Float32Array[][], p: Params) {
    if (!this.alive || !out) return this.alive;
    const n = out.length,
      {o, ring, atk, dec, prim, tail, l1, l2, cyl, ph} = this,
      dt = n / sampleRate,
      from = Math.max(0, this.rpm),
      to = this.control(p, dt),
      old = this.rpm < 0 ? to : from,
      damage = p.damage[0],
      load = this.load;
    this.rpm = to;
    this.listen(p, dt);
    if (to < 20 && !this.running) return true; // out of the box silent
    const rev = Math.min(1.05, to / o.limit),
      alive = Math.min(1, to / (o.idle * 0.6)),
      ka = hold(o.pulse[0] / 1000),
      kd = hold(o.pulse[1] / 1000),
      norm = 14 / o.pulse[1] / (1 / (1 - kd) - 1 / (1 - ka)),
      d1 = [ms(o.pipe[0]), ms(o.pipe[0] * 1.07)],
      d2 = [ms(o.pipe[1]), ms(o.pipe[1] * 1.045)],
      late = ms(o.side[1]),
      lp1 = pole(5200),
      lp2 = pole(2600),
      hp = pole(o.hp),
      hp2 = pole(35),
      still = pole(5),
      top = pole(9000),
      open = pole(o.bright * (0.25 + 0.75 * load) * (0.45 + 0.55 * rev)), // the wave steepens with load
      cross = pole(700),
      drive = o.drive * (0.7 + 0.6 * load),
      exhaust = 1 / drive,
      suck = o.intake[0] * (0.05 + 0.95 * load) * o.gain,
      rasp = o.rasp * (0.5 + 0.5 * load),
      speed = this.speed,
      moving = Math.min(1, speed / 12),
      {lev, aim, mesh} = this,
      {box} = o,
      step = aim.map((v, i) => (v - lev[i]) / n),
      // the teeth: by the revs up to the pair of gears in use, by the road speed after it
      pair = box.pair[Math.min(this.gear, box.pair.length) - 1],
      m0 = ((to / 60) * box.bevel) / sampleRate,
      m1 = ((to / 60) * pair) / sampleRate,
      m2 = (speed * box.final) / sampleRate,
      m3 = m2 / 16,
      // they sing with the torque either way, and hardly less without it: heard when the engine goes quiet
      pull = 0.6 + 0.55 * Math.abs(load * 1.1 - 0.16) + 0.25 * p.brake[0],
      grip = this.engage > 0 ? 0.25 : 1,
      w0 = 0.25 * pull * rev,
      w1 = 0.75 * pull * (0.35 + 0.65 * rev) * moving,
      w2 = pull * (0.3 + 0.7 * Math.min(1, speed / 60)) * moving,
      loose = (1 - Math.min(1, Math.abs(load - 0.12) * 4)) * 0.5 + 0.1, // backlash
      // the electric motor is geared to the clutch: about 20,000 rpm at the limit
      m4 = (rev * 4000) / sampleRate,
      g2 = o.hybrid * 0.02 * (0.2 * load + p.brake[0]) * rev,
      f3 = ((3200 + 6200 * this.boost) * TAU) / sampleRate,
      g3 = o.turbo * 0.012 * this.boost * this.boost,
      hiss = o.turbo * (0.03 * this.boost * load + 0.3 * this.sigh),
      turn = TAU / sampleRate,
      clack = (0.012 + 0.05 * damage) * (0.3 + rev),
      bang = o.block[0] * o.gain * (0.3 + 0.7 * load) * (0.3 + 0.7 * rev),
      start = this.crank > 0 ? 0.022 : 0;
    for (let i = 0; i < n; i++) {
      this.phase += (old + ((to - old) * (i + 1)) / n) / 120 / sampleRate;
      for (;;) {
        const c = cyl[this.next];
        if (this.phase < c.at) break;
        this.fire(c, Math.min(1, ((this.phase - c.at) * 120 * sampleRate) / Math.max(60, to)), damage);
        if (++this.next === cyl.length) ((this.next = 0), (this.phase -= 1));
      }
      const w = this.w,
        r = w & (RING - 1),
        z = this.white(),
        z2 = this.white();
      let sum = 0,
        flow = 0,
        hits = 0;
      this.pop *= 0.9955;
      for (let b = 0; b < 2; b++) {
        const x = ring[b][r];
        ring[b][r] = 0;
        hits += x;
        atk[b] = atk[b] * ka + x;
        dec[b] = dec[b] * kd + x;
        const q = (dec[b] - atk[b]) * norm;
        flow += q;
        // the gas is turbulent while it flows; its wave comes back upside down from each open end
        l1[b] += lp1 * (prim[b][(w - d1[b]) & (PIPE - 1)] - l1[b]);
        const y = q + (b ? z2 : z) * (rasp * q + 0.25 * this.pop) - o.ring[0] * l1[b] + 1e-18;
        prim[b][w] = y;
        l2[b] += lp2 * (tail[b][(w - d2[b]) & (PIPE - 1)] - l2[b]);
        tail[b][w] = y - o.ring[1] * l2[b];
        sum += b ? o.side[0] * tail[1][(w - late) & (PIPE - 1)] : tail[0][w];
      }
      this.w = (w + 1) & (PIPE - 1);
      // what leaves the pipe is the change of the flow
      this.h1 += hp * (sum - this.h1);
      let y = sum - this.h1;
      y = soft(y * drive) * exhaust;
      this.h2 += hp2 * (y - this.h2); // (the distortion is lopsided)
      this.b1 += open * (y - this.h2 - this.b1);
      this.b2 += top * (this.b1 - this.b2);
      for (let k = 0; k < 7; k++) lev[k] += step[k];
      y = this.b2 * o.gain;
      this.low += cross * (y - this.low);
      y = this.low * lev[0] + (y - this.low) * lev[1];
      const air = suck * (this.in1.run(flow * (1 + 0.5 * z)) + 0.8 * this.in2.run(flow * (1 + 0.8 * z2)));
      this.inlow += cross * (air - this.inlow);
      y += this.inlow * lev[2] + (air - this.inlow) * lev[3];
      // the block rings at each explosion
      let e =
        bang * (this.knock.run(hits) + 0.35 * this.ping.run(hits + 0.02 * z * flow)) +
        this.rattle.run(z * (0.3 + flow)) * clack;
      if (start) {
        // the starter motor labours at each compression
        const work = Math.sin(this.phase * cyl.length * TAU);
        ph[4] += 540 * turn * (1 - 0.09 * work);
        y +=
          start *
          (Math.sin(ph[4]) + 0.5 * Math.sin(2 * ph[4]) + 0.35 * Math.sin(5 * ph[4]) + 0.5 * z) *
          (0.6 + 0.4 * work);
      }
      y += e * lev[4];
      if (lev[5] > 1e-5) {
        if ((mesh[0] += m0) >= 1) mesh[0] -= 1;
        if ((mesh[1] += m1) >= 1) mesh[1] -= 1;
        if ((mesh[2] += m2) >= 1) mesh[2] -= 1;
        if ((mesh[3] += m3) >= 1) mesh[3] -= 1;
        // no shaft runs quite true, and the pulses of the engine shake the teeth: sidebands
        const swing = wave(mesh[3]),
          shake = 0.05 * flow,
          t1 = mesh[1] + shake + 0.03 * swing + 1,
          t2 = mesh[2] + 0.5 * shake + 0.04 * swing + 1,
          a1 = t1 - (t1 | 0),
          a2 = t2 - (t2 | 0),
          b1 = 2 * a1 - ((2 * a1) | 0),
          b2 = 2 * a2 - ((2 * a2) | 0);
        this.grip += 0.008 * (grip - this.grip);
        e =
          this.grip *
          (w0 * wave(mesh[0]) +
            (w1 * (wave(a1) + 0.4 * wave(b1)) + w2 * (wave(a2) + 0.45 * wave(b2))) * (1 + 0.2 * swing));
        // the dogs: a knock on the casing; loose teeth rattle on it with each explosion
        const blow = this.clunk * 36 * (1 + z) + loose * hits * 1.2;
        this.clunk *= 0.985;
        e += box.clunk * (this.casing.run(blow) + 0.5 * this.clank.run(blow));
        if (this.zip > 0.01) {
          if (box.shift === 'air') e += this.zip * 1.2 * z2;
          else e += this.zip * 0.8 * Math.sin((ph[2] += (900 + 900 * this.zip) * turn));
        }
        y += e * lev[5];
      }
      if (g2 > 1e-5) {
        if ((this.mgu += m4) >= 1) this.mgu -= 1;
        y += g2 * wave(this.mgu) * Math.min(1, lev[4]);
      }
      if (o.turbo) {
        ph[3] += f3 * (1 + 0.02 * z);
        this.flut += 27 * turn;
        y +=
          (g3 * Math.sin(ph[3]) +
            this.air.run(z2) * hiss * (this.sigh > 0.05 ? 0.55 + 0.45 * Math.sin(this.flut) : 1)) *
          lev[6];
      }
      y = soft(y * alive);
      this.dc += still * (y - this.dc); // a lopsided wave pushes the speaker to one side
      out[i] = y - this.dc;
    }
    for (let i = 0; i < ph.length; i++) if (ph[i] > 1e4) ph[i] %= TAU * 16;
    return true;
  }
}
registerProcessor('engine', Engine);
