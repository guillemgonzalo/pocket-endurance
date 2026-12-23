/* The race itself: one engine for the game (sim.ts) and the balance simulator (scripts/sim.ts).
   No DOM and no imports but the rules: Node runs this file as is. Everything random comes from `rnd(R)`, whose state is
   saved with the race, so the same seed, steps and answers always give the same race. */
import {
  CAUTION_PACE,
  CHASSIS,
  CLASSES,
  FAIL_PER_LAP,
  LAST,
  MAX_DRIVE,
  PACES,
  PRESETS,
  RACE,
  RAT,
  TYRE_DEG,
  TYRE_LIFE,
  TYRES,
  chassisOf,
  pitTime,
  tyresOf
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
        comp: me ? tyresOf(cls)[tyresOf(cls).length >> 1] : tyresOf(cls)[Math.floor(r() * tyresOf(cls).length)], // slicks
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
        tired: 1,
        pace: 'normal',
        out: 0, // laps done when it last left the pits
        run: 0, // stints in a row of the driver before this one
        driveT: [0, 0, 0],
        cont: 0,
        driver: 0
      });
    }
  return cars;
}
export type Car = ReturnType<typeof makeCars>[number];
/** What the pit wall orders for one stop; whatever is missing is up to the team (autoStop). */
export type Order = {
  lap?: number; // laps into the stint
  tyres?: string; // a slick of the class, 'wet' or 'keep'
  fuel?: number; // laps of fuel on board when it leaves
  driver?: number;
};
/** A race in progress. Plain data (it is saved as JSON; `me` is found again on load). */
export type Race = {
  seed?: number; // state of the random numbers
  t: number; // race seconds, negative on the grid and the formation lap
  cars: Car[];
  me: Car;
  rain: number[][]; // [from, to]
  warns: number[]; // rain alerts, false ones too
  caut: number[][]; // safety cars, [from, to]
  asked: {fuel?: boolean; tired?: boolean; tyres?: boolean}; // alerts already given this stint
  kit: number; // repairs left
  plan?: Record<number, Order>; // the player's orders by stop number (0 = the first)
  box?: Order; // pit at the end of this lap, with these orders over the plan's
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
const paceOf = (c: Car) => PACES[c.pace];
/** Fills in what a race saved by an older version of the game lacks. */
export function revive(R: Race) {
  for (const c of R.cars) {
    c.comp ??= tyresOf(c.cls)[tyresOf(c.cls).length >> 1];
    c.pace ??= 'normal';
    c.out ??= c.laps - c.fuel;
    c.run ??= c.stint % 2;
  }
}
/** Hours the class rules ask of the Bronze drivers, and how long they have driven (null: no such rule here). */
export const BRONZE_MIN = 3 * 3600;
export const bronzeTime = (c: Car) =>
  ['GTD', 'LMP2'].includes(c.cls) && c.lineup.some(d => d.r === 'Bronze')
    ? c.lineup.reduce((t, d, i) => t + (d.r === 'Bronze' ? c.driveT[i] : 0), 0)
    : null;
/** Laps a set lasts at normal pace (c.tyre counts laps at that pace). */
export const lifeOf = (c: Car, tyres = c.wets ? 'medium' : c.comp) =>
  TYRE_LIFE / PRESETS[c.preset].tyre / chassisOf(c).tyre / TYRES[tyres].wear;
/** Laps left in the tank at the current pace, and laps done since the last stop. */
export const fuelLaps = (c: Car, limit = tankOf(c)) =>
  Math.max(0, Math.floor((limit - c.fuel) / paceOf(c).fuel + 1e-6));
export const stintLaps = (c: Car) => c.laps - c.out;
export const drv = (c: Car) => c.lineup[c.driver];
export const order = (R: Race, cls: string) =>
  R.cars.filter(c => c.cls === cls).sort((a, b) => +a.dnf - +b.dnf || b.laps + b.dist - (a.laps + a.dist));

function lapTime(R: Race, c: Car, H: Host) {
  const k = CLASSES[c.cls],
    p = PRESETS[c.preset],
    h = chassisOf(c),
    rain = rainAt(R, R.t);
  if (yellowAt(R, R.t)) return k.base * CAUTION_PACE;
  let l =
    k.base *
    RAT[drv(c).r].pace *
    p.pace *
    h.pace *
    (1 + c.q) *
    (1 + TYRE_DEG * c.tyre * p.tyre * h.tyre * (c.wets ? 1 : TYRES[c.comp].wear));
  l *= paceOf(c).pace * (c.wets ? 1 : TYRES[c.comp].pace) * (1 + 0.003 * Math.max(0, c.run - 1)); // tired from the third stint
  if (c.tyre > lifeOf(c)) l *= 1.03;
  if (rain && !c.wets) l *= 1.25;
  if (c.wets && !rain) l *= 1.03;
  if (H.night(R.t)) l *= 1.005;
  if (c.damage) l *= 1.01;
  return l * c.noise;
}
/** Adds to the player's orders for stop n; an undefined field goes back to the team's choice. */
export function setOrder(R: Race, n: number, o: Order) {
  R.plan ||= {};
  R.plan[n] = JSON.parse(JSON.stringify({...R.plan[n], ...o}));
}
/** After `sec` more without them, the Bronze would run out of time for their hours (half an hour kept for safety cars). */
const bronzeDue = (s: Car & {t: number}, sec: number) => {
  const done = bronzeTime(s);
  return done !== null && done < BRONZE_MIN && RACE - s.t - sec < BRONZE_MIN - done + 1800;
};
/** What is done at a stop: the orders, and the team's choice for the rest. s = the car as it comes in at race time t. */
function autoStop(s: Car & {t: number}, o: Order) {
  const tank = tankOf(s),
    base = CLASSES[s.cls].base,
    toGo = Math.ceil(((RACE - s.t) / base) * paceOf(s).fuel) + 2, // laps of fuel to the flag, with a little to spare
    want = Math.max(1, Math.min(tank, o.fuel ?? toGo)),
    fuel = Math.min(s.fuel, tank - want), // fuel used so far: nothing is taken out of the tank
    stint = Math.min(tank - fuel, toGo),
    worn = s.tyre + stint > lifeOf(s),
    tyres = o.tyres === 'keep' ? '' : o.tyres || (worn ? s.comp : ''); // '' = same set
  let driver = o.driver ?? (s.run >= 1 ? (s.driver + 1) % 3 : s.driver);
  if (o.driver === undefined && bronzeDue(s, stint * base) && s.lineup[driver].r !== 'Bronze')
    driver = s.lineup.findIndex(d => d.r === 'Bronze');
  if (driver === s.driver && s.cont + stint * base > MAX_DRIVE) driver = (driver + 1) % 3; // the rules: a break is due
  return {fuel, tyres, driver};
}
/** A stop, always at the end of a lap (from onLap): in the middle of one the car would jump to the pits. */
function doPit(R: Race, c: Car, H: Host) {
  const rain = rainAt(R, R.t),
    o: Order = c.me ? {...R.plan?.[c.stint], ...R.box} : {},
    d = autoStop({...c, t: R.t}, o),
    wrong = c.wets !== rain && R.t > c.holdWets, // the weather decides over the plan
    wets = o.tyres === 'wet' || rain,
    tyres = !!d.tyres || wrong || c.forceStop,
    repair = c.damage && (!c.me || R.kit > 0),
    change = d.driver !== c.driver;
  c.pit = pitTime(yellowAt(R, R.t), Math.min(1, (c.fuel - d.fuel) / tankOf(c)), tyres, change, repair);
  if (tyres) {
    c.tyre = 0;
    if (wets && !rain) c.holdWets = R.t + 900; // on purpose before the rain: kept on for 15 min
    c.wets = wets;
    if (!wets && TYRES[d.tyres]) c.comp = d.tyres;
  }
  if (repair) {
    c.damage = false;
    if (c.me) R.kit--;
  }
  if (change) {
    c.driver = d.driver;
    c.cont = 0;
  }
  c.run = change ? 0 : c.run + 1;
  c.tired = 1 + 0.5 * Math.max(0, c.run - 1);
  c.fuel = d.fuel;
  c.out = c.laps;
  c.stint++;
  c.forceStop = false;
  c.limit = 0;
  if (c.me) {
    R.asked = {};
    delete R.box;
    H.log(
      `Pit stop${tyres ? ', ' + (c.wets ? 'wet' : TYRES[c.comp].n.toLowerCase()) + ' tyres' : ''}${change ? ', ' + drv(c).n + ' gets in' : ''}${repair ? ', repairs' : ''}.`
    );
  }
}
/** The player's stops from now to the flag, as the orders and the team's choices stand (dry and green all the way). */
export function forecast(R: Race) {
  const c = R.me,
    p = paceOf(c),
    k = CLASSES[c.cls],
    tank = tankOf(c),
    s = {...c, driveT: [...c.driveT], t: Math.max(0, R.t)},
    stops: {
      n: number;
      lap: number;
      max: number;
      t: number;
      fuel: number;
      tyres: string;
      driver: number;
      order: Order;
    }[] = [];
  let done = stintLaps(c),
    lap = c.laps;
  for (let n = c.stint; n < c.stint + 60; n++) {
    const o = R.plan?.[n] || {},
      max = Math.max(1, Math.floor((tank - s.fuel) / p.fuel + 1e-6)), // laps the fuel allows from here
      go = n === c.stint && R.box ? 1 : Math.max(1, Math.min(max, o.lap ? o.lap - done : max)),
      sec =
        (go - (n === c.stint ? Math.max(0, c.dist) : 0)) * // the lap under way is partly done
        k.base *
        p.pace *
        RAT[c.lineup[s.driver].r].pace *
        PRESETS[c.preset].pace *
        chassisOf(c).pace;
    if (s.t + sec >= RACE) {
      s.driveT[s.driver] += RACE - s.t;
      break;
    }
    s.t += sec;
    s.cont += sec;
    s.driveT[s.driver] += sec;
    lap += go;
    s.fuel += go * p.fuel;
    s.tyre += go * p.tyre;
    const d = autoStop(s, n === c.stint ? {...o, ...R.box} : o);
    stops.push({n, lap, max: done + max, t: s.t, fuel: tank - d.fuel, tyres: d.tyres, driver: d.driver, order: o});
    s.t += pitTime(false, (s.fuel - d.fuel) / tank, !!d.tyres, d.driver !== s.driver, false);
    s.fuel = d.fuel;
    if (d.tyres) s.tyre = 0;
    if (d.tyres) s.wets = d.tyres === 'wet';
    if (TYRES[d.tyres]) s.comp = d.tyres;
    if (d.driver !== s.driver) s.cont = 0;
    s.run = d.driver !== s.driver ? 0 : s.run + 1;
    s.driver = d.driver;
    done = 0;
  }
  return {stops, bronze: bronzeTime(s)}; // and the Bronze time at the flag
}
function onLap(R: Race, c: Car, H: Host) {
  const r = () => rnd(R);
  c.laps++;
  c.fuel += paceOf(c).fuel;
  c.tyre += paceOf(c).tyre;
  c.noise = 1 + gauss(r) * 0.003;
  const p = PRESETS[c.preset],
    y = yellowAt(R, R.t),
    rain = rainAt(R, R.t);
  const err = RAT[drv(c).r].err * (rain && !c.wets ? 4 : 1) * (H.night(R.t) ? 1.3 : 1) * c.tired * paceOf(c).err;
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
  if (r() < FAIL_PER_LAP * p.fail * chassisOf(c).fail * paceOf(c).fail) {
    c.dnf = true;
    if (c.me) H.log('Major failure: retired.');
    else if (r() < 0.5) H.log(`#${c.num} (${c.cls}) retires.`);
    return;
  }
  const tank = tankOf(c),
    limit = c.limit || tank,
    left = fuelLaps(c, limit),
    order = (c.me && R.plan?.[c.stint]) || {};
  if (c.me && c.fuel > tank && r() < 0.05) {
    c.hold += 120;
    H.log('Out of fuel: crawling back to the pits.');
  }
  const mismatch = (rain && !c.wets) || (c.wets && !rain && R.t > c.holdWets);
  let stop = left < 1 || mismatch || c.forceStop;
  if (!c.me && y && c.fuel >= tank * 0.5) stop = true;
  if (!c.me) {
    if (stop) doPit(R, c, H);
    return;
  }
  if (R.box || (order.lap && stintLaps(c) >= order.lap)) stop = true;
  const stint = c.stint;
  if (
    left === 3 &&
    !R.asked.tired &&
    order.driver === undefined &&
    c.run === 1 &&
    c.cont < 2.6 * 3600 &&
    !bronzeDue({...c, t: R.t}, tank * CLASSES[c.cls].base) &&
    !stop
  ) {
    R.asked.tired = true;
    H.ask(
      'tired',
      {
        title: 'Tired driver',
        text: `${drv(c).n} has been at the wheel for ${(c.cont / 3600).toFixed(1)} h. A driver change is due at the next stop.`,
        a: {t: 'One more stint', d: 'More errors from fatigue'},
        b: {t: 'Change driver', d: 'Normal rotation'}
      },
      ch => {
        if (ch === 'a' && c.stint === stint) setOrder(R, stint, {driver: c.driver});
      }
    );
    return;
  }
  if (left === 1 && !R.asked.fuel && !order.lap && !stop) {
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
  if (c.tyre >= lifeOf(c) * 0.9 && !R.asked.tyres && left > 3 && !stop) {
    R.asked.tyres = true;
    H.ask(
      'tyres',
      {
        title: 'Tyres at the limit',
        text: 'The wear is already costing pace.',
        a: {t: 'Push to the stop', d: 'No extra stop · slower, puncture risk'},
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
  if (stop) doPit(R, c, H);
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
      b: can ? {t: 'Repair now', d: 'Pit this lap, lose a few minutes'} : null
    },
    ch => {
      if (ch === 'b' && can && c.damage && !c.pit && !c.dnf) R.box = {driver: c.driver};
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
          a: {t: 'Pit this lap for wets', d: 'Win if it rains, lose if not'},
          b: {t: 'Wait and see', d: 'Pit when it starts'}
        },
        ch => {
          if (ch === 'a' && !c.pit && !c.dnf) R.box = {tyres: 'wet', driver: c.driver};
        }
      );
  for (const [a] of R.rain) if (a > prev && a <= R.t) H.log('It starts to rain.');
  for (const [a] of R.caut)
    if (a > prev && a <= R.t) {
      H.log('Safety car on track.');
      const stint = c.stint;
      if (!c.dnf && !c.pit && c.fuel >= tankOf(c) * 0.5)
        H.ask(
          'yellow',
          {
            title: 'Safety car',
            text: 'Pitting now costs much less. Staying out gains places at the restart.',
            a: {t: 'Stay out', d: '50% chance of gaining ~70 s'},
            b: {t: 'Pit this lap', d: 'Cheap stop'}
          },
          ch => {
            if (ch === 'a') {
              if (rnd(R) < 0.5) c.dist += 70 / CLASSES[c.cls].base;
            } else if (c.stint !== stint || c.dnf)
              return; // it has stopped meanwhile
            else if (yellowAt(R, R.t)) R.box = {};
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
        if (ch === 'a') c.pace = 'push';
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
    bronze = bronzeTime(c);
  R.penalty = bronze !== null && bronze < BRONZE_MIN && !c.dnf;
  if (R.penalty) c.laps = Math.max(0, c.laps - 2);
}
