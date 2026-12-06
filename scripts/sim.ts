/* Pocket Endurance - 12 Hours of Sebring balance simulator.

   Simulates the race lap by lap for 55 cars (11 GTP, 12 LMP2, 13 GTD PRO, 19 GTD) with the game's
   rules (web/src/rules.ts): presets, driver ratings, weather, safety cars, failures and the alerts
   with their option A (risky) and B (safe, the default).

   npm run sim                     one race with a summary
   npm run sim -- --runs 300       balance Monte Carlo
   npm run sim -- --seed 7         reproducible race
   npm run sim -- --options 150    effect of each risky option */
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
  pitTime,
  prizeFor
} from '../web/src/rules.ts';

const NIGHT_FROM = 9.3 * 3600, // start 10:10 -> dark around 19:30
  CAUTION_RATE_H = 0.7; // safety cars per hour

/** Seeded RNG (mulberry32), so a seed always gives the same race. */
function rng(seed: number) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    r,
    uniform: (a: number, b: number) => a + (b - a) * r(),
    gauss: (mu: number, sd: number) => mu + sd * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()),
    expo: (rate: number) => -Math.log(1 - r()) / rate,
    pick: <T>(a: T[]) => a[Math.floor(r() * a.length)]
  };
}
type Rng = ReturnType<typeof rng>;

function weather(R: Rng) {
  const rain: number[][] = [],
    warnings: [number, boolean][] = [], // alert time, does it really rain
    cautions: number[][] = [];
  if (R.r() < 0.35) {
    const s = R.uniform(4, 9) * 3600;
    rain.push([s, s + R.uniform(30, 90) * 60]);
    warnings.push([s - 240, true]);
  }
  if (R.r() < 0.2) warnings.push([R.uniform(3, 10) * 3600, false]); // false alarm
  let t = R.expo(CAUTION_RATE_H / 3600);
  while (t < RACE) {
    const d = R.uniform(8, 15) * 60;
    cautions.push([t, t + d]);
    t += d + R.expo(CAUTION_RATE_H / 3600);
  }
  const at = (l: number[][], t: number) => l.findIndex(([a, b]) => a <= t && t < b);
  return {rain, warnings, cautions, raining: (t: number) => at(rain, t) >= 0, caution: (t: number) => at(cautions, t)};
}
type Weather = ReturnType<typeof weather>;

type Car = {
  num: number;
  cls: string;
  lineup: string[];
  preset: string;
  car: number; // chassis index in CHASSIS[cls]
  quality: number; // ±% team level
  player: boolean;
  policy: string; // safe, aggressive, or one option name: only that one risky
  laps: number;
  time: number;
  dnf: number | null;
  prompts: Map<string, number>;
  stops: number;
};

function lineupFor(cls: string, R: Rng) {
  if (cls === 'GTD PRO') return [0, 0, 0].map(() => R.pick(['Platinum', 'Gold']));
  if (cls === 'GTP') return [0, 0, 0].map(() => R.pick(['Platinum', 'Platinum', 'Gold']));
  if (cls === 'LMP2') return ['Bronze', R.pick(['Platinum', 'Gold', 'Silver']), R.pick(['Platinum', 'Gold', 'Silver'])];
  return ['Bronze', R.pick(['Platinum', 'Gold', 'Silver']), R.pick(['Gold', 'Silver'])]; // GTD: a Bronze, max. one Platinum
}

function grid(R: Rng, preset: string, policy: string, lineup: string[]) {
  const cars: Car[] = [];
  let num = 1;
  for (const [cls, c] of Object.entries(CLASSES))
    for (let i = 0; i < c.cars; i++) {
      const player = cls === 'GTD' && i === 0;
      cars.push({
        num: num++,
        cls,
        lineup: player ? lineup : lineupFor(cls, R),
        preset: player ? preset : R.pick(Object.keys(PRESETS)),
        car: i % CHASSIS[cls].length, // as in the game: chassis in turn
        quality: player ? 0 : R.gauss(0, 0.004),
        player,
        policy: player ? policy : 'safe',
        laps: 0,
        time: 0,
        dnf: null,
        prompts: new Map(),
        stops: 0
      });
    }
  return cars;
}

function runCar(car: Car, wx: Weather, R: Rng) {
  const c = CLASSES[car.cls],
    p = PRESETS[car.preset],
    h = CHASSIS[car.cls][car.car],
    aggressive = car.player && car.policy !== 'safe',
    only = car.player && car.policy !== 'safe' && car.policy !== 'aggressive' ? car.policy : null,
    A = (k: string) => aggressive && (only === null || only === k),
    tank = Math.floor(c.tank / p.fuel / h.fuel),
    life = TYRE_LIFE / p.tyre / h.tyre,
    prompt = (k: string) => car.prompts.set(k, (car.prompts.get(k) || 0) + 1),
    pit = (yellow: boolean, tyres: boolean, change: boolean, repair: boolean) => {
      car.stops++;
      return pitTime(yellow, tyres, change, repair);
    };
  let fuelLaps = 0,
    tyreLaps = 0,
    stint = 0,
    wets = false,
    damage = false,
    holdWets = -1,
    lastCaution = -1;
  const warned = new Set<number>();
  while (car.time < RACE) {
    const t = car.time,
      drv = RAT[car.lineup[Math.floor(stint / 2) % car.lineup.length]], // change every two stints (~100 min)
      rain = wx.raining(t),
      yellow = wx.caution(t) >= 0,
      night = t >= NIGHT_FROM;
    // player alerts before the lap
    if (car.player) {
      for (const [wt] of wx.warnings)
        if (wt <= t && !warned.has(wt)) {
          warned.add(wt);
          prompt('Rain in 10 min');
          if (A('rain') && !wets) {
            car.time += pit(yellow, true, false, false);
            wets = true;
            tyreLaps = fuelLaps = 0;
            stint++;
            holdWets = t + 15 * 60; // keeps wets for at least 15 min
          }
        }
      if (yellow && wx.caution(t) !== lastCaution) {
        lastCaution = wx.caution(t);
        prompt('Safety car');
        if (A('yellow') && fuelLaps >= tank * 0.5 && R.r() < 0.5) car.time -= 70; // stay out: 50% of gaining places at the restart
      }
      if (R.r() < 0.012) {
        prompt('Traffic');
        if (A('traffic')) {
          car.time -= 0.6;
          if (R.r() < 0.015) damage = true;
        } else car.time += 0.5;
      }
    }
    // lap time
    let lap = c.base * drv.pace * p.pace * h.pace * (1 + car.quality) * (1 + TYRE_DEG * tyreLaps * p.tyre * h.tyre);
    if (tyreLaps > life) lap *= 1.03;
    if (rain && !wets) lap *= 1.25;
    if (wets && !rain) lap *= 1.03;
    if (night) lap *= 1.005;
    if (damage) lap *= 1.01;
    if (A('lasthour') && t >= LAST) lap *= 0.997;
    if (yellow) lap = c.base * CAUTION_PACE;
    lap *= R.gauss(1, 0.003);
    // errors and failures
    let err = drv.err * (rain && !wets ? 4 : 1) * (night ? 1.3 : 1);
    if (A('lasthour') && t >= LAST) err *= 4;
    if (!yellow && R.r() < err) {
      lap += R.uniform(8, 20);
      if (R.r() < 0.1) {
        damage = true;
        if (car.player) prompt('Damage');
      }
    }
    if (car.preset === 'Speed' && R.r() < 0.0005) damage = true; // Sebring bumps and suspension
    if (tyreLaps > life && R.r() < 0.01) {
      lap += 90; // puncture
      tyreLaps = 0;
    }
    if (R.r() < FAIL_PER_LAP * p.fail * h.fail) {
      car.dnf = t;
      return;
    }
    car.time += lap;
    car.laps++;
    fuelLaps++;
    tyreLaps++;
    // pit or not
    const needTyres = (rain && !wets) || (wets && !rain && car.time > holdWets);
    let stop = fuelLaps >= tank + (A('fuel') ? 1 : 0) || needTyres;
    if (car.player && fuelLaps === tank - 1) prompt('Fuel for 1 lap');
    if (A('fuel') && fuelLaps === tank + 1 && R.r() < 0.05) car.time += 120; // out of fuel, crawls back
    const y2 = wx.caution(car.time) >= 0;
    if (y2 && fuelLaps >= tank * (A('yellow') ? 2 : 0.5)) stop = true; // safe option: pit under yellow if half the tank is used
    if (stop) {
      const change = needTyres || tyreLaps + tank > life || damage;
      car.time += pit(y2, change, stint % 2 === 1, damage);
      if (change) {
        tyreLaps = 0;
        wets = rain;
      }
      damage = false;
      fuelLaps = 0;
      stint++;
      if (car.player && tyreLaps > life * 0.9) prompt('Tyres at the limit');
      if (car.player && stint % 2 === 0) prompt('Tired driver');
    }
  }
  if (car.player) prompt('Final hour');
}

function race(seed: number, preset = 'Balanced', policy = 'safe', lineup = ['Gold', 'Silver', 'Bronze']) {
  const R = rng(seed),
    wx = weather(R),
    cars = grid(R, preset, policy, lineup);
  for (const car of cars) runCar(car, wx, R);
  const results: Record<string, Car[]> = {};
  for (const cls of Object.keys(CLASSES))
    results[cls] = cars
      .filter(c => c.cls === cls)
      .sort((a, b) => +(a.dnf !== null) - +(b.dnf !== null) || b.laps - a.laps || a.time - b.time);
  const me = cars.find(c => c.player)!;
  return {wx, cars, results, me, pos: results.GTD.indexOf(me) + 1};
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length,
  pct = (n: number, d: number) => `${Math.round((100 * n) / d)}%`.padStart(6),
  sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0),
  cr = (n: number) => (n < 0 ? '-' : '+') + Math.round(Math.abs(n)).toLocaleString('en-US') + ' cr',
  entryCost = (lineup: string[]) => CLASSES.GTD.fee + lineup.reduce((s, r) => s + RAT[r].cost, 0) + 12000 + 10000; // + transport + medium kit

function single(seed: number) {
  const {wx, results} = race(seed);
  console.log(`Race seed ${seed}: ${wx.cautions.length} safety cars, rain: ${wx.rain.length ? 'yes' : 'no'}`);
  for (const [cls, field] of Object.entries(results)) {
    const w = field[0];
    console.log(`\n${cls}: winner #${w.num} (${w.preset}) ${w.laps} laps, ${w.stops} stops`);
    for (const [i, car] of field.entries())
      if (car.player) {
        console.log(
          `  PLAYER #${car.num}: P${i + 1} of ${field.length}, ${car.dnf !== null ? 'RETIRED' : car.laps + ' laps'}, ` +
            `${car.stops} stops, alerts: ${sum(car.prompts)}`
        );
        for (const [k, v] of [...car.prompts].sort((a, b) => b[1] - a[1])) console.log(`    - ${k}: ${v}`);
      }
  }
}

function monteCarlo(runs: number) {
  console.log(`Monte Carlo: ${runs} races per configuration\n`);
  const cautions: number[] = [],
    dnfs: number[] = [],
    lapsWin: Record<string, number[]> = {},
    aiPos: Record<string, number[]> = {},
    chPos: Record<string, number[]> = {}; // class · chassis: share of the class field beaten (0 last, 1 first)
  let rain = 0;
  for (let s = 0; s < runs; s++) {
    const {wx, cars, results} = race(s);
    cautions.push(wx.cautions.length);
    rain += +!!wx.rain.length;
    dnfs.push(cars.filter(c => c.dnf !== null).length);
    for (const [cls, field] of Object.entries(results)) (lapsWin[cls] ||= []).push(field[0].laps);
    results.GTD.forEach((c, i) => c.player || (aiPos[c.preset] ||= []).push(i + 1));
    for (const [cls, field] of Object.entries(results))
      field.forEach(
        (c, i) => c.player || (chPos[cls + ' · ' + CHASSIS[cls][c.car].name] ||= []).push(1 - i / (field.length - 1))
      );
  }
  console.log(
    `Safety cars per race: mean ${mean(cautions).toFixed(1)} (min ${Math.min(...cautions)}, max ${Math.max(...cautions)})`
  );
  console.log(`Races with rain: ${Math.round((100 * rain) / runs)}%`);
  console.log(`Retirements per race: mean ${mean(dnfs).toFixed(1)} of 55`);
  for (const [cls, v] of Object.entries(lapsWin)) console.log(`${cls} winner laps: mean ${Math.round(mean(v))}`);
  console.log('\nAI chassis: share of the class beaten (0.50 = average)');
  for (const [k, v] of Object.entries(chPos))
    if (CHASSIS[k.split(' · ')[0]].length > 1) console.log(`  ${k.padEnd(28)} ${mean(v).toFixed(2)}`);
  console.log('\nAI mean GTD position by preset (19 cars):');
  for (const [k, v] of Object.entries(aiPos))
    console.log(
      `  ${k.padEnd(12)} ${mean(v).toFixed(1).padStart(5)}   wins ${((100 * v.filter(p => p === 1).length) / v.length).toFixed(1).padStart(4)}%`
    );
  console.log('\nPlayer in GTD (Gold + Silver + Bronze):');
  console.log('preset       policy      mean pos podium  top10    DNF alerts      mean profit');
  const cost = entryCost(['Gold', 'Silver', 'Bronze']);
  for (const preset of Object.keys(PRESETS))
    for (const policy of ['safe', 'aggressive']) {
      const pos: number[] = [],
        alerts: number[] = [],
        profit: number[] = [];
      let pods = 0,
        top10 = 0,
        out = 0;
      for (let s = 0; s < runs; s++) {
        const {me, pos: p} = race(s, preset, policy),
          ok = me.dnf === null;
        pos.push(p);
        pods += +(ok && p <= 3);
        top10 += +(ok && p <= 10);
        out += +!ok;
        alerts.push(sum(me.prompts));
        profit.push(prizeFor(p, !ok, 'GTD')[0] - cost);
      }
      console.log(
        `${preset.padEnd(12)} ${policy.padEnd(10)} ${mean(pos).toFixed(1).padStart(9)} ${pct(pods, runs)} ${pct(top10, runs)} ` +
          `${pct(out, runs)} ${mean(alerts).toFixed(1).padStart(6)} ${cr(mean(profit)).padStart(16)}`
      );
    }
  console.log(`\nPlayer entry cost: ${cost.toLocaleString('en-US')} cr (starting money 150,000 cr)`);
}

function options(runs: number) {
  console.log(`Effect of each option A on its own (${runs} races, Balanced preset)\n`);
  for (const pol of ['safe', 'aggressive', 'rain', 'traffic', 'yellow', 'lasthour', 'fuel']) {
    const pos = Array.from({length: runs}, (_, s) => race(s, 'Balanced', pol).pos),
      name = ({safe: 'all safe (B)', aggressive: 'all risky (A)'} as Record<string, string>)[pol] || pol;
    console.log(
      `  ${name.padEnd(20)} mean pos ${mean(pos).toFixed(2).padStart(5)}   podium ${pct(pos.filter(p => p <= 3).length, runs)}`
    );
  }
}

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
if (arg('options', 0)) options(arg('options', 0));
else if (arg('runs', 0)) monteCarlo(arg('runs', 0));
else single(arg('seed', 1));
