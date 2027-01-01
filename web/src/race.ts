/* The race itself: one engine for the game (sim.ts) and the balance simulator (scripts/sim.ts).
   No DOM and no imports but the rules: Node runs this file as is. Everything random comes from `rnd(R)`, whose state is
   saved with the race, so the same seed, steps and answers always give the same race. */
import {
  CHASSIS,
  CLASSES,
  FAIL_PER_LAP,
  FIGHT,
  JAM,
  LAST,
  MAX_DRIVE,
  NEAR,
  PACES,
  PRESETS,
  RACE,
  RAIN_LOSS,
  RAIN_WIN,
  RAT,
  CLOSE,
  BRITTLE,
  COMES_OFF,
  TOUCH,
  WALLED,
  DAMAGE_PACE,
  STRAIGHTS,
  FAST,
  WAKE,
  TOW,
  GT_WAKE,
  DIRTY,
  TOW_FUEL,
  DIRTY_TYRE,
  HANGS,
  LIGHT,
  MECH,
  mechTime,
  PART,
  partsOf,
  spread,
  repairTime,
  FCY_DAMAGE,
  LOCAL_GAP,
  LOCAL_SLOW,
  LOCAL_ZONE,
  NO_STANDARD,
  SC_CATCH,
  SC_FINAL,
  SC_OPEN,
  SHORT_AGAIN,
  SHORT_START,
  SPLASH,
  SC_CLOSE,
  SC_GAP,
  SC_LAP,
  PIT_IN,
  SC_SAVE,
  SC_PASS,
  SC_WAVE,
  SLOW,
  TIRED_ERR,
  TIRED_PACE,
  TRAFFIC,
  TYRE_DEG,
  TYRE_LIFE,
  TYRES,
  chassisOf,
  noUse,
  nightOf,
  passF,
  pitJobs,
  pitTime,
  prepOf,
  rainOf,
  tiredOf,
  sparesText,
  tyresOf,
  workTime,
  type Jobs,
  type Skills,
  type Spares,
  type Use
} from './rules.ts';

export type Driver = Skills & {n: string; r: string};
/** The player's entry: class, chassis index, team name, drivers and setup. */
export type Entry = {
  cls: string;
  car: number;
  name: string;
  lineup: Driver[];
  preset: string;
  work?: string[];
  noQuali?: boolean;
}; // work = PREP of each practice
type Rnd = () => number;

/** A radio alert: option a = risky, b = safe (the default when time runs out). s = the seconds it should cost from here
    to the flag, as its text tells the player; the simulator's `smart` policy answers with it. */
export type Opt = {t: string; d: string; s?: number};
export type Ask = {title: string; text: string; a: Opt; b?: Opt | null};
export type AskId = 'tyres' | 'damage' | 'rain' | 'yellow' | 'lasthour';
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
const star = (r: Rnd) => 1 + Math.floor(r() * 5); // an AI driver's skill, 1-5
/** The 55 cars; `teams` names the AI ones in turn. newRace() puts them on the grid. */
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
        lineup: me
          ? entry.lineup
          : aiLineup(cls, r).map((x): Driver => ({n: '', r: x, night: star(r), rain: star(r), stamina: star(r)})),
        preset: me ? entry.preset : Object.keys(PRESETS)[Math.floor(r() * 3)],
        q: me ? 0 : gauss(r) * 0.004,
        prep: prepOf(me ? entry.work : []), // what the practices brought (AI teams: in their q)
        best: 0, // fastest lap in seconds, 0 = none yet
        lapAt: -1, // race time when it last crossed the line, -1 = not yet
        ql: 0, // qualifying lap in seconds, 0 = no time
        laps: 0,
        dist: -slot++ * 0.0045 - 0.002,
        fuel: 0,
        tyre: 0,
        comp: me ? tyresOf(cls)[tyresOf(cls).length >> 1] : tyresOf(cls)[Math.floor(r() * tyresOf(cls).length)], // slicks
        wets: false,
        holdWets: -1,
        damage: 0, // how bad, 0..1
        parts: {} as Record<string, number>, // and part by part (PART in rules.ts)
        mech: {} as Record<string, {bad: number; wheel: number}>, // what is broken under it (MECH), how bad and at which wheel (fl, fr, rl, rr)
        air: '' as '' | 'tow' | 'dirty', // what the car ahead does to it now
        tow: 0, // share of this lap in a tow, and in dirty air
        dirty: 0,
        struck: null as number[] | null, // its last crash: where it hit it, [x, z] of the model, and how hard
        blows: [] as number[][], // where it is dented and scratched (damage.ts): only looks, written by the drawing
        dnf: false,
        stopped: -1, // race time it retired, -1 = not yet: it stands by the track until the safety car leaves
        touch: null as Touch | null, // the last time it touched another car
        at: 0, // share of the lap where its last trouble is, 0 = not said
        owes: false, // it was served with the pits closed: it has to come in again once they open
        crash: false, // its last mistake ended against a wall
        stint: 0,
        pit: 0, // seconds left of the stop under way
        stop: undefined as (Jobs & {t: number}) | undefined, // the last stop: its jobs and its length
        hold: 0,
        noise: 1,
        noFix: false, // told to carry on with the damage to the flag
        pace: 'normal',
        out: 0, // laps done when it last left the pits
        run: 0, // stints in a row of the driver before this one
        wave: false, // waved past the safety car, on its way round to the back of the queue
        driveT: [0, 0, 0],
        cont: 0, // seconds at the wheel since the last driver change
        driver: 0,
        slow: 0, // seconds still to lose to the cars around it
        dare: r(), // luck of this lap: it passes a rival when passF() is higher
        bold: r(), // how much risk an AI team takes with its pace and stops
        in: undefined as boolean | undefined, // decided at the pit entry: it stops at the end of this lap
        call: undefined as Order | undefined // orders an AI team gives for the end of this lap
      });
    }
  return cars;
}
export type Car = ReturnType<typeof makeCars>[number];
/** Contact with another car: its number, when, which end of this one took it (−1 front, 1 rear) and whether this one
 *  goes off. `seen` is for the drawing. */
export type Touch = {num: number; t: number; end: number; off: boolean; seen?: boolean};
/** Trouble at one place: the car, where (share of the lap), from when to when, and whether it ends in a safety car. */
export type Local = {num: number; at: number; from: number; to: number; grows?: boolean};
/** What the pit wall orders for one stop; whatever is missing is up to the team (autoStop). */
export type Order = {
  lap?: number; // laps into the stint
  tyres?: string; // a slick of the class, 'wet' or 'keep'
  fuel?: number; // laps of fuel on board when it leaves
  driver?: number;
  fix?: string[]; // the parts to repair, [] = none
};
/** A race in progress. Plain data (it is saved as JSON; `me` is found again on load). */
export type Race = {
  seed?: number; // state of the random numbers
  t: number; // race seconds, negative on the grid and the formation lap
  cars: Car[];
  me: Car;
  rain: number[][]; // [from, to]
  warns: number[][]; // rain alerts, [time, chance of rain 0-1]
  caut: number[][]; // full course yellows so far, always with the safety car: [from, to, 1 = short, with the pits closed]
  local: Local[]; // yellow flags at one place of the track
  sc?: number; // where the safety car is, in laps
  asked: {tyres?: boolean}; // alerts already given this stint
  allParts?: boolean; // the damage of every car is kept part by part, with the knocks of the drawing
  byPart?: boolean; // in old races, that of the player's car
  scuffs?: boolean; // and its knocks
  kit: Spares; // spare parts left: a part that hangs, is gone or is broken takes one, a dent none
  plan?: Record<number, Order>; // the player's orders by stop number (0 = the first)
  box?: Order; // pit at the end of this lap, with these orders over the plan's
  done: boolean;
  flagMs?: number; // when the flag fell, real time: the cars drive back to the pits after it (track.ts)
  hist: number[][]; // the player's place in the class, [time, place] every 10 minutes
  marks: [number, string][]; // key moments of the player's race, with their time
  hits: number; // times the player's car was damaged
  wheel: Use[]; // seconds each of the player's drivers spent in the dark, in the rain and tired
  penalty?: boolean; // the Bronze did not reach its 3 h
};
export const FORM = 240,
  GRID_WAIT = 30; // formation lap ≈ 4 min (≈ 90 km/h behind the safety car), after 30 s on the grid; then a rolling start

/** What the race report starts from. */
const report = (c: Car) => ({hist: [], marks: [], hits: 0, wheel: c.lineup.map(noUse)});
/** A key moment: said on the radio and kept for the report. */
function note(R: Race, H: Host, s: string) {
  if (!R.me.dnf) R.marks.push([R.t, s]);
  H.log(s);
}
const WARN = 600; // the radar sees the rain 10 minutes ahead

/** A qualifying lap against the best of the race: little fuel, new tyres and nobody in the way. */
const QUALI_LAP = 0.99;
/** Qualifying: one lap each with the fastest driver and tyre of the car; it sets the grid inside each class. */
function qualify(cars: Car[], entry: Entry, r: Rnd) {
  const slots = cars.map(c => c.dist); // the classes start in order, each with its own block of the grid
  for (const c of cars) {
    const best = Math.min(...c.lineup.map(d => RAT[d.r].pace)),
      tyre = Math.min(...tyresOf(c.cls).map(t => TYRES[t].pace)),
      lap =
        CLASSES[c.cls].base *
        best *
        tyre *
        PRESETS[c.preset].pace *
        chassisOf(c).pace *
        c.prep.pace *
        QUALI_LAP *
        (1 + c.q + gauss(r) * 0.002);
    c.ql = c.me && entry.noQuali ? 0 : lap;
  }
  for (const cls of Object.keys(CLASSES)) {
    const own = cars.filter(c => c.cls === cls),
      at = own.map(c => slots[cars.indexOf(c)]);
    own.sort((a, b) => (a.ql || Infinity) - (b.ql || Infinity)).forEach((c, i) => (c.dist = at[i]));
  }
}
/** A new race on the grid: its cars and weather. The same seed always gives the same rivals and grid. */
export function newRace(entry: Entry, teams: string[], kit: Spares, seed: number): Race {
  const R = {seed: seed >>> 0} as Race,
    r = () => rnd(R),
    rain: number[][] = [],
    warns: number[][] = [];
  if (r() < 0.55) {
    // a shower on the radar: it comes as often as the alert says (rain in about 35 % of the races)
    const s = (4 + r() * 5) * 3600,
      p = 0.4 + Math.round(r() * 5) / 10;
    warns.push([s - WARN, p]);
    if (r() < p) rain.push([s, s + (30 + r() * 60) * 60]);
  }
  const cars = makeCars(entry, teams, r);
  qualify(cars, entry, r);
  const me = cars.find(c => c.me)!;
  return Object.assign(R, report(me), {
    t: -FORM - GRID_WAIT,
    cars,
    me,
    rain,
    warns,
    caut: [],
    local: [],
    asked: {},
    kit,
    allParts: true,
    done: false
  });
}

export const rainAt = (R: Race, t: number) => R.rain.some(([a, b]) => t >= a && t < b);
export const yellowAt = (R: Race, t: number) => R.caut.some(([a, b]) => t >= a && t < b);
const cautionNow = (R: Race) => R.caut.find(([a, b]) => R.t >= a && R.t < b);
const isProto = (c: Car) => c.cls === 'GTP' || c.cls === 'LMP2';
/** Under a full course yellow the pits are closed at first, and open by classes; in a short one, not until the green. */
export function pitsOpen(R: Race, c: Car) {
  const q = cautionNow(R);
  if (!q) return true;
  const t = R.t - q[0],
    [proto, gt, all] = SC_OPEN;
  return !q[2] && (t >= all || (isProto(c) ? t >= proto && t < gt : t >= gt));
}
/** Yellow flags out where a car is, but for its own trouble. */
export const localAt = (R: Race, c: Car) =>
  R.local.find(l => l.num !== c.num && R.t >= l.from && c.dist > l.at - LOCAL_ZONE[0] && c.dist < l.at + LOCAL_ZONE[1]);
export const tankOf = (c: Car) => Math.floor(CLASSES[c.cls].tank / PRESETS[c.preset].fuel / chassisOf(c).fuel);
const paceOf = (c: Car) => PACES[c.pace];
/** Fills in what a race saved by an older version of the game lacks. */
export function revive(R: Race) {
  R.local ??= [];
  R.warns = R.warns.map(w => (typeof w === 'number' ? [w, 0.6] : w));
  R.caut = R.caut.filter(([a]) => a <= R.t); // they used to be drawn before the start
  if (yellowAt(R, R.t)) R.sc ??= leadAt(R);
  for (const [k, v] of Object.entries(report(R.me))) (R as any)[k] ??= v;
  for (const c of R.cars) {
    c.best ??= 0;
    c.lapAt ??= -1;
    c.comp ??= tyresOf(c.cls)[tyresOf(c.cls).length >> 1];
    c.pace ??= 'normal';
    c.out ??= c.laps - c.fuel;
    c.run ??= c.stint % 2;
    c.slow ??= 0;
    c.dare ??= 0.5;
    c.prep ??= prepOf();
    c.ql ??= 0;
    c.touch ??= null;
    c.at ??= 0;
    c.owes ??= false;
    c.struck ??= null;
    c.mech ??= {};
    c.air ??= '';
    c.tow ??= 0;
    c.dirty ??= 0;
    // it used to be yes or no, and cost 1 % of the lap
    if (typeof c.damage !== 'number') c.damage = c.damage ? 0.57 : 0;
    if (!c.parts && c.me) (R as any).kit *= 2; // it used to count whole repairs
    c.parts ??= {};
    const known = R.allParts || (c.me && R.byPart);
    if (!known && c.damage) {
      // the damage goes where the car shows it
      if (!c.blows?.some(b => !b[3])) (c.blows ??= []).push([...(c.struck?.slice(0, 2) ?? hitAt(c)), c.damage, 0]);
      c.parts = {};
      for (const [x, z, hard, kind] of c.blows) if (!kind) hurtParts(c, x, z, hard);
    }
    // the knocks it had when they only scratched
    if (!R.allParts && !(c.me && R.scuffs))
      for (const [x, z, hard, kind] of c.blows ?? []) if (kind === 2) scuff(c, x, z, Math.min(0.6, hard));
    c.bold ??= (c.num * 0.37) % 1;
  }
  // the spares used to fit any part
  if (typeof R.kit === 'number') R.kit = {body: R.kit, mech: R.kit};
  R.allParts = true;
}
/** Hours the class rules ask of the Bronze drivers, and how long they have driven (null: no such rule here). */
export const BRONZE_MIN = 3 * 3600;
export const bronzeTime = (c: Car) =>
  ['GTD', 'LMP2'].includes(c.cls) && c.lineup.some(d => d.r === 'Bronze')
    ? c.lineup.reduce((t, d, i) => t + (d.r === 'Bronze' ? c.driveT[i] : 0), 0)
    : null;
/** Laps a set lasts at normal pace (c.tyre counts laps at that pace). */
export const lifeOf = (c: Car, tyres = c.wets ? 'medium' : c.comp) =>
  TYRE_LIFE / PRESETS[c.preset].tyre / c.prep.tyre / chassisOf(c).tyre / TYRES[tyres].wear;
/** Laps left in the tank at the current pace, and laps done since the last stop. */
export const fuelLaps = (c: Car, limit = tankOf(c)) =>
  Math.max(0, Math.floor((limit - c.fuel) / paceOf(c).fuel + 1e-6));
export const stintLaps = (c: Car) => c.laps - c.out;
/** Stops still needed at a pace, with that much fuel used. */
const stopsLeft = (R: Race, c: Car, pace = c.pace, used = c.fuel) =>
  Math.ceil(Math.max(0, lapsTo(R, c) * PACES[pace].fuel + used - tankOf(c)) / tankOf(c));
const totalOf = (c: Car) => c.laps + c.dist;
/** The rivals of the class fighting with a car, ahead or behind. */
export const rivals = (R: Race, c: Car) =>
  R.cars.filter(o => o !== c && o.cls === c.cls && !o.dnf && !o.pit && Math.abs(totalOf(o) - totalOf(c)) < NEAR);
/** An AI team's pace for the next lap: save fuel when that saves a stop, attack in a fight or in the last hour. */
function aiPace(R: Race, c: Car) {
  const n = stopsLeft(R, c, 'normal'),
    cost = lapsTo(R, c) * CLASSES[c.cls].base * (PACES.save.pace - 1);
  if (n && cost < 90 && stopsLeft(R, c, 'save') < n) return 'save';
  const attack = R.t >= LAST ? c.bold > 0.2 : c.bold > 0.4 && rivals(R, c).length > 0;
  return attack && stopsLeft(R, c, 'push') <= n ? 'push' : 'normal';
}
export const drv = (c: Car) => c.lineup[c.driver];
export const order = (R: Race, cls: string) =>
  R.cars.filter(c => c.cls === cls).sort((a, b) => +a.dnf - +b.dnf || b.laps + b.dist - (a.laps + a.dist));

function lapTime(R: Race, c: Car, H: Host) {
  const k = CLASSES[c.cls],
    p = PRESETS[c.preset],
    h = chassisOf(c),
    d = drv(c),
    rain = rainAt(R, R.t);
  if (yellowAt(R, R.t)) return k.base * SC_CATCH; // until it reaches the queue (stepRace)
  let l =
    k.base *
    RAT[d.r].pace *
    p.pace *
    h.pace *
    c.prep.pace *
    (1 + c.q) *
    (1 + TYRE_DEG * c.tyre * p.tyre * h.tyre * c.prep.tyre * (c.wets ? 1 : TYRES[c.comp].wear));
  l *= paceOf(c).pace * (c.wets ? 1 : TYRES[c.comp].pace) * (1 + TIRED_PACE * tiredOf(d, c.cont));
  if (c.tyre > lifeOf(c)) l *= 1.03;
  if (rain && !c.wets) l *= 1.25;
  if (c.wets && !rain) l *= 1.03;
  if (rain) l *= rainOf(d).pace;
  if (H.night(R.t)) l *= nightOf(d).pace;
  l *= 1 + DAMAGE_PACE * c.damage + mechPace(c);
  return l * c.noise;
}
/** Share of a lap lost to what is broken under the car. */
const mechPace = (c: Car, names = Object.keys(c.mech)) => names.reduce((s, p) => s + MECH[p].pace * c.mech[p].bad, 0);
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
    worn = s.tyre + stint > lifeOf(s);
  let driver = o.driver ?? (s.run >= 1 ? (s.driver + 1) % 3 : s.driver);
  if (o.driver === undefined && bronzeDue(s, stint * base) && s.lineup[driver].r !== 'Bronze')
    driver = s.lineup.findIndex(d => d.r === 'Bronze');
  if (driver === s.driver && s.cont + stint * base > MAX_DRIVE) driver = (driver + 1) % 3; // the rules: a break is due
  // a fresh set goes on when it wins back the time it adds (none, while the car is refuelled for longer)
  const work = (tyres: boolean) => workTime(pitJobs((s.fuel - fuel) / tank, tyres, driver !== s.driver, 0)),
    pays = s.tyre * TYRE_DEG * base * stint > work(true) - work(false),
    tyres = o.tyres === 'keep' ? '' : o.tyres || (worn || pays ? s.comp : ''); // '' = same set
  return {fuel, tyres, driver};
}
/** A stop, always at the end of a lap (from onLap): in the middle of one the car would jump to the pits. */
function mend(R: Race, c: Car, {names, damage}: Fix) {
  if (c.me)
    R.kit = {
      body: R.kit.body - names.filter(p => c.parts[p] >= HANGS).length,
      mech: R.kit.mech - names.filter(p => c.mech[p]).length
    };
  const all = partsOf(chassisOf(c).file),
    left = c.damage - damage;
  c.crash = false;
  c.mech = Object.fromEntries(Object.entries(c.mech).filter(([p]) => !names.includes(p)));
  c.damage = left < 1e-6 ? 0 : left;
  c.parts = Object.fromEntries(Object.entries(c.parts).filter(([p]) => !names.includes(p)));
  // the marks go with the last part that has them
  c.blows = c.blows.filter(([x, z]) => Object.keys(spread(all, x, z, 1)).some(p => c.parts[p]));
}
type Fix = {names: string[]; damage: number; sec: number}; // what a repair takes in: the parts, how much of the damage, and seconds in the pits (0 = none)
/** What a stop repairs at race time t: what the player orders, or whatever wins back its time by the flag; what is broken
    under the car first, then its parts from the worst, while there are spares for them. */
export function toFix(R: Race, c: Car, o: Order = {}, least = 0, t = R.t): Fix {
  const left = RACE - t, // seconds of race to win the time back in
    pays = (pace: number, sec: number) => !!o.fix || left * pace > sec;
  const spares = c.me ? {...R.kit} : {body: 99, mech: 99};
  const wanted = (p: string) => (o.fix ? o.fix.includes(p) : !c.noFix),
    broken = Object.keys(c.mech)
      .sort((a, b) => c.mech[b].bad - c.mech[a].bad)
      .filter(p => c.mech[p].bad >= least && wanted(p) && pays(mechPace(c, [p]), mechTime(c.mech[p].bad)))
      .filter(() => spares.mech-- > 0);
  let names: string[] = [],
    damage = c.damage >= least ? c.damage : 0;
  if (c.me) {
    const all = Object.values(c.parts).reduce((s, v) => s + v, 0);
    names = Object.keys(c.parts)
      .sort((a, b) => c.parts[b] - c.parts[a])
      .filter(p => c.parts[p] >= least && wanted(p))
      .filter(p => c.parts[p] < HANGS || spares.body-- > 0);
    damage = names.length ? (c.damage * names.reduce((s, p) => s + c.parts[p], 0)) / all : 0;
  } else if (damage || !c.damage) {
    // a rival has all of its bodywork done or none
    names = Object.keys(c.parts)
      .sort((a, b) => c.parts[b] - c.parts[a])
      .filter(p => damage || c.parts[p] >= least);
  }
  if (damage && !pays(DAMAGE_PACE * damage, repairTime(damage))) [names, damage] = [[], 0];
  return {
    names: [...broken, ...names],
    damage,
    sec: repairTime(damage) + broken.reduce((s, p) => s + mechTime(c.mech[p].bad), 0)
  };
}
/** The player's orders for the stop it is coming to. */
const orderNow = (R: Race, c: Car): Order => ({...R.plan?.[c.stint], ...R.box});
/** What cannot wait for the pits to open. */
const urgent = (R: Race, c: Car) => toFix(R, c, c.me ? orderNow(R, c) : {}, COMES_OFF);
/** Emergency service with the pits closed: only what cannot wait, and the car owes another stop (IMSA 46.3.1.A). */
function emergency(R: Race, c: Car, H: Host) {
  const wet = rainAt(R, R.t) && !c.wets,
    splash = fuelLaps(c) < 1 ? Math.min(c.fuel, tankOf(c) * SPLASH) : 0,
    repair = urgent(R, c),
    jobs = pitJobs(splash / tankOf(c), wet, false, repair.sec);
  c.pit = pitTime(true, jobs);
  c.stop = {...jobs, t: c.pit};
  c.fuel -= splash;
  if (wet) Object.assign(c, {wets: true, tyre: 0});
  if (repair.sec || repair.names.length) mend(R, c, repair);
  c.owes = true;
  if (c.me) H.log('Emergency service with the pits closed: we must stop again when they open.');
}
function doPit(R: Race, c: Car, H: Host) {
  if (!pitsOpen(R, c)) return emergency(R, c, H);
  c.owes = false;
  const rain = rainAt(R, R.t),
    o: Order = c.me ? orderNow(R, c) : c.call || {},
    d = autoStop({...c, t: R.t}, o),
    wrong = c.wets !== rain && R.t > c.holdWets, // the weather decides over the plan
    wets = o.tyres === 'wet' || rain,
    tyres = !!d.tyres || wrong,
    repair = toFix(R, c, o),
    change = d.driver !== c.driver;
  const jobs = pitJobs(Math.min(1, (c.fuel - d.fuel) / tankOf(c)), tyres, change, repair.sec);
  c.pit = pitTime(yellowAt(R, R.t), jobs);
  if (rain && wrong && R.rain.some(([a]) => R.t >= a && R.t < a + 300)) c.pit += JAM;
  c.stop = {...jobs, t: c.pit};
  if (tyres) {
    c.tyre = 0;
    if (wets && !rain) c.holdWets = R.t + 900; // on purpose before the rain: kept on for 15 min
    c.wets = wets;
    if (!wets && TYRES[d.tyres]) c.comp = d.tyres;
  }
  if (repair.sec || repair.names.length) mend(R, c, repair);
  if (change) {
    c.driver = d.driver;
    c.cont = 0;
  }
  c.run = change ? 0 : c.run + 1;
  c.fuel = d.fuel;
  c.out = c.laps;
  c.stint++;
  delete c.call;
  if (c.me) {
    R.asked = {};
    delete R.box;
    H.log(
      `Pit stop${tyres ? ', ' + (c.wets ? 'wet' : TYRES[c.comp].n.toLowerCase()) + ' tyres' : ''}${change ? ', ' + drv(c).n + ' gets in' : ''}${repair.sec ? ', repairs' : ''}.`
    );
  }
}
/** How far the stop under way is, for a car that takes tIn seconds to its box and tOut from it to the track: the time
    in the box is shared among the jobs. */
export function stopNow(c: Car, tIn: number, tOut: number) {
  const s = c.stop;
  if (!s || !(c.pit > 0)) return null;
  const at = ((s.t - c.pit - tIn) / Math.max(1, s.t - tIn - tOut)) * workTime(s), // seconds of work done
    f = (from: number, sec: number) => Math.max(0, Math.min(1, (at - from) / sec)),
    both = workTime(s) - s.repair;
  return {
    where: at < 0 ? 'in' : c.pit <= tOut ? 'out' : 'box',
    f: Math.min(1, 1 - c.pit / s.t),
    jobs: (['fuel', 'tyres', 'driver', 'repair'] as const)
      .filter(k => s[k] > 0)
      .map(k => ({k, f: f(k === 'repair' ? both : 0, s[k])}))
  };
}
/** The player's stops from now to the flag, as the orders and the team's choices stand (dry and green all
    the way); pit = seconds in the pits. */
export function forecast(R: Race) {
  const c = R.me,
    p = paceOf(c),
    k = CLASSES[c.cls],
    tank = tankOf(c),
    s = {...c, driveT: [...c.driveT], t: Math.max(0, R.t)},
    car = {...R}, // its spares get used up on the way
    stops: {
      n: number;
      lap: number;
      max: number;
      t: number;
      fuel: number;
      tyres: string;
      driver: number;
      pit: number;
      jobs: Jobs;
      fix: string[];
      was: {parts: Record<string, number>; mech: Car['mech']; damage: number; kit: Spares}; // as it comes in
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
    const now = n === c.stint ? {...o, ...R.box} : o,
      d = autoStop(s, now),
      fix = toFix(car, s, now, 0, s.t),
      jobs = pitJobs((s.fuel - d.fuel) / tank, !!d.tyres, d.driver !== s.driver, fix.sec),
      pit = pitTime(false, jobs);
    const was = {parts: s.parts, mech: s.mech, damage: s.damage, kit: car.kit};
    if (fix.sec || fix.names.length) mend(car, s, fix);
    stops.push({
      n,
      lap,
      max: done + max,
      t: s.t,
      fuel: tank - d.fuel,
      tyres: d.tyres,
      driver: d.driver,
      pit,
      jobs,
      fix: fix.names,
      was,
      order: o
    });
    s.t += pit;
    s.fuel = d.fuel;
    if (d.tyres) s.tyre = 0;
    if (d.tyres) s.wets = d.tyres === 'wet';
    if (TYRES[d.tyres]) s.comp = d.tyres;
    if (d.driver !== s.driver) s.cont = 0;
    s.run = d.driver !== s.driver ? 0 : s.run + 1;
    s.driver = d.driver;
    done = 0;
  }
  return {stops, bronze: bronzeTime(s), driveT: s.driveT}; // and the time at the wheel by the flag
}
/** Stops and seconds in the pits from now to the flag if the car boxes this lap (box) or changes its pace. */
function pitsTo(R: Race, box?: Order, pace = R.me.pace) {
  const {stops} = forecast({...R, box, me: {...R.me, pace}});
  return {n: stops.length, s: Math.round(stops.reduce((t, x) => t + x.pit, 0))};
}
const inPits = (p: {n: number; s: number}) => `${p.n} stop${p.n === 1 ? '' : 's'} to the flag, ${p.s} s in the pits`;
/** Laps to the flag at racing pace, and whether the fuel on board is enough for them. */
const lapsTo = (R: Race, c: Car) => Math.ceil((RACE - R.t) / CLASSES[c.cls].base);
const canFinish = (R: Race, c: Car) => fuelLaps(c) >= lapsTo(R, c);
/** Does the car stop at the end of this lap? Asked at the pit entry, with the fuel and tyres it will have at the line. */
function comesIn(R: Race, c: Car) {
  const fuel = c.fuel + paceOf(c).fuel,
    laps = Math.max(0, Math.floor((tankOf(c) - fuel) / paceOf(c).fuel + 1e-6)), // left in the tank then
    y = yellowAt(R, R.t),
    rain = rainAt(R, R.t);
  // closed: only what cannot wait
  if (!pitsOpen(R, c)) return laps < 1 || (rain && !c.wets) || urgent(R, c).sec > 0;
  if (c.owes) return true;
  if (laps < 1 || (rain && !c.wets) || (c.wets && !rain && R.t > c.holdWets)) return true;
  if (c.me) {
    const lap = R.plan?.[c.stint]?.lap;
    return !!R.box || (!!lap && stintLaps(c) + 1 >= lap);
  }
  if (c.call) return true;
  // bold teams stop earlier under yellow, and to get out from behind a rival when it costs no extra stop
  const early = y ? 0.6 - 0.2 * c.bold : c.bold > 0.4 ? 0.7 : 2;
  return (
    fuel >= tankOf(c) * early &&
    laps < lapsTo(R, c) &&
    (y ||
      (1 + stopsLeft(R, c, c.pace, 0) <= stopsLeft(R, c, c.pace, fuel) &&
        rivals(R, c).some(o => totalOf(o) > totalOf(c))))
  );
}
/** Chance of a mistake in a lap. */
function errOf(R: Race, c: Car, H: Host) {
  const d = drv(c);
  return (
    RAT[d.r].err *
    (rainAt(R, R.t) ? rainOf(d).err * (c.wets ? 1 : 4) : 1) *
    (H.night(R.t) ? nightOf(d).err : 1) *
    (1 + TIRED_ERR * tiredOf(d, c.cont)) *
    paceOf(c).err
  );
}
/** Once a lap: a driver right behind another car, a rival or one to lap, may run into it. Most touches cost both a
 *  few seconds; some send one of the two into a spin, and the worst into the wall, now and then out of the race. */
export function contact(R: Race, c: Car, H: Host) {
  const r = () => rnd(R),
    free = (o: Car) => !o.dnf && !o.pit && !o.hold;
  if (yellowAt(R, R.t) || !free(c)) return;
  const gap = (o: Car) => (((o.dist - c.dist) % 1) + 1) % 1,
    near = R.cars.filter(o => o !== c && free(o) && gap(o) < CLOSE);
  if (!near.length || r() > TOUCH * errOf(R, c, H) * (c.me ? 1 : 0.5 + c.bold)) return;
  const o = near.reduce((m, x) => (gap(x) < gap(m) ? x : m)),
    how = r(),
    [out, other] = r() < 0.65 ? [o, c] : [c, o]; // who comes off worse
  for (const [a, b, end] of [
    [c, o, -1],
    [o, c, 1]
  ] as const)
    a.touch = {num: b.num, t: R.t, end, off: how >= 0.7 && a === out};
  const ours = R.me === c ? `We run into #${o.num} (${o.cls})` : R.me === o ? `#${c.num} (${c.cls}) runs into us` : '';
  if (how < 0.7) {
    for (const x of [c, o]) x.slow += 1 + 2 * r();
    if (ours) note(R, H, `${ours}: a few seconds lost.`);
    // metal does not touch for free
    for (const [x, y] of [
      [c, o],
      [o, c]
    ])
      damageEvt(R, x, H, `Contact with #${y.num}`, 0.1 + 0.25 * how);
    return;
  }
  out.hold += 8 + r() * 12;
  out.at = place(R);
  out.crash = how >= 0.92;
  if (ours)
    note(
      R,
      H,
      `${ours}: ${out.me ? 'we' : `#${out.num}`} ${out.crash ? 'hit the wall' : 'spin' + (out.me ? '' : 's')}.`
    );
  if (!out.crash) {
    flagged(R, out, out.hold);
    damageEvt(R, out, H, `Contact with #${other.num}`, r() < 0.5 ? 0.15 + 0.35 * r() : 0.15);
    damageEvt(R, other, H, `Contact with #${out.num}`, 0.15);
    return;
  }
  const hard = 0.4 + 0.6 * r();
  if (hard > 0.88) {
    if (out.me) note(R, H, 'Too much damage: retired.');
    Object.assign(out, {damage: hard, dnf: true, stopped: R.t});
  } else damageEvt(R, out, H, `Contact with #${other.num}`, hard);
  damageEvt(R, other, H, `Contact with #${out.num}`, 0.15 + 0.3 * r());
  caution(R, out, `hit the wall after contact with #${other.num}`, H);
}
function onLap(R: Race, c: Car, H: Host) {
  const r = () => rnd(R);
  c.laps++;
  c.fuel += paceOf(c).fuel * (1 - TOW_FUEL * Math.min(1, c.tow));
  c.tyre += paceOf(c).tyre * (1 + DIRTY_TYRE * Math.min(1, c.dirty));
  c.tow = c.dirty = 0;
  c.noise = 1 + gauss(r) * 0.003;
  c.dare = r();
  const p = PRESETS[c.preset],
    y = yellowAt(R, R.t);
  if (!y && r() < errOf(R, c, H)) {
    c.hold += 8 + r() * 12;
    c.touch = null;
    c.at = place(R);
    c.crash = r() < WALLED;
    if (c.crash) {
      const hard = 0.15 + 0.85 * r();
      damageEvt(R, c, H, 'Driver error: hit a wall', hard);
      if (hard >= FCY_DAMAGE) caution(R, c, 'hit a wall', H);
      else flagged(R, c, c.hold);
    } else {
      flagged(R, c, c.hold);
      if (c.me) H.log('Driver error: you lose a few seconds.');
    }
  }
  if (c.preset === 'Speed' && r() < 0.0005) damageEvt(R, c, H, 'The bumps break the suspension', 0);
  if (c.tyre > lifeOf(c) && r() < 0.01) {
    c.hold += 90;
    c.tyre = 0;
    if (c.me) note(R, H, 'Puncture: slow lap back to the pits.');
  }
  if (r() < FAIL_PER_LAP * p.fail * chassisOf(c).fail * c.prep.fail * paceOf(c).fail) {
    if (c.me) note(R, H, 'Major failure: retired.');
    else if (r() < 0.5) H.log(`#${c.num} (${c.cls}) retires.`);
    c.dnf = true;
    c.stopped = R.t;
    c.at = 0.07;
    // in a bad place, the safety car at once; else local yellows while they take it away, if it does not take too long
    if (r() < 0.5) caution(R, c, 'stopped on track', H);
    else {
      flagged(R, c, 120 + r() * 120, r() < 0.4);
      if (!c.me) H.log(`Local yellow: #${c.num} (${c.cls}) stopped off the track.`);
    }
    return;
  }
  const left = fuelLaps(c),
    stop = c.in || left < 1; // out of fuel: a change of pace after the pit entry
  c.in = undefined;
  if (!c.me) {
    c.pace = aiPace(R, c);
    if (stop) doPit(R, c, H);
    return;
  }
  const worn = Math.min(left, lapsTo(R, c)) - Math.floor((lifeOf(c) - c.tyre) / paceOf(c).tyre); // laps on dead tyres
  if (c.tyre >= lifeOf(c) * 0.9 && worn > 0 && !R.asked.tyres && !stop) {
    R.asked.tyres = true;
    const stint = c.stint,
      fresh = {tyres: c.wets ? 'wet' : c.comp},
      out = pitsTo(R),
      now = pitsTo(R, fresh),
      slow = Math.round(worn * (CLASSES[c.cls].base * 0.03 + 0.9)); // 3 % slower, and 1 % a lap of a 90 s puncture
    H.ask(
      'tyres',
      {
        title: 'Tyres at the limit',
        text: `The set will be worn out ${worn} lap${worn === 1 ? '' : 's'} before the next stop.`,
        a: {t: 'Push to the stop', d: `Lose about ${slow} s, puncture risk · ${inPits(out)}`, s: slow + out.s},
        b: {t: 'Pit this lap', d: `Fresh tyres now · ${inPits(now)}`, s: now.s}
      },
      ch => {
        if (ch === 'b' && c.stint === stint) R.box = fresh;
      }
    );
  }
  if (stop) doPit(R, c, H);
}
/** Just ahead of the race leader, where the safety car joins. */
const leadAt = (R: Race) => Math.max(...R.cars.filter(c => !c.dnf).map(c => c.laps + c.dist), 0) + 0.02;
/** Laps from a car forward to the safety car, 0-1. */
const behind = (R: Race, c: Car) => (((R.sc! - c.dist) % 1) + 1) % 1;
/** Where on the lap a mistake ends: the corners with room for it are in its first part (track.ts). */
const place = (R: Race) => 0.07 + 0.35 * rnd(R);
/** Yellow flags where a car is in trouble, from when it gets there and for `sec` seconds. */
function flagged(R: Race, c: Car, sec: number, grows = false) {
  if (yellowAt(R, R.t)) return;
  const from = R.t + c.at * CLASSES[c.cls].base;
  R.local.push({num: c.num, at: c.at, from, to: from + sec + 5, ...(grows && {grows})});
}
/** A car in trouble brings out the safety car. */
function caution(R: Race, c: Car, what: string, H: Host) {
  if (yellowAt(R, R.t)) return;
  // cars waiting to be taken away stay there until this one ends
  for (const {num} of R.local) for (const o of R.cars) if (o.num === num && o.dnf) o.stopped = R.t;
  R.local = [];
  const last = R.caut.at(-1),
    short = R.t < SHORT_START || RACE - R.t < NO_STANDARD || (!!last && !last[2] && R.t - last[1] < SHORT_AGAIN);
  R.caut.push([R.t, R.t + (short ? 11 + rnd(R) * 2 : 16 + rnd(R) * 4) * 60, +short]);
  R.sc = leadAt(R);
  note(
    R,
    H,
    `Safety car: ${c.me ? 'your car' : `#${c.num} (${c.cls})`} ${what}. ` +
      (short ? 'Short yellow: pits closed until the green.' : 'Pits closed until the field is behind it.')
  );
}
/** Where on the car its last trouble hit it, with luck of its own: the race's is not touched. */
function hitAt(c: Car): [number, number] {
  const luck = (k: number) => Math.abs(Math.sin(c.num * 12.9898 + c.laps * 78.233 + k * 37.7) * 43758.5453) % 1,
    side = luck(1) < 0.5 ? 0.6 : -0.6;
  return [luck(2) < 0.7 ? -2.1 : 2.1, side];
}
/** A blow to a car, part by part. */
function hurtParts(c: Car, x: number, z: number, hard: number) {
  for (const [p, v] of Object.entries(spread(partsOf(chassisOf(c).file), x, z, hard)))
    c.parts[p] = Math.min(1, Math.round(((c.parts[p] ?? 0) + v ** BRITTLE) * 100) / 100);
}
const SCUFF = 0.3; // the most the knocks of the drawing dent a part
/** A knock seen on the track that the race knows nothing of: it dents the car, but costs no pace, so a race
    goes the same watched or not. Any stop puts it right in no time. */
export function scuff(c: Car, x: number, z: number, hard: number) {
  for (const [p, v] of Object.entries(spread(partsOf(chassisOf(c).file), x, z, hard))) {
    const had = c.parts[p] ?? 0;
    c.parts[p] = Math.max(had, Math.min(SCUFF, Math.round((had + v / 2) * 100) / 100));
  }
}
/** A blow to a car, or with hard 0 a suspension that gives way by itself. */
function damageEvt(R: Race, c: Car, H: Host, why: string, hard: number) {
  const had = c.damage,
    cost = () => CLASSES[c.cls].base * (DAMAGE_PACE * c.damage + mechPace(c)), // seconds a lap
    broke: string[] = [],
    snap = (p: string, bad: number, wheel: number) => {
      broke.push(p);
      c.mech = {...c.mech, [p]: {bad: Math.min(1, Math.max(bad, c.mech[p]?.bad ?? 0)), wheel}};
    };
  if (hard) {
    c.damage = Math.min(1, had + hard);
    // a contact hits the end it was made with
    const t = c.touch;
    c.struck = [...(t?.t === R.t ? [2.1 * t.end, t.num % 2 ? 0.6 : -0.6] : hitAt(c)), hard];
    const [x, z] = c.struck,
      wheel = (x > 0 ? 2 : 0) + (z > 0 ? 0 : 1);
    if (x < 0 && hard >= MECH.steering.from) snap('steering', hard, wheel);
    if (hard >= MECH.suspension.from) snap('suspension', hard, wheel);
  } else snap('suspension', 0.6, 2 + (c.num % 2));
  if (hard) hurtParts(c, c.struck![0], c.struck![1], hard);
  if (!c.me) return;
  if (had < LIGHT && c.damage >= LIGHT) R.hits++;
  else if (!hard) R.hits++;
  R.marks.push([R.t, why]);
  const worst = Object.keys(c.parts).reduce((m, p) => (c.parts[p] > (c.parts[m] ?? 0) ? p : m), ''),
    bad = c.parts[worst] ?? 0,
    what = [
      ...broke.map(p => `${MECH[p].n} broken`),
      ...(hard && worst
        ? [`${PART[worst].n} ${bad >= COMES_OFF ? 'torn off' : bad >= HANGS ? 'hanging loose' : 'dented'}`]
        : [])
    ].join(', '),
    lap = cost(),
    slower = `${lap.toFixed(1)} s a lap slower`;
  if (c.damage < LIGHT && !broke.length) return H.log(`${why}. ${what}: ${slower}.`);
  c.noFix = false;
  // what was ordered did not know of this
  delete R.box?.fix;
  for (const o of Object.values(R.plan ?? {})) delete o.fix;
  const laps = lapsTo(R, c),
    fix = toFix(R, c),
    left = laps - Math.min(fuelLaps(c), laps), // laps after the stop
    all = Math.round(laps * lap),
    won =
      CLASSES[c.cls].base *
      (DAMAGE_PACE * fix.damage +
        mechPace(
          c,
          fix.names.filter(p => c.mech[p])
        )), // seconds a lap, once repaired
    then = Math.round(fix.sec + all - left * won),
    needs = (p: string) => !!c.mech[p] || c.parts[p] >= HANGS,
    spares = fix.names.filter(needs).length,
    stays = [...Object.keys(c.mech), ...Object.keys(c.parts)].filter(p => needs(p) && !fix.names.includes(p)),
    lack = stays.some(p => !(c.mech[p] ? R.kit.mech : R.kit.body));
  if (!fix.sec)
    return H.log(`${why}. ${what}: ${slower}. ${lack ? 'No spares for it' : 'Too late for a repair to pay off'}.`);
  H.ask(
    'damage',
    {
      title: broke.length ? 'Something is broken' : 'Car damage',
      text: `${why}. ${what}: the car is ${slower}. Spares left: ${sparesText(R.kit)}.`,
      a: {t: 'Carry on to the flag', d: `No repair · lose about ${all} s by the end`, s: all},
      b: {
        t: 'Repair at the next stop',
        d: `Lose about ${then} s in all · ${spares ? `uses ${spares} spare part${spares > 1 ? 's' : ''}` : 'no spare parts needed'}${stays.length ? ` · ${stays.map(p => (MECH[p] ?? PART[p]).n.toLowerCase()).join(', ')} stay${stays.length > 1 ? '' : 's'} broken` : ''}`,
        s: then
      }
    },
    ch => {
      c.noFix = ch === 'a';
    }
  );
}
function globalEvents(R: Race, prev: number, H: Host) {
  const c = R.me;
  for (const [w, p] of R.warns)
    if (w > prev && w <= R.t) {
      // bold AI teams fit wets before the rain when it is likely
      for (const o of R.cars) if (!o.me && !o.dnf && p > 1.1 - 0.4 * o.bold) o.call = {tyres: 'wet', driver: o.driver};
      if (c.dnf) continue;
      H.ask(
        'rain',
        {
          title: 'Rain in 10 minutes?',
          text: `Radar gives a ${Math.round(p * 100)}% chance of a shower over Sebring. When it starts everyone pits at once and the pit lane jams.`,
          a: {
            t: 'Pit this lap for wets',
            d: `If it rains, gain about ${RAIN_WIN} s · if not, lose about ${RAIN_LOSS} s`,
            s: (1 - p) * RAIN_LOSS - p * RAIN_WIN
          },
          b: {t: 'Wait and see', d: 'Pit with everyone else if it starts', s: 0}
        },
        ch => {
          if (ch === 'a' && !c.pit && !c.dnf) R.box = {tyres: 'wet', driver: c.driver};
        }
      );
    }
  for (const [a] of R.rain) if (a > prev && a <= R.t) note(R, H, 'It starts to rain.');
  for (const [a, , short] of R.caut) {
    const open = a + SC_OPEN[isProto(c) ? 0 : 1];
    if (!short && open > prev && open <= R.t && yellowAt(R, R.t)) {
      const stint = c.stint,
        used = c.fuel / tankOf(c);
      if (c.dnf || c.pit || R.box || used < 0.1 || canFinish(R, c)) continue;
      if (used >= 0.5) {
        R.box = {}; // nothing to think about: the pit wall can still cancel it
        H.log('Pits open. The stop was near: the team calls the car in.');
        continue;
      }
      const lane = pitTime(false, pitJobs(0, false, false, 0)),
        last = lapsTo(R, c) <= tankOf(c), // a full tank now reaches the flag: no lap of it is wasted
        waste = last ? 0 : Math.round(lane * (1 - used)); // share of a normal stop thrown away
      H.ask(
        'yellow',
        {
          title: 'Pits open',
          text: `Safety car still out. A stop now is ${SC_SAVE} s cheaper, but there is fuel for ${fuelLaps(c)} more laps.`,
          a: {
            t: 'Pit this lap',
            d:
              `Save ${SC_SAVE} s · ` +
              (last ? 'a full tank reaches the flag' : `stopping early costs about ${waste} s later`),
            s: waste - SC_SAVE
          },
          b: {t: 'Stay out', d: `Normal stop in ${fuelLaps(c)} laps, as planned`, s: 0}
        },
        ch => {
          if (ch === 'b' || c.stint !== stint || c.dnf) return; // or it has stopped meanwhile
          if (yellowAt(R, R.t)) R.box = {};
          else H.log('The yellow is over: you stay out.');
        }
      );
    }
  }
  if (prev < LAST && R.t >= LAST && !c.dnf && c.pace !== 'push') {
    const field = order(R, c.cls),
      i = field.indexOf(c),
      gap = (x: Car) => Math.round(Math.abs(x.laps + x.dist - c.laps - c.dist) * CLASSES[c.cls].base),
      gaps = [
        i > 0 ? `P${i} is ${gap(field[i - 1])} s ahead` : '',
        field[i + 1] && !field[i + 1].dnf ? `P${i + 2} is ${gap(field[i + 1])} s behind` : ''
      ].filter(Boolean),
      now = pitsTo(R),
      push = pitsTo(R, undefined, 'push'),
      gain = Math.round((RACE - R.t) * (paceOf(c).pace - PACES.push.pace));
    H.ask(
      'lasthour',
      {
        title: 'Final hour',
        text: `You are P${i + 1}${gaps.length ? ': ' + gaps.join(', ') : ''}.`,
        a: {t: 'Attack', d: `Gain about ${gain} s, errors ×2 · ${inPits(push)}`, s: push.s - gain},
        b: {t: 'Hold this pace', d: inPits(now), s: now.s}
      },
      ch => {
        if (ch === 'a') c.pace = 'push';
      }
    );
  }
}
/** Moves the race on by dt seconds (at most ~10); at 12 h it sets `done`, with the Bronze penalty applied. */
/** How much of a stretch of `go` laps from where a car is lies under local yellow flags. */
const flags = (R: Race, c: Car, go: number) =>
  R.local
    .filter(l => l.num !== c.num && R.t >= l.from)
    .reduce(
      (s, l) => s + Math.max(0, Math.min(c.dist + go, l.at + LOCAL_ZONE[1]) - Math.max(c.dist, l.at - LOCAL_ZONE[0])),
      0
    );
/** Laps of a stretch of `go` from `at` that lie in some zones of the lap. */
const within = (zones: number[][], at: number, go: number) =>
  zones.reduce((s, [a, b]) => s + Math.max(0, Math.min(at + go, b) - Math.max(at, a)), 0);
/** What the air of the car ahead, of any class, does to one that goes `go` laps: the laps it wins or loses. */
export function wake(c: Car, ahead: {c: Car; gap: number} | undefined, go: number) {
  c.air = '';
  const near = ahead ? 1 - (ahead.gap * CLASSES[c.cls].base) / WAKE : 0; // 1 = on its bumper
  if (near <= 0) return 0;
  const tow = near * within(STRAIGHTS, c.dist, go),
    dirty = near * within(FAST, c.dist, go);
  c.tow += tow;
  c.dirty += dirty;
  if (tow || dirty) c.air = tow > dirty ? 'tow' : 'dirty';
  // a car that has lost bodywork feels it more
  return tow * TOW * (ahead!.c.cls.startsWith('GTD') ? GT_WAKE : 1) - dirty * DIRTY[c.cls] * (1 + c.damage);
}
/** The car next ahead of each one on the track, whatever its class or its lap, and the laps between them. */
function followed(run: {c: Car; at: number}[]) {
  const l = [...run].sort((a, b) => a.at - b.at || a.c.num - b.c.num);
  return new Map(
    l.map((x, i) => {
      const o = l[(i + 1) % l.length];
      return [x.c, {c: o.c, gap: (((o.at - x.at) % 1) + 1) % 1}];
    })
  );
}
/** Nobody passes anybody past a local yellow, whatever their class: a car that got by one that was ahead of it when the
    step began goes back behind it. `from` = where each car was then. */
function holdPlaces(R: Race, from: {c: Car; at: number}[]) {
  if (!R.local.length) return;
  const lap = (x: number) => x - Math.round(x), // the short way round
    run = from.filter(({c}) => !c.dnf && !c.pit && !c.hold);
  for (const l of R.local) {
    if (R.t < l.from) continue;
    const place = ({at}: {at: number}) => lap(at - l.at),
      near = run.filter(x => Math.abs(place(x)) < 0.1).sort((a, b) => place(b) - place(a)); // from the front back
    near.forEach((x, i) => {
      if (x.c.num === l.num || place(x) <= -LOCAL_ZONE[0] || place(x) >= LOCAL_ZONE[1]) return;
      const {c, at} = x,
        go = lap(c.dist - at),
        room = Math.min(...near.slice(0, i).map(o => lap(o.c.dist - at))) - LOCAL_GAP;
      if (go > room) c.dist = Math.max(c.dist < at ? 0 : at, c.dist - (go - room)); // never back over the line
    });
  }
}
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
  const prev = R.t,
    crossed: Car[] = []; // the line, in this step
  R.t = Math.min(RACE, R.t + dt);
  // behind the safety car nobody overtakes: each car closes up to the one ahead, from the front of the queue back
  const sc = yellowAt(R, R.t) ? dt / SC_LAP : 0;
  const waving = !!sc && R.cars.some(c => c.wave && !c.dnf); // the queue waits for them to go by before it closes up
  let last = 0, // laps behind the safety car of the last car moved
    ahead = sc; // and laps it moved
  // racing, a car that catches a rival of its class needs a lap with some luck to pass it: the leaders move first
  const from = sc ? [] : R.cars.filter(c => !c.dnf && !c.pit).map(c => ({c, at: c.dist, d0: totalOf(c)})),
    front: Record<string, {c: Car; d0: number; go: number}> = {}, // the last car moved of each class
    next = followed(from.filter(({c}) => !c.hold));
  for (const c of [...R.cars].sort(
    sc ? (a, b) => behind(R, a) - behind(R, b) : (a, b) => totalOf(b) - totalOf(a) || a.num - b.num
  )) {
    if (c.dnf) continue;
    // standing still first (pits, then a spin); what is left of the step is driven, so long steps cost no extra time
    let d = R.t - prev;
    for (const k of ['pit', 'hold'] as const) {
      const used = Math.min(d, Math.max(0, c[k]));
      c[k] = Math.max(0, c[k] - used);
      d -= used;
    }
    if (d <= 0) {
      if (!sc) front[c.cls] = {c, d0: totalOf(c), go: 0};
      continue;
    }
    const held = sc ? 0 : Math.min(c.slow, d * SLOW),
      d0 = totalOf(c);
    c.slow -= held;
    let go = (d - held) / lapTime(R, c, H);
    if (sc) c.air = '';
    else go += wake(c, next.get(c), go);
    if (sc) {
      const gap = behind(R, c) + sc;
      if (c.wave) {
        go = Math.min(go, d / SC_PASS); // past the queue without rushing, all of them alike
        c.wave = gap > go;
      } else {
        // at the speed of the car ahead, easing into its place behind it; too close, it drops back without stopping
        const room = gap - last - SC_GAP;
        let max = Math.max(ahead * 0.6, ahead + (room - ahead) * Math.min(1, d / SC_CLOSE));
        if (waving && room < 0.1) max = Math.min(max, Math.max(ahead, sc * 1.1));
        go = Math.min(go, max);
        ahead = go;
        last = gap - go;
      }
    } else {
      c.wave = false;
      const o = front[c.cls],
        room = o ? o.d0 + o.go - d0 : 1; // laps to where the rival ahead is now
      const zone = flags(R, c, go);
      go -= zone * LOCAL_SLOW;
      if (o && go > room - FIGHT && (zone > 0 || c.dare > passF((go - o.go) / go)))
        go = Math.max(go * 0.8, Math.min(go, room - FIGHT));
      front[c.cls] = {c, d0, go};
    }
    c.dist += go;
    c.cont += d;
    c.driveT[c.driver] += d;
    if (c.me) {
      const w = R.wheel[c.driver];
      if (H.night(R.t)) w.night += d;
      if (rainAt(R, R.t)) w.rain += d;
      if (c.cont > 3600) w.stamina += d;
    }
    if (c.dist >= PIT_IN) c.in ??= comesIn(R, c);
    while (c.dist >= 1 && !c.dnf) {
      c.dist -= 1;
      const at = R.t - (c.dist / go) * d; // it crossed the line partway through the step
      if (c.lapAt >= 0 && (!c.best || at - c.lapAt < c.best)) c.best = at - c.lapAt;
      c.lapAt = at;
      onLap(R, c, H);
      crossed.push(c);
    }
  }
  holdPlaces(R, from);
  if (!sc) lapping(R, from);
  for (const c of crossed) contact(R, c, H); // now that they have all moved
  if (sc) {
    R.sc! += sc;
    if (
      R.caut.some(
        ([a, , short]) =>
          (prev < a + SC_WAVE && R.t >= a + SC_WAVE) || (!short && prev < a + SC_FINAL && R.t >= a + SC_FINAL)
      )
    )
      for (const cls of Object.keys(CLASSES)) {
        const [lead, ...rest] = order(R, cls).filter(c => !c.dnf);
        for (const c of rest) c.wave = behind(R, c) < behind(R, lead);
        if (R.me.wave && R.me.cls === cls)
          H.log('Race control waves us by: past the queue on the right, round to the back of it, and a lap regained.');
      }
  }
  const stuck = R.local.find(l => l.grows && R.t >= l.from + 120);
  if (stuck)
    caution(
      R,
      R.cars.find(c => c.num === stuck.num)!,
      'is still there',
      H
    );
  R.local = R.local.filter(l => R.t < l.to);
  globalEvents(R, prev, H);
  if (R.t >= RACE) finish(R);
  if (!R.me.dnf && (!R.hist.length || Math.floor(R.t / 600) > Math.floor(prev / 600)))
    R.hist.push([R.hist.length ? R.t : prev, order(R, R.me.cls).indexOf(R.me) + 1]);
}
/** Cars of another class or another lap passed in this step: both lose a little time. from = the field in the lap before it. */
function lapping(R: Race, from: {c: Car; at: number; d0: number}[]) {
  from.sort((a, b) => a.at - b.at || a.c.num - b.c.num);
  from.forEach((a, i) => {
    for (let j = 1; j < from.length; j++) {
      const b = from[(i + j) % from.length],
        gap = (((b.at - a.at) % 1) + 1) % 1; // laps from a forward to b
      if (gap > 0.03) break;
      if (gap + totalOf(b.c) - b.d0 >= totalOf(a.c) - a.d0) continue;
      if (a.c.cls === b.c.cls && Math.abs(a.d0 - b.d0) < 0.5) continue; // for the place: no blue flags
      a.c.slow += TRAFFIC[0] * rnd(R);
      b.c.slow += TRAFFIC[1] * rnd(R);
    }
  });
}
function finish(R: Race) {
  R.done = true;
  const c = R.me,
    bronze = bronzeTime(c);
  R.penalty = bronze !== null && bronze < BRONZE_MIN && !c.dnf;
  if (R.penalty) c.laps = Math.max(0, c.laps - 2);
}
