import {G, save} from './save';
import {table} from './rules';
export * from './rules';
/* ================= data ================= */
export type LatLon = {lat: number; lon: number};
/** The team base: a city (CITIES row) with its road km to Sebring and its airport. */
export type Base = LatLon & {
  n: string;
  cc: string;
  road: number;
  ap: string;
  apKm: number;
  code: string;
  geom?: number[][];
  site?: LatLon & {rot?: number};
}; // geom: OSRM road [lat, lon] points; site: where the team's facilities stand (and their turn, radians),
// picked on the city map
export type Leg = ReturnType<typeof truckLeg> | ReturnType<typeof airLeg>;
/** The hired transport: mode, its legs, total hours, cost and delay risk. */
export type Trans = {
  kind: string;
  tg: string;
  n: string;
  legs: Leg[];
  h: number;
  cost: number;
  risk: number;
  delay: number;
};
export const RULES: Record<string, string> = {
  GTP: 'Three drivers of any rating',
  LMP2: 'At least one Bronze, 3 h minimum',
  'GTD PRO': 'Gold and Platinum only',
  GTD: 'At least one Bronze, max. one Platinum'
};
export const LIC = [
  {name: 'Regional', pts: 0},
  {name: 'National', pts: 300},
  {name: 'International', pts: 800}
];
/** Skills 1-5, every driver's add up to 9: the rating sets the speed, the skills when it is best used. */
export const DRIVERS = [
  {n: 'Lena Kraus', r: 'Platinum', from: 'Germany', night: 2, rain: 5, stamina: 2},
  {n: 'Tomás Reyes', r: 'Platinum', from: 'Mexico', night: 5, rain: 2, stamina: 2},
  {n: 'Marta Vidal', r: 'Gold', from: 'Spain', night: 3, rain: 2, stamina: 4},
  {n: 'Jake Turner', r: 'Gold', from: 'USA', night: 4, rain: 3, stamina: 2},
  {n: 'Paolo Ferri', r: 'Silver', from: 'Italy', night: 2, rain: 2, stamina: 5},
  {n: 'Hugo Lenoir', r: 'Silver', from: 'France', night: 3, rain: 5, stamina: 1},
  {n: 'Sam Oduya', r: 'Bronze', from: 'United Kingdom', night: 2, rain: 4, stamina: 3},
  {n: 'Ricard Pons', r: 'Bronze', from: 'Spain', night: 4, rain: 1, stamina: 4}
];
export const LIVERIES = [
  {n: 'Vantor GT', c: '#ffe14d'},
  {n: 'Kestrel', c: '#f2f4f7'},
  {n: 'Orsa', c: '#ff7ad9'},
  {n: 'Bravura', c: '#6ff2ff'},
  {n: 'Scarlet Line', c: '#e8332d'},
  {n: 'Marlin', c: '#3d7bff'},
  {n: 'Alder', c: '#3fbf6a'},
  {n: 'Fenix', c: '#ff8c2e'},
  {n: 'Nightjar', c: '#2b2d33'}
];
export const AP = AIRPORTS.key,
  SEB = {lat: AP.KSEF.lat, lon: AP.KSEF.lon},
  MCO = {code: 'KMCO', lat: AP.KMCO.lat, lon: AP.KMCO.lon},
  /** The circuit: where every trip ends, its country and the airport a flown cargo lands at. Another circuit is
      another of these. */
  CIRCUIT = {n: 'Sebring', cc: 'US', ...SEB, ap: MCO.code};
const APC = new Map(AIRPORTS.ap.map(a => [a[2], {lat: a[0], lon: a[1]}]));
/** A named point on a trip: the team's facilities, an airport (ap) or the circuit; cc: its country. */
export type Spot = LatLon & {n: string; cc: string; ap?: string};
export const KM = (a: LatLon, b: LatLon) => {
  const r = Math.PI / 180,
    dl = (b.lat - a.lat) * r,
    dn = (b.lon - a.lon) * r,
    x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};
export const km0 = (n: number) => Math.round(n).toLocaleString('en-US') + ' km';
/* Transport companies (fictional): each leg of the trip is hired from one company. */
export const TRUCKS = table({
  ridge: {
    n: 'Ridgeline Haulage',
    v: 'Volvo FH16',
    note: '1 driver · mandatory rest stops',
    drivers: 1,
    perKm: 2.5,
    min: 1500,
    risk: 0.1,
    delay: 2
  },
  north: {
    n: 'Northstar Freight',
    v: 'Mercedes-Benz Actros',
    note: '2 drivers · no long stops',
    drivers: 2,
    perKm: 3.5,
    min: 2500,
    risk: 0.06,
    delay: 2
  }
});
export const AIRLINES = table({
  skyvault: {
    n: 'Skyvault Cargo',
    v: 'Airbus A380F',
    note: 'four-engine double-deck freighter · 870 km/h',
    glb: 'cargo_2', // its model on the 3D map (models/vehicles/air/)
    kmh: 870,
    range: 8500,
    cost: 40000,
    risk: 0.05,
    delay: 2,
    // how it flies: take-off roll m/s², lift-off and touchdown m/s, climb rate m/s after lift-off and at the cruise
    perf: {acc: 1.7, vr: 82, vref: 72, vs0: 11, vsTop: 5}
  },
  meridian: {
    n: 'Meridian Air Freight',
    v: 'Airbus A300-600F',
    note: 'veteran freighter · 830 km/h',
    glb: 'cargo',
    kmh: 830,
    range: 4800,
    cost: 30000,
    risk: 0.08,
    delay: 3,
    perf: {acc: 2.1, vr: 76, vref: 69, vs0: 13, vsTop: 6}
  }
});
const restH = (km: number, drivers: number) => (drivers > 1 ? 0 : Math.floor(km / 80 / 11) * 10); // 1 driver: 10 h rest every 11 h at the wheel
/* Road: one truck company for the whole trip (real OSRM km), if there is an overland route to Sebring.
   Air: three companies: truck to a large airport near the base + flight to one near the circuit (+ 4 h of customs) +
   truck to the circuit; the player picks both airports (apFrom, apTo). */
export const truckLeg = (id: string, km: number, jam = 0) => {
  const v = TRUCKS[id],
    rest = restH(km, v.drivers);
  return {
    kind: 'road' as const,
    v,
    km,
    rest,
    stops: 0,
    h: (km / 80) * (1 + jam) + rest,
    cost: Math.round(Math.max(v.min, km * v.perKm) / 100) * 100
  };
};
export const airLeg = (id: string, km: number) => {
  const v = AIRLINES[id],
    stops = Math.floor(km / v.range);
  return {kind: 'air' as const, v, km, rest: 0, stops, h: km / v.kmh + stops * 1.5 + 4, cost: v.cost};
};
const BIG = AIRPORTS.ap.filter(a => a[3] === 0);
/** The n large airports nearest a point, within max km: the choices to fly from or to. */
const bigAps = (at: LatLon, n: number, max: number, min = 0) =>
  BIG.map(a => ({code: a[2], d: KM(at, {lat: a[0], lon: a[1]})}))
    .filter(a => a.d < max && a.d > min)
    .sort((x, y) => x.d - y.d)
    .slice(0, n)
    .map(a => a.code);
/** Departure airports: the base's own (nearest by road) and the large ones around its facilities. */
export const fromAps = (b: Base) => [b.ap, ...bigAps(b.site || b, 3, 250).filter(c => c !== b.ap)].slice(0, 3);
/** Arrival airports: the large ones around the circuit, not its own airfield (KSEF: no freighters, no customs). */
export const toAps = () => [CIRCUIT.ap, ...bigAps(CIRCUIT, 5, 300, 30).filter(c => c !== CIRCUIT.ap)].slice(0, 4);
/** The picked airports (G.apFrom, G.apTo), or the defaults. */
export const apFrom = (b: Base) => (fromAps(b).includes(G.apFrom) ? G.apFrom : b.ap);
export const apTo = () => (toAps().includes(G.apTo) ? G.apTo : CIRCUIT.ap);
export const apAt = (code: string) => APC.get(code)!;
/** Truck km from the base to a departure airport, or from an arrival airport to the circuit, until OSRM answers. */
export const guessKm = (b: Base, code: string, from: boolean) =>
  from
    ? code === b.ap
      ? b.apKm
      : KM(b.site || b, apAt(code)) * 1.3
    : code === MCO.code
      ? CITIES.mco
      : KM(apAt(code), CIRCUIT) * 1.3;
const flyKm = (b: Base | null) => {
  const f = b && APC.get(apFrom(b)),
    t = APC.get(apTo());
  return f && t ? KM(f, t) : 0;
};
/** Straight-line km from the team's facilities to its airport (0 before they are placed). */
export const siteApKm = (b: Base) => {
  const a = APC.get(b.ap);
  return a && b.site ? KM(b.site, a) : 0;
};
export const modes = (b: Base | null) => (b ? [b.road ? 'road' : '', flyKm(b) > 300 ? 'air' : ''].filter(Boolean) : []);
/** [label, kind, km, still being routed, traffic (TRAFFIC index)] of each leg to hire. A truck leg takes the km of its
    picked road route from the team's facilities (OSRM, G.rt) once it comes, the city's km until then or if it fails. */
export const legsOf = (b: Base, mode: string): [string, 'road' | 'air', number, boolean, number][] =>
  (
    (mode === 'road'
      ? [[`${b.n} → ${CIRCUIT.n}`, 'road', b.road]]
      : [
          [`${b.n} → ${apFrom(b)}`, 'road', guessKm(b, apFrom(b), true)],
          [`${apFrom(b)} → ${apTo()} · 4 h of customs`, 'air', flyKm(b)],
          [`${apTo()} → ${CIRCUIT.n}`, 'road', guessKm(b, apTo(), false)]
        ]) as [string, 'road' | 'air', number][]
  ).map(([n, kind, km], i) => {
    const [f, t] = legEnds(b, mode, i),
      r = kind === 'road' ? road(f, t, G.rt[i]) : null,
      ok = r && r !== 'wait' ? r : null;
    return [n, kind, ok ? Math.round(ok.km) : km, r === 'wait', ok ? traffic(ok, f) : 0];
  });
export type Road = {km: number; h: number; pts: number[][]}; // h: OSRM's driving hours; pts: [lat, lon]
const roads = new Map<string, Road[] | null | 'wait'>();
/** Traffic on a road route: no live data, so a level that changes every hour (seeded by the route), one more at rush
    hour where the leg starts (7-9 and 16-19 local solar time). jam = the extra share of driving time. */
export const TRAFFIC = [
  {n: 'Light', jam: 0, c: 'g'},
  {n: 'Moderate', jam: 0.08, c: 'a'},
  {n: 'Heavy', jam: 0.2, c: 'r'}
];
export function traffic(r: Road, at: LatLon, now = Date.now()) {
  const hr = Math.floor(now / 3.6e6),
    loc = (((hr + at.lon / 15) % 24) + 24) % 24,
    rush = (loc >= 7 && loc < 9) || (loc >= 16 && loc < 19) ? 1 : 0,
    seed = Math.sin(Math.round(r.km) * 12.9898 + hr * 78.233) * 43758.5453;
  return Math.min(2, Math.floor((seed - Math.floor(seed)) * 2) + rush);
}
/** The road routes between two places (OSRM with alternatives, up to 3; one request each): 'wait' while asked, null if
    it failed (a reload asks again). An answer fires 'pe-road' on window. */
export function roadsOf(f: LatLon, t: LatLon) {
  const k = `${f.lon.toFixed(5)},${f.lat.toFixed(5)};${t.lon.toFixed(5)},${t.lat.toFixed(5)}`;
  if (!roads.has(k)) {
    roads.set(k, 'wait');
    fetch(`https://router.project-osrm.org/route/v1/driving/${k}?overview=full&geometries=geojson&alternatives=3`)
      .then(r => r.json())
      .then(d => {
        if (d.code !== 'Ok') throw 0;
        roads.set(
          k,
          d.routes.map((r: {distance: number; duration: number; geometry: {coordinates: number[][]}}) => ({
            km: r.distance / 1000,
            h: r.duration / 3600,
            pts: r.geometry.coordinates.map(([lo, la]) => [la, lo])
          }))
        );
      })
      .catch(() => roads.set(k, null))
      .finally(() => dispatchEvent(new Event('pe-road')));
  }
  return roads.get(k)!;
}
/** Transport step parts: road or air, then per leg — a truck leg in two (where and which road, then the company),
    a flight in one. [name, leg (-1 = none), what is picked]. */
export const transParts = (): [string, number, 'mode' | 'route' | 'co'][] => [
  ['Mode', -1, 'mode'],
  ...((G.mode === 'air'
    ? [
        ['To airport', 0, 'route'],
        ['Truck', 0, 'co'],
        ['Flight', 1, 'co'],
        ['To Sebring', 2, 'route'],
        ['Truck', 2, 'co']
      ]
    : G.mode
      ? [
          ['Route', 0, 'route'],
          ['Truck', 0, 'co']
        ]
      : []) as [string, number, 'route' | 'co'][])
];
/** One of the road routes between two places (alt: G.rt of its leg; the first if there are fewer). */
export function road(f: LatLon, t: LatLon, alt = 0) {
  const r = roadsOf(f, t);
  return r && r !== 'wait' ? r[Math.min(alt || 0, r.length - 1)] : r;
}
const towns = new Map<string, Spot>();
/** The city an airport serves (the nearest one that has it as its airport). */
export const townOf = (code: string, at: LatLon) => {
  if (!towns.has(code)) {
    let best: Spot = {...at, n: code, cc: ''},
      d = 1e9;
    for (const c of CITIES.c)
      if (c[5] === code && KM(at, {lat: c[2], lon: c[3]}) < d) {
        d = KM(at, {lat: c[2], lon: c[3]});
        best = {lat: c[2], lon: c[3], n: c[0], cc: c[1]};
      }
    towns.set(code, best);
  }
  return towns.get(code)!;
};
/** Where leg i of a mode starts and ends: the team's facilities (or its city), airports, the circuit. */
export function legEnds(b: Base, mode: string, i: number): [Spot, Spot] {
  const home = {...(b.site || b), n: b.n, cc: b.cc},
    apt = (code: string, cc: string) => ({...APC.get(code)!, n: code, cc, ap: code}),
    track = {lat: CIRCUIT.lat, lon: CIRCUIT.lon, n: CIRCUIT.n, cc: CIRCUIT.cc};
  if (mode === 'road') return [home, track];
  const f = apt(apFrom(b), b.cc),
    t = apt(apTo(), CIRCUIT.cc);
  return [
    [home, f],
    [f, t],
    [t, track]
  ][i] as [Spot, Spot];
}
/** The trip's current leg and how far along it is (0-1). The first leg starts at departure and the last one ends at
    arrival: a delay stretches a one-leg trip, or the wait between legs (customs). */
export function tripLeg() {
  const t = G.trip,
    L = G.trans?.legs;
  if (!t || !L) return null;
  const e = t.p * t.hours,
    n = L.length;
  for (let i = 0, a = 0; i < n; a += L[i++].h) {
    const s = i === n - 1 && n > 1 ? t.hours - L[i].h : a,
      h = n === 1 ? t.hours : L[i].h;
    if (e < s + h || i === n - 1) return {i, p: Math.min(1, Math.max(0, (e - s) / h)), road: L[i].kind === 'road'};
  }
  return null;
}
/** How far along its leg the cargo is, 0-1: by time on the road, by distance flown in the air. */
export function legDone(l: {p: number; road: boolean}) {
  const fn = l.road ? null : flightNow();
  return fn ? Math.min(1, fn.s / fn.fl.S) : l.p;
}
/** Where the cargo is now: along its leg's OSRM route by road (by point), straight between the ends otherwise. */
export function cargoAt(): LatLon | null {
  const l = tripLeg();
  if (!l || !save.base) return null;
  const [f, t] = legEnds(save.base, G.mode, l.i),
    r = l.road ? road(f, t, G.rt[l.i]) : null;
  if (r && r !== 'wait') {
    const [lat, lon] = r.pts[Math.round(l.p * (r.pts.length - 1))];
    return {lat, lon};
  }
  const fn = l.road ? null : flightNow(); // a plane: where its flight is (rolling, climbing, cruising, landed)
  return fn ? flightAt(fn.fl, fn.s) : slerp(f, t, l.p);
}
/** The point a fraction p of the way from a to b along the great circle (a plane's way). */
export function slerp(a: LatLon, b: LatLon, p: number): LatLon {
  const r = Math.PI / 180,
    v = (q: LatLon) => [
      Math.cos(q.lat * r) * Math.cos(q.lon * r),
      Math.cos(q.lat * r) * Math.sin(q.lon * r),
      Math.sin(q.lat * r)
    ],
    A = v(a),
    B = v(b),
    w = Math.acos(Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])),
    k = w < 1e-9 ? [1 - p, p] : [Math.sin((1 - p) * w) / Math.sin(w), Math.sin(p * w) / Math.sin(w)],
    [x, y, z] = A.map((c, i) => c * k[0] + B[i] * k[1]);
  return {lat: Math.atan2(z, Math.hypot(x, y)) / r, lon: Math.atan2(y, x) / r};
}
/** The nearest city to a point. */
export function nearTown(p: LatLon) {
  let best = CITIES.c[0],
    d = 1e9;
  for (const c of CITIES.c) {
    const k = KM(p, {lat: c[2], lon: c[3]});
    if (k < d) [d, best] = [k, c];
  }
  return best[0];
}
/** The wind at an airport now from Open-Meteo: where it blows from, degrees; null if calm (< 10 km/h) or offline. */
export const windAt = (p: LatLon): Promise<number | null> =>
  fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(2)}&longitude=${p.lon.toFixed(2)}&current=wind_speed_10m,wind_direction_10m`
  )
    .then(r => r.json())
    .then(d => (d.current.wind_speed_10m >= 10 ? d.current.wind_direction_10m : null))
    .catch(() => null);
/** Live weather at a point from Open-Meteo (NOAA GFS and other models), null offline: the WMO code, gusts km/h, °C. */
export type Wx = {code: number; gust: number; temp: number};
export const weatherAt = (p: LatLon): Promise<Wx | null> =>
  fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(2)}&longitude=${p.lon.toFixed(2)}&current=weather_code,wind_gusts_10m,temperature_2m`
  )
    .then(r => r.json())
    .then(d => ({code: d.current.weather_code, gust: d.current.wind_gusts_10m, temp: d.current.temperature_2m}))
    .catch(() => null);
/** WMO weather codes bad enough to hold the cargo up (light rain and drizzle are not). */
const STORM: Record<number, string> = {
  63: 'Heavy rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Freezing rain',
  71: 'Snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow',
  81: 'Heavy showers',
  82: 'Violent showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Thunderstorm with hail'
};
/** The storm's name if the weather stops the cargo ('' if not): the codes above or gusts of 70 km/h or more. */
export const storm = (w: Wx | null) => (!w ? '' : STORM[w.code] || (w.gust >= 70 ? 'Strong wind' : ''));
export function plan(): Trans | null {
  // the hired transport, or null while a leg is missing
  const b = save.base;
  if (!b || !modes(b).includes(G.mode)) return null;
  const want = legsOf(b, G.mode),
    legs = want
      .map(([, kind, km, , tr], i) => {
        const id = G.co[i];
        return Object.hasOwn(kind === 'road' ? TRUCKS : AIRLINES, id)
          ? kind === 'road'
            ? truckLeg(id, km, TRAFFIC[tr].jam)
            : airLeg(id, km)
          : null;
      })
      .filter((l): l is Leg => !!l);
  if (legs.length < want.length) return null;
  return {
    kind: G.mode,
    tg: G.mode === 'air' ? 'AIR' : 'ROAD',
    n: legs[G.mode === 'air' ? 1 : 0].v.n,
    legs,
    h: Math.round(legs.reduce((a, l) => a + l.h, 0) * 10) / 10,
    cost: legs.reduce((a, l) => a + l.cost, 0),
    risk: 1 - legs.reduce((a, l) => a * (1 - l.v.risk), 1),
    delay: Math.max(...legs.map(l => l.v.delay))
  };
}
export const STEPS = [
  ['team', 'Team'],
  ['base', 'Base'],
  ['class', 'Class'],
  ['drivers', 'Drivers'],
  ['entry', 'Entry'],
  ['kit', 'Kit'],
  ['transport', 'Transport']
];
// two screens: setting up the team (Base, Class, Drivers) and RACES (Entry, Kit, Transport); each numbers its own steps
const RACE_STEPS = ['entry', 'kit', 'transport'];
export const isRaceStep = (k: string) => RACE_STEPS.includes(k);
export const stepsOf = (k: string) => STEPS.filter(([s]) => s !== 'team' && isRaceStep(s) === isRaceStep(k));
export const stepNo = (k: string) => stepsOf(k).findIndex(([s]) => s === k) + 1;
export const KITS = [
  {id: 'S', n: 'Small kit', cost: 5000, rep: 1},
  {id: 'M', n: 'Medium kit', cost: 10000, rep: 2},
  {id: 'L', n: 'Large kit', cost: 18000, rep: 4}
];
export const TEAMS = [
  'Arrow',
  'Coral',
  'Delta',
  'Everglade',
  'Falcon',
  'Gulfstream',
  'Harbor',
  'Ibis',
  'Jetty',
  'Key West',
  'Lakeside',
  'Mangrove',
  'Night Owl',
  'Orange Grove',
  'Palmetto',
  'Quay',
  'Redline',
  'Sawgrass',
  'Tidewater',
  'Ultra',
  'Velo',
  'Wildcat',
  'Yucca',
  'Zephyr'
];
export const $ = (id: string): any => document.getElementById(id);
export const fmt = (n: number) => (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US') + ' cr';
export const esc = (s: unknown) =>
  String(s).replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c] as string
  );
export const ICON: Record<string, string> = {
  plane:
    '<path fill="currentColor" d="M19 10l-3-1.3h-4L7.5 2.5H5.6l2.2 6.2H4.4L2.8 6.7H1.6l.9 3.3-.9 3.3h1.2l1.6-2h3.4l-2.2 6.2h1.9l4.5-6.2h4z"/>',
  truck:
    '<g fill="currentColor"><rect x="0.5" y="6" width="12" height="8"/><path d="M14 6.8h3.2q1.8 0 1.8 1.8v2.8q0 1.8-1.8 1.8H14z"/><rect x="15.6" y="5.4" width="1.4" height="9.2"/></g><path d="M17.6 8v4" stroke="#131a14" stroke-width="1.2"/>',
  reset:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M4.5 8.5A6 6 0 1 1 4 11.5"/><path d="M3.5 3.5v5h5"/></svg>',
  menu: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5h14M3 10h14M3 15h14"/></svg>',
  team: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="7" r="3.5"/><path d="M3 18c1-4 4-5.5 7-5.5s6 1.5 7 5.5"/></svg>',
  world:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="8"/><path d="M2 10h16M10 2c3 3 3 13 0 16M10 2c-3 3-3 13 0 16"/></svg>',
  pause:
    '<svg viewBox="0 0 20 20" fill="currentColor"><rect x="5" y="4" width="3.5" height="12"/><rect x="11.5" y="4" width="3.5" height="12"/></svg>',
  play: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M6 4l10 6-10 6z"/></svg>',
  list: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 5h10M7 10h10M7 15h10M3 5h.5M3 10h.5M3 15h.5"/></svg>',
  layers:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M10 2l8 4-8 4-8-4z"/><path d="M2 10l8 4 8-4M2 14l8 4 8-4"/></svg>',
  flag: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 2h1.6v16H4z"/><path d="M6 3h11v9H6z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 3h3v3H6zM12 3h3v3h-3zM9 6h3v3H9zM15 6h2v3h-2zM6 9h3v3H6zM12 9h3v3h-3z"/></svg>',
  wheel:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="2"/><path d="M2.5 9h5.5M12 9h5.5M10 12v6"/></svg>',
  box: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M2 6l8-4 8 4v8l-8 4-8-4z M2 6l8 4 8-4M10 10v8"/></svg>',
  wrench:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M13 2.5a4 4 0 0 0-3.6 5.6L2.8 14.7a1.6 1.6 0 0 0 2.3 2.3l6.6-6.6A4 4 0 0 0 17.5 7l-2.4 2.4-2.4-.6-.6-2.4L14.5 4z"/></svg>',
  gear: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="2.8"/><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3M4 4l2.1 2.1M13.9 13.9L16 16M4 16l2.1-2.1M13.9 6.1L16 4"/></svg>',
  info: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 6v.5"/></svg>',
  close:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 5l10 10M15 5L5 15"/></svg>',
  garage:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 18V7l8-5 8 5v11"/><path d="M5 18v-8h10v8M5 13h10M5 15.5h10"/></svg>',
  car: '<g fill="currentColor"><path d="M1.5 9l3-4h8.5l4 4h1.5v5h-17z"/></g><circle cx="5.5" cy="14" r="2" fill="#131a14"/><circle cx="14.5" cy="14" r="2" fill="#131a14"/>',
  back: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4l-6 6 6 6"/></svg>',
  cam: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M2 6h10v9H2z M12 9l6-3v9l-6-3"/></svg>',
  map: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 5l5-2 6 2 5-2v12l-5 2-6-2-5 2z M7 3v12M13 5v12"/></svg>'
};
/* ================= flights ================= */
const RAD = Math.PI / 180,
  clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const CRUISE_M = 10700, // cruise level, m above the sea (FL350)
  GLIDE = Math.tan(3 * RAD), // the approach: a 3° glide path to the runway
  SPEEDUP = 0.0011, // before touchdown the speed falls this much per m …
  SPEEDUP_UP = 0.004, // … and after lift-off it grows this much (250 kt ~3 min after take-off), up to the cruise
  OUT = 5000, // straight out along the runway after take-off, m, before turning toward the destination
  FINAL = 18000, // the final approach, straight in along the runway, m (the glide path is caught 17.7 km out)
  TURN = 4000, // turn radius, m
  INTERCEPT = 10000, // the arrival's last leg before the final, joining it at 30°, m
  V250 = 128, // 250 kt: the speed limit below 10,000 ft (3048 m) …
  LOW_M = 3048,
  VGAIN = 0.03, // … and above it a little more per m of height, up to the cruise
  ILS_M = 914, // the arrival flies level at 3,000 ft until it meets the glide path …
  LEVEL = 8000, // … for this many m
  FLARE = 250; // the glide path aims this far before the touchdown: the flare (h = GLIDE·x²/4·FLARE) floats to it

/** A runway at an airport for a heading (unit vector east, north, in m around the airport): the one pointing the
    most that way, longer ones first; [start, end] in local m. Without runway data, 3 km along the heading. */
function runwayFor(code: string, at: LatLon, h: number[]) {
  const wd = G.trip?.wind?.[code], // into the wind if there is some: it outweighs the heading
    u = wd == null ? null : [Math.sin(wd * RAD), Math.cos(wd * RAD)];
  const loc = (la: number, lo: number) => [(lo - at.lon) * 111320 * Math.cos(at.lat * RAD), (la - at.lat) * 110574];
  let best: number[][] | null = null,
    top = -9;
  for (const w of AIRPORTS.rw[code] || AIRPORTS.rs?.[code] || []) {
    const a = loc(w[0], w[1]),
      b = loc(w[2], w[3]),
      len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (const [p, q] of [
      [a, b],
      [b, a]
    ]) {
      const sc =
        ((q[0] - p[0]) * h[0] + (q[1] - p[1]) * h[1]) / len +
        Math.min(len, 3500) / 3500 +
        (u ? (3 * ((q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1])) / len : 0);
      if (sc > top) [top, best] = [sc, [p, q]];
    }
  }
  return (
    best || [
      [-1500 * h[0], -1500 * h[1]],
      [1500 * h[0], 1500 * h[1]]
    ]
  );
}
/** One end of a flight in local m around its airport: the runway [start, end], straight on for `out` m, then a turn
    toward the point q until heading for it. With `cut` (an arrival read backwards): first a 30° turn to q's side and
    `cut` m straight, so the plane joins the final at 30° as radar vectors it onto the localizer, not in a curve. */
function departure(rw: number[][], out: number, q: number[], cut = 0) {
  const [a, b] = rw,
    l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
    h = [(b[0] - a[0]) / l, (b[1] - a[1]) / l],
    p = [b[0] + h[0] * out, b[1] + h[1] * out],
    pts = [a, b, [...p]],
    // turning 5° a step (radius TURN) until heading `want()`
    turn = (want: () => number) => {
      for (let i = 0; i < 72; i++) {
        const now = Math.atan2(h[1], h[0]),
          d = Math.atan2(Math.sin(want() - now), Math.cos(want() - now));
        if (Math.abs(d) < 0.09) break;
        const r = now + Math.sign(d) * 0.087;
        h[0] = Math.cos(r);
        h[1] = Math.sin(r);
        p[0] += h[0] * TURN * 0.087;
        p[1] += h[1] * TURN * 0.087;
        pts.push([...p]);
      }
    },
    toQ = () => Math.atan2(q[1] - p[1], q[0] - p[0]);
  if (cut) {
    const now = Math.atan2(h[1], h[0]),
      d = Math.atan2(Math.sin(toQ() - now), Math.cos(toQ() - now));
    if (Math.abs(d) > 0.2) {
      const want = now + Math.sign(d) * 0.52;
      turn(() => want);
      p[0] += h[0] * cut;
      p[1] += h[1] * cut;
      pts.push([...p]);
    }
  }
  turn(toQ);
  return pts;
}
export type Flight = {
  f: Spot; // from (airport)
  t: Spot; // to
  pts: number[][]; // [lat, lon] from the take-off runway's start to where the landing roll stops
  S: number; // its length, m
  lo: number; // lift-off, m from the start
  td: number; // touchdown, m before the end
  ss: Float64Array; // m along it …
  ts: Float64Array; // … reached at this many s after the start
  hc: Float64Array; // … and the climb's height there, m over the departure runway
};
let flown: [string, Flight] | null = null;
/** A flight from airport f to t lasting `sec` s: the path (take-off, climb out on the runway's heading, a turn onto
    the great circle, the same backwards to land) and when it is where: rolling to lift-off (the airline's `perf`), speeding up to a
    cruise speed that makes it last `sec`, slowing down to its touchdown speed, braking to a stop. */
export function flight(f: Spot, t: Spot, sec: number): Flight {
  const P = (AIRLINES[G.co[1]] || AIRLINES.skyvault).perf,
    key = `${G.co[1]},${f.ap},${t.ap},${f.lat},${t.lat},${sec},${G.trip?.wind?.[f.ap!]},${G.trip?.wind?.[t.ap!]}`;
  if (flown?.[0] === key) return flown[1];
  const km = KM(f, t) || 1,
    near = (a: Spot, b: Spot) => slerp(a, b, Math.min(1, 60 / km)), // 60 km toward the other end
    loc = (o: LatLon, p: LatLon) => [(p.lon - o.lon) * 111320 * Math.cos(o.lat * RAD), (p.lat - o.lat) * 110574],
    ll = (o: LatLon, p: number[]) => [o.lat + p[1] / 110574, o.lon + p[0] / (111320 * Math.cos(o.lat * RAD))],
    unit = (v: number[]) => v.map(c => c / (Math.hypot(v[0], v[1]) || 1)),
    qf = loc(f, near(f, t)),
    qt = loc(t, near(t, f)),
    rf = runwayFor(f.ap!, f, unit(qf)),
    // landing the way the flight comes in: the runway pointing away from where it comes from
    [ta, tb] = runwayFor(t.ap!, t, unit(qt.map(c => -c))),
    tl = Math.hypot(tb[0] - ta[0], tb[1] - ta[1]) || 1,
    th = [(tb[0] - ta[0]) / tl, (tb[1] - ta[1]) / tl],
    roll = clamp(tl - 300, 1200, 2200), // the landing roll stops this far past the threshold
    stop = [ta[0] + th[0] * roll, ta[1] + th[1] * roll],
    dep = departure(rf, OUT, qf).map(p => ll(f, p)),
    arr = departure([stop, ta], FINAL, qt, INTERCEPT)
      .map(p => ll(t, p))
      .reverse(),
    a = {lat: dep.at(-1)![0], lon: dep.at(-1)![1]},
    b = {lat: arr[0][0], lon: arr[0][1]},
    n = Math.max(1, Math.ceil(KM(a, b) / 2)),
    mid = Array.from({length: n - 1}, (_, i) => slerp(a, b, (i + 1) / n)).map(p => [p.lat, p.lon]),
    pts = [...dep, ...mid, ...arr];
  let S = 0;
  for (let i = 1; i < pts.length; i++)
    S += KM({lat: pts[i - 1][0], lon: pts[i - 1][1]}, {lat: pts[i][0], lon: pts[i][1]}) * 1000;
  const lo = (P.vr * P.vr) / (2 * P.acc),
    td = Math.max(roll - 300, 600), // touching down 300 m past the threshold
    dec = (P.vref * P.vref) / (2 * td),
    grid: number[] = [0];
  for (let s = 0; s < S;) grid.push((s = Math.min(S, s + clamp(Math.min(s, S - s) * 0.01, 2, 2000))));
  // the climb: its rate (by height) over a typical speed there (250 kt low down, up to ~490 kt) is how much it gains
  // per m flown
  const ss = Float64Array.from(grid),
    hc = new Float64Array(grid.length);
  for (let i = 1, h = 0; i < grid.length; i++) {
    const s = (grid[i] + grid[i - 1]) / 2;
    if (s > lo) {
      const vn = Math.min(250, V250 + VGAIN * Math.max(0, h - LOW_M), P.vr + SPEEDUP_UP * (s - lo)),
        vs = Math.min(P.vs0 + ((P.vsTop - P.vs0) * h) / CRUISE_M, (CRUISE_M - h) / 40);
      h = Math.min(CRUISE_M, h + ((grid[i] - grid[i - 1]) * vs) / vn);
      if (CRUISE_M - h < 1) h = CRUISE_M;
    }
    hc[i] = h;
  }
  const fl0 = {S, lo, td, ss, hc} as Flight,
    hm = (s: number) => Math.min(climbM(fl0, s), glideM(fl0, s)),
    v = (s: number, vc: number) =>
      Math.max(
        0.5,
        Math.min(
          vc,
          V250 + VGAIN * Math.max(0, hm(s) - LOW_M), // 250 kt below 10,000 ft
          s < lo ? Math.sqrt(2 * P.acc * s) : P.vr + SPEEDUP_UP * (s - lo),
          S - s < td ? Math.sqrt(2 * dec * (S - s)) : P.vref + SPEEDUP * (S - s - td)
        )
      );
  const time = (vc: number, out?: Float64Array) => {
    let T = 0;
    for (let i = 1; i < grid.length; i++) {
      T += (grid[i] - grid[i - 1]) / v((grid[i] + grid[i - 1]) / 2, vc);
      if (out) out[i] = T;
    }
    return T;
  };
  // the cruise speed that makes the flight last `sec` (bisection: slower cruise, longer flight)
  let a0 = 60,
    a1 = 400;
  for (let i = 0; i < 40; i++)
    if (time((a0 + a1) / 2) > sec) a0 = (a0 + a1) / 2;
    else a1 = (a0 + a1) / 2;
  const ts = new Float64Array(grid.length),
    T = time(a1, ts),
    k = sec / T; // the rest when even 400 m/s (or 60) cannot make it
  for (let i = 0; i < ts.length; i++) ts[i] *= k;
  const fl = {f, t, pts, S, lo, td, ss, ts, hc};
  flown = [key, fl];
  return fl;
}
/** Where a flight is (m along it) after `sec` s. */
export function flownAt(fl: Flight, sec: number) {
  const {ss, ts} = fl;
  if (sec <= 0) return 0;
  if (sec >= ts[ts.length - 1]) return fl.S;
  let lo = 0,
    hi = ts.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ts[m] <= sec) lo = m;
    else hi = m;
  }
  return ss[lo] + ((ss[hi] - ss[lo]) * (sec - ts[lo])) / (ts[hi] - ts[lo] || 1);
}
/** A flight's speed s m along it, m/s. */
export function speedAt(fl: Flight, s: number) {
  const {ss, ts} = fl;
  let lo = 0,
    hi = ss.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ss[m] <= s) lo = m;
    else hi = m;
  }
  return (ss[hi] - ss[lo]) / (ts[hi] - ts[lo] || 1);
}
/** Height over the departure airport while climbing (m, from s m along the flight), and over the arrival one on
    the way down: the plane flies at the lower of the two, and never over the cruise level. */
export const climbM = (fl: Flight, s: number) => {
    const {ss, hc} = fl;
    if (s >= ss[ss.length - 1]) return hc[hc.length - 1];
    let lo = 0,
      hi = ss.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (ss[m] <= s) lo = m;
      else hi = m;
    }
    return hc[lo] + ((hc[hi] - hc[lo]) * (s - ss[lo])) / (ss[hi] - ss[lo] || 1);
  },
  glideM = (fl: Flight, s: number) => {
    // x m before the touchdown: the flare, the 3° glide path, level at 3,000 ft, then 3° again up to the cruise
    const x = fl.S - s - fl.td,
      x1 = ILS_M / GLIDE + FLARE; // where the glide path reaches 3,000 ft
    if (x <= 0) return 0;
    if (x < 2 * FLARE) return (GLIDE * x * x) / (4 * FLARE);
    if (x < x1) return GLIDE * (x - FLARE);
    return x < x1 + LEVEL ? ILS_M : ILS_M + GLIDE * (x - x1 - LEVEL);
  };
/** The point s m along a flight, [lat, lon]. */
export function flightAt(fl: Flight, s: number) {
  let d = 0;
  for (let i = 1; i < fl.pts.length; i++) {
    const [a, b] = [fl.pts[i - 1], fl.pts[i]],
      l = KM({lat: a[0], lon: a[1]}, {lat: b[0], lon: b[1]}) * 1000;
    if (d + l >= s || i === fl.pts.length - 1) {
      const u = clamp((s - d) / (l || 1), 0, 1);
      return {lat: a[0] + (b[0] - a[0]) * u, lon: a[1] + (b[1] - a[1]) * u};
    }
    d += l;
  }
  return {lat: fl.pts[0][0], lon: fl.pts[0][1]};
}
/** A flight leg's first GROUND_S s: loading at the stand, then taxiing to the runway. */
export const GROUND_S = 1200,
  airSec = (h: number) => (h - 4) * 3600 - GROUND_S; // from the take-off roll to the stop
/** The flight the cargo is on now, the s since its take-off roll began (< 0 while still at the stand or taxiing out)
    and how far along it (m; after landing it waits at its end, customs), or null. */
export function flightNow() {
  const k = tripLeg();
  if (!k || k.road || !save.base || !G.trans) return null;
  const [f, t] = legEnds(save.base, G.trans.kind, k.i),
    L = G.trans.legs[k.i],
    fl = flight(f, t, airSec(L.h)); // on the ground, in the air, then 4 h of customs
  const sec = k.p * L.h * 3600 - GROUND_S; // s since the take-off roll began (< 0 before)
  return {k, fl, sec, s: flownAt(fl, sec)};
}
/** A landed cargo plane in customs: its airport and the s left before the truck leaves, or null. */
export function customs() {
  const fn = flightNow(),
    t = G.trip,
    L = G.trans?.legs;
  if (!fn || fn.s < fn.fl.S || !t || !L) return null;
  return {ap: fn.fl.t.ap!, left: Math.max(0, (t.hours - L[L.length - 1].h - t.p * t.hours) * 3600)};
}
