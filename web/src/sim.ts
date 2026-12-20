import {
  $,
  CHASSIS,
  CLASSES,
  chassisOf,
  DRIVERS,
  LAST,
  LIC,
  PRESETS,
  RACE,
  RAT,
  TEAMS,
  apAt,
  apTo,
  cargoAt,
  CIRCUIT,
  esc,
  fmt,
  nearTown,
  storm,
  townOf,
  weatherAt,
  windAt,
  legEnds,
  type Wx
} from './data';
import {CAUTION_PACE, FAIL_PER_LAP, TYRE_DEG, TYRE_LIFE, pitTime, prizeFor} from './rules';
export {prizeFor};
import {
  CATCHUP,
  G,
  MULT,
  R,
  isNight,
  kitObj,
  licLevel,
  persist,
  persistState,
  raceMs,
  save,
  sebClock,
  setR,
  type Trip,
  shipCost
} from './save';
import {header, renderRaceUI, rowHTML, setSide} from './ui';
import {buildCars} from './track';
import {renderAll} from './main';
/* ================= logistics ================= */
export function sendCargo() {
  save.money -= shipCost();
  G.extra = 0;
  persist();
  const tr = G.trans!,
    hours = tr.h + (Math.random() < tr.risk ? tr.delay : 0);
  G.phase = 'trip';
  G.view = 'globe';
  G.trip = {
    p: 0,
    hours,
    startMs: Date.now(),
    event: Math.random() < 0.55,
    at: 0.3 + Math.random() * 0.4,
    asked: false,
    road: tr.kind === 'road'
  };
  if (tr.kind === 'air' && save.base) {
    // the wind at each airport picks its runway (into it); the flight is laid once it is in
    const w: Record<string, number | null> = {},
      trip = G.trip,
      ends = legEnds(save.base, 'air', 1);
    Promise.all(ends.map(e => windAt(e).then(d => (w[e.ap!] = d)))).then(() => {
      trip.wind = w;
      persistState();
    });
  }
  persistState();
  renderAll();
}
export function jumpTrip() {
  G.trip!.jump = true;
  tickTrip(0);
  persistState();
  renderAll();
}
let deciding = false; // a travel incident is on screen: the cargo does not arrive until it is answered (Skip trip, Time ×60)
export function tickTrip(dt: number) {
  const t = G.trip;
  if (!t || G.phase !== 'trip') return;
  if (t.jump) t.startMs = Date.now() - (t.hours * 3600000) / MULT(); // skip: the trip counts as done (also if an alert adds hours)
  t.p = Math.max(0, Math.min(1, ((Date.now() - t.startMs) * MULT()) / (t.hours * 3600000)));
  // by road halfway; by air when the plane lands near the circuit, and the airport's map opens while the team decides
  const legs = G.trans?.legs,
    landed = !t.road && legs && legs.length > 2 ? (legs[0].h + legs[1].h - 4) / G.trans!.h : 0.5;
  if (!t.asked && t.p >= (t.road ? (t.at ?? 0.5) : landed)) {
    t.asked = true;
    // live weather where the cargo is (the arrival airport by air): a storm there is the incident, whatever the dice
    // said; with the page closed there is no weather to ask, so only the random incident
    if (CATCHUP) return void (t.event && incident(t, ''));
    deciding = true;
    const p = t.road ? cargoAt() : apAt(apTo());
    (p ? weatherAt(p) : Promise.resolve(null)).then(w => {
      const wx = storm(w);
      if (wx || t.event) incident(t, wx, w);
      else deciding = false;
    });
    return;
  }
  if (t.p >= 1 && t.asked && !deciding) {
    G.arrival = t.hours;
    G.phase = 'arrived';
    persistState();
    setTimeout(() => {
      if (G.phase === 'arrived') {
        G.view = 'track';
        renderAll();
      }
    }, 1200);
    renderAll();
  }
}

/** A travel incident on the radio: a = risk (half the time `late` hours late), b = safe (pay `cost`, or `wait` hours). */
type Incident = {title: string; text: string; a: string; late: number; b: string; cost: number; wait?: number};
function incident(t: Trip, wx: string, w?: Wx | null) {
  const air = !t.road,
    town = air ? townOf(apTo(), apAt(apTo())).n : nearTown(cargoAt() || CIRCUIT),
    sky = w ? ` (${Math.round(w.temp)} °C, gusts ${Math.round(w.gust)} km/h)` : '',
    pool: Incident[] = wx
      ? [
          air
            ? {
                title: `${wx} over ${town} airport`,
                text: `The cargo plane is holding over ${town}: ${wx.toLowerCase()}${sky}. Keep holding or divert to another airport and truck the car from there.`,
                a: 'Keep holding',
                late: 4,
                b: 'Divert',
                cost: 7000
              }
            : {
                title: `${wx} near ${town}`,
                text: `Live weather on the route: ${wx.toLowerCase()}${sky}. Drive on through it or stop until it passes.`,
                a: 'Drive on',
                late: 4,
                b: 'Stop until it passes',
                cost: 0,
                wait: 2
              }
        ]
      : air
        ? [
            {
              title: `Strike at ${town} airport`,
              text: `The car has landed at ${town}, but the ground crews are on strike. Pay another handler or wait it out.`,
              a: 'Wait it out',
              late: 4,
              b: 'Pay another handler',
              cost: 8000
            },
            {
              title: `Customs check at ${town} airport`,
              text: `Customs at ${town} picked the car for a full inspection. Wait in the queue or hire a customs broker.`,
              a: 'Wait for the inspection',
              late: 6,
              b: 'Hire a customs broker',
              cost: 5000
            }
          ]
        : [
            {
              title: `Roadworks near ${town}`,
              text: 'The motorway is closed ahead. Pay for a safe detour or risk the planned route.',
              a: 'Take the risk',
              late: 4,
              b: 'Pay the detour',
              cost: 8000
            },
            {
              title: `Truck breakdown near ${town}`,
              text: 'The truck has broken down on the hard shoulder. Wait for the roadside mechanic or pay for a replacement truck.',
              a: 'Wait for the mechanic',
              late: 5,
              b: 'Replacement truck',
              cost: 6000
            }
          ],
    q = pool[Math.floor(Math.random() * pool.length)];
  deciding = !CATCHUP;
  if (air && !CATCHUP) G.stop = true; // the arrival airport's 3D map while the team decides
  ask(
    {
      title: q.title,
      text: q.text,
      a: {t: q.a, d: `50% chance of arriving ${q.late} h late`},
      b: {t: q.b, d: q.cost ? `${fmt(q.cost)}, no delay` : `${q.wait} h late, no risk`}
    },
    ch => {
      G.stop = deciding = false;
      if (ch === 'a') {
        if (Math.random() < 0.5) t.hours += q.late;
      } else {
        t.hours += q.wait || 0;
        save.money -= q.cost;
        G.extra = q.cost;
        persist();
      }
      persistState();
      if (!CATCHUP) renderAll();
    }
  );
  if (G.stop) renderAll();
}

/* ================= simulation ================= */
function aiLineup(cls: string) {
  const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];
  if (cls === 'GTP') return [0, 0, 0].map(() => pick(['Platinum', 'Platinum', 'Gold']));
  if (cls === 'GTD PRO') return [0, 0, 0].map(() => pick(['Platinum', 'Gold']));
  if (cls === 'LMP2') return ['Bronze', pick(['Platinum', 'Gold', 'Silver']), pick(['Platinum', 'Gold', 'Silver'])];
  return ['Bronze', pick(['Platinum', 'Gold', 'Silver']), pick(['Gold', 'Silver'])];
}
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
export function makeCars() {
  const cars = [];
  let num = 1,
    team = 0,
    slot = 0;
  for (const [cls, c] of Object.entries(CLASSES))
    for (let i = 0; i < c.cars; i++) {
      const me = cls === G.cls && i === 0;
      cars.push({
        num: num++,
        cls,
        car: me ? G.car : i % CHASSIS[cls].length, // chassis: AI cars get them in turn
        me,
        name: me ? save.team || 'Your team' : TEAMS[team++ % TEAMS.length] + ' Racing',
        lineup: me ? G.picks.map(j => DRIVERS[j]) : aiLineup(cls).map(r => ({n: '', r})),
        preset: me ? G.preset : Object.keys(PRESETS)[Math.floor(Math.random() * 3)],
        q: me ? 0 : gauss() * 0.004,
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
export const FORM = 240,
  GRID_WAIT = 30; // formation lap ≈ 4 min (≈ 90 km/h behind the safety car), after 30 s on the grid; then a rolling start
export function startRace() {
  const cars = makeCars(),
    rain: number[][] = [],
    warns: number[] = [],
    caut: number[][] = [];
  if (Math.random() < 0.35) {
    const s = (4 + Math.random() * 5) * 3600;
    rain.push([s, s + (30 + Math.random() * 60) * 60]);
    warns.push(s - 240);
  }
  if (Math.random() < 0.2) warns.push((3 + Math.random() * 7) * 3600);
  let t = (-Math.log(1 - Math.random()) / 0.7) * 3600;
  while (t < RACE) {
    const d = (8 + Math.random() * 7) * 60;
    caut.push([t, t + d]);
    t += d - (Math.log(1 - Math.random()) / 0.7) * 3600;
  }
  setR({
    t: -FORM - GRID_WAIT,
    startMs: Date.now() + ((FORM + GRID_WAIT) * 1000) / MULT(),
    cars,
    rain,
    warns: warns.sort((a, b) => a - b),
    caut,
    view: G.cls,
    log: [],
    asked: {},
    kit: kitObj().rep,
    done: false
  });
  R.me = cars.find(c => c.me);
  G.phase = 'race';
  G.view = 'track';
  G.cam = 'chase';
  G.showBoard = false;
  G.menu = '';
  buildCars();
  addLog('Cars on the grid. Formation lap next, then a rolling start.');
  persistState();
  renderAll();
}
export const raining = (t: number) => R.rain.some(([a, b]: number[]) => t >= a && t < b);
export const cautionAt = (t: number) => R.caut.findIndex(([a, b]: number[]) => t >= a && t < b);
export const tankOf = (c: Car) => Math.floor(CLASSES[c.cls].tank / PRESETS[c.preset].fuel / chassisOf(c).fuel);
export const lifeOf = (c: Car) => TYRE_LIFE / PRESETS[c.preset].tyre / chassisOf(c).tyre;
export const drv = (c: Car) => c.lineup[c.driver];
function lapTime(c: Car) {
  const k = CLASSES[c.cls],
    p = PRESETS[c.preset],
    h = chassisOf(c),
    rain = raining(R.t);
  if (cautionAt(R.t) >= 0) return k.base * CAUTION_PACE;
  let l = k.base * RAT[drv(c).r].pace * p.pace * h.pace * (1 + c.q) * (1 + TYRE_DEG * c.tyre * p.tyre * h.tyre);
  if (c.tyre > lifeOf(c)) l *= 1.03;
  if (rain && !c.wets) l *= 1.25;
  if (c.wets && !rain) l *= 1.03;
  if (isNight(R.t)) l *= 1.005;
  if (c.damage) l *= 1.01;
  if (c.attack) l *= 0.997;
  return l * c.noise;
}
function addLog(s: string) {
  R.log.unshift(`${sebClock(raceMs(R.t)).slice(0, 5)} ${s}`);
  R.log = R.log.slice(0, 6);
}
function doPit(c: Car, opts: {tyres?: boolean; change?: boolean; wets?: boolean} = {}) {
  const y = cautionAt(R.t) >= 0,
    rain = raining(R.t);
  const tyres = opts.tyres || (c.wets !== rain && R.t > c.holdWets) || c.tyre + tankOf(c) > lifeOf(c) || c.forceStop;
  const repair = c.damage && (!c.me || R.kit > 0);
  const change = opts.change !== undefined ? opts.change : c.stint % 2 === 1;
  c.pit = pitTime(y, tyres, change, repair);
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
    addLog(
      `Pit stop${tyres ? ', ' + (c.wets ? 'wet tyres' : 'tyres') : ''}${change ? ', ' + drv(c).n + ' gets in' : ''}${repair ? ', repairs' : ''}.`
    );
  }
}
function onLap(c: Car) {
  c.laps++;
  c.fuel++;
  c.tyre++;
  c.noise = 1 + gauss() * 0.003;
  const p = PRESETS[c.preset],
    y = cautionAt(R.t) >= 0,
    rain = raining(R.t);
  const err = RAT[drv(c).r].err * (rain && !c.wets ? 4 : 1) * (isNight(R.t) ? 1.3 : 1) * c.tired * (c.attack ? 4 : 1);
  if (!y && Math.random() < err) {
    c.hold += 8 + Math.random() * 12;
    if (Math.random() < 0.1) damageEvt(c, 'Driver error: hit a wall');
    else if (c.me) addLog('Spin: you lose a few seconds.');
  }
  if (c.preset === 'Speed' && Math.random() < 0.0005) damageEvt(c, 'The bumps damage the suspension');
  if (c.tyre > lifeOf(c) && Math.random() < 0.01) {
    c.hold += 90;
    c.tyre = 0;
    if (c.me) addLog('Puncture: slow lap back to the pits.');
  }
  if (Math.random() < FAIL_PER_LAP * p.fail * chassisOf(c).fail) {
    c.dnf = true;
    if (c.me) addLog('Major failure: retired.');
    else if (Math.random() < 0.5) addLog(`#${c.num} (${c.cls}) retires.`);
    return;
  }
  const tank = tankOf(c),
    limit = c.limit || tank;
  if (c.me && c.limit && c.fuel === tank + 1 && Math.random() < 0.05) {
    c.hold += 120;
    addLog('Out of fuel: crawling back to the pits.');
  }
  const mismatch = (rain && !c.wets) || (c.wets && !rain && R.t > c.holdWets);
  let stop = c.fuel >= limit || mismatch || c.forceStop;
  if (!c.me && y && c.fuel >= tank * 0.5) stop = true;
  if (!c.me) {
    if (stop) doPit(c);
    return;
  }
  const stint = c.stint;
  if (c.fuel === tank - 3 && c.stint % 2 === 1 && c.cont < 2.6 * 3600 && !stop) {
    ask(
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
    ask(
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
    ask(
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
  if (Math.random() < 0.012 && !stop) {
    const gt = c.cls.startsWith('GTD');
    ask(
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
          c.dist += 0.6 / lapTime(c);
          if (Math.random() < 0.015) damageEvt(c, 'Contact in traffic');
        } else c.dist -= 0.5 / lapTime(c);
      }
    );
    return;
  }
  if (stop) {
    if (c.skipChange) {
      c.skipChange = false;
      doPit(c, {change: false});
      c.tired = 1.5;
    } else doPit(c);
  }
}
function damageEvt(c: Car, why: string) {
  c.damage = true;
  if (!c.me) return;
  const can = R.kit > 0;
  ask(
    {
      title: 'Car damage',
      text: why + '. ' + (can ? `${R.kit} repairs left.` : 'No spares left.'),
      a: {t: 'Carry on to the stop', d: 'Lose pace until repaired'},
      b: can ? {t: 'Repair now', d: 'Pit and lose a few minutes'} : null
    },
    ch => {
      if (ch === 'b' && can && c.damage && !c.pit && !c.dnf) doPit(c, {change: false});
    }
  );
}
function globalEvents(prev: number) {
  for (const w of R.warns)
    if (w > prev && w <= R.t)
      ask(
        {
          title: 'Rain in 10 minutes',
          text: 'Radar shows a shower heading for Sebring. It may not arrive.',
          a: {t: 'Pit now for wets', d: 'Win if it rains, lose if not'},
          b: {t: 'Wait and see', d: 'Pit when it starts'}
        },
        ch => {
          if (ch === 'a' && !R.me.dnf) {
            doPit(R.me, {tyres: true, wets: true, change: false});
            R.me.holdWets = R.t + 900;
          }
        }
      );
  for (const [a] of R.rain) if (a > prev && a <= R.t) addLog('It starts to rain.');
  for (const [a] of R.caut)
    if (a > prev && a <= R.t) {
      addLog('Safety car on track.');
      const c = R.me;
      if (!c.dnf && !c.pit && c.fuel >= tankOf(c) * 0.5)
        ask(
          {
            title: 'Safety car',
            text: 'Pitting now costs much less. Staying out gains places at the restart.',
            a: {t: 'Stay out', d: '50% chance of gaining ~70 s'},
            b: {t: 'Pit now', d: 'Cheap stop'}
          },
          ch => {
            if (ch === 'a') {
              if (Math.random() < 0.5) c.dist += 70 / CLASSES[c.cls].base;
            } else if (cautionAt(R.t) >= 0 && !c.pit && !c.dnf) doPit(c);
            else addLog('The yellow is over: you stay out.');
          }
        );
    }
  if (prev < LAST && R.t >= LAST && !R.me.dnf)
    ask(
      {
        title: 'Final hour',
        text: 'One hour to go. Attack or secure the position?',
        a: {t: 'Attack', d: 'More pace, more risk of errors'},
        b: {t: 'Secure', d: 'Normal pace'}
      },
      ch => {
        R.me.attack = ch === 'a';
      }
    );
}
export function step(dt: number) {
  if (R.t < 0) {
    // grid and formation lap: no racing or events, but the formation lap burns fuel and tyres
    if (R.t < -FORM && R.t + dt >= -FORM) addLog('Formation lap behind the safety car.');
    const k = Math.max(0, Math.min(0, R.t + dt) - Math.max(-FORM, R.t)) / FORM; // share of the formation lap in this step
    for (const c of R.cars) c.tyre += k * 0.5; // slow lap: half a racing lap of tyre wear
    R.t = Math.min(0, R.t + dt);
    if (R.t === 0) for (const c of R.cars) c.fuel++; // and one lap of fuel (whole laps: the fuel prompts compare exact lap counts)
    if (R.t === 0) addLog('Rolling start: green flag, the 12 Hours of Sebring are underway!');
    return;
  }
  const prev = R.t;
  R.t = Math.min(RACE, R.t + dt);
  for (const c of R.cars) {
    if (c.dnf) continue;
    if (c.pit > 0) {
      c.pit -= dt;
      continue;
    }
    if (c.hold > 0) {
      c.hold -= dt;
      continue;
    }
    c.dist += dt / lapTime(c);
    c.cont += dt;
    c.driveT[c.driver] += dt;
    while (c.dist >= 1 && !c.dnf) {
      c.dist -= 1;
      onLap(c);
    }
  }
  globalEvents(prev);
  if (R.t >= RACE) finish();
}
export const standings = (cls: string): Car[] =>
  R.cars
    .filter((c: Car) => c.cls === cls)
    .sort((a: Car, b: Car) => +a.dnf - +b.dnf || b.laps + b.dist - (a.laps + a.dist));
function finish() {
  R.done = true;
  queue.length = 0;
  $('prompt').hidden = true;
  const c: Car = R.me,
    bronze = c.lineup.map((d, i) => (d.r === 'Bronze' ? i : -1)).filter(i => i >= 0);
  R.penalty =
    bronze.length &&
    bronze.reduce((s, i) => s + c.driveT[i], 0) < 3 * 3600 &&
    ['GTD', 'LMP2'].includes(c.cls) &&
    !c.dnf;
  if (R.penalty) c.laps = Math.max(0, c.laps - 2);
  const pos = standings(c.cls).indexOf(c) + 1,
    [money, pts] = prizeFor(pos, c.dnf, c.cls),
    lv0 = licLevel();
  save.money += money;
  save.points += pts;
  persist();
  R.result = {pos, money, pts, up: licLevel() > lv0};
  G.phase = 'results';
  G.cam = 'aerial';
  persistState();
  if (!CATCHUP) renderAll();
}
export function renderResults() {
  const c = R.me,
    r = R.result,
    st = standings(c.cls),
    k = CLASSES[c.cls];
  const rows = st.slice(0, 10).concat(st.indexOf(c) >= 10 ? [c] : []);
  setSide(
    header(
      c.dnf ? 'DNF' : 'P' + r.pos,
      `${esc(c.cls)} · ${c.laps} laps`,
      '+' + fmt(r.money),
      `${r.pts} licence points${r.up ? ' · new licence ' + LIC[licLevel()].name : ''}${R.penalty ? ' · −2 laps: the Bronze did not reach 3 h' : ''}`
    ) +
      `<div class="list"><div class="grp">${esc(c.cls)} standings</div>${rows.map(x => rowHTML({static: true, tag: k.tag, tg: 'P' + (st.indexOf(x) + 1), t: '#' + x.num + ' ' + esc(x.name), s: x.preset + (x.dnf ? ' · retired' : ''), p: x.laps + ' L', ps: x.me ? fmt(r.money) : '', sel: x.me})).join('')}
    <div class="grp">Class winners</div>${Object.keys(CLASSES)
      .map(n => {
        const w = standings(n)[0];
        return rowHTML({
          static: true,
          tag: CLASSES[n].tag,
          tg: CLASSES[n].short,
          t: '#' + w.num + ' ' + esc(w.name),
          s: w.preset,
          p: w.laps + ' L'
        });
      })
      .join('')}
    <div class="grp">Your race</div>${c.lineup.map((d: Car['lineup'][number], i: number) => rowHTML({static: true, tag: RAT[d.r].tag, tg: RAT[d.r].s, t: esc(d.n), s: 'at the wheel', p: (c.driveT[i] / 3600).toFixed(1) + ' h'})).join('')}
    ${rowHTML({static: true, tag: 't-grey', tg: 'INFO', t: `${c.stint} stops`, s: `${R.caut.length} safety cars · ${R.rain.length ? 'there was rain' : 'dry race'}`})}</div>
    <div class="ft"><button class="cta" id="cta">Back to the paddock<small>money ${fmt(save.money)}</small></button></div>`
  );
  $('cta').onclick = toPaddock;
}
export function toPaddock() {
  setR(null);
  G.phase = 'paddock';
  G.extra = 0;
  G.entered = false;
  G.step = !save.team ? 'team' : save.base ? 'entry' : 'base';
  G.trans = null;
  G.mode = '';
  G.co = [];
  G.rt = [];
  G.trip = null;
  G.view = 'globe';
  G.cam = 'chase';
  G.showBoard = false;
  $('hud').hidden = true;
  buildCars();
  persistState();
  renderAll();
}

/* ================= alerts ================= */
/** A radio alert: option a = risky, b = safe (the default when time runs out). */
type Opt = {t: string; d: string};
type Ask = {title: string; text: string; a: Opt; b?: Opt | null};
export const queue: {q: Ask; cb: (ch: 'a' | 'b') => void}[] = [];
let pT0 = 0;
function ask(q: Ask, cb: (ch: 'a' | 'b') => void) {
  if (CATCHUP) {
    const ch = q.b ? 'b' : 'a';
    cb(ch);
    if (R && !R.done) addLog(`${q.title}: the team chose “${(q[ch] || q.a).t}”.`);
    return;
  }
  queue.push({q, cb});
  if (queue.length === 1) showAsk();
}
const ASK_MS = () => (G.dev ? 10000 : 300000);
function showAsk() {
  const {q} = queue[0];
  pT0 = performance.now();
  const opt = (k: string, o: Opt | null | undefined, tag: string, tg: string) =>
    o
      ? `<button class="jr" data-a="${k}"><span class="tg ${tag}">${tg}</span><span><span class="jt">${esc(o.t)}</span><br><span class="js">${esc(o.d)}</span></span></button>`
      : '';
  const p = $('prompt');
  p.hidden = false;
  p.innerHTML = `<div class="st"><span class="tg t-amber">RADIO</span><b class="jt" id="pTitle" style="color:var(--ink)">${esc(q.title)}</b></div><div class="js">${esc(q.text)}</div>${opt('a', q.a, 't-red', 'RISKY')}${opt('b', q.b, 't-green', 'SAFE')}<div class="tim"><i id="pTim"></i></div><div class="js" id="pLeft"></div>`;
  p.querySelectorAll('[data-a]').forEach((b: HTMLElement) => (b.onclick = () => answer(b.dataset.a as 'a' | 'b')));
  const f = p.querySelector('[data-a]');
  if (f) f.focus({preventScroll: true});
}
function answer(ch: 'a' | 'b') {
  const {cb} = queue.shift()!;
  $('prompt').hidden = true;
  cb(ch);
  persistState();
  if (queue.length) showAsk();
  if (R && !R.done) renderRaceUI();
}
export function tickPrompt() {
  if (!queue.length) return;
  const T = ASK_MS(),
    f = 1 - (performance.now() - pT0) / T,
    el = $('pTim'),
    lt = $('pLeft');
  if (el) el.style.width = Math.max(0, f * 100) + '%';
  if (lt) {
    const sec = Math.max(0, Math.ceil((f * T) / 1000));
    lt.textContent = `If you don't choose within ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}, the team takes the safe option.`;
  }
  if (f <= 0) answer(queue[0].q.b ? 'b' : 'a');
}
addEventListener('keydown', e => {
  if (e.key === 'Escape' && G.menu) {
    G.menu = '';
    G.armReset = 0;
    return renderAll();
  }
  if (!queue.length) return;
  if (e.key === '1') answer('a');
  if (e.key === '2' && queue[0].q.b) answer('b');
});
