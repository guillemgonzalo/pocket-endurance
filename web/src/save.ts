import {CLASSES, DRIVERS, KITS, RAT, nightF, type Base, type Trans} from './data';
import {SESSIONS, skill, type Progress, type SkillKey} from './rules';
import type {GameRace} from './sim';
export {nightF};
/* ================= save and state ================= */
export type Save = {
  money: number;
  points: number;
  base: Base | null;
  team: string;
  boss: string; // team principal
  drivers?: Record<string, Progress>; // what each driver has learned with the team, by name
};
export let save: Save = {money: 150000, points: 0, base: null, team: '', boss: ''};
try {
  const s = JSON.parse(localStorage.getItem('pe-save') || 'null');
  if (s && typeof s.money === 'number' && (s.base ? typeof s.base === 'object' : s.team)) save = Object.assign(save, s);
  else {
    localStorage.removeItem('pe-save');
    localStorage.removeItem('pe-state');
  } // old save (fixed BCN/CLT bases): start from scratch
} catch (e) {}
export const persist = () => {
  try {
    localStorage.setItem('pe-save', JSON.stringify(save));
  } catch (e) {}
};
/** Driver i with the skill points won racing for the team. */
export const driverOf = (i: number) => {
  const d = DRIVERS[i],
    up = save.drivers?.[d.n]?.up,
    v = (k: SkillKey) => skill(d, k) + (up?.[k] || 0);
  return {...d, night: v('night'), rain: v('rain'), stamina: v('stamina')};
};
export const licLevel = () => (save.points >= 800 ? 2 : save.points >= 300 ? 1 : 0);
/** The cargo on its way: progress 0-1, length, start; event = a travel incident will be offered (a storm in the live
    weather at that point brings one anyway); asked = the point has been checked. */
export type Trip = {
  p: number;
  hours: number;
  startMs: number;
  sent?: number; // real time it left: Skip trip moves startMs, the race weekend still counts the whole trip
  event: boolean;
  at?: number; // by road, where the incident check comes (0-1); by air it is the landing
  asked: boolean;
  road: boolean;
  jump?: boolean;
  wind?: Record<string, number | null>; // by air: the wind at each airport as it left (degrees from), for the runways
};
/** The race weekend, from the car's arrival to the start. Its clock runs in real time from `at` (real) = `from` (at the
    circuit) and jumps when the player skips ahead. */
export type Weekend = {
  start: number; // green flag, circuit clock
  from: number;
  at: number;
  seed: number; // rivals, grid and weather: qualifying already shows the cars of the race
  done: number; // sessions over (SESSIONS)
  missed: number; // of them, the ones before the car got there
  work: string[]; // PREP of each practice, '' = missed
};
export const intro = () => G.phase === 'paddock' && G.step === 'team'; // new game: the car under the "New team" card, no globe
export const showroom = () => !!G.garage || (G.phase === 'paddock' && (G.step === 'team' || G.step === 'class')); // the garage scene instead of the globe
export const G = {
  dev: false,
  phase: 'paddock',
  step: !save.team ? 'team' : save.base?.site ? 'class' : 'base',
  cand: -1, // Base step: the city tapped once (CITIES.c index), not yet chosen: tap it again or Continue
  site: false, // Base step, second part: the 3D map of the base city (site.ts)
  leg: -1, // Transport step: the leg the route map frames (routemap.ts), -1 = the whole trip
  tripMap: '3d', // trip: '3d' = the truck on the city map (the globe while flying), '2d' = the route map (routemap.ts)
  stop: false, // trip by air: the cargo has landed at Orlando with an incident open, shown on its 3D map (site.ts)
  entered: false,
  mode: '',
  co: [] as string[],
  rt: [] as number[], // Transport step: the road route picked for each truck leg (roadsOf index) // hired company of each leg
  apFrom: '', // by air: the departure airport picked ('' = the base's own) and the arrival one ('' = the circuit's)
  apTo: '',
  cls: 'GTD',
  car: 0, // chassis of the class (CHASSIS)
  picks: [2, 4, 6],
  livery: 0,
  part: 0, // Class step: which part shows (ui.ts CLASS_PARTS: class, chassis, livery), not saved
  garage: '' as '' | 'car' | 'truck', // GARAGE (menu): the vehicle on the turntable, not saved
  trans: null as Trans | null,
  kit: 'M',
  preset: 'Balanced',
  unlock: false,
  view: 'track',
  cam: 'chase',
  ring: false, // MAP view: the lap as a circle (ui.ts ringSVG) instead of the layout
  trip: null as Trip | null,
  arrival: 0,
  start: 0, // green flag of the race the cargo was sent to (0 = none yet)
  wk: null as Weekend | null,
  late: false,
  extra: 0,
  menu: '',
  q: '', // base city search text
  armReset: 0, // time of the first restart tap (0 = not armed)
  showBoard: '' as '' | 'board' | 'wall', // race: the side panel's screen, standings or pit wall
  wallStop: -1, // pit wall: the planned stop open for editing (stop number), not saved
  showMini: innerWidth > 760,
  sideOff: false // side panel folded away (the tab on its edge); always open on load
};
export let R: GameRace = null!; // the race in progress (sim.ts startRace), null outside one
export const MULT = () => (G.dev ? 60 : 1);
const GREEN = 10 + 10 / 60; // the 12 Hours of Sebring start at 10:10 (IMSA, 2026)
const TZ = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short'
});
const sebParts = (ms: number) => {
  const o: Record<string, string> = {};
  for (const p of TZ.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
};
export const sebClock = (ms: number) => {
  const o = sebParts(ms);
  return `${o.hour}:${o.minute} ${o.timeZoneName}`;
};
export const sebHour = (ms: number) => {
  const o = sebParts(ms);
  return (+o.hour % 24) + +o.minute / 60;
};
export const duskF = (h: number) =>
  h > 16.8 && h < 18.8 ? 1 - Math.abs(h - 17.8) : h > 6 && h < 7.8 ? 0.6 - Math.abs(h - 6.9) * 0.6 : 0;
/** The first 10:10 in Florida that leaves time for every session after `ms`. */
export const nextStart = (ms: number) => {
  let t = Math.ceil(ms / 60000) * 60000 - SESSIONS[0].from * 3600000;
  t += ((GREEN - sebHour(t) + 24) % 24) * 3600000;
  t += (GREEN - sebHour(t)) * 3600000; // the clocks changed in between
  return Math.round(t / 60000) * 60000;
};
export const wkNow = () => (G.wk ? G.wk.from + (Date.now() - G.wk.at) * MULT() : Date.now());
/** Moves the weekend's clock to `ms` (skip), or keeps it where it is when the speed changes (Time ×60). */
export const setWk = (ms: number) => Object.assign(G.wk!, {from: ms, at: Date.now()});
export const raceMs = (t: number) => (R.clock ?? R.startMs) + t * 1000;
export const isNight = (t: number) => nightF(sebHour(raceMs(t))) > 0.5;
export const hm = (sec: number) =>
  sec >= 48 * 3600
    ? `${Math.floor(sec / 86400)} d ${Math.floor((sec % 86400) / 3600)} h`
    : `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
export let CATCHUP = false;
export const setCatchup = (v: boolean) => (CATCHUP = v);
export const setR = (v: any) => (R = v);
export const setSave = (v: Save) => (save = v);
export function persistState() {
  try {
    localStorage.setItem(
      'pe-state',
      JSON.stringify({
        G: {
          dev: G.dev,
          phase: G.phase,
          cls: G.cls,
          car: G.car,
          picks: G.picks,
          livery: G.livery,
          step: G.step,
          entered: G.entered,
          mode: G.mode,
          co: G.co,
          rt: G.rt,
          apFrom: G.apFrom,
          apTo: G.apTo,
          kit: G.kit,
          preset: G.preset,
          trip: G.trip,
          arrival: G.arrival,
          start: G.start,
          wk: G.wk,
          extra: G.extra
        },
        R: R ? Object.assign({}, R, {me: undefined}) : null
      })
    );
  } catch (e) {}
}

/* ================= rules and costs ================= */
export function lineupError(cls: string, rs: string[]) {
  if (rs.length !== 3) return `Pick ${3 - rs.length} more driver${3 - rs.length === 1 ? '' : 's'}`;
  const c = (r: string) => rs.filter(x => x === r).length;
  if (cls === 'GTD PRO' && (c('Silver') || c('Bronze'))) return 'GTD PRO: Gold and Platinum only';
  if ((cls === 'LMP2' || cls === 'GTD') && !c('Bronze')) return cls + ': a Bronze driver is missing';
  if (cls === 'GTD' && c('Platinum') > 1) return 'GTD: one Platinum at most';
  return '';
}
const driverCost = () => G.picks.reduce((s, i) => s + RAT[DRIVERS[i].r].cost, 0);
export const kitObj = () => KITS.find(k => k.id === G.kit) || KITS[1];
export const entryCost = () => CLASSES[G.cls].fee + driverCost(); // paid when entering the race
export const shipCost = () => kitObj().cost + (G.trans ? G.trans.cost : 0); // paid when shipping
export const canStep = (k: string) => {
  const b = !!save.base?.site, // the city alone is not enough: the facilities must be placed on its map
    ok =
      b &&
      !lineupError(
        G.cls,
        G.picks.map(i => DRIVERS[i].r)
      );
  return (
    {
      team: !G.entered,
      base: !!save.team && !G.entered,
      class: b && !G.entered,
      drivers: b && !G.entered,
      entry: ok,
      kit: G.entered,
      transport: G.entered
    } as Record<string, boolean>
  )[k];
};
