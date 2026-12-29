import {
  $,
  CLASSES,
  DRIVERS,
  LIC,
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
import {LEARN_H, QUALI, SESSIONS, learn, prizeFor, repairBill, type SkillKey} from './rules';
import {
  FORM,
  GRID_WAIT,
  makeCars as gridOf,
  newRace,
  order,
  rainAt,
  stepRace,
  pitsOpen,
  yellowAt,
  type Ask,
  type Car,
  type Entry,
  type Host,
  type Opt,
  type Race
} from './race';
export {drv, FORM, lifeOf, tankOf, type Car} from './race';
export {prizeFor};
import {
  CATCHUP,
  G,
  MULT,
  R,
  driverOf,
  isNight,
  kitObj,
  nextStart,
  setWk,
  wkNow,
  hm,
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
  G.start = nextStart(Date.now() + tr.h * 3600000); // the race it should be in time for: a delay costs sessions
  G.view = 'globe';
  G.trip = {
    p: 0,
    hours,
    startMs: Date.now(),
    sent: Date.now(),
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
    newWeekend((t.sent ?? t.startMs) + t.hours * 3600000, t.startMs + (t.hours * 3600000) / MULT());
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

/* ================= race weekend ================= */
const hour = (h: number) => G.wk!.start + h * 3600000; // a session's time on the weekend's clock
/** The car is at the circuit since `from` (circuit clock; `at` = real time): the sessions already begun are lost. */
function newWeekend(from: number, at: number) {
  const start = G.start - from > (FORM + GRID_WAIT) * 1000 ? G.start : nextStart(from),
    missed = SESSIONS.filter(s => start + s.from * 3600000 < from).length;
  G.wk = {
    start,
    from,
    at,
    seed: Math.floor(Math.random() * 4294967296),
    done: missed,
    missed,
    work: ['pace', 'tyres'].map((w, i) => (i < missed ? '' : w))
  };
}
let stage = -1; // sessions begun and ended: the panel is redrawn when it changes
/** Moves the weekend on: sessions end and the race starts by itself at its time. */
export function tickWeekend() {
  if (G.phase !== 'arrived') return;
  if (!G.wk) newWeekend(Date.now(), Date.now()); // saved before there were weekends
  const w = G.wk!,
    now = wkNow();
  while (w.done < SESSIONS.length && now >= hour(SESSIONS[w.done].to)) w.done++;
  if (now >= w.start - (FORM + GRID_WAIT) * 1000) return startRace();
  const s = w.done * 2 + (w.done < SESSIONS.length && begun(w.done) ? 1 : 0);
  if (s === stage) return;
  stage = s;
  persistState();
  if (!CATCHUP) renderAll();
}
/** Free, like Skip trip: on to the end of the next session, or to the grid with the sessions run as planned. */
export function skipWeekend(toRace: boolean) {
  const w = G.wk!;
  setWk(toRace || w.done >= SESSIONS.length ? w.start - (FORM + GRID_WAIT) * 1000 : hour(SESSIONS[w.done].to));
  tickWeekend();
}
/** Is session i on, or already over? Its work, or the preset once qualifying is on, can no longer change. */
export const begun = (i: number) => wkNow() >= hour(SESSIONS[i].from);
/** The race as it will start: its grid is the qualifying result. */
export const gridNow = () => newRace(entry(), TEAMS, kitObj().spares, G.wk!.seed);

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

/* ================= simulation (the race itself is in race.ts) ================= */
/** The race with what only the game needs: its real start, the radio log and what the screen shows. */
export type GameRace = Race & {
  startMs: number; // real time of the green flag
  clock?: number; // the same on the circuit's clock: another one if the player skipped the wait
  log: string[];
  result?: {
    pos: number;
    money: number; // the prize
    pts: number;
    up: boolean;
    bill?: {full: number; paid: number}; // repairs
    learned?: {h: number; gained: SkillKey[]}[]; // by driver: hours since the last skill point, and the points won now
  };
};
const entry = (): Entry => ({
  cls: G.cls,
  car: G.car,
  name: save.team || 'Your team',
  lineup: G.picks.map(driverOf),
  preset: G.preset,
  work: G.wk?.work,
  noQuali: !!G.wk && G.wk.missed > QUALI
});
export const makeCars = () => gridOf(entry(), TEAMS);
export function startRace() {
  const w = G.wk;
  setR(
    Object.assign(w ? gridNow() : newRace(entry(), TEAMS, kitObj().spares, Math.random() * 4294967296), {
      startMs: w ? w.at + (w.start - w.from) / MULT() : Date.now() + ((FORM + GRID_WAIT) * 1000) / MULT(),
      clock: w?.start,
      log: []
    })
  );
  G.phase = 'race';
  G.wk = null;
  G.view = 'track';
  G.cam = 'chase';
  G.wall = false;
  G.menu = '';
  if (!CATCHUP) buildCars();
  addLog('Cars on the grid. Formation lap next, then a rolling start.');
  persistState();
  if (!CATCHUP) renderAll();
}
export const raining = (t: number) => rainAt(R, t);
export const cautionAt = (t: number) => yellowAt(R, t);
/** The classes that may stop now under a full course yellow, and those that may not yet. */
const pitsFor = () =>
  [true, false].map(open =>
    Object.keys(CLASSES)
      .filter(cls => pitsOpen(R, {cls} as Car) === open)
      .join(' & ')
  );
/** While the pits are open for some classes only: which ones. */
export function pitsText() {
  const [open, closed] = pitsFor();
  return open && closed ? `Pits closed for ${closed}, open for ${open}` : '';
}
/** The flags in words: the whole track, and whether the pits are open; or the sectors with a local yellow. */
export function flagText() {
  if (yellowAt(R, R.t)) {
    const [open, closed] = pitsFor();
    return 'Full course yellow' + (!closed ? ' · pits open' : !open ? ' · pits closed' : '');
  }
  const at = [...new Set(yellowSpots().map(l => Math.floor(l.at * 3) + 1))].sort();
  return at.length ? `Yellow in sector ${at.join(' and ')}` : 'Green';
}
export const yellowSpots = () => (R.done ? [] : R.local.filter(l => R.t >= l.from));
export const standings = (cls: string) => order(R, cls);
function addLog(s: string) {
  R.log = [`${sebClock(raceMs(R.t)).slice(0, 5)} ${s}`]; // only the last one is shown
}
const HOST: Host = {ask: (_, q, cb) => ask(q, cb), log: addLog, night: isNight};
export function step(dt: number) {
  stepRace(R, dt, HOST);
  if (R.done) finish();
}
function finish() {
  queue.length = 0;
  $('prompt').hidden = true;
  const c = R.me,
    pos = standings(c.cls).indexOf(c) + 1,
    [money, pts] = prizeFor(pos, c.dnf, c.cls),
    lv0 = licLevel();
  save.money += money;
  save.points += pts;
  const bill = repairBill(c.cls, R.hits, c.dnf, save.money);
  save.money -= bill.paid;
  const learned = c.lineup.map((d, i) => {
    const {p, gained} = learn(DRIVERS.find(x => x.n === d.n) || d, save.drivers?.[d.n], c.driveT[i], R.wheel[i]);
    (save.drivers ||= {})[d.n] = p;
    return {h: p.h, gained};
  });
  persist();
  R.result = {pos, money, pts, up: licLevel() > lv0, bill, learned};
  R.flagMs = Math.min(Date.now(), R.startMs + (RACE * 1000) / MULT());
  G.phase = 'results';
  persistState();
  if (!CATCHUP) renderAll();
}
/** Lap time as 2:01.345. */
export const lapClock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
/** Place in the class through the race: first place on top, safety cars in grey. */
function placeChart() {
  const n = CLASSES[R.me.cls].cars,
    [W, H, L, T, B, E] = [320, 150, 30, 10, 18, 26], // size and margins (E = right, for the last place)
    x = (t: number) => +(L + (Math.max(0, t) / RACE) * (W - L - E)).toFixed(1),
    y = (p: number) => +(T + ((p - 1) / (n - 1)) * (H - T - B)).toFixed(1),
    h = R.hist,
    [tEnd, pEnd] = h[h.length - 1],
    text = (a: number, b: number, s: string, at = 'end', col = 'var(--mute)') =>
      `<text x="${a}" y="${b}" text-anchor="${at}" fill="${col}" font-size="10">${s}</text>`;
  return `<div class="chart"><svg id="places" viewBox="0 0 ${W} ${H}" role="img" aria-label="Place in the class: started P${h[0][1]}, best P${Math.min(...h.map(p => p[1]))}, last P${pEnd}">
    ${R.caut.map(([a, b]) => `<rect x="${x(a)}" y="${T}" width="${Math.max(1, x(Math.min(b, RACE)) - x(a)).toFixed(1)}" height="${H - T - B}" fill="var(--line)" opacity=".6"/>`).join('')}
    ${[1, Math.round((n + 1) / 2), n].map(p => `<path d="M${L} ${y(p)}H${W - E}" stroke="var(--line)"/>${text(L - 6, y(p) + 3, 'P' + p)}`).join('')}
    ${[0, 3, 6, 9, 12].map(q => text(x(q * 3600), H - 4, q + 'h', 'middle')).join('')}
    <path id="cross" stroke="var(--mute)" visibility="hidden"/>
    <path d="M${h.map(([t, p]) => x(t) + ' ' + y(p)).join('L')}" fill="none" stroke="var(--amber)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(tEnd)}" cy="${y(pEnd)}" r="4" fill="var(--amber)" stroke="var(--row)" stroke-width="2"/>${text(x(tEnd) + 7, y(pEnd) + 3, 'P' + pEnd, 'start', 'var(--ink)')}
  </svg><div class="js" id="placeAt">${PLACE_HINT}</div></div>`;
}
const PLACE_HINT = 'Grey: safety car · point at the line to read it';
/** Pointing at the chart reads the place at that moment. */
function chartHover() {
  const svg = $('places') as unknown as SVGSVGElement | null;
  if (!svg) return;
  const cross = svg.querySelector('#cross')!;
  svg.onpointermove = e => {
    const r = svg.getBoundingClientRect(),
      t = ((((e.clientX - r.left) / r.width) * 320 - 30) / 264) * RACE,
      [at, p] = R.hist.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
    cross.setAttribute('d', `M${30 + (at / RACE) * 264} 10V132`);
    cross.setAttribute('visibility', 'visible');
    $('placeAt').textContent = `P${p} at ${sebClock(raceMs(at)).slice(0, 5)} · ${hm(at)} into the race`;
  };
  svg.onpointerleave = () => {
    cross.setAttribute('visibility', 'hidden');
    $('placeAt').textContent = PLACE_HINT;
  };
}
/** How the race went, what it cost and what the drivers learned. */
function reportRows() {
  const c = R.me,
    r = R.result!,
    k = CLASSES[c.cls],
    row = (tag: string, tg: string, t: string, s: string, p = '', ps = '') =>
      rowHTML({static: true, tag, tg, t, s, p, ps}),
    laps = R.cars.filter(x => x.cls === c.cls && x.best).sort((a, b) => a.best - b.best),
    b = r.bill,
    ps = R.hist.map(h => h[1]);
  return (
    (ps.length > 1
      ? `<div class="grp">Your place in ${esc(c.cls)}</div>${placeChart()}` +
        row(
          't-grey',
          'PLACE',
          (R.hist[0][0] < 600 ? `Started P${ps[0]} · best` : 'Best') + ` P${Math.min(...ps)}`,
          c.dnf ? 'Retired' : `Finished P${r.pos}`
        )
      : '') +
    (c.best
      ? row(
          't-blue',
          'LAP',
          `Best lap ${lapClock(c.best)}`,
          laps[0] === c
            ? 'Fastest of the class'
            : `${laps.indexOf(c) + 1} of ${k.cars} in the class · fastest #${laps[0].num}, ${lapClock(laps[0].best)}`
        )
      : '') +
    (R.marks.length
      ? `<div class="grp">Key moments</div>${R.marks
          .map(([t, s]) => row('t-grey', sebClock(raceMs(t)).slice(0, 5), s, `${hm(t)} into the race`))
          .join('')}`
      : '') +
    (b
      ? `<div class="grp">Money</div>` +
        row('t-green', 'PRIZE', c.dnf ? 'No prize: retired' : `Prize for P${r.pos}`, esc(c.cls), '+' + fmt(r.money)) +
        row(
          b.full ? 't-red' : 't-grey',
          'REPAIR',
          b.full
            ? [R.hits ? `Damaged ${R.hits} time${R.hits > 1 ? 's' : ''}` : '', c.dnf ? 'retired car' : '']
                .filter(Boolean)
                .join(', ')
            : 'No damage',
          b.paid < b.full ? `${fmt(b.full)} in all: the insurance pays the rest` : 'Paid after the race',
          b.paid ? '−' + fmt(b.paid) : fmt(0)
        )
      : '') +
    `<div class="grp">Your drivers</div>` +
    c.lineup
      .map((d, i) => {
        const l = r.learned?.[i],
          up = l?.gained.map(g => `${g[0].toUpperCase() + g.slice(1)} +1`).join(' · ');
        return rowHTML({
          static: true,
          tag: RAT[d.r].tag,
          tg: RAT[d.r].s,
          t: esc(d.n),
          s: l ? `Next skill point in ${(LEARN_H - l.h).toFixed(1)} h at the wheel` : 'at the wheel',
          p: (c.driveT[i] / 3600).toFixed(1) + ' h',
          ch: up ? [['g', up]] : []
        });
      })
      .join('')
  );
}
export function renderResults() {
  const c = R.me,
    r = R.result!,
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
      `<div class="list">${reportRows()}<div class="grp">${esc(c.cls)} standings</div>${rows.map(x => rowHTML({static: true, tag: k.tag, tg: 'P' + (st.indexOf(x) + 1), t: '#' + x.num + ' ' + esc(x.name), s: x.preset + (x.dnf ? ' · retired' : ''), p: x.laps + ' L', ps: x.me ? fmt(r.money) : '', sel: x.me})).join('')}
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
    ${rowHTML({static: true, tag: 't-grey', tg: 'INFO', t: `${c.stint} stops`, s: `${R.caut.length} safety cars · ${R.rain.length ? 'there was rain' : 'dry race'}`})}</div>
    <div class="ft"><button class="cta" id="cta">Back to the paddock<small>money ${fmt(save.money)}</small></button></div>`
  );
  $('cta').onclick = toPaddock;
  chartHover();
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
  G.start = 0;
  G.wk = null;
  G.view = 'globe';
  G.cam = 'chase';
  G.wall = false;
  $('hud').hidden = true;
  buildCars();
  persistState();
  renderAll();
}

/* ================= alerts ================= */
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
