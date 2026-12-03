import {CLASSES, DRIVERS, KITS, RAT} from './data';
/* ================= save and state ================= */
export let save = {money: 150000, points: 0, base: null, team: '', boss: ''}; // team name, team principal; base: chosen city {n, cc, lat, lon, road, ap, apKm, code}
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
export const licLevel = () => (save.points >= 800 ? 2 : save.points >= 300 ? 1 : 0);
export const G = {
  dev: false,
  phase: 'paddock',
  step: !save.team ? 'team' : save.base ? 'class' : 'base',
  entered: false,
  mode: '',
  co: [],
  cls: 'GTD',
  picks: [2, 4, 6],
  livery: 0,
  trans: null,
  kit: 'M',
  preset: 'Balanced',
  unlock: false,
  view: 'track',
  cam: 'chase',
  trip: null,
  arrival: 0,
  late: false,
  extra: 0,
  menu: '',
  q: '', // base city search text
  armReset: 0, // time of the first restart tap (0 = not armed)
  showBoard: false,
  showMini: innerWidth > 760
};
export let R: any = null;
export const MULT = () => (G.dev ? 60 : 1);
const TZ = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short'
});
const sebParts = ms => {
  const o: Record<string, string> = {};
  for (const p of TZ.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
};
export const sebClock = ms => {
  const o = sebParts(ms);
  return `${o.hour}:${o.minute} ${o.timeZoneName}`;
};
export const sebHour = ms => {
  const o = sebParts(ms);
  return (+o.hour % 24) + +o.minute / 60;
};
export const nightF = h => (h >= 18.6 || h < 6.3 ? 1 : h > 17.4 ? (h - 17.4) / 1.2 : h < 7.3 ? 7.3 - h : 0);
export const duskF = h =>
  h > 16.8 && h < 18.8 ? 1 - Math.abs(h - 17.8) : h > 6 && h < 7.8 ? 0.6 - Math.abs(h - 6.9) * 0.6 : 0;
export const raceMs = t => R.startMs + t * 1000;
export const isNight = t => nightF(sebHour(raceMs(t))) > 0.5;
export const hm = sec =>
  sec >= 48 * 3600
    ? `${Math.floor(sec / 86400)} d ${Math.floor((sec % 86400) / 3600)} h`
    : `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
export let CATCHUP = false;
export const setCatchup = v => (CATCHUP = v);
export const setR = v => (R = v);
export const setSave = v => (save = v);
export function persistState() {
  try {
    localStorage.setItem(
      'pe-state',
      JSON.stringify({
        G: {
          dev: G.dev,
          phase: G.phase,
          cls: G.cls,
          picks: G.picks,
          livery: G.livery,
          step: G.step,
          entered: G.entered,
          mode: G.mode,
          co: G.co,
          kit: G.kit,
          preset: G.preset,
          trip: G.trip,
          arrival: G.arrival,
          extra: G.extra
        },
        R: R ? Object.assign({}, R, {me: undefined}) : null
      })
    );
  } catch (e) {}
}

/* ================= rules and costs ================= */
export function lineupError(cls, rs) {
  if (rs.length !== 3) return `Pick ${3 - rs.length} more driver${3 - rs.length === 1 ? '' : 's'}`;
  const c = r => rs.filter(x => x === r).length;
  if (cls === 'GTD PRO' && (c('Silver') || c('Bronze'))) return 'GTD PRO: Gold and Platinum only';
  if ((cls === 'LMP2' || cls === 'GTD') && !c('Bronze')) return cls + ': a Bronze driver is missing';
  if (cls === 'GTD' && c('Platinum') > 1) return 'GTD: one Platinum at most';
  return '';
}
const driverCost = () => G.picks.reduce((s, i) => s + RAT[DRIVERS[i].r].cost, 0);
export const kitObj = () => KITS.find(k => k.id === G.kit);
export const entryCost = () => CLASSES[G.cls].fee + driverCost(); // paid when entering the race
export const shipCost = () => kitObj().cost + (G.trans ? G.trans.cost : 0); // paid when shipping
export const canStep = k => {
  const b = !!save.base,
    ok =
      b &&
      !lineupError(
        G.cls,
        G.picks.map(i => DRIVERS[i].r)
      );
  return {
    team: !G.entered,
    base: !!save.team && !G.entered,
    class: b && !G.entered,
    drivers: b && !G.entered,
    entry: ok,
    kit: G.entered,
    transport: G.entered
  }[k];
};
