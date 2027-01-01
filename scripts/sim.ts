/* Pocket Endurance - 12 Hours of Sebring balance simulator.

   Runs whole races of 55 cars (11 GTP, 12 LMP2, 13 GTD PRO, 19 GTD) on the game's own engine
   (web/src/race.ts, numbers in rules.ts), answering the alerts with a policy: option A (risky),
   B (safe, the default) or smart (the one that costs less by the seconds the alert shows).

   npm run sim                     one race with a summary
   npm run sim -- --runs 300       balance Monte Carlo
   npm run sim -- --seed 7         reproducible race
   npm run sim -- --options 150    effect of each option and of deciding well
   npm run sim -- --rain 150       seconds won and lost by fitting wets before the rain
   npm run sim -- --yellow 300     seconds won by stopping behind the safety car, by fuel used
   npm run sim -- --plans 150      effect of each pace and tyre, in GTP and GTD
   npm run sim -- --practice 150   what each practice programme is worth */
import {availableParallelism, setPriority} from 'node:os';
import {Worker, isMainThread, parentPort} from 'node:worker_threads';
import {
  CHASSIS,
  CLASSES,
  LEARN_H,
  PACES,
  PIT_IN,
  PREP,
  PRESETS,
  RAT,
  learn,
  nightF,
  noUse,
  prepOf,
  prizeFor,
  repairBill,
  repairTime,
  tyresOf,
  type Skills,
  type Spares,
  RACE
} from '../web/src/rules.ts';
import {
  contact,
  scuff,
  wake,
  toFix,
  forecast,
  localAt,
  pitsOpen,
  fuelLaps,
  newRace,
  order,
  revive,
  setOrder,
  stepRace,
  tankOf,
  yellowAt,
  type Car,
  type Host,
  type Race
} from '../web/src/race.ts';

const POLICIES = ['safe', 'aggressive', 'smart', 'tyres', 'damage', 'rain', 'yellow', 'lasthour'];
const FULL = {body: 3, mech: 1}; // the spares of the full kit (KITS in data.ts)
const START_H = 10 + 10 / 60, // Sebring hour at the green flag
  STEP = 10; // seconds, as the game when it catches up

/** One whole race with the player in GTD; policy: all options safe (B), all risky (A), the cheaper one
    by the numbers shown (smart), or only the named alert risky (or decided well: 'smart yellow'). */
function race(
  seed: number,
  preset = 'Balanced',
  policy = 'safe',
  lineup = ['Gold', 'Silver', 'Bronze'],
  cls = 'GTD',
  orders?: (R: Race) => void
) {
  const alerts = new Map<string, number>(),
    host: Host = {
      ask: (id, q, cb) => {
        alerts.set(id, (alerts.get(id) || 0) + 1);
        const smart = policy === 'smart' || policy === 'smart ' + id;
        cb(!q.b || policy === 'aggressive' || policy === id || (smart && q.a.s! < q.b.s!) ? 'a' : 'b');
      },
      log: () => {},
      night: t => nightF((START_H + t / 3600) % 24) > 0.5
    },
    entry = {cls, car: 0, name: 'Player', lineup: lineup.map(r => ({n: r, r})), preset, work: ['pace', 'tyres']},
    R = newRace(entry, ['AI'], FULL, seed);
  orders?.(R);
  while (!R.done) stepRace(R, STEP, host);
  const results: Record<string, Car[]> = {};
  for (const cls of Object.keys(CLASSES)) results[cls] = order(R, cls);
  return {R, results, me: R.me, alerts, pos: results[cls].indexOf(R.me) + 1};
}

type Job = [seed: number, preset: string, policy: string];
type Result = ReturnType<typeof race>;
type Get = (...job: Job) => Result;

/** Runs the races on every core, each different one once: `get` gives the result of any of them. A thread asks for the
    next race when it is done with one, so the slow cores do fewer. */
async function races(jobs: Job[]) {
  const todo = [...new Map(jobs.map(j => [j.join(), j])).values()],
    done = new Map<string, Result>();
  let next = 0;
  setPriority(10); // the Mac that runs this is also in use: whatever is on screen goes first
  await Promise.all(
    Array.from({length: Math.min(todo.length, availableParallelism())}, () => {
      return new Promise<void>((resolve, reject) => {
        const w = new Worker(new URL(import.meta.url));
        let job: Job | undefined;
        const give = () => w.postMessage((job = todo[next++]) ?? null);
        w.on('message', (r: Result) => {
          done.set(job!.join(), r);
          give();
        });
        w.on('error', reject);
        w.on('exit', code => (code ? reject(new Error(`A simulator thread stopped with code ${code}`)) : resolve()));
        give();
      });
    })
  );
  return (...job: Job) => {
    const res = done.get(job.join());
    if (!res) throw new Error(`Race never run: ${job}`);
    return res;
  };
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length,
  pct = (n: number, d: number) => `${Math.round((100 * n) / d)}%`.padStart(6),
  sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0),
  cr = (n: number) => (n < 0 ? '-' : '+') + Math.round(Math.abs(n)).toLocaleString('en-US') + ' cr',
  entryCost = (lineup: string[]) => CLASSES.GTD.fee + lineup.reduce((s, r) => s + RAT[r].cost, 0) + 12000 + 10000; // + transport + full kit

function single(seed: number) {
  const {R, results, alerts} = race(seed);
  console.log(`Race seed ${seed}: ${R.caut.length} safety cars, rain: ${R.rain.length ? 'yes' : 'no'}`);
  for (const [cls, field] of Object.entries(results)) {
    const w = field[0];
    console.log(`\n${cls}: winner #${w.num} (${w.preset}) ${w.laps} laps, ${w.stint} stops`);
    for (const [i, car] of field.entries())
      if (car.me) {
        console.log(
          `  PLAYER #${car.num}: P${i + 1} of ${field.length}, ${car.dnf ? 'RETIRED' : car.laps + ' laps'}, ` +
            `${car.stint} stops, alerts: ${sum(alerts)}`
        );
        for (const [k, v] of [...alerts].sort((a, b) => b[1] - a[1])) console.log(`    - ${k}: ${v}`);
      }
  }
}

/** Fails if the same seed gives two different races, the second one saved and loaded halfway as the game does. */
function checkSeed() {
  const host: Host = {ask: (_, q, cb) => cb(q.b ? 'b' : 'a'), log: () => {}, night: t => t > 28000},
    lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
    run = (reload: boolean) => {
      let R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Speed'}, ['AI'], FULL, 7);
      while (!R.done) {
        stepRace(R, STEP, host);
        if (reload && R.t === 20000) {
          R = JSON.parse(JSON.stringify({...R, me: undefined}));
          R.me = R.cars.find(c => c.me)!;
          reload = false;
        }
      }
      if (reload) throw new Error('The race was never reloaded');
      return JSON.stringify([R.seed, R.cars]);
    };
  if (run(false) !== run(true)) throw new Error('Same seed, different race');
}

/** Orders are followed (tyres, fuel, driver, lap), and a race saved before compounds and paces still finishes. */
function checkOrders() {
  const host: Host = {ask: (_, q, cb) => cb(q.b ? 'b' : 'a'), log: () => {}, night: t => t > 28000},
    lineup = ['Platinum', 'Gold', 'Silver'].map(r => ({n: r, r})),
    start = () => newRace({cls: 'GTP', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7);
  const R = start(),
    c = R.me;
  setOrder(R, 0, {lap: 20, tyres: 'hard', fuel: 12, driver: 2});
  while (c.stint < 1 && !R.done) stepRace(R, STEP, host);
  if (c.laps !== 20 || c.comp !== 'hard' || c.driver !== 2 || fuelLaps(c) > 13)
    throw new Error(`Orders not followed: ${JSON.stringify([c.laps, c.comp, c.driver, fuelLaps(c)])}`);
  // a stop asked for in the middle of a lap waits for the finish line
  while (c.dist < 0.4 || c.dist > 0.6) stepRace(R, STEP, host);
  const lap = c.laps;
  R.box = {};
  while (!c.pit && !R.done) stepRace(R, STEP, host);
  if (c.laps !== lap + 1 || c.dist > 0.2) throw new Error(`Pitted in the middle of a lap: ${c.laps - lap}, ${c.dist}`);
  // and one asked for past the pit entry waits for the next lap
  while (c.pit || c.dist < PIT_IN + 0.02) stepRace(R, STEP, host);
  const late = c.laps;
  R.box = {};
  while (!c.pit && !R.done) {
    Object.assign(R, {caut: [], local: []}); // behind a safety car it would wait for the pits to open
    stepRace(R, STEP, host);
  }
  if (c.laps !== late + 2) throw new Error(`Boxed past the pit entry: stopped ${c.laps - late} laps later, not 2`);
  const old = start();
  for (const x of old.cars as Partial<(typeof old.cars)[number]>[]) {
    delete x.comp;
    delete x.pace;
    delete x.out;
    delete x.run;
    delete x.slow;
    delete x.dare;
    delete x.bold;
  }
  revive(old);
  while (!old.done) stepRace(old, STEP, host);
  if (!(old.me.dist > 0)) throw new Error('An old save does not race');
}

/** Safety cars come from incidents, and the field is in one queue behind them when they go in. */
function checkQueue() {
  const causes: string[] = [],
    host: Host = {
      ask: (_, q, cb) => cb(q.b ? 'b' : 'a'),
      log: s => s.startsWith('Safety car: ') && causes.push(s),
      night: t => t > 28000
    },
    lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
    R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7);
  if (R.caut.length) throw new Error('Safety cars drawn before the start');
  const spread: number[] = [];
  while (!R.done) {
    stepRace(R, STEP, host);
    if (!yellowAt(R, R.t) || yellowAt(R, R.t + STEP)) continue;
    const gaps = R.cars.filter(c => !c.dnf && !c.pit).map(c => (((R.sc! - c.dist) % 1) + 1) % 1);
    spread.push(gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.8)]);
  }
  if (!spread.length || causes.length !== R.caut.length) throw new Error('A safety car without a cause');
  if (mean(spread) > 0.35) throw new Error(`The field does not bunch up: 80% of it in ${mean(spread)} laps`);
  // waved cars close to each other, in steps as short as the game's: once past the safety car none falls back behind it
  const W = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7),
    back = (c: Car) => (((W.sc! - c.dist) % 1) + 1) % 1;
  Object.assign(W, {t: 5000, sc: 0.5, caut: [[4700, 5600]]});
  W.cars.forEach((c, i) => Object.assign(c, {dist: 0.5 - (i + 1) * 0.0008, wave: i % 3 !== 1}));
  const waved = W.cars.filter(c => c.wave);
  while (W.t < 5120) {
    stepRace(W, 0.1, host);
    const fell = waved.find(c => !c.wave && !c.pit && !c.hold && !c.dnf && back(c) < 0.5);
    if (fell) throw new Error(`#${fell.num} went past the safety car and fell back behind it`);
  }
  if (waved.some(c => c.wave && !c.dnf)) throw new Error('Waved cars that never get past the safety car');
}

/** A faster car stays behind a rival until its luck comes, lapping costs both cars time, and AI teams do not all run alike. */
/** Yellow flags as in the IMSA rules: with the pits closed only emergencies stop, and stop again; short yellows where
    they belong. */
function checkFlags() {
  const lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
    host: Host = {ask: (_, q, cb) => cb(q.b ? 'b' : 'a'), log: () => {}, night: () => false},
    seen = {short: 0, full: 0, emergency: 0, local: 0, calm: 0};
  for (let seed = 1; seed < 5; seed++) {
    const R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, seed);
    while (!R.done) {
      const was = R.cars.map(c => ({
          pit: c.pit,
          stint: c.stint,
          open: pitsOpen(R, c),
          at: c.dist,
          calm: !c.pit && !c.dnf && !!localAt(R, c),
          runs: !c.pit && !c.dnf
        })),
        yellow = yellowAt(R, R.t);
      stepRace(R, R.local.length ? 1 : STEP, host); // a car is in the zone for some 4 s
      seen.local += R.local.length;
      if (!yellow && !yellowAt(R, R.t))
        R.cars.forEach((c, i) => {
          if (!was[i].calm || !localAt(R, c) || c.pit || c.hold || c.dnf) return;
          seen.calm++;
          const lap = (x: number) => x - Math.round(x);
          R.cars.forEach((o, j) => {
            const gap = lap(was[j].at - was[i].at);
            if (was[j].runs && !o.pit && !o.hold && !o.dnf && gap > 0 && gap < 0.05 && lap(o.dist - c.dist) < 0)
              throw new Error(`#${c.num} passes #${o.num} under a local yellow`);
          });
        });
      R.cars.forEach((c, i) => {
        if (c.pit > was[i].pit && !was[i].open && !pitsOpen(R, c)) {
          seen.emergency++;
          if (!c.owes || c.stint !== was[i].stint)
            throw new Error(`#${c.num} makes a normal stop with the pits closed`);
        }
      });
    }
    for (const [a, , short] of R.caut) {
      seen[short ? 'short' : 'full']++;
      if ((a < 1800 || a > (12 - 0.5) * 3600) && !short) throw new Error('A standard yellow at the start or the end');
    }
  }
  if (!seen.short || !seen.full || !seen.emergency || !seen.local || !seen.calm)
    throw new Error(`Yellow flags: ${JSON.stringify(seen)}`);
}
/** Repairs by part: what a stop mends, what it takes of the spares, and an old race that knew only of whole damage. */
function checkRepairs() {
  const start = (kit: Spares) =>
      newRace(
        {
          cls: 'GTD',
          car: 0,
          name: 'Player',
          lineup: ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
          preset: 'Balanced'
        },
        ['AI'],
        kit,
        7
      ),
    host: Host = {ask: (_, q, cb) => cb(q.b ? 'b' : 'a'), log: () => {}, night: () => false},
    near = (a: number, b: number) => Math.abs(a - b) < 1e-6,
    stop = (
      what: string,
      body: number, // spares of each sort
      box: object,
      noFix: boolean,
      want: [string, number, number],
      parts: Record<string, number> = {bumper_f: 0.9, hood: 0.6, fender_fl: 0.3},
      damage = 0.9
    ) => {
      const R = start({body, mech: 1});
      while (R.t < 600) stepRace(R, STEP, host);
      Object.assign(R, {rain: [], warns: [], box, plan: {}});
      Object.assign(R.me, {parts, damage, noFix, dnf: false, hold: 0, stint: 0});
      const [plan] = forecast(R).stops;
      for (let i = 0; i < 60 && !R.me.stint; i++) {
        Object.assign(R, {caut: [], local: []});
        stepRace(R, STEP, host);
      }
      const got = [Object.keys(R.me.parts).join(), R.kit.body, R.me.damage] as const;
      if (!R.me.stint || R.kit.mech !== 1 || got[0] !== want[0] || got[1] !== want[1] || !near(got[2], want[2]))
        throw new Error(`Repairs, ${what}: ${JSON.stringify(got)}`);
      if (!near(plan.jobs.repair, R.me.stop!.repair)) throw new Error(`Repairs, ${what}: the plan says another time`);
    };
  stop('all', 4, {}, false, ['', 2, 0]);
  stop('one part', 4, {fix: ['hood']}, false, ['bumper_f,fender_fl', 3, 0.6]);
  stop('a dent takes no spare', 4, {fix: ['fender_fl']}, false, ['bumper_f,hood', 4, 0.75]);
  stop('none', 4, {fix: []}, false, ['bumper_f,hood,fender_fl', 4, 0.9]);
  stop('no spares', 0, {}, false, ['bumper_f,hood', 0, 0.75]);
  stop('one spare, for the worst part', 1, {}, false, ['hood', 0, 0.3]);
  stop('told to carry on', 4, {}, true, ['bumper_f,hood,fender_fl', 4, 0.9]);
  stop('a change of mind', 4, {fix: ['bumper_f']}, true, ['hood,fender_fl', 3, 0.45]);
  // what is broken under the car: for everybody, and slow to change
  const broken = (what: string, t: number, box: object, kit: Spares, want: string) => {
    const R = start(kit);
    Object.assign(R, {t, box});
    Object.assign(R.me, {mech: {steering: {bad: 0.6, wheel: 0}, suspension: {bad: 0.8, wheel: 0}}});
    const got = toFix(R, R.me, box);
    if (got.names.join() !== want || got.sec > 0 !== !!want)
      throw new Error(`Repairs, ${what}: ${JSON.stringify(got)}`);
  };
  const two = {body: 0, mech: 2};
  broken('broken', 3600, {}, two, 'suspension,steering');
  broken('broken, one spare', 3600, {}, {body: 0, mech: 1}, 'suspension');
  broken('broken, only bodywork spares', 3600, {}, {body: 6, mech: 0}, '');
  broken('broken near the flag', RACE - 1200, {}, two, '');
  broken('broken near the flag, but ordered', RACE - 1200, {fix: ['steering']}, two, 'steering');
  // each kit changes what it is for; the rest stays on the car, its dents aside
  for (const [body, mech, want] of [
    [6, 0, 'suspension,steering'],
    [1, 2, 'hood'],
    [3, 1, 'steering']
  ] as const) {
    const R = start({body, mech});
    Object.assign(R, {t: 3600, box: {}});
    Object.assign(R.me, {
      parts: {bumper_f: 0.9, hood: 0.6, fender_fl: 0.3},
      damage: 0.6,
      mech: {suspension: {bad: 0.8, wheel: 0}, steering: {bad: 0.6, wheel: 0}}
    });
    const {names} = toFix(R, R.me),
      stays = [...Object.keys(R.me.mech), ...Object.keys(R.me.parts)].filter(p => !names.includes(p)).join();
    if (stays !== want) throw new Error(`Repairs, a kit of ${body} + ${mech} leaves ${stays}`);
  }
  // the knocks of the drawing: dents that cost nothing, gone at the next stop
  {
    const R = start(FULL);
    for (let i = 0; i < 40; i++) scuff(R.me, -2.1, 0.6, 0.6);
    const worst = Math.max(...Object.values(R.me.parts)),
      got = toFix(R, R.me);
    if (worst !== 0.3 || R.me.damage || got.sec || !got.names.length)
      throw new Error(`Repairs, scuffs: ${worst} ${JSON.stringify(got)}`);
  }
  stop('scuffs', 4, {}, false, ['', 4, 0], {bumper_f: 0.2, hood: 0.1}, 0);
  stop('scuffs left alone', 4, {fix: []}, false, ['bumper_f,hood', 4, 0], {bumper_f: 0.2, hood: 0.1}, 0);
  // two cars that touch are both damaged, whoever comes off worse
  for (let seed = 1, seen = 0; seen < 5; seed++) {
    const R = start(FULL),
      [c, o] = R.cars.filter(x => !x.me);
    Object.assign(R, {t: 9000, seed, caut: []});
    for (const x of R.cars) x.dist = x === c ? 0.5 : x === o ? 0.5001 : 0.1;
    contact(R, c, host);
    if (!c.touch) continue;
    seen++;
    if (!c.damage || !o.damage) throw new Error(`Contact: a car comes out of it untouched (seed ${seed})`);
    if ([c, o].some(x => !Object.keys(x.parts).length)) throw new Error(`Contact: no part is damaged (seed ${seed})`);
  }
  // a rival has all its bodywork done in the time of the whole damage, or none when it does not pay; its knocks cost nothing
  for (const [what, t, damage, want, sec] of [
    ['all', 3600, 0.6, 'hood,fender_fl', repairTime(0.6)],
    ['near the flag', RACE - 600, 0.6, '', 0],
    ['knocks', 3600, 0, 'hood,fender_fl', 0]
  ] as const) {
    const R = start({body: 0, mech: 0}),
      c = R.cars.find(x => !x.me && x.cls === 'GTD')!;
    Object.assign(c, {parts: {fender_fl: 0.2, hood: 0.3}, damage});
    const got = toFix(R, c, {}, 0, t);
    if (got.names.join() !== want || got.sec !== sec)
      throw new Error(`Repairs, a rival, ${what}: ${JSON.stringify(got)}`);
  }
  const old = start(FULL);
  (old as any).kit = 2; // whole repairs, two parts each
  for (const c of old.cars) delete (c as Partial<Car>).parts;
  delete old.allParts;
  Object.assign(old.me, {
    damage: 0.8,
    blows: [
      [2.1, 0.6, 0.8, 0],
      [-2.1, 0, 0.3, 2]
    ]
  }); // hit from behind, and a touch
  const foe = old.cars.find(c => !c.me)!;
  Object.assign(foe, {damage: 0.8, struck: [-2.1, 0.6, 0.8]});
  revive(old);
  if (!Object.keys(foe.parts).length) throw new Error('Repairs: an old race, a rival');
  if (old.kit.body !== 4 || old.kit.mech !== 4 || old.me.parts.bumper_r !== 0.92 || old.me.parts.bumper_f !== 0.15)
    throw new Error('Repairs: an old race');
  // up to v0.2.0-alpha.13 the damage was yes or no
  const older = start(FULL);
  (older as any).kit = 2;
  for (const c of older.cars) Object.assign(c, {damage: !!c.me, parts: undefined, blows: undefined, mech: undefined});
  delete older.allParts;
  revive(older);
  if (older.me.damage !== 0.57 || older.cars.some(c => !c.me && c.damage !== 0) || !Object.keys(older.me.parts).length)
    throw new Error(`Repairs: a race of alpha.13: ${JSON.stringify([older.me.damage, older.me.parts])}`);
}
/** Contact between cars: only close together and under green, more with a bold driver, in the rain and at night. */
function checkContact() {
  const lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
    count = (o: {gap?: number; yellow?: boolean; night?: boolean; rain?: boolean; bold?: number}) => {
      const R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7),
        host: Host = {ask: () => {}, log: () => {}, night: () => !!o.night},
        [a, b] = R.cars.filter(c => c.cls === 'GTD' && !c.me),
        seen = {light: 0, spin: 0, wall: 0, out: 0};
      R.t = 5000;
      R.rain = o.rain ? [[0, 9000]] : [];
      for (const c of R.cars) c.dnf = c !== a && c !== b;
      for (let i = 0; i < 200_000; i++) {
        for (const c of [a, b])
          Object.assign(c, {
            hold: 0,
            dnf: false,
            touch: null,
            crash: false,
            damage: 0,
            wets: !!o.rain,
            bold: o.bold ?? 0.5
          });
        Object.assign(a, {dist: 0.01});
        Object.assign(b, {dist: 0.01 + (o.gap ?? 0.003)});
        R.caut = o.yellow ? [[0, 9000]] : [];
        contact(R, a, host);
        if (!a.touch) continue;
        const [x] = [a, b].filter(c => c.touch!.off);
        seen[!x ? 'light' : x.dnf ? 'out' : x.crash ? 'wall' : 'spin']++;
      }
      return {...seen, all: seen.light + seen.spin + seen.wall + seen.out};
    },
    base = count({});
  if (count({yellow: true}).all || count({gap: 0.02}).all) throw new Error('Cars touch under yellow or far apart');
  if (!(base.light > base.spin && base.spin > base.wall && base.wall > base.out && base.out))
    throw new Error(`Contact between cars: ${JSON.stringify(base)}`);
  for (const [k, more] of Object.entries({night: {night: true}, rain: {rain: true}, bold: {bold: 1}}))
    if (!(count(more).all > base.all * 0.95 * (k === 'rain' ? 1 : 1.15))) throw new Error(`No more contact: ${k}`);
}
function checkRivals() {
  const host: Host = {ask: (_, q, cb) => cb(q.b ? 'b' : 'a'), log: () => {}, night: () => false},
    lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})),
    /** Two cars alone on track, a starting `gap` laps behind b and faster: half a lap later. */
    duel = (cls: string, dare: number, gap = 0.004) => {
      const R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7),
        a = R.cars.find(c => c.cls === cls)!,
        b = R.cars.filter(c => c.cls === 'GTD')[1];
      for (const c of R.cars) c.dnf = c !== a && c !== b;
      R.t = 1;
      Object.assign(a, {dist: 0.2 - gap, dare, noise: 0.98, q: 0});
      Object.assign(b, {dist: 0.2, dare: 1, noise: 1, q: 0, preset: 'Balanced', car: a.car, lineup: a.lineup});
      let lost = 0;
      while (R.t < 61) {
        const was = a.slow;
        stepRace(R, STEP, host);
        lost += Math.max(0, a.slow - was);
      }
      return {ahead: a.dist > b.dist, lost};
    };
  if (duel('GTD', 0.99).ahead) throw new Error('A rival is passed without a fight');
  if (!duel('GTD', 0).ahead) throw new Error('A rival cannot be passed');
  const lap = duel('GTP', 0.99);
  if (!lap.ahead || !lap.lost) throw new Error(`Traffic costs nothing: ${JSON.stringify(lap)}`);
  const R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7),
    paces = new Set<string>();
  while (!R.done) {
    stepRace(R, STEP, host);
    for (const c of R.cars) if (!c.me) paces.add(c.pace);
  }
  if (paces.size < 3) throw new Error(`AI teams never change pace: ${[...paces]}`);
}

/** Skills and hours at the wheel show in the lap times: in the same race, a car alone on track goes further with them. */
function checkDrivers() {
  const run = (skills: Skills, cont: number, o: {night?: boolean; rain?: boolean}) => {
    const lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r, ...skills})),
      R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, 7);
    for (const c of R.cars) c.dnf = !c.me;
    R.rain = o.rain ? [[0, 9999]] : [];
    R.t = 1;
    Object.assign(R.me, {dist: 0, cont, wets: !!o.rain});
    while (R.t < 101) stepRace(R, STEP, {ask: () => {}, log: () => {}, night: () => !!o.night});
    return R.me.dist;
  };
  if (run({night: 5}, 0, {night: true}) <= run({night: 1}, 0, {night: true}))
    throw new Error('Night skill does nothing');
  if (run({rain: 5}, 0, {rain: true}) <= run({rain: 1}, 0, {rain: true})) throw new Error('Rain skill does nothing');
  if (run({night: 5, rain: 5}, 0, {}) !== run({}, 0, {})) throw new Error('Night and rain skills count on a dry day');
  if (run({}, 9000, {}) >= run({}, 0, {})) throw new Error('Nobody gets tired');
  if (run({stamina: 5}, 9000, {}) <= run({stamina: 1}, 9000, {})) throw new Error('Stamina does nothing');
}

/** The race report adds up, the bill never ruins the team and the drivers learn what they practise. */
function checkReport(get: Get) {
  for (let s = 0; s < 20; s++) {
    const {R, me, pos} = get(s, 'Speed', 'safe'),
      last = R.hist[R.hist.length - 1];
    if (!me.dnf && (R.hist.length !== 73 || last[0] !== 43200 || last[1] !== pos))
      throw new Error('The place chart does not reach the final place');
    if (!me.dnf && !(me.best > CLASSES.GTD.base * 0.97 && me.best < CLASSES.GTD.base * 1.03))
      throw new Error(`Impossible best lap: ${me.best}`);
    if (R.wheel.some((w, i) => Object.values(w).some(v => v > me.driveT[i] + 1)))
      throw new Error('A driver learned for longer than they drove');
    if (me.dnf && !R.marks.some(m => m[1].includes('retired'))) throw new Error('The retirement is not in the report');
  }
  const bill = (hits: number, dnf: boolean, money: number) => repairBill('GTD', hits, dnf, money);
  if (bill(0, false, 1e6).paid || !(bill(1, true, 1e6).paid > bill(1, false, 1e6).paid))
    throw new Error('Wrong repair bill');
  if (bill(9, true, 70000).paid !== 10000 || bill(9, true, 5000).paid)
    throw new Error('The repair bill ruins the team');
  const h = LEARN_H * 3600,
    one = learn({night: 4}, undefined, h, {...noUse(), night: h}),
    two = learn({night: 4}, one.p, h, {...noUse(), night: h, rain: 60}),
    top = learn({night: 5, rain: 5, stamina: 5}, undefined, 9 * h, noUse());
  if (one.gained.join() !== 'night' || two.gained.join() !== 'rain' || top.gained.length)
    throw new Error('Drivers learn wrong');
}

/** GTD PRO and GTD race the same cars. */
function checkGT3() {
  const car = (cls: string) => JSON.stringify([CLASSES[cls].base, CLASSES[cls].tank, CHASSIS[cls], tyresOf(cls)]);
  if (car('GTD PRO') !== car('GTD')) throw new Error('GTD PRO and GTD do not race the same cars');
}

/** Qualifying sets the grid inside each class, a car without a time starts last of it, and practice work counts. */
/** The car behind another one wins time on the straights and loses it in the fast corners; nothing changes in the slow ones. */
function checkWake() {
  const R = newRace(
      {cls: 'GTD', car: 0, name: 'P', lineup: ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r})), preset: 'Balanced'},
      ['AI'],
      FULL,
      7
    ),
    of = (cls: string) => R.cars.find(c => c.cls === cls && !c.me)!,
    at = (c: Car, dist: number, gap: number, o = of('GTD PRO')) =>
      wake(Object.assign(c, {dist, damage: 0, tow: 0, dirty: 0}), {c: o, gap}, 0.01),
    gt = of('GTD'),
    gtp = of('GTP');
  for (const [what, ok] of [
    ['a tow on a straight', at(gt, 0.8, 0.002) > 0 && gt.air === 'tow' && gt.tow > 0],
    ['more of it closer', at(gt, 0.8, 0.002) > at(gt, 0.8, 0.008)],
    ['more of it behind a GT', at(gt, 0.8, 0.002) > at(gt, 0.8, 0.002, gtp)],
    ['dirty air in a fast corner', at(gt, 0.65, 0.002) < 0 && gt.air === 'dirty' && gt.dirty > 0],
    ['worse for a prototype', at(gtp, 0.65, 0.002) < at(gt, 0.65, 0.002)],
    ['nothing in a slow corner', at(gt, 0.33, 0.002) === 0 && gt.air === ''],
    ['nothing far away', at(gt, 0.8, 0.02) === 0]
  ] as const)
    if (!ok) throw new Error(`Slipstream: not ${what}`);
}
function checkGrid() {
  const lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r}));
  const at = (seed: number, o: {work?: string[]; noQuali?: boolean}) => {
    const R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced', ...o}, ['AI'], FULL, seed),
      own = R.cars.filter(c => c.cls === 'GTD').sort((a, b) => b.dist - a.dist),
      timed = own.filter(c => c.ql);
    if (timed.some((c, i) => i && c.ql < timed[i - 1].ql)) throw new Error('The grid does not follow qualifying');
    if (new Set(R.cars.map(c => c.dist)).size !== R.cars.length) throw new Error('Two cars on the same grid slot');
    return {pos: own.indexOf(R.me) + 1, R, own};
  };
  if (new Set([1, 2, 3, 4, 5, 6].map(s => at(s, {}).pos)).size < 2)
    throw new Error('Always the same place on the grid');
  const last = at(7, {noQuali: true});
  if (last.pos !== last.own.length) throw new Error('No time in qualifying is not last of the class');
  const a = at(7, {}).R.me,
    b = at(7, {work: ['pace', 'pace']}).R.me,
    t = at(7, {work: ['tyres', 'checks']}).R.me;
  if (!(b.ql < a.ql) || !(t.prep.tyre < 1 && t.prep.fail < 1)) throw new Error('Practice does nothing');
}

/** The alerts are worth answering: few of them, and choosing by the numbers they show beats never answering. */
const ANSWERS = 300; // one race varies by ±5 places
function checkAnswers(get: Get) {
  const run = (policy: string) => Array.from({length: ANSWERS}, (_, s) => get(s, 'Balanced', policy)),
    safe = run('safe'),
    smart = run('smart'),
    pos = [safe, smart].map(v => mean(v.map(r => r.pos))),
    calls = mean(smart.map(r => sum(r.alerts)));
  if (pos[1] >= pos[0]) throw new Error(`Deciding well does not pay: P${pos[1]} against P${pos[0]}`);
  if (calls > 10) throw new Error(`Too many alerts: ${calls} a race`);
}

async function monteCarlo(runs: number) {
  const jobs: Job[] = [];
  for (const policy of ['safe', 'smart']) for (let s = 0; s < ANSWERS; s++) jobs.push([s, 'Balanced', policy]);
  for (const preset of Object.keys(PRESETS))
    for (const policy of ['safe', 'aggressive', 'smart']) for (let s = 0; s < runs; s++) jobs.push([s, preset, policy]);
  for (let s = 0; s < 20; s++) jobs.push([s, 'Speed', 'safe']); // checkReport()
  const running = races(jobs); // meanwhile, the other checks here
  checkSeed();
  checkOrders();
  checkQueue();
  checkFlags();
  checkRivals();
  checkContact();
  checkRepairs();
  checkWake();
  checkDrivers();
  checkGrid();
  checkGT3();
  const get = await running;
  checkReport(get);
  checkAnswers(get);
  console.log(`Monte Carlo: ${runs} races per configuration\n`);
  const cautions: number[] = [],
    dnfs: number[] = [],
    lapsWin: Record<string, number[]> = {},
    aiPos: Record<string, number[]> = {},
    chPos: Record<string, number[]> = {}; // class · chassis: share of the class field beaten (0 last, 1 first)
  let rain = 0;
  const touched: number[] = [];
  for (let s = 0; s < runs; s++) {
    const {R, results} = get(s, 'Balanced', 'safe');
    cautions.push(R.caut.length);
    rain += +!!R.rain.length;
    touched.push(R.cars.filter(c => c.touch).length);
    dnfs.push(R.cars.filter(c => c.dnf).length);
    for (const [cls, field] of Object.entries(results)) (lapsWin[cls] ||= []).push(field[0].laps);
    results.GTD.forEach((c, i) => c.me || (aiPos[c.preset] ||= []).push(i + 1));
    for (const [cls, field] of Object.entries(results))
      field.forEach(
        (c, i) => c.me || (chPos[cls + ' · ' + CHASSIS[cls][c.car].name] ||= []).push(1 - i / (field.length - 1))
      );
  }
  console.log(
    `Safety cars per race: mean ${mean(cautions).toFixed(1)} (min ${Math.min(...cautions)}, max ${Math.max(...cautions)})`
  );
  console.log(`Cars whose last trouble was another car: mean ${mean(touched).toFixed(1)} of 55`);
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
    for (const policy of ['safe', 'aggressive', 'smart']) {
      const pos: number[] = [],
        calls: number[] = [],
        profit: number[] = [];
      let pods = 0,
        top10 = 0,
        out = 0,
        hits = 0;
      for (let s = 0; s < runs; s++) {
        const {R, me, alerts, pos: p} = get(s, preset, policy),
          ok = !me.dnf;
        pos.push(p);
        pods += +(ok && p <= 3);
        top10 += +(ok && p <= 10);
        out += +!ok;
        calls.push(sum(alerts));
        profit.push(prizeFor(p, !ok, 'GTD')[0] - cost - repairBill('GTD', R.hits, !ok, 1e9).full);
        hits += R.hits;
      }
      console.log(
        `${preset.padEnd(12)} ${policy.padEnd(10)} ${mean(pos).toFixed(1).padStart(9)} ${pct(pods, runs)} ${pct(top10, runs)} ` +
          `${pct(out, runs)} ${mean(calls).toFixed(1).padStart(6)} ${cr(mean(profit)).padStart(16)}  damage ${(hits / runs).toFixed(2)}`
      );
    }
  console.log(`\nPlayer entry cost: ${cost.toLocaleString('en-US')} cr (starting money 150,000 cr)`);
}

/** The same strategy the whole race, all alerts on the safe option. */
/** What each programme of the practices is worth, in places and laps (GTD, safe options). */
function practices(runs: number) {
  for (const work of [['', ''], ...Object.keys(PREP).map(k => [k, k])])
    for (const preset of Object.keys(PRESETS)) {
      const cars = Array.from({length: runs}, (_, s) =>
          race(s, preset, 'safe', undefined, 'GTD', R => void (R.me.prep = prepOf(work)))
        ),
        pos = cars.map(c => c.pos),
        se = Math.sqrt(mean(pos.map(x => (x - mean(pos)) ** 2)) / runs);
      console.log(
        `  ${(PREP[work[0]]?.n ?? 'none').padEnd(10)} ${preset.padEnd(10)} mean pos ${mean(pos).toFixed(2)} ± ${se.toFixed(2)}   ` +
          `laps ${mean(cars.map(c => c.me.laps)).toFixed(1)}   out ${pct(cars.filter(c => c.me.dnf).length, runs)}`
      );
    }
}
function plans(runs: number) {
  for (const cls of ['GTP', 'GTD']) {
    console.log(`\n${cls}: one pace and one tyre all race (${runs} races, Balanced preset, safe options)\n`);
    for (const tyre of tyresOf(cls))
      for (const pace of Object.keys(PACES)) {
        const cars = Array.from({length: runs}, (_, s) => {
          const lineup = cls === 'GTP' ? ['Platinum', 'Platinum', 'Gold'] : undefined;
          return race(s, 'Balanced', 'safe', lineup, cls, R => {
            R.me.pace = pace;
            R.me.comp = tyre;
          });
        });
        console.log(
          `  ${tyre.padEnd(7)} ${pace.padEnd(7)} mean pos ${mean(cars.map(c => c.pos))
            .toFixed(2)
            .padStart(5)}   ` +
            `laps ${mean(cars.map(c => c.me.laps)).toFixed(1)}   stops ${mean(cars.map(c => c.me.stint)).toFixed(1)}   ` +
            `out ${pct(cars.filter(c => c.me.dnf).length, runs)}`
        );
      }
  }
}

function options(runs: number) {
  console.log(`Effect of each option A on its own (${runs} races, Balanced preset)\n`);
  for (const pol of [...POLICIES, ...POLICIES.slice(3).map(p => 'smart ' + p)]) {
    const pos = Array.from({length: runs}, (_, s) => race(s, 'Balanced', pol).pos),
      name =
        ({safe: 'all safe (B)', aggressive: 'all risky (A)', smart: 'all decided well'} as Record<string, string>)[
          pol
        ] || pol;
    console.log(
      `  ${name.padEnd(20)} mean pos ${mean(pos).toFixed(2).padStart(5)}   podium ${pct(pos.filter(p => p <= 3).length, runs)}`
    );
  }
}

/** Fitting wets at the alert against waiting, in the same race: seconds won when the rain comes, lost when not. */
function rainStops(runs: number) {
  const win: number[] = [],
    lose: number[] = [];
  for (let s = arg('seed', 0); win.length + lose.length < runs; s++) {
    const [wait, wets] = ['safe', 'rain'].map(p => race(s, 'Balanced', p));
    if (!wait.R.warns.length || wait.me.dnf || wets.me.dnf) continue;
    const d = (wets.me.laps + wets.me.dist - wait.me.laps - wait.me.dist) * CLASSES.GTD.base;
    (wait.R.rain.length ? win : lose).push(d);
  }
  const pm = (v: number[]) =>
    `${mean(v).toFixed(0)} ± ${Math.sqrt(mean(v.map(x => (x - mean(v)) ** 2)) / v.length).toFixed(0)} s`;
  console.log(`Wets at the alert: ${pm(win)} if it rains (${win.length}), ${pm(lose)} if not (${lose.length})`);
}

/** Stopping at the safety car alert against staying out, from the same moment of the same race. */
function yellowStops(runs: number) {
  const night = (t: number) => nightF((START_H + t / 3600) % 24) > 0.5,
    won: Record<string, number[]> = {},
    lineup = ['Gold', 'Silver', 'Bronze'].map(r => ({n: r, r}));
  for (let s = arg('seed', 0), end = s + runs; s < end; s++) {
    let R = newRace({cls: 'GTD', car: 0, name: 'Player', lineup, preset: 'Balanced'}, ['AI'], FULL, s),
      seen = 0,
      fork = '',
      used = 0;
    const run = (race: Race) => {
      R = race;
      R.me = R.cars.find(c => c.me)!;
      const host: Host = {
        ask: (id, q, cb) => {
          if (id === 'yellow' && !fork && ++seen > s % 3) {
            fork = JSON.stringify({...R, me: undefined});
            used = R.me.fuel / tankOf(R.me);
          }
          cb(q.b ? 'b' : 'a');
        },
        log: () => {},
        night
      };
      while (!R.done) stepRace(R, STEP, host);
      return R.me.dnf ? NaN : (R.me.laps + R.me.dist) * CLASSES.GTD.base;
    };
    const stay = run(R);
    if (!fork) continue;
    const d = run({...JSON.parse(fork), box: {}}) - stay;
    if (d) (won[(Math.floor(used * 10) / 10).toFixed(1)] ||= []).push(d);
  }
  let save: number[] = [];
  for (const [k, v] of Object.entries(won).sort()) {
    console.log(`  ${k} of the tank used: ${mean(v).toFixed(0).padStart(4)} s won by stopping (${v.length} stops)`);
    save = save.concat(v.map(x => x + 65 * (0.95 - Number(k))));
  }
  const m = mean(save);
  console.log(
    `Saved by a stop then: ${m.toFixed(0)} s ± ${Math.sqrt(mean(save.map(x => (x - m) ** 2)) / save.length).toFixed(0)}`
  );
}

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
if (!isMainThread)
  parentPort!.on('message', (j: Job | null) => (j ? parentPort!.postMessage(race(...j)) : parentPort!.close()));
else if (arg('options', 0)) options(arg('options', 0));
else if (arg('repairs', 0)) {
  checkRepairs();
  checkWake();
} else if (arg('plans', 0)) plans(arg('plans', 0));
else if (arg('practice', 0)) practices(arg('practice', 0));
else if (arg('rain', 0)) rainStops(arg('rain', 0));
else if (arg('yellow', 0)) yellowStops(arg('yellow', 0));
else if (arg('runs', 0)) await monteCarlo(arg('runs', 0));
else single(arg('seed', 1));
