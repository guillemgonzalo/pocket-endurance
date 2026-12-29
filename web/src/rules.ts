/* Race rules and balance numbers, shared by the game and the balance simulator (scripts/sim.ts).
   No imports and no DOM here: Node runs this file as is. Keep the numbers in sync with the design document. */
/** A table looked up by any string key (class, rating, preset, company id…). */
export const table = <T>(o: Record<string, T>) => o;
export const RACE = 12 * 3600,
  LAST = 11 * 3600;
const GT3_CAR = {base: 122, tank: 26}; // GTD PRO and GTD race the same cars: only the drivers make the difference
export const CLASSES = table({
  GTP: {
    base: 108.5,
    tank: 28,
    cars: 11,
    fee: 90000,
    lic: 2,
    mult: 2.5,
    tag: 't-red',
    col: '#ff5a5f',
    short: 'GTP',
    desc: 'Hybrid prototype · 11 cars'
  },
  LMP2: {
    base: 111.5,
    tank: 30,
    cars: 12,
    fee: 50000,
    lic: 1,
    mult: 1.5,
    tag: 't-blue',
    col: '#5aa9ff',
    short: 'LMP2',
    desc: 'Privateer ORECA · 12 cars'
  },
  'GTD PRO': {
    ...GT3_CAR,
    cars: 13,
    fee: 50000,
    lic: 1,
    mult: 1.5,
    tag: 't-amber',
    col: '#ffb340',
    short: 'PRO',
    desc: 'All-pro GT3 · 13 cars'
  },
  GTD: {
    ...GT3_CAR,
    cars: 19,
    fee: 20000,
    lic: 0,
    mult: 1,
    tag: 't-green',
    col: '#4fd17a',
    short: 'GTD',
    desc: 'Pro-am GT3 · 19 cars'
  }
});
export const RAT = table({
  Platinum: {pace: 0.992, err: 0.0008, cost: 15000, tag: 't-grey', s: 'PLAT'},
  Gold: {pace: 0.996, err: 0.0012, cost: 9000, tag: 't-amber', s: 'GOLD'},
  Silver: {pace: 1, err: 0.002, cost: 5000, tag: 't-blue', s: 'SILV'},
  Bronze: {pace: 1.015, err: 0.004, cost: -3000, tag: 't-red', s: 'BRNZ'}
});
export const PRESETS = table({
  Speed: {
    pace: 0.995,
    tyre: 1.3,
    fuel: 1.08,
    fail: 2,
    tag: 't-red',
    s: 'SPD',
    txt: '+0.5% pace · tyres ×1.3 · fuel ×1.08',
    ch: [
      ['r', 'Failures ×2'],
      ['r', 'Suspension over bumps']
    ]
  },
  Balanced: {
    pace: 1,
    tyre: 1,
    fuel: 1,
    fail: 1,
    tag: 't-grey',
    s: 'BAL',
    txt: 'No extra advantages or risks',
    ch: [] as string[][]
  },
  Endurance: {
    pace: 1.003,
    tyre: 0.8,
    fuel: 0.9,
    fail: 0.4,
    tag: 't-green',
    s: 'END',
    txt: '−0.3% pace · tyres ×0.8 · fuel ×0.9',
    ch: [['g', 'Failures ×0.4']]
  }
});
/** Race weekend: the sessions before the 12 hours, in hours from the green flag (10:10 in Florida). The practices are at
    their real times; qualifying is on race morning so that nobody waits a third day. */
export const SESSIONS: {n: string; from: number; to: number}[] = [
  {n: 'Practice', from: -(18 + 10 / 60), to: -(16 + 25 / 60)}, // 16:00-17:45
  {n: 'Night practice', from: -(14 + 25 / 60), to: -(12 + 55 / 60)}, // 19:45-21:15
  {n: 'Qualifying', from: -(1 + 40 / 60), to: -(1 + 25 / 60)} // 08:30-08:45
];
export const QUALI = SESSIONS.length - 1; // the last one; the rest are practices
/** What the team can work on in each practice: lap time ×, tyre wear ×, failures ×, for the whole race. */
export const PREP = table({
  pace: {n: 'Setup', pace: 0.9994, tyre: 1, fail: 1, txt: 'laps 0.06 % faster'},
  tyres: {n: 'Long runs', pace: 1, tyre: 0.92, fail: 1, txt: 'tyre wear −8 %'},
  checks: {n: 'Checks', pace: 1, tyre: 1, fail: 0.4, txt: 'failures ×0.4'}
});
/** The practices' work together; one missed ('') brings nothing. */
export const prepOf = (work: string[] = []) => {
  const w = {pace: 1, tyre: 1, fail: 1};
  for (const p of work.map(k => PREP[k]).filter(Boolean))
    for (const k of ['pace', 'tyre', 'fail'] as const) w[k] *= p[k];
  return w;
};
/** Chassis of each class (fictional makes; 3D model in web/public/models/vehicles/race/<file>.glb). Small trade-offs on top of the
    preset: pace (lap time ×), tyre wear ×, fuel use ×, failures ×. AI cars get them in turn, the player picks one. */
const ch = (name: string, file: string, pace: number, tyre: number, fuel: number, fail: number) => ({
  name,
  file,
  pace,
  tyre,
  fuel,
  fail
});
const GT3 = [
  ch('Brenner M4 GT', 'gt3', 0.999, 1, 1, 1),
  ch('Falke 92 GT', 'gt3_2', 0.9995, 1.08, 1, 1.1),
  ch('Stallion GT', 'gt3_3', 1.001, 1, 0.94, 1),
  ch('Sternwerk GT', 'gt3_4', 0.999, 0.92, 1.02, 0.85),
  ch('Cavallo C6 GT', 'gt3_5', 0.997, 1.05, 1.05, 1.25)
];
export const CHASSIS = table({
  GTP: [
    ch('Calder V-R', 'gtp', 1, 1, 1, 1),
    ch('Brenner M8 Hybrid', 'gtp_2', 0.998, 1.05, 1.04, 1.15),
    ch('Toro SC6', 'gtp_3', 0.998, 1.1, 1.05, 1.3),
    ch('Arkon RX-6', 'gtp_4', 1.002, 0.92, 0.95, 1),
    ch('Falke F9', 'gtp_5', 1.001, 0.95, 1, 0.7)
  ],
  LMP2: [ch('Kestrel KA1', 'lmp2', 1, 1, 1, 1)], // spec class: one chassis for all
  'GTD PRO': GT3,
  GTD: GT3
});
export const chassisOf = (c: {cls: string; car: number}) => CHASSIS[c.cls][c.car] || CHASSIS[c.cls][0];
export const TYRE_LIFE = 45, // laps of a set of slicks with the Balanced preset
  TYRE_DEG = 0.0006, // pace loss per lap of tyre use
  FAIL_PER_LAP = 0.0002, // terminal failure per lap (Balanced)
  SC_LAP = 220, // lap time of the safety car, seconds (about 100 km/h)
  SC_CATCH = 1.15, // lap time of a car catching its queue, × class base
  SC_GAP = 0.0025, // laps between two cars in the queue
  SC_WAVE = 240, // seconds from the start until the lapped cars ahead of their class leader are waved round
  SC_OPEN = [300, 520, 740], // and until the pits open: a lap for GTP and LMP2, one for the GT cars, then for all
  SC_FINAL = 750, // and until the last wave-by; all this only in a standard yellow (IMSA 46.3)
  SHORT_START = 1800, // a yellow this soon after the start is a short one: pits closed until the green
  SHORT_AGAIN = 900, // also the first one this soon after a restart
  NO_STANDARD = 1800, // and all of them this close to the flag
  FCY_DAMAGE = 0.4, // from this damage on, a car in the wall brings out the safety car; under it, a local yellow does
  LOCAL_SLOW = 0.15, // share of its speed a car loses past a local yellow
  LOCAL_GAP = 0.0012, // laps kept there to the car ahead, ≈ 7 m
  LOCAL_ZONE = [0.025, 0.008], // laps before and after the trouble with the flags out: no passing
  SPLASH = 0.15, // share of a tank a car may take with the pits closed (IMSA: six seconds)
  SC_PASS = 170, // lap time of a car waved past the queue, seconds
  SC_CLOSE = 8, // seconds a car takes to close most of the hole ahead of it in the queue
  SC_SAVE = 42; // seconds a stop behind the safety car saves: 65 % of the pit lane (measured: sim --yellow, 43 ± 22 with the pits closed at first)
export const TRAFFIC = [0.8, 0.6], // seconds lost at most by a car lapping another, and by the one it laps
  SLOW = 0.04, // share of its speed a car held up by others loses until it has paid those seconds
  FIGHT = 0.003, // laps a car stays behind a rival of its class it cannot pass (0.4 s)
  NEAR = 0.016, // laps between two cars fighting for a place (2 s)
  CLOSE = 0.008, // laps behind another car, whatever its class, from where a driver can run into it (1 s)
  TOUCH = 1, // chance of that each lap, × the driver's chance of a mistake
  WALLED = 0.07; // share of the mistakes made alone that end against a wall
/** Following another car: on the straights its slipstream pulls, in the fast corners its dirty air takes grip away. Shares
    of the lap, the same for every class (measured on the racing lines): in the slow corners nothing changes. */
export const STRAIGHTS = [
    [-0.045, 0.035], // start and finish
    [0.255, 0.3],
    [0.4, 0.45],
    [0.59, 0.64],
    [0.76, 0.88], // Ullman
    [0.955, 1.035]
  ],
  FAST = [
    [0.04, 0.08],
    [0.22, 0.25],
    [0.36, 0.4],
    [0.5, 0.54],
    [0.64, 0.71],
    [0.94, 0.955],
    [1.04, 1.08]
  ],
  WAKE = 1.5, // seconds behind another car where its air stops mattering
  TOW = 0.02, // share of speed won on a straight right behind another car
  GT_WAKE = 1.25, // and × that behind a GT, taller and wider than a prototype
  DIRTY = {GTP: 0.03, LMP2: 0.03, 'GTD PRO': 0.02, GTD: 0.02} as Record<string, number>, // share lost in a fast corner there, by class
  TOW_FUEL = 0.1, // fuel saved in a tow, share
  DIRTY_TYRE = 0.4; // and more tyre wear in dirty air
/** Chance, each lap, of getting past a rival of the class; d = how much faster, as a share of its speed. */
export const passF = (d: number) => (d > 0.2 ? 1 : Math.max(0.1, Math.min(0.8, 0.2 + 40 * d)));
/** How dark it is at an hour of the day at the circuit, 0-1; over 0.5 counts as night driving. */
export const nightF = (h: number) => (h >= 18.6 || h < 6.3 ? 1 : h > 17.4 ? (h - 17.4) / 1.2 : h < 7.3 ? 7.3 - h : 0);
/** The pace the pit wall asks for: lap time ×, fuel and tyre use ×, driver errors × and failures ×. */
export const PACES = table({
  save: {n: 'Save', pace: 1.005, fuel: 0.92, tyre: 0.8, err: 0.7, fail: 0.8},
  normal: {n: 'Normal', pace: 1, fuel: 1, tyre: 1, err: 1, fail: 1},
  push: {n: 'Push', pace: 0.996, fuel: 1.05, tyre: 1.2, err: 2, fail: 1.3}
});
/** Dry tyres: lap time × and wear ×. GTP and LMP2 choose; the GT classes run a single slick. */
export const TYRES = table({
  soft: {n: 'Soft', pace: 0.996, wear: 1.5},
  medium: {n: 'Medium', pace: 1, wear: 1},
  hard: {n: 'Hard', pace: 1.001, wear: 0.6},
  slick: {n: 'Slick', pace: 1, wear: 1}
});
export const tyresOf = (cls: string) => (cls.startsWith('GTD') ? ['slick'] : ['soft', 'medium', 'hard']);
export const MAX_DRIVE = 4 * 3600; // longest a driver may stay at the wheel without a break
/** What a driver is good at, 1-5 (3 = average, also when missing: races saved before the skills existed). */
export type Skills = {night?: number; rain?: number; stamina?: number};
export const skill = (d: Skills, k: keyof Skills) => d[k] ?? 3;
/** Lap time × and errors × of a driver in the dark and in the rain. */
export const nightOf = (d: Skills) => ({
  pace: 1.005 + 0.0015 * (3 - skill(d, 'night')),
  err: 1.3 + 0.2 * (3 - skill(d, 'night'))
});
export const rainOf = (d: Skills) => ({
  pace: 1 + 0.003 * (3 - skill(d, 'rain')),
  err: 1 + 0.25 * (3 - skill(d, 'rain'))
});
/** Hours a driver stays fresh without a break, and how tired they are after `sec` seconds: 0 fresh, +1 for each hour more.
    Each of those costs TIRED_PACE of lap time and TIRED_ERR more errors. */
export const freshH = (d: Skills) => 0.5 + 0.25 * skill(d, 'stamina');
export const tiredOf = (d: Skills, sec: number) => Math.max(0, sec / 3600 - freshH(d));
export const TIRED_PACE = 0.003,
  TIRED_ERR = 0.5;
/** What a driver has learned with the team: hours at the wheel since the last point, what they were spent on, and the
    points won in each skill. */
export type SkillKey = keyof Skills;
export type Use = Record<SkillKey, number>;
export type Progress = {h: number; use: Use; up: Use};
export const noUse = (): Use => ({night: 0, rain: 0, stamina: 0});
export const LEARN_H = 8, // hours at the wheel for one more point
  LEARN: Use = {night: 1, rain: 3, stamina: 1}; // rain is rare: its hours teach more
/** After a race: sec = seconds at the wheel, use = of them in the dark, in the rain and beyond the first hour without
    a break. Every LEARN_H hours the skill used the most goes up a point, to 5 at most. */
export function learn(d: Skills, was: Progress | undefined, sec: number, use: Use) {
  const p: Progress = was ? {h: was.h, use: {...was.use}, up: {...was.up}} : {h: 0, use: noUse(), up: noUse()},
    keys = Object.keys(LEARN) as SkillKey[],
    gained: SkillKey[] = [];
  p.h += sec / 3600;
  for (const k of keys) p.use[k] += (use[k] / 3600) * LEARN[k];
  while (p.h >= LEARN_H) {
    const [best] = keys.filter(k => skill(d, k) + p.up[k] < 5).sort((a, b) => p.use[b] - p.use[a]);
    if (!best)
      p.h = 0; // nothing left to learn
    else {
      p.h -= LEARN_H;
      p.up[best]++;
      p.use = noUse();
      gained.push(best);
    }
  }
  return {p, gained};
}
export const DAMAGE_COST = 10000, // credits for each time the car is damaged, × the class's prize multiplier
  WRECK_COST = 30000, // and for a retirement
  SAFE_MONEY = 60000; // the insurance pays what would leave the team with less: enough to enter another GTD race
/** The repair bill after a race; money = what the team has, the prize included. */
export function repairBill(cls: string, hits: number, dnf: boolean, money: number) {
  const full = Math.round((hits * DAMAGE_COST + (dnf ? WRECK_COST : 0)) * CLASSES[cls].mult);
  return {full, paid: Math.min(full, Math.max(0, money - SAFE_MONEY))};
}
/** Damage goes from 0 (none) to 1: under 0.5 the bodywork is only dented, from there a part hangs, from 0.75 it comes off. */
export const HANGS = 0.5,
  COMES_OFF = 0.75,
  DAMAGE_PACE = 0.03, // share of a lap lost with damage 1; under 1 % for most contacts, up to 3 % for a hard crash
  BRITTLE = 0.37, // parts break easily: a blow v (0..1) damages the part it hits by v ** BRITTLE; the pace it costs is still v
  LIGHT = 0.3; // under this, a car is only scuffed: nobody is asked what to do and there is no bill
/** Spare parts by what they are for: the bodywork, and what breaks under it (MECH). Dents need none. */
export type Spares = {body: number; mech: number};
export const sparesText = (k: Spares) => `${k.body} bodywork, ${k.mech} mechanical`;
/** What a hard blow breaks under the bodywork: how hard it has to be, and what is lost to it, as DAMAGE_PACE. */
export const MECH: Record<string, {n: string; from: number; pace: number}> = {
  steering: {n: 'Steering', from: 0.2, pace: 0.06},
  suspension: {n: 'Suspension', from: 0.3, pace: 0.07}
};
/** Seconds in the pits to change it: 3 to 4 minutes. */
export const mechTime = (bad: number) => 120 + 120 * bad;
/** The parts a car is cut into, by the names in the models (.glb): what the player reads, the ground it covers [from x, to x,
    from z, to z] (model metres: front −x, left +z) and how much of a blow there it takes. */
export const PART: Record<string, {n: string; box: number[]; soft: number}> = {
  bumper_f: {n: 'Front bumper', box: [-2.5, -1.6, -1, 1], soft: 1},
  nose: {n: 'Nose', box: [-2.5, -1, -1, 1], soft: 1},
  hood: {n: 'Hood', box: [-2.3, -0.9, -0.7, 0.7], soft: 0.6},
  fender_fl: {n: 'Left front fender', box: [-2.1, -0.7, 0.5, 1], soft: 0.75},
  fender_fr: {n: 'Right front fender', box: [-2.1, -0.7, -1, -0.5], soft: 0.75},
  mirror_l: {n: 'Left mirror', box: [-0.9, -0.5, 0.8, 1], soft: 0.6},
  mirror_r: {n: 'Right mirror', box: [-0.9, -0.5, -1, -0.8], soft: 0.6},
  door_l: {n: 'Left door', box: [-0.7, 0.7, 0.7, 1], soft: 1},
  door_r: {n: 'Right door', box: [-0.7, 0.7, -1, -0.7], soft: 1},
  pod_l: {n: 'Left sidepod', box: [-1.2, 1.2, 0.4, 1], soft: 0.9},
  pod_r: {n: 'Right sidepod', box: [-1.2, 1.2, -1, -0.4], soft: 0.9},
  cover: {n: 'Engine cover', box: [0.2, 1.9, -0.6, 0.6], soft: 0.5},
  tail: {n: 'Tail', box: [1.2, 2.4, -1, 1], soft: 1},
  bumper_r: {n: 'Rear bumper', box: [1.2, 2.4, -1, 1], soft: 1},
  wing: {n: 'Rear wing', box: [2, 2.5, -0.9, 0.9], soft: 0.6}
};
const GT_PARTS = 'bumper_f hood fender_fl fender_fr mirror_l mirror_r door_l door_r bumper_r wing'.split(' '),
  PROTO_PARTS = 'nose mirror_l mirror_r pod_l pod_r cover tail wing'.split(' '),
  WITHOUT: Record<string, string[]> = {gtp_4: ['mirror_l', 'mirror_r']};
/** The parts a model is cut into, but for its shell. */
export const partsOf = (file: string) =>
  (file.startsWith('gt3') ? GT_PARTS : PROTO_PARTS).filter(p => !WITHOUT[file]?.includes(p));
const DENT = 0.7; // metres around a blow that it bends
/** What a blow at a point does to each part, 0..1: only what is near enough to be seen bent. */
export function spread(parts: string[], x: number, z: number, hard: number) {
  const out: Record<string, number> = {};
  for (const p of parts) {
    const {box, soft} = PART[p],
      far = Math.hypot(Math.max(box[0] - x, 0, x - box[1]), Math.max(box[2] - z, 0, z - box[3])),
      v = Math.round(100 * hard * soft * Math.max(0, 1 - far / DENT)) / 100;
    if (v > 0.02) out[p] = v;
  }
  return out;
}
/** Seconds in the pits to repair damage: 45 for a dent, 135 with a part to replace. */
export const repairTime = (damage: number) => (damage ? 30 + 105 * damage : 0);
export const JAM = 40, // more seconds in a stop in the first 5 minutes of rain: the whole field is in the pit lane
  RAIN_WIN = 35, // wets fitted before the rain: seconds won if it comes and lost if not (measured: sim --rain)
  RAIN_LOSS = 160;
/** Seconds of each job of a stop; fuel = share of a full tank, repair = seconds (toFix() in race.ts). */
export const pitJobs = (fuel: number, tyres: boolean, change: boolean, repair: number) => ({
  fuel: 40 * fuel,
  tyres: tyres ? 20 : 0,
  driver: change ? 25 : 0,
  repair
});
export type Jobs = ReturnType<typeof pitJobs>;
/** Fuel, tyres and driver go on at the same time (IMSA allows it), repairs after them. */
export const workTime = (j: Jobs) => Math.max(j.fuel, j.tyres, j.driver) + j.repair;
/** Share of the lap where a car commits to its stop, just before the pit entry: a call after it waits for the next lap. */
export const PIT_IN = 0.93;
/** Seconds lost in a stop: the pit lane (cheaper under yellow) and the work. */
export const pitTime = (yellow: boolean, j: Jobs) => 65 * (yellow ? 0.35 : 1) + workTime(j);
/** [credits, licence points] for a class position. */
export function prizeFor(pos: number, dnf: boolean, cls: string) {
  if (dnf) return [0, 0];
  const t =
    [
      [150000, 250],
      [110000, 220],
      [85000, 200]
    ][pos - 1] || (pos <= 6 ? [60000, 80] : pos <= 10 ? [45000, 80] : [20000, 30]);
  return [Math.round(t[0] * CLASSES[cls].mult), t[1]];
}
