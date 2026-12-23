/* The race itself: one engine for the game (sim.ts) and the balance simulator (scripts/sim.ts).
   No DOM and no imports but the rules: Node runs this file as is. Everything random comes from `rnd(R)`, whose state is
   saved with the race, so the same seed, steps and answers always give the same race. */
import {
  CAUTION_PACE,
  CHASSIS,
  CLASSES,
  FAIL_PER_LAP,
  LAST,
  PRESETS,
  RACE,
  RAT,
  TYRE_DEG,
  TYRE_LIFE,
  chassisOf,
  pitTime
} from './rules.ts';

export type Driver = {n: string; r: string};
/** The player's entry: class, chassis index, team name, drivers and setup. */
export type Entry = {cls: string; car: number; name: string; lineup: Driver[]; preset: string};
type Rnd = () => number;

/** A radio alert: option a = risky, b = safe (the default when time runs out). */
export type Opt = {t: string; d: string};
export type Ask = {title: string; text: string; a: Opt; b?: Opt | null};
export type AskId = 'tired' | 'fuel' | 'tyres' | 'traffic' | 'damage' | 'rain' | 'yellow' | 'lasthour';
/** What the race needs from whoever runs it: the answers, the radio log and the sky (is it dark at race time t). */
export type Host = {
  ask: (id: AskId, q: Ask, cb: (ch: 'a' | 'b') => void) => void;
  log: (s: string) => void;
  night: (t: number) => boolean;
};

/** Next random number of the race, 0-1 (mulberry32). Races saved before the seed existed get one on the way. */
function rnd(R: Race) {
  const a = (R.seed = ((R.seed ?? Math.random() * 4294967296) + 0x6d2b79f5) >>> 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const gauss = (r: Rnd) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

function aiLineup(cls: string, r: Rnd) {
  const pick = (a: string[]) => a[Math.floor(r() * a.length)];
  if (cls === 'GTP') return [0, 0, 0].map(() => pick(['Platinum', 'Platinum', 'Gold']));
  if (cls === 'GTD PRO') return [0, 0, 0].map(() => pick(['Platinum', 'Gold']));
  if (cls === 'LMP2') return ['Bronze', pick(['Platinum', 'Gold', 'Silver']), pick(['Platinum', 'Gold', 'Silver'])];
  return ['Bronze', pick(['Platinum', 'Gold', 'Silver']), pick(['Gold', 'Silver'])];
}
/** The 55 cars on the grid, the player's first in its class; `teams` names the others in turn. */
export function makeCars(entry: Entry, teams: string[], r: Rnd = Math.random) {
  const cars = [];
  let num = 1,
    team = 0,
    slot = 0;
  for (const [cls, c] of Object.entries(CLASSES))
    for (let i = 0; i < c.cars; i++) {
      const me = cls === entry.cls && i === 0;
      cars.push({
        num: num++,
        cls,
        car: me ? entry.car : i % CHASSIS[cls].length, // chassis: AI cars get them in turn
        me,
        name: me ? entry.name : teams[team++ % teams.length] + ' Racing',
        lineup: me ? entry.lineup : aiLineup(cls, r).map((x): Driver => ({n: '', r: x})),
        preset: me ? entry.preset : Object.keys(PRESETS)[Math.floor(r() * 3)],
        q: me ? 0 : gauss(r) * 0.004,
        laps: 0,
        dist: -slot++ * 0.0045 - 0.002,
        fuel: 0,
        tyre: 0,
        wets: false,
        holdWets: -1,
        damage: false,
        dnf: false,
        stint: 0,
        pit: 0,
        hold: 0,
        noise: 1,
        limit: 0,
        forceStop: false,
        skipChange: false,
        tired: 1,
        attack: false,
        driveT: [0, 0, 0],
        cont: 0,
        driver: 0
      });
    }
  return cars;
}
export type Car = ReturnType<typeof makeCars>[number];
/** A race in progress. Plain data (it is saved as JSON; `me` is found again on load). */
export type Race = {
  seed?: number; // state of the random numbers
  t: number; // race seconds, negative on the grid and the formation lap
  cars: Car[];
  me: Car;
  rain: number[][]; // [from, to]
  warns: number[]; // rain alerts, false ones too
  caut: number[][]; // safety cars, [from, to]
  asked: {fuel?: boolean};
  kit: number; // repairs left
  done: boolean;
  penalty?: boolean; // the Bronze did not reach its 3 h
};
export const FORM = 240,
  GRID_WAIT = 30; // formation lap ≈ 4 min (≈ 90 km/h behind the safety car), after 30 s on the grid; then a rolling start

/** A new race on the grid: its cars, weather and safety cars. */
export function newRace(entry: Entry, teams: string[], kit: number, seed: number): Race {
  const R = {seed: seed >>> 0} as Race,
    r = () => rnd(R),
    rain: number[][] = [],
    warns: number[] = [],
    caut: number[][] = [];
  if (r() < 0.35) {
    const s = (4 + r() * 5) * 3600;
    rain.push([s, s + (30 + r() * 60) * 60]);
    warns.push(s - 240);
  }
  if (r() < 0.2) warns.push((3 + r() * 7) * 3600); // false alarm
  let t = (-Math.log(1 - r()) / 0.7) * 3600; // 0.7 safety cars per hour
  while (t < RACE) {
    const d = (8 + r() * 7) * 60;
    caut.push([t, t + d]);
    t += d - (Math.log(1 - r()) / 0.7) * 3600;
  }
  const cars = makeCars(entry, teams, r);
  return Object.assign(R, {
    t: -FORM - GRID_WAIT,
    cars,
    me: cars.find(c => c.me)!,
    rain,
    warns: warns.sort((a, b) => a - b),
    caut,
    asked: {},
    kit,
    done: false
  });
}

export const rainAt = (R: Race, t: number) => R.rain.some(([a, b]) => t >= a && t < b);
export const yellowAt = (R: Race, t: number) => R.caut.some(([a, b]) => t >= a && t < b);
export const tankOf = (c: Car) => Math.floor(CLASSES[c.cls].tank / PRESETS[c.preset].fuel / chassisOf(c).fuel);
export const lifeOf = (c: Car) => TYRE_LIFE / PRESETS[c.preset].tyre / chassisOf(c).tyre;
export const drv = (c: Car) => c.lineup[c.driver];
export const order = (R: Race, cls: string) =>
  R.cars.filter(c => c.cls === cls).sort((a, b) => +a.dnf - +b.dnf || b.laps + b.dist - (a.laps + a.dist));

function lapTime(R: Race, c: Car, H: Host) {
  const k = CLASSES[c.cls],
    p = PRESETS[c.preset],
    h = chassisOf(c),
    rain = rainAt(R, R.t);
  if (yellowAt(R, R.t)) return k.base * CAUTION_PACE;
  let l = k.base * RAT[drv(c).r].pace * p.pace * h.pace * (1 + c.q) * (1 + TYRE_DEG * c.tyre * p.tyre * h.tyre);
  if (c.tyre > lifeOf(c)) l *= 1.03;
  if (rain && !c.wets) l *= 1.25;
  if (c.wets && !rain) l *= 1.03;
  if (H.night(R.t)) l *= 1.005;
  if (c.damage) l *= 1.01;
  if (c.attack) l *= 0.997;
  return l * c.noise;
}
function doPit(R: Race, c: Car, H: Host, opts: {tyres?: boolean; change?: boolean; wets?: boolean} = {}) {
  const rain = rainAt(R, R.t),
    tyres = opts.tyres || (c.wets !== rain && R.t > c.holdWets) || c.tyre + tankOf(c) > lifeOf(c) || c.forceStop,
    repair = c.damage && (!c.me || R.kit > 0),
    change = opts.change !== undefined ? opts.change : c.stint % 2 === 1;
  c.pit = pitTime(yellowAt(R, R.t), tyres, change, repair);
  if (tyres) {
    c.tyre = 0;
    c.wets = opts.wets !== undefined ? opts.wets : rain;
  }
  if (repair) {
    c.damage = false;
    if (c.me) R.kit--;
  }
  if (change) {
    c.driver = (c.driver + 1) % 3;
    c.cont = 0;
    c.tired = 1;
  }
  c.fuel = 0;
  c.stint++;
  c.forceStop = false;
  c.limit = 0;
  if (c.me) {
    R.asked.fuel = false;
    H.log(
      `Pit stop${tyres ? ', ' + (c.wets ? 'wet tyres' : 'tyres') : ''}${change ? ', ' + drv(c).n + ' gets in' : ''}${repair ? ', repairs' : ''}.`
    );
  }
}
function onLap(R: Race, c: Car, H: Host) {
  const r = () => rnd(R);
  c.laps++;
  c.fuel++;
  c.tyre++;
  c.noise = 1 + gauss(r) * 0.003;
  const p = PRESETS[c.preset],
    y = yellowAt(R, R.t),
    rain = rainAt(R, R.t);
  const err = RAT[drv(c).r].err * (rain && !c.wets ? 4 : 1) * (H.night(R.t) ? 1.3 : 1) * c.tired * (c.attack ? 4 : 1);
  if (!y && r() < err) {
    c.hold += 8 + r() * 12;
    if (r() < 0.1) damageEvt(R, c, H, 'Driver error: hit a wall');
    else if (c.me) H.log('Spin: you lose a few seconds.');
  }
  if (c.preset === 'Speed' && r() < 0.0005) damageEvt(R, c, H, 'The bumps damage the suspension');
  if (c.tyre > lifeOf(c) && r() < 0.01) {
    c.hold += 90;
    c.tyre = 0;
    if (c.me) H.log('Puncture: slow lap back to the pits.');
  }
  if (r() < FAIL_PER_LAP * p.fail * chassisOf(c).fail) {
    c.dnf = true;
    if (c.me) H.log('Major failure: retired.');
    else if (r() < 0.5) H.log(`#${c.num} (${c.cls}) retires.`);
    return;
  }
  const tank = tankOf(c),
    limit = c.limit || tank;
  if (c.me && c.limit && c.fuel === tank + 1 && r() < 0.05) {
    c.hold += 120;
    H.log('Out of fuel: crawling back to the pits.');
  }
  const mismatch = (rain && !c.wets) || (c.wets && !rain && R.t > c.holdWets);
  let stop = c.fuel >= limit || mismatch || c.forceStop;
  if (!c.me && y && c.fuel >= tank * 0.5) stop = true;
  if (!c.me) {
    if (stop) doPit(R, c, H);
    return;
  }
  const stint = c.stint;
  if (c.fuel === tank - 3 && c.stint % 2 === 1 && c.cont < 2.6 * 3600 && !stop) {
    H.ask(
      'tired',
      {
        title: 'Tired driver',
        text: `${drv(c).n} has been at the wheel for ${(c.cont / 3600).toFixed(1)} h. A driver change is due at the next stop.`,
        a: {t: 'One more stint', d: 'More errors from fatigue'},
        b: {t: 'Change driver', d: 'Normal rotation'}
      },
      ch => {
        if (ch === 'a' && c.stint === stint) c.skipChange = true;
      }
    );
    return;
  }
  if (c.fuel === tank - 1 && !R.asked.fuel && !stop) {
    R.asked.fuel = true;
    H.ask(
      'fuel',
      {
        title: 'Fuel for 1 lap',
        text: 'The engineer asks whether to stretch the stint.',
        a: {t: 'Stay out one more lap', d: 'Gain time · 5% chance of running dry'},
        b: {t: 'Pit next lap', d: 'Normal stop'}
      },
      ch => {
        if (c.stint === stint) c.limit = ch === 'a' ? tank + 1 : tank;
      }
    );
    return;
  }
  if (c.tyre >= lifeOf(c) * 0.9 && c.tyre < lifeOf(c) * 0.9 + 1 && c.fuel < limit - 3) {
    H.ask(
      'tyres',
      {
        title: 'Tyres at the limit',
        text: 'The wear is already costing pace.',
        a: {t: 'Push to the stop', d: 'More pace · puncture risk'},
        b: {t: 'Pit this lap', d: 'Fresh tyres now'}
      },
      ch => {
        if (ch === 'b' && c.stint === stint) c.forceStop = true;
      }
    );
    return;
  }
  if (r() < 0.012 && !stop) {
    const gt = c.cls.startsWith('GTD');
    H.ask(
      'traffic',
      {
        title: gt ? 'Prototype behind' : 'GT ahead',
        text: gt
          ? 'A GTP is closing fast behind you into Turn 17.'
          : 'A GT is on the racing line before the Ullman Straight.',
        a: {t: gt ? 'Defend the line' : 'Force the pass', d: 'Gain time · contact risk'},
        b: {t: gt ? 'Let it through' : 'Wait for the straight', d: 'Lose half a second'}
      },
      ch => {
        if (ch === 'a') {
          c.dist += 0.6 / lapTime(R, c, H);
          if (r() < 0.015) damageEvt(R, c, H, 'Contact in traffic');
        } else c.dist -= 0.5 / lapTime(R, c, H);
      }
    );
    return;
  }
  if (stop) {
    if (c.skipChange) {
      c.skipChange = false;
      doPit(R, c, H, {change: false});
      c.tired = 1.5;
    } else doPit(R, c, H);
  }
}
function damageEvt(R: Race, c: Car, H: Host, why: string) {
  c.damage = true;
  if (!c.me) return;
  const can = R.kit > 0;
  H.ask(
    'damage',
    {
      title: 'Car damage',
      text: why + '. ' + (can ? `${R.kit} repairs left.` : 'No spares left.'),
      a: {t: 'Carry on to the stop', d: 'Lose pace until repaired'},
      b: can ? {t: 'Repair now', d: 'Pit and lose a few minutes'} : null
    },
    ch => {
      if (ch === 'b' && can && c.damage && !c.pit && !c.dnf) doPit(R, c, H, {change: false});
    }
  );
}
function globalEvents(R: Race, prev: number, H: Host) {
  const c = R.me;
  for (const w of R.warns)
    if (w > prev && w <= R.t)
      H.ask(
        'rain',
        {
          title: 'Rain in 10 minutes',
          text: 'Radar shows a shower heading for Sebring. It may not arrive.',
          a: {t: 'Pit now for wets', d: 'Win if it rains, lose if not'},
          b: {t: 'Wait and see', d: 'Pit when it starts'}
        },
        ch => {
          if (ch === 'a' && !c.dnf) {
            doPit(R, c, H, {tyres: true, wets: true, change: false});
            c.holdWets = R.t + 900;
          }
        }
      );
  for (const [a] of R.rain) if (a > prev && a <= R.t) H.log('It starts to rain.');
  for (const [a] of R.caut)
    if (a > prev && a <= R.t) {
      H.log('Safety car on track.');
      if (!c.dnf && !c.pit && c.fuel >= tankOf(c) * 0.5)
        H.ask(
          'yellow',
          {
            title: 'Safety car',
            text: 'Pitting now costs much less. Staying out gains places at the restart.',
            a: {t: 'Stay out', d: '50% chance of gaining ~70 s'},
            b: {t: 'Pit now', d: 'Cheap stop'}
          },
          ch => {
            if (ch === 'a') {
              if (rnd(R) < 0.5) c.dist += 70 / CLASSES[c.cls].base;
            } else if (yellowAt(R, R.t) && !c.pit && !c.dnf) doPit(R, c, H);
            else H.log('The yellow is over: you stay out.');
          }
        );
    }
  if (prev < LAST && R.t >= LAST && !c.dnf)
    H.ask(
      'lasthour',
      {
        title: 'Final hour',
        text: 'One hour to go. Attack or secure the position?',
        a: {t: 'Attack', d: 'More pace, more risk of errors'},
        b: {t: 'Secure', d: 'Normal pace'}
      },
      ch => {
        c.attack = ch === 'a';
      }
    );
}
/** Moves the race on by dt seconds (at most ~10); at 12 h it sets `done`, with the Bronze penalty applied. */
export function stepRace(R: Race, dt: number, H: Host) {
  if (R.t < 0) {
    // grid and formation lap: no racing or events, but the formation lap burns fuel and tyres
    if (R.t < -FORM && R.t + dt >= -FORM) H.log('Formation lap behind the safety car.');
    const k = Math.max(0, Math.min(0, R.t + dt) - Math.max(-FORM, R.t)) / FORM; // share of the formation lap in this step
    for (const c of R.cars) c.tyre += k * 0.5; // slow lap: half a racing lap of tyre wear
    R.t = Math.min(0, R.t + dt);
    if (R.t === 0) for (const c of R.cars) c.fuel++; // and one lap of fuel (whole laps: the fuel prompts compare exact lap counts)
    if (R.t === 0) H.log('Rolling start: green flag, the 12 Hours of Sebring are underway!');
    return;
  }
  const prev = R.t;
  R.t = Math.min(RACE, R.t + dt);
  for (const c of R.cars) {
    if (c.dnf) continue;
    // standing still first (pits, then a spin); what is left of the step is driven, so long steps cost no extra time
    let d = R.t - prev;
    for (const k of ['pit', 'hold'] as const) {
      const used = Math.min(d, Math.max(0, c[k]));
      c[k] = Math.max(0, c[k] - used);
      d -= used;
    }
    if (d <= 0) continue;
    c.dist += d / lapTime(R, c, H);
    c.cont += d;
    c.driveT[c.driver] += d;
    while (c.dist >= 1 && !c.dnf) {
      c.dist -= 1;
      onLap(R, c, H);
    }
  }
  globalEvents(R, prev, H);
  if (R.t >= RACE) finish(R);
}
function finish(R: Race) {
  R.done = true;
  const c = R.me,
    bronze = c.lineup.map((d, i) => (d.r === 'Bronze' ? i : -1)).filter(i => i >= 0);
  R.penalty =
    bronze.length > 0 &&
    bronze.reduce((s, i) => s + c.driveT[i], 0) < 3 * 3600 &&
    ['GTD', 'LMP2'].includes(c.cls) &&
    !c.dnf;
  if (R.penalty) c.laps = Math.max(0, c.laps - 2);
}
