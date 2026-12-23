/* Base site: a 3D map of the base city and its airport, the second part of the Base step. Built in the browser for
   any city, streamed in chunks (one web-mercator tile at zoom 13, ≈ 4 km) around where the camera looks, nearest
   first, and dropped when far: AWS Terrain Tiles elevation, and from the Overture Maps tiles (the open map Pocket
   Pilots credits): land and sea, land cover, land use, rivers and lakes, the airport layout, roads and every
   building with its footprint and height. Ground painted with its own palette (it does not try to match the globe).
   Lit by the city's real local time: at night, window, street and runway lights. Camera: an orbit like the
   circuit's AERIAL. */
import * as THREE from 'three';
import {BufferGeometryUtils} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {PMTiles} from 'pmtiles';
import {
  AIRLINES,
  $,
  CIRCUIT,
  KM,
  LIVERIES,
  apTo,
  esc,
  flightAt,
  flight,
  flightNow,
  airSec,
  GROUND_S,
  customs,
  km0,
  legEnds,
  road,
  slerp,
  tripLeg,
  climbM,
  glideM,
  speedAt,
  CRUISE_M,
  type Flight,
  type LatLon,
  type Spot
} from './data';
import {G, duskF, nightF, hm, persist, save} from './save';
import {GFX, renderer, sky} from './track';
import {
  M,
  RELIEF,
  RAD,
  Z,
  NZ,
  FZ,
  FAR,
  FLOADS,
  SEG,
  TEXC,
  TREE,
  FLOOR,
  BAY,
  LOT,
  LOTS,
  LOADS,
  STASH,
  LITE_M2,
  SEEN,
  PAN,
  CARS_NEAR,
  CARS_FAR,
  TER,
  OVERTURE,
  SKY,
  GRASS,
  FOREST,
  LAND,
  SNOW,
  SEA,
  URBAN,
  CROP,
  BARE,
  WET,
  ROAD,
  WALL,
  ROOF,
  GLOW,
  RUNWAY,
  APRON,
  LOT_NO,
  LOT_WHY,
  COVER,
  USE,
  roadW,
  MAIN,
  HIGHWAY,
  CARS,
  CARC,
  LEFT,
  hash,
  seed,
  setSeed,
  tri,
  type Drape,
  type Feat,
  type Painted,
  type Job,
  type Flat,
  type FlatOut,
  type Read,
  type ReadOut
} from './paint';
import {renderAll, skyDay, skyDusk, skyK, skyNight, viewOffset} from './main';

/** A label on the map. */
type Pin = LatLon & {cls: string; text: string; up?: number}; // (up: units over the ground)
/** What the map shows: its centre and name, the country (driving side), the airport (runway lights), what the first
    view frames (units), labels, a road route, the team's facilities (hq) and whether a tap places them. */
type View = LatLon & {
  key: string;
  leg?: string; // a flight's, the same through all its stretches
  n: string;
  cc: string;
  ap: string;
  span: number;
  pins: Pin[];
  route?: [LatLon, LatLon];
  alt?: number; // the picked road route (G.rt)
  hq?: LatLon & {rot?: number};
  pick?: boolean;
  follow?: number; // a truck on the route, this far along it (0-1), with a chase camera
  fly?: Flight; // instead of a road route: a flight (take-off, great circle, landing), the plane following it
  way?: number[][]; // the flight's path and its taxi to the apron after it, [lat, lon]
  len?: number; // its length, m
  pre?: number; // of which the taxi out before the take-off roll, m
  from?: LatLon; // a truck leaving from a landed plane: its stand, before the road route
  parked?: number[][]; // that plane's way (it sits at the end)
};
const apLL = (code: string) => {
  const a = AIRPORTS.ap.find(x => x[2] === code);
  return a && {lat: a[0], lon: a[1]};
};
/** Two places in one view: together when close (< 30 km), otherwise the first one. */
const frame = (a: LatLon, b: LatLon | undefined) => {
  const d = b ? KM(a, b) : 99;
  return d < 30
    ? {lat: (a.lat + b!.lat) / 2, lon: (a.lon + b!.lon) / 2, span: (d * 1000) / M, far: false}
    : {lat: a.lat, lon: a.lon, span: 1200, far: true};
};
/** The view of the current moment: the cargo on a truck, its stop at the circuit's airport, or the base. */
function view(): View {
  const b = save.base!,
    team = (save.team || 'Base').toUpperCase();
  const k = G.phase === 'trip' && G.trans ? tripLeg() : null;
  if (k && !k.road) {
    // the cargo flying: the plane over the map. The map is flat around its centre: a new centre every FLY_KM km
    const {fl, s: at, sec} = flightNow()!,
      {f, t} = fl,
      tx = taxiOf(fl),
      cu = customs(),
      // at the stand until it taxis out (TAXI m/s) to start the take-off roll at 0 s; after the landing roll it
      // taxis to its stand and waits there through customs. m: along the whole way, taxi out first
      m =
        sec < 0
          ? Math.max(0, tx.pre + sec * TAXI)
          : tx.pre +
            (at < fl.S
              ? at
              : fl.S + Math.min(tx.len - tx.pre - fl.S, Math.max(0, sec - fl.ts[fl.ts.length - 1]) * TAXI)),
      // its stretches: the first and last ones centred on their airports, the others on their middle
      n = Math.max(1, Math.round(fl.S / 1000 / FLY_KM)),
      s = Math.min(n - 1, Math.floor((at / fl.S) * n)),
      c = n > 1 && s === 0 ? f : n > 1 && s === n - 1 ? t : flightAt(fl, ((s + 0.5) / n) * fl.S),
      leg = `fly:${k.i}:${f.ap}:${t.ap}`,
      end = at < fl.S / 2 ? f : t;
    return {
      key: `${leg}:${s}`,
      leg,
      lat: c.lat,
      lon: c.lon,
      n: `${f.ap} → ${t.ap}`,
      cc: end.cc,
      ap: end.ap!,
      span: 300,
      pins: [
        ...[f, t].map(a => ({...a, cls: '', text: esc(a.ap!)})),
        // landed: a sign over the plane while customs keep the cargo (the truck leaves after)
        ...(cu ? [{...flightAt({...fl, pts: tx.way}, m), cls: 'a', text: `CUSTOMS · ${hm(cu.left)}`, up: 5}] : [])
      ],
      fly: fl,
      way: tx.way,
      len: tx.len,
      pre: tx.pre,
      follow: m / tx.len
    };
  }
  if (k?.road) {
    // the cargo on a truck leg: the truck along its road route
    const [f, t] = legEnds(b, G.trans!.kind, k.i),
      home = k.i === 0 && !!b.site,
      // the truck from the airport: it leaves from the stand where the plane is parked
      pk = k.i === 2 && G.trans!.kind === 'air' ? landed() : null;
    return {
      key: `trip:${G.trans!.kind}${k.i}:${f.lat},${f.lon}`,
      lat: f.lat,
      lon: f.lon,
      n: f.n,
      cc: f.cc,
      ap: f.ap || t.ap || b.ap,
      span: 300,
      pins: [
        {...f, cls: home ? 'a' : 'w', text: home ? esc(team) : esc(f.n.toUpperCase())},
        {...t, cls: '', text: esc(t.n.toUpperCase())}
      ],
      route: [f, t],
      alt: G.rt[k.i],
      hq: home ? b.site : undefined,
      follow: k.p,
      ...(pk && pk.len - pk.pre > pk.fl.S ? {from: doorOf(pk.way, glbNow()).truck, parked: pk.way} : {})
    };
  }
  // the base: the city and its airport, where a tap places the team's facilities
  const a = apLL(b.ap),
    v = frame(b, a);
  return {
    key: `base:${b.lat},${b.lon}`,
    lat: v.lat,
    lon: v.lon,
    n: b.n,
    cc: b.cc,
    ap: b.ap,
    span: v.span,
    pins: [
      {...b, cls: 'w', text: esc(b.n.toUpperCase())},
      ...(a ? [{...a, cls: '', text: esc(b.ap) + (v.far ? ` · ${km0(b.apKm)}` : '')}] : []),
      ...(b.site ? [{...b.site, cls: 'a', text: esc(team)}] : [])
    ],
    hq: b.site,
    pick: true
  };
}
const TAXI = 8; // taxiing, m/s
/** Where a landed plane parks: the point of an apron (Overture, from OpenStreetMap) nearest to `to` (where the truck
    leaves) within 3 km of where its landing roll stopped, and its way there along the airport's taxiways (`taxi`,
    [lat, lon] from the runway exit, when they lead there); undefined while the tiles load, null if there is none.
    `from`: the runway point behind the stop (its heading). */
type Stand = LatLon & {taxi?: number[][]};
const stands = new Map<string, Stand | null | 'wait'>();
function standOf(stop: LatLon, to: LatLon, from: LatLon) {
  const key = `${stop.lat},${stop.lon},${to.lat},${to.lon}`;
  if (!stands.has(key)) {
    stands.set(key, 'wait');
    const [gx, gy] = llM(stop.lat, stop.lon),
      [ox, oy] = llM(to.lat, to.lon),
      u = 1 / (40075016 * Math.cos(stop.lat * RAD)), // 1 m in mercator units here
      tx = Math.floor(gx * NZ),
      ty = Math.floor(gy * NZ);
    Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => overture('base', Z, tx + (i % 3) - 1, ty + ((i / 3) | 0) - 1)))
      .then(fs => {
        let best: number[] | null = null,
          top = Infinity;
        for (const f of fs.flat()) {
          if (f.layer !== 'infrastructure' || f.type !== 3 || f.p.class !== 'apron') continue;
          let x0 = 1,
            y0 = 1,
            x1 = 0,
            y1 = 0;
          for (const r of f.g)
            for (let i = 0; i < r.length; i += 2) {
              [x0, x1, y0, y1] = [
                Math.min(x0, r[i]),
                Math.max(x1, r[i]),
                Math.min(y0, r[i + 1]),
                Math.max(y1, r[i + 1])
              ];
            }
          // ponytail: 40 m samples inside the apron (even-odd over its rings), not its true middle or a free stand
          for (let x = x0; x < x1; x += 40 * u)
            for (let y = y0; y < y1; y += 40 * u) {
              if (Math.hypot(x - gx, y - gy) > 3000 * u) continue;
              let inside = false;
              for (const r of f.g)
                for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
                  if (
                    r[i + 1] > y !== r[j + 1] > y &&
                    x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]
                  )
                    inside = !inside;
              const d = Math.hypot(x - ox, y - oy);
              if (inside && d < top) [top, best] = [d, [x, y]];
            }
        }
        const toLL = (p: number[]) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * p[1]))) / RAD, p[0] * 360 - 180];
        if (!best) return stands.set(key, null);
        const [lat, lon] = toLL(best),
          path = taxiway(fs.flat(), [gx, gy], llM(from.lat, from.lon), best, u);
        stands.set(key, {lat, lon, taxi: path?.map(toLL)});
      })
      .catch(() => stands.delete(key)); // asked again
  }
  const s = stands.get(key);
  return s === 'wait' ? undefined : s;
}
/** Airport life: other airlines' planes parked nose-in at an airport's gates (Overture `airport_gate` points, from
    OpenStreetMap, at the terminal): [lat, lon, heading east, north], the plane's middle between the gate and the
    nearest taxiway or taxilane (≤ 200 m), one every 60 m at most. */
const gates = new Map<string, number[][] | 'wait'>();
function gatesOf(at: LatLon) {
  const key = `${at.lat},${at.lon}`;
  if (!gates.has(key)) {
    gates.set(key, 'wait');
    const [gx, gy] = llM(at.lat, at.lon),
      u = 1 / (40075016 * Math.cos(at.lat * RAD)),
      tx = Math.floor(gx * NZ),
      ty = Math.floor(gy * NZ);
    Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => overture('base', Z, tx + (i % 3) - 1, ty + ((i / 3) | 0) - 1)))
      .then(fs => {
        const all = fs.flat(),
          ways = all.filter(f => f.layer === 'infrastructure' && f.type === 2 && /^taxi/.test(String(f.p.class))),
          out: number[][] = [],
          put: number[][] = [];
        for (const f of all) {
          if (f.layer !== 'infrastructure' || f.type !== 1 || f.p.class !== 'airport_gate') continue;
          const [x, y] = [f.g[0][0], f.g[0][1]];
          if (Math.hypot(x - gx, y - gy) > 6000 * u || put.some(q => Math.hypot(q[0] - x, q[1] - y) < 60 * u)) continue;
          // ponytail: the nearest taxiway vertex (not segment), fine on the dense Overture lines
          let best = 200 * u,
            nx = 0,
            ny = 0;
          for (const w of ways)
            for (const r of w.g)
              for (let i = 0; i < r.length; i += 2) {
                const d = Math.hypot(r[i] - x, r[i + 1] - y);
                if (d < best && d > 40 * u) [best, nx, ny] = [d, r[i] - x, r[i + 1] - y];
              }
          if (!nx && !ny) continue;
          const k = 38 * u, // the twin's nose (29 m) and some room to the gate
            ex = nx / best,
            ey = ny / best,
            mx = x + ex * k,
            my = y + ey * k;
          put.push([x, y]);
          out.push([
            Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) / RAD,
            mx * 360 - 180,
            -ex, // the nose toward the gate (mercator y is south)
            ey
          ]);
        }
        gates.set(key, out);
      })
      .catch(() => gates.delete(key));
  }
  const g = gates.get(key);
  return g === 'wait' ? undefined : g;
}
const TAILS = [0x2a5caa, 0x1f8a5a, 0xc8a020, 0x7a3fa0, 0x30a0c0, 0xd06020, 0x222831].map(
  c => new THREE.MeshLambertMaterial({color: c})
);
/** The parked planes of the map's big airports (≤ 15 km from its centre), made once their gates are known;
    none where the team's own plane stands (the way's ends). */
// ponytail: one clone per plane (~15 draw calls each, ≤ ~40 per airport); instance them if the frame rate suffers
const parked = new THREE.Group(),
  SEAT = 0.02; // what stands on an airport's ground, over it (20 cm: just clear of the painted aprons)
let parkedFor = '';
function park(v: View) {
  for (const m of parked.children) m.position.y = yAt(m.position.x, m.position.z) + SEAT; // (its ground loads late)
  if (parkedFor === v.key || !shells.cargo || starting) return;
  const aps = AIRPORTS.ap.filter(a => a[3] === 0 && KM({lat: a[0], lon: a[1]}, v) < 15);
  const lists = aps.map(a => gatesOf({lat: a[0], lon: a[1]}));
  if (lists.some(g => !g)) return;
  parkedFor = v.key;
  parked.clear();
  const ends = v.way ? [v.way[0], v.way.at(-1)!] : v.parked ? [v.parked.at(-1)!] : [];
  for (const g of lists)
    for (const [lat, lon, he, hn] of g!) {
      if (ends.some(p => KM({lat: p[0], lon: p[1]}, {lat, lon}) < 0.12)) continue;
      const m = shells.cargo.clone(),
        tail = TAILS[Math.abs(Math.round(lat * 1e5 + lon * 1e5)) % TAILS.length],
        [x, z] = toXZ(lat, lon);
      m.traverse(o => {
        if (o instanceof THREE.Mesh && (o.material as THREE.Material).name === 'livery') o.material = tail;
      });
      m.position.set(x, yAt(x, z) + SEAT, z);
      m.rotation.y = Math.atan2(hn, he);
      parked.add(m);
    }
}
/** The way from a runway to a stand along an airport's taxiways and taxilanes (Overture lines, mercator x, y): a
    graph of their points (points < 8 m apart are one node: where lines meet, and where a tile cut them), the
    shortest way from the stand back to a taxiway node on the runway's centreline ahead of the stop (`stop`, rolling
    from `back`), then on to the stand. Null when no taxiway leads there. u: 1 m in mercator units. */
function taxiway(fs: Feat[], stop: number[], back: number[], stand: number[], u: number) {
  const nodes: number[][] = [],
    adj: number[][] = [],
    cell = new Map<string, number[]>(),
    R = 8 * u,
    id = (x: number, y: number) => {
      const cx = Math.floor(x / R),
        cy = Math.floor(y / R);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const i of cell.get(`${cx + dx},${cy + dy}`) || [])
            if (Math.hypot(nodes[i][0] - x, nodes[i][1] - y) < R) return i;
      nodes.push([x, y]);
      adj.push([]);
      const k = `${cx},${cy}`;
      cell.set(k, [...(cell.get(k) || []), nodes.length - 1]);
      return nodes.length - 1;
    };
  // the lines' segments, cut where they cross and where another one's point is < 15 m from them: the tiles are
  // simplified, and lose the points where taxiways meet
  const segs: number[][] = [];
  for (const f of fs)
    if (f.layer === 'infrastructure' && f.type === 2 && /taxi/.test(String(f.p.class)))
      for (const l of f.g)
        for (let i = 2; i < l.length; i += 2)
          if (Math.hypot(l[i] - stop[0], l[i + 1] - stop[1]) < 4000 * u)
            segs.push([l[i - 2], l[i - 1], l[i], l[i + 1]]);
  const cuts = segs.map(() => [0, 1]),
    links: number[][][] = [],
    SNAP = 15 * u;
  // ponytail: all pairs (a few thousand segments, once a flight); a grid if it shows
  for (let i = 0; i < segs.length; i++) {
    const [ax, ay, bx, by] = segs[i],
      dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy || 1;
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const [cx, cy, ex, ey] = segs[j];
      if (j > i) {
        const fx = ex - cx,
          fy = ey - cy,
          den = dx * fy - dy * fx;
        if (den) {
          const t = ((cx - ax) * fy - (cy - ay) * fx) / den,
            w = ((cx - ax) * dy - (cy - ay) * dx) / den;
          if (t > 0 && t < 1 && w > 0 && w < 1) (cuts[i].push(t), cuts[j].push(w));
        }
      }
      for (const [px, py] of [
        [cx, cy],
        [ex, ey]
      ]) {
        const t = ((px - ax) * dx + (py - ay) * dy) / l2;
        if (t <= 0 || t >= 1) continue;
        const q = [ax + dx * t, ay + dy * t];
        if (Math.hypot(px - q[0], py - q[1]) < SNAP) (cuts[i].push(t), links.push([[px, py], q]));
      }
    }
  }
  const edge = (a: number, b: number) => a !== b && (adj[a].push(b), adj[b].push(a));
  segs.forEach(([ax, ay, bx, by], i) => {
    const ks = cuts[i].sort((a, b) => a - b).map(t => id(ax + (bx - ax) * t, ay + (by - ay) * t));
    for (let k = 1; k < ks.length; k++) edge(ks[k - 1], ks[k]);
  });
  for (const [p, q] of links) edge(id(p[0], p[1]), id(q[0], q[1]));
  const n = nodes.length,
    d2 = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let end = -1;
  for (let i = 0; i < n; i++) if (adj[i].length && (end < 0 || d2(nodes[i], stand) < d2(nodes[end], stand))) end = i;
  if (end < 0 || d2(nodes[end], stand) > 600 * u) return null;
  // ponytail: O(n²) Dijkstra (a few thousand nodes at a big airport, once a flight); a heap if it shows
  const dist = new Float64Array(n).fill(Infinity),
    next = new Int32Array(n).fill(-1),
    done = new Uint8Array(n);
  dist[end] = 0;
  for (;;) {
    let i = -1;
    for (let j = 0; j < n; j++) if (!done[j] && dist[j] < Infinity && (i < 0 || dist[j] < dist[i])) i = j;
    if (i < 0) break;
    done[i] = 1;
    for (const j of adj[i]) {
      const w = dist[i] + d2(nodes[i], nodes[j]);
      if (w < dist[j]) [dist[j], next[j]] = [w, i];
    }
  }
  // the exit: a node on the centreline (< 45 m off it), up to 2.5 km ahead, the shortest roll + taxi
  const l = d2(stop, back) || 1,
    h = [(stop[0] - back[0]) / l, (stop[1] - back[1]) / l];
  let start = -1,
    top = Infinity;
  for (let i = 0; i < n; i++) {
    const v = [nodes[i][0] - stop[0], nodes[i][1] - stop[1]],
      al = v[0] * h[0] + v[1] * h[1],
      off = Math.abs(v[0] * h[1] - v[1] * h[0]);
    if (off < 45 * u && al > -30 * u && al < 2500 * u && dist[i] + al < top) [top, start] = [dist[i] + al, i];
  }
  if (start < 0) return null;
  const way: number[][] = [];
  for (let i = start; i >= 0; i = next[i]) way.push(nodes[i]);
  way.push(stand);
  // without the merged points' wobble (points < 4 m off the line between their neighbours go), corners rounded
  const keep = (a: number, b: number): number[][] => {
    let k = -1,
      top = 4 * u;
    for (let i = a + 1; i < b; i++) {
      const [p, q, r] = [way[a], way[b], way[i]],
        l = d2(p, q) || 1,
        off = Math.abs((q[0] - p[0]) * (p[1] - r[1]) - (p[0] - r[0]) * (q[1] - p[1])) / l;
      if (off > top) [top, k] = [off, i];
    }
    return k < 0 ? [way[a]] : [...keep(a, k), ...keep(k, b)];
  };
  let out = [...keep(0, way.length - 1), stand];
  for (let it = 0; it < 2; it++)
    out = [
      out[0],
      ...out.slice(1).flatMap((q, i) => {
        const p = out[i];
        return [
          [p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25],
          [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]
        ];
      }),
      stand
    ];
  return out;
}
/** A flight with its taxi out before and in after: from the stand nearest where the first truck stops along the
    departure airport's taxiways to the runway (`pre` m, none if they don't lead there), and after landing along the
    arrival's taxiways to the stand (taxiway()), or where they don't join up an L: off the runway toward the stand's
    side, along it (a parallel taxiway, ~190 m out) and into the apron. Without the stands (yet), the flight alone. */
const taxied = new Map<Flight, {stand: LatLon; out?: Stand | null; way: number[][]; len: number; pre: number}>();
const lenOf = (w: number[][]) => {
  let l = 0;
  for (let i = 1; i < w.length; i++) l += KM({lat: w[i - 1][0], lon: w[i - 1][1]}, {lat: w[i][0], lon: w[i][1]}) * 1000;
  return l;
};
function taxiOf(fl: Flight) {
  const [a, z] = fl.pts.slice(-2),
    [p0, p1] = fl.pts,
    stop = {lat: z[0], lon: z[1]},
    b = save.base!,
    [home, fa] = legEnds(b, 'air', 0),
    [, sb] = legEnds(b, 'air', 2),
    r = road(fl.t, sb, G.rt[2]),
    r0 = road(home, fa, G.rt[0]),
    st =
      r === 'wait' ? undefined : standOf(stop, r ? {lat: r.pts[0][0], lon: r.pts[0][1]} : fl.t, {lat: a[0], lon: a[1]}),
    out =
      r0 === 'wait'
        ? undefined
        : standOf(
            {lat: p0[0], lon: p0[1]},
            r0 ? {lat: r0.pts.at(-1)![0], lon: r0.pts.at(-1)![1]} : fl.f,
            {lat: 2 * p0[0] - p1[0], lon: 2 * p0[1] - p1[1]} // behind the runway's start: its heading
          ),
    pre = out?.taxi ? [...out.taxi].reverse() : []; // the stand, the taxiways, the runway entry …
  if (pre.length) pre.push(p0); // … and its start
  if (!st) return {stand: stop, way: [...pre, ...fl.pts], len: lenOf(pre) + fl.S, pre: lenOf(pre)};
  const old = taxied.get(fl);
  if (old && old.stand === st && old.out === out) return old;
  const c = Math.cos(stop.lat * RAD),
    loc = (p: number[]) => [(p[1] - stop.lon) * 111320 * c, (p[0] - stop.lat) * 110574],
    ll = (p: number[]) => [stop.lat + p[1] / 110574, stop.lon + p[0] / (111320 * c)],
    h = loc(a).map(v => -v / (Math.hypot(...loc(a)) || 1)), // the runway's heading
    q = loc([st.lat, st.lon]),
    al = q[0] * h[0] + q[1] * h[1],
    side = q[0] * -h[1] + q[1] * h[0], // left of the heading > 0
    off = Math.sign(side) * Math.min(Math.abs(side), 190),
    n = [-h[1] * off, h[0] * off],
    p1i = [h[0] * 150 + n[0], h[1] * 150 + n[1]], // a rapid exit
    p2 = [h[0] * al + n[0], h[1] * al + n[1]],
    taxi = st.taxi || [p1i, p2, q].map(ll), // along the taxiways, or an L: a rapid exit, a parallel taxiway
    o = {
      stand: st,
      out,
      way: [...pre, ...fl.pts, ...taxi],
      len: lenOf(pre) + fl.S + lenOf([z, ...taxi]),
      pre: lenOf(pre)
    };
  taxied.set(fl, o);
  return o;
}
/** The cargo's plane parked at its stand at the circuit's end of the flight (its leg done), or null. */
function landed() {
  const b = save.base!,
    L = G.trans!.legs[1],
    [f, t] = legEnds(b, 'air', 1),
    fl = flight(f, t, airSec(L.h));
  return {fl, ...taxiOf(fl)};
}
export const siteView = () =>
  !!save.base &&
  ((G.phase === 'paddock' && G.step === 'base' && G.site) ||
    (G.phase === 'trip' && (G.stop || (G.tripMap === '3d' && !!tripLeg()))));
/** A flight's map gets a new centre about every FLY_KM km; a plane above HIGH_M (m over its airports) loads no chunks. */
const FLY_KM = 100,
  HIGH_M = 2500;
/** The airports' heights, m (apLevel: the median of the relief along their runways), once known. */
const apElev = new Map<string, number>();
function elevOf(code: string, at: LatLon) {
  if (!apElev.has(code)) {
    apElev.set(code, NaN);
    const rw = AIRPORTS.rw[code] || [[at.lat, at.lon, at.lat, at.lon]];
    apLevel(code, rw).then(e => apElev.set(code, e));
  }
  return apElev.get(code)!;
}
/** The map's key and name (the loading screen). */
export const siteSpot = () => {
  const v = view();
  return {key: `${v.leg || v.key}#${starts}`, n: v.n};
};

/** Lit per face (flat shading; Lambert lights per vertex here), no shine: the ground, its draped shapes and the
    roads, each triangle one tone. */
const FACET = {flatShading: true, shininess: 0, specular: 0x000000};
const scene = new THREE.Scene(),
  cam = new THREE.PerspectiveCamera(50, 1, 5, 40000),
  // a low sun from the south-west, its light per face (FACET): hills read as facets, like Pocket Pilots; hard
  // pixelated shadows of the buildings and trees near the camera's target
  sun = new THREE.DirectionalLight(0xffffff, 1.1),
  hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5a5448, 0.6),
  fog = new THREE.Fog(SKY, 3000, 9000),
  dome = new THREE.Mesh(sky.geometry, (sky.material as THREE.MeshBasicMaterial).clone()), // the circuit's sky
  // under everything, so the ground not loaded yet is plain land (the mean colour of what has loaded) and not sky
  floor = new THREE.Mesh(
    new THREE.PlaneGeometry(4e5, 4e5).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({color: SKY})
  ),
  tone = new THREE.Color(),
  glowMat = new THREE.PointsMaterial({size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true}),
  // a car seen from afar: one pixel, its headlight (LED white or halogen yellow), day and night
  carGlow = glowMat.clone(), // the cars' and the truck's lamps: bigger close up (see frameSite)
  dotMat = new THREE.PointsMaterial({size: 1, sizeAttenuation: false, vertexColors: true}),
  // buildings: light baked into the vertex colours (a sun from the south-west), dimmed as a whole at night
  // every building, from the map or filler: walls of windows (one row a floor, lit at night) and plain roofs, the
  // vertex colours tint them (cream walls, terracotta or grey roofs)
  wallMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    map: tile(false),
    emissiveMap: tile(true),
    emissive: 0xffffff,
    emissiveIntensity: 0
  }),
  roofMat = new THREE.MeshLambertMaterial({vertexColors: true}), // plain: a tile texture shimmers from afar
  bldMats = [wallMat, roofMat],
  // a chunk's draped ground (see drape() in paint.ts): a material per layer, drawn in layer order (see FLAT)
  drapeMats = Array.from(
    {length: 8},
    () =>
      new THREE.MeshPhongMaterial({
        ...FACET,
        vertexColors: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8
      })
  ),
  // roads: ribbons laid on the ground's triangles, painted over the draped ground (see FLAT)
  roadMat = new THREE.MeshPhongMaterial({
    ...FACET,
    color: 0xcccccc, // lit like the ground: darker than its colour so that it ends up the same by day
    vertexColors: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8
  }),
  // bridges and the ramps up to them: like the roads, but over what passes under them (they write depth)
  deckMat = new THREE.MeshPhongMaterial({
    ...FACET,
    color: 0xcccccc,
    vertexColors: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2
  }),
  // where a road goes down into a tunnel the ground is open: over each cut a lid at the ground's height, never seen,
  // marks its pixels in the stencil where nothing hides it, then takes the ground there out of the depth buffer, so the
  // road, the cars and the walls down there show (see FLAT)
  lidMat = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    colorWrite: false,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 2,
    stencilZPass: THREE.ReplaceStencilOp
  }),
  holeMat = new THREE.ShaderMaterial({
    vertexShader:
      'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
    side: THREE.DoubleSide,
    colorWrite: false,
    depthFunc: THREE.AlwaysDepth,
    stencilWrite: true,
    stencilRef: 2,
    stencilFunc: THREE.EqualStencilFunc
  }),
  // the trip's route on the ground: white behind the truck, amber dashes ahead (hidden by what stands in front)
  routeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: false,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8
  }),
  routeMesh = new THREE.Mesh(new THREE.BufferGeometry(), routeMat),
  // lane markings: on the roads, under the route (see FLAT)
  markMat = new THREE.MeshPhongMaterial({
    ...FACET,
    color: 0xada9a0,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8
  }),
  carMat = new THREE.MeshLambertMaterial({vertexColors: true}),
  // trees: a faceted crown (like Sebring's), on the forest painted on the ground and here and there in parks
  // on a short trunk: its colour (times the tree's tint) darker than the crown's
  treeGeo = BufferGeometryUtils.mergeBufferGeometries(
    [
      [new THREE.IcosahedronGeometry(0.6, 0).scale(1, 1.25, 1).translate(0, 1.05, 0), 1],
      [new THREE.CylinderGeometry(0.09, 0.12, 0.5, 5).translate(0, 0.25, 0).toNonIndexed(), 0.45]
    ].map(([g, k]) => {
      const b = g as THREE.BufferGeometry;
      b.deleteAttribute('uv');
      b.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(b.attributes.position.count * 3).fill(k as number), 3)
      );
      return b;
    })
  ),
  // far off (past TREE_LOD) only the crown, a plain octahedron: 8 triangles, not 40 (Atlanta has a million trees in view)
  treeLow = (() => {
    const b = new THREE.OctahedronGeometry(0.6, 0).scale(1, 1.25, 1).translate(0, 1.05, 0);
    b.deleteAttribute('uv');
    b.setAttribute('color', new THREE.BufferAttribute(new Float32Array(b.attributes.position.count * 3).fill(1), 3));
    return b;
  })(),
  treeMat = new THREE.MeshLambertMaterial({vertexColors: true}),
  // filler houses, where the ground is built-up but the map has no buildings: a gabled house with windows
  // all the same footprint, 3 to 5 floors, a tiled or a grey roof
  houseGeos = [ROOF[0], ROOF[4]].flatMap(r => [3, 4, 5].map(f => gabled(f, r))),
  skyC = new THREE.Color(),
  GREY = new THREE.Color();
dome.renderOrder = -1;
/** Draw order of what lies flat on the ground, before anything that stands on it (renderOrder 0: cars, the truck,
    buildings, trees). The layers over the ground write no depth and only beat the ground itself by a small offset, so
    each paints over the one before it, and whatever stands on them, drawn after, is never cut by them (a big depth
    offset pulled the roads over the cars' wheels at grazing angles). */
const FLAT = {
  ground: -6,
  far: -5,
  drape: -4,
  lid: -3.9,
  hole: -3.8,
  cut: -3.7,
  road: -3,
  deck: -2.8,
  mark: -2.5,
  route: -2
};
floor.renderOrder = FLAT.far;
dome.renderOrder = -7; // first, or it would show in the open ground over a tunnel's ramp (see lidMat)
(dome.material as THREE.MeshBasicMaterial).depthWrite = false;
// the team's facilities: a factory block with an amber roof, where the player taps (save.base.site)
const HQ_L = 12, // 120 × 80 m, units
  HQ_W = 8,
  hq = new THREE.Group(),
  ray = new THREE.Raycaster(),
  ndc = new THREE.Vector2(),
  // its shadow under the pointer: green where it fits, red where not
  ghost = new THREE.Mesh(
    new THREE.BoxGeometry(HQ_L + 0.4, 2, HQ_W + 0.4).translate(0, 1, 0),
    new THREE.MeshBasicMaterial({color: 0x5cff7a, transparent: true, opacity: 0.45, depthWrite: false})
  );
ghost.visible = false;
hq.add(
  new THREE.Mesh(
    new THREE.BoxGeometry(HQ_L, 1.8, HQ_W).translate(0, 0.9, 0),
    new THREE.MeshLambertMaterial({color: 0xd8dade})
  ),
  new THREE.Mesh(
    new THREE.BoxGeometry(HQ_L + 0.2, 0.15, HQ_W + 0.2).translate(0, 1.87, 0),
    new THREE.MeshLambertMaterial({color: 0xf0b43c})
  )
);
// a street car (one mesh: the vertex colours shade the instance's colour): a plain box until its model loads (below)
let carGeo = new THREE.BoxGeometry(0.46, 0.15, 0.19).translate(0, 0.075, 0);
carGeo.setAttribute(
  'color',
  new THREE.BufferAttribute(new Float32Array(carGeo.attributes.position.count * 3).fill(1), 3)
);
// the cargo's truck from its model (below), shown 3× its size like the cars (x = forward); its night glow: head and
// tail lights, like the cars'
const truck = new THREE.Group();
{
  const glow = new THREE.BufferGeometry();
  glow.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([0.83, 0.1, -0.09, 0.83, 0.1, 0.09, -0.83, 0.12, -0.1, -0.83, 0.12, 0.1]),
      3
    )
  );
  glow.setAttribute(
    'color',
    new THREE.BufferAttribute(new Float32Array([1, 0.95, 0.8, 1, 0.95, 0.8, 1, 0.15, 0.1, 1, 0.15, 0.1]), 3)
  );
  truck.add(new THREE.Points(glow, carGlow));
}
truck.scale.setScalar(3);
// the street car and the truck from their models (metres, nose at −x) in scene units, nose at +x; the car's parts
// shaded by material in one mesh for instancing, its wheels fixed
const toScene = new THREE.Matrix4().makeScale(0.1, 0.1, 0.1).multiply(new THREE.Matrix4().makeRotationY(Math.PI)),
  SHADE: Record<string, number> = {glass: 0.2, tyre: 0.08, tail: 0.6};
new GLTFLoader().load('models/vehicles/casual/car.glb', gl => {
  gl.scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  gl.scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.geometry as THREE.BufferGeometry,
      g = (src.index ? src.toNonIndexed() : src.clone()).applyMatrix4(
        new THREE.Matrix4().multiplyMatrices(toScene, o.matrixWorld)
      );
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const k = SHADE[(o.material as THREE.Material).name] ?? 1;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(k), 3));
    parts.push(g);
  });
  const old = carGeo;
  carGeo = BufferGeometryUtils.mergeBufferGeometries(parts);
  carMesh.geometry = carGeo;
  old.dispose();
});
// the truck's cab in the team's livery (see frameSite); its wheels turn as it goes: [node, radius in metres]
const cabMat = new THREE.MeshLambertMaterial(),
  wheels: [THREE.Object3D, number][] = [];
new GLTFLoader().load('models/vehicles/casual/truck.glb', gl => {
  const m = gl.scene;
  m.traverse(o => {
    if (o.name.startsWith('wheel_')) {
      const b = new THREE.Box3().setFromObject(o);
      wheels.push([o, (b.max.y - b.min.y) / 2]);
    }
    if (!(o instanceof THREE.Mesh) || o.material instanceof THREE.MeshBasicMaterial) return; // lamps stay unlit
    const t = o.material as THREE.MeshStandardMaterial;
    o.material = t.name === 'cab' ? cabMat : new THREE.MeshLambertMaterial({color: t.color});
    o.castShadow = true;
  });
  m.applyMatrix4(toScene);
  truck.add(m);
});
// the cargo planes (flights), one per airline model (AIRLINES glb), their own colours, lit face by face (low poly like
// the cars). Each leg of the landing gear (gear_<leg>_*) hangs from a pivot at its top: [pivot, axis, fold sign]
const plane = new THREE.Group(),
  planes: Record<string, THREE.Group> = {},
  shells: Record<string, THREE.Object3D> = {}, // the bare models, for the planes parked at the gates
  gear: [THREE.Object3D, 'x' | 'z', number][] = [],
  strobes: THREE.Object3D[] = [],
  beacons: THREE.Object3D[] = [],
  landL: THREE.Object3D[] = [], // landing lights
  spoilers: THREE.Object3D[] = [], // spoiler panels on the wings (hinged at their front edge), up after touchdown
  flaps: THREE.Object3D[] = [], // trailing-edge flaps (hinged at their front edge), out for take-off and landing
  slats: THREE.Object3D[] = [], // leading-edge slats (hinged at their back edge), drooped with the flaps
  revs: THREE.Object3D[] = []; // the thrust reversers' open cascades round each engine, while braking
// each model's lights, in its metres (x back, y up, z to the left): the left wingtip (red; green on the right, the
// strobes just behind), the tail, the top and belly beacons, the left landing light at the wing root (both sides),
// and the engines' exhausts (contrails); its main-deck cargo door on the left (x, sill height, fuselage half-width)
const LAMPS: Record<
  string,
  {
    tip: number[];
    tail: number[];
    top: number[];
    low: number[];
    land: number[];
    eng: number[][];
    door: number[];
    eye: number[];
  }
> = {
  cargo: {
    tip: [11.8, 5.6, 29.3],
    tail: [29.3, 7.4],
    top: [-2, 8.3],
    low: [-12, 1.9],
    land: [-7, 3, 3.2],
    eng: [[-1.7, 2.1, 10]],
    door: [-21, 4.9, 2.7],
    eye: [-28.3, 6.3] // the cockpit camera: just ahead of the windscreen (from behind, its frames blocked the view)
  },
  cargo_2: {
    tip: [14.7, 6.8, 39.9],
    tail: [36.4, 9],
    top: [-2, 10.5],
    low: [-12, 1.5],
    land: [-16, 3, 4],
    eng: [
      [-4.8, 2.75, 14.2],
      [2.2, 3.75, 24.5]
    ],
    door: [-27, 4.6, 3.4],
    eye: [-34.8, 6.8]
  }
};
/** The flight's camera (the trip's 3D map, a plane flying): behind it, from its left side, from the nearest
    airport's tower (≤ 12 km, else behind) or from the pilots' seat. Not saved. */
export const FLY_CAMS = ['chase', 'side', 'tower', 'cockpit'] as const;
export let flyCam: (typeof FLY_CAMS)[number] = 'chase';
export const nextFlyCam = () => (flyCam = FLY_CAMS[(FLY_CAMS.indexOf(flyCam) + 1) % FLY_CAMS.length]);
/** The real weather where the map is (Open-Meteo, at its centre; on a flight every SKY_KM along it): cloud cover low
    and mid (0-1) and rain or snow (mm/h). Flights fly through low-poly clouds (two layers, as many as the cover says;
    over a city they would hide the map); rain or snow falls around the camera (under the clouds); an overcast sky
    is greyer. */
type Sky = {low: number; mid: number; wet: number; snow: boolean};
export const skies = new Map<string, Sky | 'wait'>(); // (window.PE.skies: tests set the weather)
function skyOf(at: LatLon) {
  const key = `${at.lat.toFixed(1)},${at.lon.toFixed(1)}`;
  if (!skies.has(key)) {
    skies.set(key, 'wait');
    fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${at.lat.toFixed(2)}&longitude=${at.lon.toFixed(2)}&current=cloud_cover_low,cloud_cover_mid,precipitation,snowfall`
    )
      .then(r => r.json())
      .then(d =>
        skies.set(key, {
          low: d.current.cloud_cover_low / 100,
          mid: d.current.cloud_cover_mid / 100,
          wet: d.current.precipitation,
          snow: d.current.snowfall > 0
        })
      )
      .catch(() => setTimeout(() => skies.delete(key), 60000)); // (no network: as it was; asked again in a minute)
  }
  const w = skies.get(key);
  return w === 'wait' ? undefined : w;
}
const SKY_KM = 50,
  CLOUD_M = [1500, 4500], // the layers' height over the ground (on a flight, over its airports' level), m
  CELL = 120, // a cloud cell's side, units
  CELLS = 27, // cells with clouds around the plane: out to where the fog hides them
  cloudMat = new THREE.MeshLambertMaterial({color: 0xf4f6f8}),
  clouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), cloudMat, 5000),
  DROPS = 4000,
  dropGeo = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      Float32Array.from({length: DROPS * 6}, () => Math.random() * 1e4), // (spread: wrapped around the camera)
      3
    )
  ),
  drops = new THREE.LineSegments(dropGeo, new THREE.LineBasicMaterial({color: 0xaab4c0, transparent: true}));
clouds.castShadow = true;
clouds.frustumCulled = false; // (spread over the whole map)
drops.frustumCulled = false;
let wxOn = false, // the first weather is in
  wx: Sky = {low: 0, mid: 0, wet: 0, snow: false},
  cloudY = 0, // the low layer's height, units
  cloudsAt = ''; // the plane's cell and the cover the clouds were laid for
/** The weather on the map, easing over ~20 s to what it is where the plane is now, and the clouds of a flight around
    the plane: a puff (squashed icosahedron) in each 1.2 km cell that the layer's cover picks, at random. The cells are
    the clouds mesh's own, which recentre() moves with the land: a cloud stays where it is while the plane passes. */
function weather(v: View, dt: number) {
  if (!ready) return;
  const s = v.fly ? Math.max(0, v.follow! * v.len! - v.pre!) : 0,
    q = SKY_KM * 1000,
    w = skyOf(v.fly ? flightAt(v.fly, Math.min(v.fly.S, (Math.floor(s / q) + 0.5) * q)) : v);
  if (w) {
    const e = wxOn ? 1 - Math.exp(-dt / 7) : 1,
      to = (a: number, b: number) => a + (b - a) * e;
    wx = {low: to(wx.low, w.low), mid: to(wx.mid, w.mid), wet: to(wx.wet, w.wet), snow: w.snow};
    wxOn = true;
  }
  let y0 = yAt(0, 0);
  if (v.fly) {
    // over the level of the airports, from one's to the other's along the way
    const [a, b] = [v.fly.f, v.fly.t].map(a => ((Math.max(0, elevOf(a.ap!, a)) - low) / M) * RELIEF);
    if (isNaN(a + b)) return;
    y0 = a + (b - a) * clamp(s / v.fly.S, 0, 1);
  }
  cloudY = y0 + CLOUD_M[0] / M;
  clouds.visible = !!v.fly;
  if (!v.fly) return;
  clouds.position.y = y0;
  const ci = Math.round((O.x - clouds.position.x) / clouds.scale.x / CELL),
    cj = Math.round((O.z - clouds.position.z) / CELL),
    at = [ci >> 1, cj >> 1, Math.round(wx.low * 50), Math.round(wx.mid * 50)].join();
  if (at === cloudsAt) return;
  cloudsAt = at;
  let n = 0;
  const m = new THREE.Matrix4(),
    p = new THREE.Vector3(),
    sc = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0),
    qt = new THREE.Quaternion();
  for (const [L, cover] of [wx.low, wx.mid].entries())
    for (let i = ci - CELLS; i <= ci + CELLS; i++)
      for (let j = cj - CELLS; j <= cj + CELLS; j++) {
        if (Math.hypot(i - ci, j - cj) > CELLS) continue;
        const r = (k: number) => hash(i * 977 + j * 131 + L * 71, k),
          full = clamp((cover - r(0)) * 10, 0, 1); // (as the cover changes they grow and shrink)
        if (!full || n >= 5000) continue;
        const sz = (40 + r(1) * 80) * full;
        m.compose(
          p.set((i + r(2)) * CELL, CLOUD_M[L] / M + r(3) * 20, (j + r(4)) * CELL),
          qt.setFromAxisAngle(up, r(5) * 6.3),
          sc.set(sz, sz * 0.3, sz * 0.7)
        );
        clouds.setMatrixAt(n++, m);
      }
  clouds.count = n;
  clouds.instanceMatrix.needsUpdate = true;
}
/** Rain (or snow) around the camera: streaks in a box that moves with it, falling (slower and short for snow). */
function rain(dt: number) {
  const on = wx.wet > 0.1 && cam.position.y < cloudY;
  drops.visible = on;
  if (!on) return;
  const a = dropGeo.attributes.position as THREE.BufferAttribute,
    B = clamp(O.d * 0.6, 4, 40),
    L = wx.snow ? 0.01 * B : 0.03 * B, // streak length
    vy = (wx.snow ? 0.1 : 1) * B * dt * 1.5,
    c = cam.position,
    n = Math.min(DROPS, Math.round(DROPS * clamp(wx.wet / 4, 0.25, 1)));
  dropGeo.setDrawRange(0, n * 2);
  (drops.material as THREE.LineBasicMaterial).color.set(wx.snow ? 0xffffff : 0xaab4c0);
  for (let i = 0; i < n; i++) {
    let x = a.getX(i * 2) - c.x,
      y = a.getY(i * 2) - c.y - vy,
      z = a.getZ(i * 2) - c.z;
    // wrapped into the box around the camera
    const w = (u: number) => ((((u + B) % (2 * B)) + 2 * B) % (2 * B)) - B;
    [x, y, z] = [w(x), w(y), w(z)];
    a.setXYZ(i * 2, c.x + x, c.y + y, c.z + z);
    a.setXYZ(i * 2 + 1, c.x + x, c.y + y + L, c.z + z);
  }
  a.needsUpdate = true;
}
/** The way a plane at the end of `way` ([lat, lon]) faces: over its last 30 m, as along() (unit east, north). */
function endHead(way: number[][]) {
  const b = way[way.length - 1],
    c = Math.cos(b[0] * RAD);
  let e = 0,
    n = 0;
  for (let i = way.length - 2; i >= 0 && Math.hypot(e, n) < 30; i--) {
    e = (b[1] - way[i][1]) * 111320 * c;
    n = (b[0] - way[i][0]) * 110574;
  }
  const l = Math.hypot(e, n) || 1;
  return [e / l, n / l];
}
/** Where the cargo comes off a plane parked at the end of `way`: out of the main-deck door onto a loader beside it,
    down into the truck backed up to the loader. The loader's and the truck's centres and the way out from the plane
    (unit east, north). */
function doorOf(way: number[][], glb: string) {
  const b = way[way.length - 1],
    c = Math.cos(b[0] * RAD),
    f = endHead(way),
    out = [-f[1], f[0]], // its left
    [dx, , hw] = LAMPS[glb].door,
    at = (k: number) => ({
      lat: b[0] + (-dx * f[1] + k * out[1]) / 110574,
      lon: b[1] + (-dx * f[0] + k * out[0]) / (111320 * c)
    });
  return {loader: at(hw + 4.2), truck: at(hw + 16.6), out};
}
const glbNow = () => (AIRLINES[G.co[1]]?.glb || 'cargo') as string;
// the main-deck loader (metres, x out from the plane): its chassis, its platform (raised to the door, lowered to the
// truck's bed) and a container going down on it, in customs
const loader = new THREE.Group(),
  platform = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.3, 3.6).translate(0, -0.15, 0),
    new THREE.MeshLambertMaterial({color: 0xe0b020})
  ),
  uld = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 1.6, 3.1).translate(0, 0.8, 0),
    new THREE.MeshLambertMaterial({color: 0xb9bec4})
  );
{
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(8, 1, 3).translate(0, 0.5, 0),
    new THREE.MeshLambertMaterial({color: 0x3a3d42})
  );
  platform.position.x = -2.2;
  for (const o of [chassis, platform, uld]) {
    o.castShadow = true;
    loader.add(o);
  }
  loader.scale.setScalar(1 / M);
  loader.visible = false;
}
// contrails: two crossed strips (flat and upright) from just behind each exhaust, TRAIL m long, widening and fading
// out (alpha map along them); shown high up (CON_M) only
const TRAIL = 1200,
  CON_M = 8000,
  trailMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    alphaMap: (() => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 1;
      const g = c.getContext('2d')!,
        gr = g.createLinearGradient(0, 0, 64, 0);
      gr.addColorStop(0, '#000');
      gr.addColorStop(0.04, '#aaa');
      gr.addColorStop(1, '#000');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 1);
      return new THREE.CanvasTexture(c);
    })()
  }),
  trailGeo = (() => {
    const x0 = 12,
      w0 = 0.8,
      w1 = 8,
      ps: number[] = [],
      uv: number[] = [];
    for (const [ay, az] of [
      [0, 1],
      [1, 0]
    ])
      for (const [x, w, u] of [
        [x0, w0, 0],
        [x0 + TRAIL, w1, 1]
      ])
        (ps.push(x, -w * ay, -w * az, x, w * ay, w * az), uv.push(u, 0, u, 1));
    return new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(ps, 3))
      .setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      .setIndex([0, 1, 3, 0, 3, 2, 4, 5, 7, 4, 7, 6]);
  })(),
  trails: THREE.Object3D[] = [];
for (const [k, L] of Object.entries(LAMPS)) {
  const grp = (planes[k] = new THREE.Group());
  grp.visible = false;
  plane.add(grp);
  new GLTFLoader().load(`models/vehicles/air/${k}.glb`, gl => {
    gl.scene.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry = o.geometry.toNonIndexed();
      o.geometry.computeVertexNormals();
      const m = o.material as THREE.MeshStandardMaterial;
      o.material = new THREE.MeshLambertMaterial({color: m.color, name: m.name});
      o.castShadow = true;
    });
    shells[k] = gl.scene.clone(); // (gear down, no lights: the parked ones)
    shells[k].applyMatrix4(toScene);
    gl.scene.updateMatrixWorld(true);
    const legs = new Map<string, THREE.Object3D[]>();
    gl.scene.traverse(o => {
      const k = /^gear_([a-z]+)_/.exec(o.name)?.[1];
      if (k) legs.set(k, [...(legs.get(k) || []), o]);
    });
    for (const [k, os] of legs) {
      const b = new THREE.Box3();
      os.forEach(o => b.expandByObject(o));
      const c = b.getCenter(new THREE.Vector3()),
        pv = new THREE.Group();
      pv.position.set(c.x, b.max.y, c.z);
      gl.scene.add(pv);
      os.forEach(o => pv.attach(o));
      // the nose leg folds back (nose is -x), the others in toward the belly
      gear.push(k === 'nose' ? [pv, 'z', 1] : [pv, 'x', -Math.sign(c.z)]);
    }
    // steady red/green wingtips and white tail, white strobes flashing twice at the tips and tail, red beacons
    // blinking on top and under the belly
    const lamp = (c: number, px: number, ps: number[][]) => {
      const p = new THREE.Points(
        new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ps.flat(), 3)),
        new THREE.PointsMaterial({color: c, size: px, sizeAttenuation: false})
      );
      gl.scene.add(p);
      return p;
    };
    const [x, y, z] = L.tip;
    lamp(0xff2a2a, 4, [[x, y, z]]); // left (z+: the model's right is -z)
    lamp(0x2aff5a, 4, [[x, y, -z]]);
    lamp(0xffffff, 4, [[L.tail[0], L.tail[1], 0]]);
    strobes.push(
      lamp(0xffffff, 7, [
        [x + 1.1, y, -z],
        [x + 1.1, y, z],
        [L.tail[0] + 0.1, L.tail[1], 0]
      ])
    );
    beacons.push(
      lamp(0xff3020, 6, [
        [L.top[0], L.top[1], 0],
        [L.low[0], L.low[1], 0]
      ])
    );
    landL.push(
      lamp(0xfff6d8, 8, [
        [L.land[0], L.land[1], L.land[2]],
        [L.land[0], L.land[1], -L.land[2]]
      ])
    );
    for (const [ex, ey, ez] of L.eng)
      for (const z of [ez, -ez]) {
        const t = new THREE.Mesh(trailGeo, trailMat);
        t.position.set(ex, ey, z);
        t.renderOrder = 1;
        gl.scene.add(t);
        trails.push(t);
      }
    // spoilers and reversers, laid on the model where rays down (and up) hit its wings and engines
    const rc = new THREE.Raycaster(),
      hitY = (o: THREE.Object3D | undefined, x: number, z: number, down = true) => {
        if (!o) return undefined;
        rc.set(new THREE.Vector3(x, down ? 50 : -50, z), new THREE.Vector3(0, down ? -1 : 1, 0));
        return rc.intersectObject(o, true)[0]?.point.y;
      },
      span = (o: THREE.Object3D | undefined, x0: number, x1: number, z: number) => {
        let a = Infinity,
          b = -Infinity;
        for (let x = x0; x <= x1; x += 0.2) if (hitY(o, x, z) !== undefined) [a, b] = [Math.min(a, x), Math.max(b, x)];
        return b - a > 0.5 ? [a, b] : null;
      },
      wing = gl.scene.getObjectByName('wings'),
      skin = new THREE.MeshLambertMaterial({color: 0xd4d8dc}),
      // 5 panels a side from the wing root to ~60% of the span, a sixth of the chord wide, a third ahead of the
      // trailing edge (where the flaps start)
      z0 = L.land[2] + 1,
      z1 = 0.62 * L.tip[2],
      NSP = 5;
    for (const side of [1, -1])
      for (let i = 0; i < NSP; i++) {
        const z = side * (z0 + ((z1 - z0) * (i + 0.5)) / NSP),
          ch = span(wing, -30, 30, z);
        if (!ch) continue;
        const c = ch[1] - ch[0],
          xh = ch[1] - 0.33 * c,
          yh = hitY(wing, xh, z);
        if (yh === undefined) continue;
        const pv = new THREE.Group(),
          m = new THREE.Mesh(new THREE.BoxGeometry(0.17 * c, 0.08, ((z1 - z0) / NSP) * 0.92), skin);
        m.position.x = 0.085 * c;
        pv.add(m);
        pv.position.set(xh, yh + 0.03, z);
        pv.visible = false;
        gl.scene.add(pv);
        spoilers.push(pv);
      }
    // flaps on the trailing edge's inner 3/4, slats along the whole leading edge: hidden inside the wing until they
    // move out (a fifth of the chord; the flaps slide back as they drop)
    const panel = (x: number, y: number, z: number, w: number, c: number, dir: number, to: THREE.Object3D[]) => {
      const pv = new THREE.Group(),
        m = new THREE.Mesh(new THREE.BoxGeometry(0.2 * c, 0.07, w), skin);
      m.position.x = 0.1 * c * dir;
      pv.add(m);
      pv.position.set(x, y, z);
      pv.userData.c = c;
      pv.userData.x = x;
      pv.visible = false;
      gl.scene.add(pv);
      to.push(pv);
    };
    for (const [to, a, b, n, dir] of [
      [flaps, z0 - 0.5, 0.74 * L.tip[2], 4, 1],
      [slats, z0, 0.95 * L.tip[2], 5, -1]
    ] as [THREE.Object3D[], number, number, number, number][])
      for (const side of [1, -1])
        for (let i = 0; i < n; i++) {
          const z = side * (a + ((b - a) * (i + 0.5)) / n),
            ch = span(wing, -30, 30, z);
          if (!ch) continue;
          const c = ch[1] - ch[0],
            x = dir > 0 ? ch[1] - 0.2 * c : ch[0] + 0.2 * c,
            top = hitY(wing, x, z),
            bot = hitY(wing, x, z, false);
          if (top !== undefined && bot !== undefined) panel(x, (top + bot) / 2, z, ((b - a) / n) * 0.94, c, dir, to);
        }
    const eng = gl.scene.getObjectByName('engines'),
      cascade = new THREE.MeshLambertMaterial({color: 0x2b2b2e, side: THREE.DoubleSide});
    // (on the inner engines only: the A380's outer ones have none)
    for (const [ex, , ez] of L.eng.slice(0, 1))
      for (const z of [ez, -ez]) {
        const n = span(eng, ex - 12, ex + 2, z);
        if (!n) continue;
        const l = n[1] - n[0],
          xb = n[1] - 0.38 * l, // the sleeve slides back here, opening the cascades
          top = hitY(eng, xb, z),
          bot = hitY(eng, xb, z, false);
        if (top === undefined || bot === undefined) continue;
        const r = (top - bot) / 2,
          band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.03, r * 1.03, 0.22 * l, 10, 1, true), cascade);
        band.rotation.z = Math.PI / 2;
        band.position.set(xb, (top + bot) / 2, z);
        band.visible = false;
        gl.scene.add(band);
        revs.push(band);
      }
    gl.scene.applyMatrix4(toScene);
    grp.add(gl.scene);
  });
}
/** Show the model of the airline flying the cargo (G.co[1]): cargo_2 (A380F) or cargo (twin). */
const pickPlane = () => {
  const k = AIRLINES[G.co[1]]?.glb || 'cargo';
  for (const [m, g] of Object.entries(planes)) g.visible = m === k;
};
scene.add(plane, parked, clouds, drops);
// tyre smoke: grey puffs left on the runway where the main wheels touch down, growing and fading out in PUFF_S s
const PUFF_S = 2,
  puffGeo = new THREE.IcosahedronGeometry(1, 0),
  puffs = Array.from({length: 64}, () => {
    const m = new THREE.Mesh(
      puffGeo,
      new THREE.MeshPhongMaterial({
        color: 0xdcdcdc,
        shininess: 0,
        transparent: true,
        depthWrite: false,
        flatShading: true
      })
    );
    m.visible = false;
    m.userData.t = -1; // when it was left, s
    scene.add(m);
    return m;
  });
let puffAt = 0, // the last puff, s
  revAt = 0; // and off the reversers
function smoke(now: number, dt: number, on: boolean, rev: boolean) {
  if (on && now - puffAt > 0.07) {
    puffAt = now;
    const w = new THREE.Vector3();
    for (const [pv, ax] of gear) {
      if (ax !== 'x' || !pv.parent?.parent?.visible) continue; // the main legs of the model on show
      const p = puffs.find(p => !p.visible);
      if (!p) break;
      pv.getWorldPosition(w);
      p.position.set(w.x, yAt(w.x, w.z) + 0.1, w.z);
      p.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      p.userData.t = now;
      p.userData.a = 0.55;
      p.visible = true;
    }
  }
  // reverse thrust: the air blown forward off each open reverser stirs the runway beside the engine
  if (rev && now - revAt > 0.25) {
    revAt = now;
    const w = new THREE.Vector3();
    for (const o of revs) {
      if (!o.parent?.parent?.visible) continue;
      const p = puffs.find(p => !p.visible);
      if (!p) break;
      o.getWorldPosition(w);
      p.position.set(w.x, yAt(w.x, w.z) + 0.2, w.z);
      p.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      p.userData.t = now;
      p.userData.a = 0.25;
      p.visible = true;
    }
  }
  for (const p of puffs) {
    if (!p.visible) continue;
    const k = (now - p.userData.t) / PUFF_S;
    if (k >= 1) p.visible = false;
    p.scale.setScalar((0.12 + 0.3 * Math.sqrt(k)) * PLANE_S); // ~2.5 m to ~8 m across
    p.position.y += dt * 0.05;
    (p.material as THREE.MeshPhongMaterial).opacity = p.userData.a * (1 - k) ** 2;
  }
}
routeMesh.frustumCulled = false; // (laid again as the camera moves)
routeMesh.renderOrder = FLAT.route;
sun.shadow.mapSize.set(2048, 2048);
// the sun 2570 units from its target (see frameSite, which sets the bias too)
Object.assign(sun.shadow.camera, {near: 1400, far: 3800});
scene.add(sun, sun.target, hemi, dome, floor, hq, ghost, truck, loader, routeMesh);
scene.fog = fog;

let city = '', // the city the chunks belong to
  starts = 0, // maps opened (each one has its loading screen)
  moving = false, // recentring
  starting = false,
  ready = false, // the chunks in the first view are in: the far land starts
  shown = false, // and the far land in it too: the loading screen goes
  low = 0, // lowest land height at the centre, m (inland cities: Denver is at 1,600 m)
  tones = 0, // chunks in tone
  bottom = 0, // lowest ground loaded, units: the haze floor goes under it (valleys below the centre)
  span = 1200, // what the first view frames, units
  ctr = {lat: 0, lon: 0},
  cur: View | null = null, // what the loaded map shows
  ap = {code: '', lat: 0, lon: 0};
/** The buildings' wall texture: 8 × 8 bays of a floor with two windows (16 px each, repeated); lit = its night, 10-20 %
    of the windows lit at random (each floor of the tile its own share: buildings start on different stretches), so
    the city is not one sheet of light. White where the vertex colour tints it. */
function tile(lit: boolean) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = lit ? '#000' : '#fff';
  g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 16) {
    const on = 0.1 + Math.random() * 0.1; // this floor's lit share (built at load, before hash exists)
    for (let x = 0; x < 128; x += 16)
      for (const w of [3, 10]) {
        if (lit && Math.random() > on) continue;
        g.fillStyle = lit ? '#' + GLOW[Math.floor(Math.random() * 2)].toString(16) : '#4b5560';
        g.fillRect(x + w, y + 6, 3, 5);
      }
  }
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 8, 1 / 8); // a bay a texture unit (the emissive map takes the map's repeat)
  return t;
}

/** A filler block of flats, all alike: 24 × 18 m (≈ 430 m²), `floors` floors and a low gable roof (× RELIEF, like
    the buildings), x along the ridge, on the ground at y 0 (its walls go 3 m down for slopes). Two groups, walls and
    roof, for bldMats, the same look as the map's buildings. */
function gabled(floors: number, roof: number) {
  const W = 1.2,
    D = 0.9,
    H = FLOOR * floors,
    R = 0.3 * RELIEF,
    o = 0.06, // eaves
    pos: number[] = [],
    uv: number[] = [],
    tri = (a: number[], b: number[], c: number[]) => {
      pos.push(...a.slice(0, 3), ...b.slice(0, 3), ...c.slice(0, 3));
      uv.push(a[3], a[4], b[3], b[4], c[3], c[4]);
    },
    quad = (a: number[], b: number[], c: number[], d: number[]) => (tri(a, b, c), tri(a, c, d)),
    u = (2 * W) / BAY,
    v = (2 * D) / BAY,
    t = H / FLOOR,
    b = -0.3 / FLOOR;
  quad([-W, -0.3, D, 0, b], [W, -0.3, D, u, b], [W, H, D, u, t], [-W, H, D, 0, t]);
  quad([W, -0.3, -D, 0, b], [-W, -0.3, -D, u, b], [-W, H, -D, u, t], [W, H, -D, 0, t]);
  quad([W, -0.3, D, 0, b], [W, -0.3, -D, v, b], [W, H, -D, v, t], [W, H, D, 0, t]);
  quad([-W, -0.3, -D, 0, b], [-W, -0.3, D, v, b], [-W, H, D, v, t], [-W, H, -D, 0, t]);
  tri([W, H, D, 0, 0.1], [W, H, -D, 0, 0.1], [W, H + R, 0, 0, 0.1]); // gables: plain wall
  tri([-W, H, -D, 0, 0.1], [-W, H, D, 0, 0.1], [-W, H + R, 0, 0, 0.1]);
  const walls = pos.length / 3,
    e = (R * o) / D;
  quad([-W - o, H - e, D + o, 0, 0], [W + o, H - e, D + o, 3, 0], [W + o, H + R, 0, 3, 2], [-W - o, H + R, 0, 0, 2]);
  quad([W + o, H - e, -D - o, 0, 0], [-W - o, H - e, -D - o, 3, 0], [-W - o, H + R, 0, 3, 2], [W + o, H + R, 0, 0, 2]);
  const g = new THREE.BufferGeometry(),
    n = pos.length / 3,
    wc = new THREE.Color(WALL[0]),
    rc = new THREE.Color(roof),
    col: number[] = [];
  for (let i = 0; i < n; i++) col.push(...(i < walls ? wc : rc).toArray());
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.addGroup(0, walls, 0);
  g.addGroup(walls, n - walls, 1);
  g.computeVertexNormals(); // not indexed: flat faces
  return g;
}

/** Camera distance limits, units: the city map [near, far]; following the truck [near, far]. Farther out the edge
    of what is loaded (reach) shows as an island in the air; closer in the blocks fill the screen. */
const NO_SHADOW = 250; // camera distance over which nothing casts a shadow, units
const ZOOM = [100, 600], // 1-6 km: farther, the edge of the loaded chunks and the far land show
  CHASE = [10, 500];
export const O = {x: 0, z: 0, d: 1000, yaw: Math.PI / 2, pitch: 0.45}; // orbit: centre, distance, angles
/** A tap on the city map at screen point (x, y): the team's facilities go on the ground there. */
/** The ground under a screen point, or null. */
function groundAt(x: number, y: number) {
  ndc.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
  ray.setFromCamera(ndc, cam);
  return ray.intersectObjects([...chunks.values()].filter(c => c.Y).map(c => c.objs[0]))[0]?.point || null;
}
/** Why the facilities (HQ_L × HQ_W, turned r) do not fit at x, z, or '' when they do: sampled every 5 m over their
    footprint and 5 m around it. */
function fits(x: number, z: number, r: number) {
  const cs = Math.cos(r),
    sn = Math.sin(r);
  for (let a = -HQ_L / 2 - 0.5; a <= HQ_L / 2 + 0.5; a += 0.5)
    for (let b = -HQ_W / 2 - 0.5; b <= HQ_W / 2 + 0.5; b += 0.5) {
      // three's turn about y: local x goes to (cos, -sin)
      const [gx, gy] = xzM(x + cs * a + sn * b, z - sn * a + cs * b),
        c = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`);
      if (!c?.free) return 'the map still loading';
      const k = c.free[Math.floor((gy * NZ - c.ty) * TEXC) * TEXC + Math.floor((gx * NZ - c.tx) * TEXC)];
      if (k) return LOT_WHY[k - 1];
    }
  return '';
}
/** The facilities' turn on the map, radians, and the last reason they did not fit (shown in the side panel). */
let turn = 0;
export let siteMsg = '';
const say = (m: string) => {
  if (m === siteMsg) return;
  siteMsg = m;
  renderAll();
};
/** The pointer over the city map (no button): the facilities' shadow there, green if they fit. */
export function siteHover(x: number, y: number) {
  const p = siteReady() && cur?.pick ? groundAt(x, y) : null;
  ghost.visible = !!p;
  if (!p) return;
  ghost.position.set(p.x, yAt(p.x, p.z), p.z);
  ghost.rotation.y = turn;
  ghost.material.color.set(fits(p.x, p.z, turn) ? 0xff4a4a : 0x5cff7a);
}
/** A tap: the facilities there, turned as they are or, if they do not fit, the nearest turn that does. */
export function sitePick(x: number, y: number) {
  if (!siteReady() || !cur?.pick) return; // facilities only at the base
  const p = groundAt(x, y);
  if (!p) return;
  let why = '';
  for (const t of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) {
    const r = turn + (t * Math.PI) / 12; // 15° steps, half a turn (a rectangle turned 180° is itself)
    const w = fits(p.x, p.z, r);
    if (w) {
      why ||= w;
      continue;
    }
    turn = r;
    save.base!.site = {lat: ctr.lat - (p.z * M) / 110574, lon: ctr.lon + (p.x * M) / (111320 * cosC()), rot: turn};
    ghost.visible = false;
    siteMsg = '';
    clearLot();
    persist();
    return renderAll();
  }
  ghost.visible = true;
  ghost.position.set(p.x, yAt(p.x, p.z), p.z);
  ghost.material.color.set(0xff4a4a);
  say(`Not here: ${why}`);
}
/** Turn the facilities by 15° (A/D keys, the panel's button): the shadow under the pointer, or the placed ones if
    they still fit. */
export function siteTurn(d: number) {
  if (!siteReady() || !cur?.pick) return;
  const s = save.base!.site,
    r = (ghost.visible || !s ? turn : s.rot || 0) + (d * Math.PI) / 12;
  if (ghost.visible) {
    turn = r;
    ghost.rotation.y = r;
    ghost.material.color.set(fits(ghost.position.x, ghost.position.z, r) ? 0xff4a4a : 0x5cff7a);
    return;
  }
  if (!s) return;
  const [x, z] = toXZ(s.lat, s.lon),
    w = fits(x, z, r);
  if (w) return say(`Cannot turn: ${w}`);
  turn = r;
  s.rot = r;
  siteMsg = '';
  clearLot();
  persist();
  renderAll();
}
/** Hide the trees and filler blocks under the facilities (and show again the ones they left). */
function clearLot(only?: Chunk) {
  const s = cur?.hq,
    [hx, hz] = s ? toXZ(s.lat, s.lon) : [0, 0],
    r = (s && (s as {rot?: number}).rot) || 0,
    cs = Math.cos(r),
    sn = Math.sin(r),
    zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const c of only ? [only] : chunks.values()) {
    const touched = new Set<THREE.InstancedMesh>();
    for (const p of c.props || []) {
      const dx = p.x - hx,
        dz = p.z - hz,
        under = !!s && Math.abs(cs * dx - sn * dz) < HQ_L / 2 + 1.5 && Math.abs(sn * dx + cs * dz) < HQ_W / 2 + 1.5;
      if (under === !!p.o) continue;
      if (under) {
        p.m.getMatrixAt(p.i, (p.o = new THREE.Matrix4()));
        p.m.setMatrixAt(p.i, zero);
      } else {
        p.m.setMatrixAt(p.i, p.o!);
        p.o = undefined;
      }
      touched.add(p.m);
    }
    for (const m of touched) m.instanceMatrix.needsUpdate = true;
  }
}

export const siteReady = () => {
  const v = view();
  return shown && (city === v.key || (!!v.leg && cur?.leg === v.leg)); // (a flight goes on while its map recentres)
};

/** In the camera's frame (last frame's matrices): a chunk or far tile at zoom z, from the ground to 60 units up. */
const frust = new THREE.Frustum(),
  box = new THREE.Box3(),
  aimFrame = () =>
    frust.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)),
  inFrame = (z: number, tx: number, ty: number) => {
    const N = 2 ** z,
      [x0, z0] = mXZ(tx / N, ty / N),
      [x1, z1] = mXZ((tx + 1) / N, (ty + 1) / N);
    box.min.set(Math.min(x0, x1), Math.min(0, bottom) - 1, Math.min(z0, z1));
    box.max.set(Math.max(x0, x1), 60, Math.max(z0, z1));
    return frust.intersectsBox(box);
  };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/* Places: scene x, z (units, local around the centre) ↔ web mercator (0-1 of the world) */
const cosC = () => Math.cos(ctr.lat * RAD);
const toXZ = (lat: number, lon: number) => [((lon - ctr.lon) * 111320 * cosC()) / M, (-(lat - ctr.lat) * 110574) / M];
const mXZ = (gx: number, gy: number) => toXZ(Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) / RAD, gx * 360 - 180);
const llM = (lat: number, lon: number) => [(lon + 180) / 360, (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2];
const xzM = (x: number, z: number) => llM(ctr.lat - (z * M) / 110574, ctr.lon + (x * M) / (111320 * cosC()));
const chunkM = (z = Z) => (40075016 * cosC()) / 2 ** z; // a chunk's (or far tile's) side, metres

let ahead: number[] | null = null; // on a trip, the road one reach ahead of the truck (x, z): loaded early

/** Elevation in metres of a z13 tile on a (SEG+1)² grid, from its Terrarium tile; 5×5 median at each sample (the
    data has spikes and pits of hundreds of metres, Tokyo Bay). No network: 1 m. */
async function elevation(tx: number, ty: number, soft: boolean, z = Z) {
  const h = new Float32Array((SEG + 1) ** 2).fill(1);
  try {
    const r = await fetch(TER(z, tx, ty));
    if (!r.ok) return h;
    const img = await createImageBitmap(await r.blob(), {colorSpaceConversion: 'none', premultiplyAlpha: 'none'}),
      cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const g = cv.getContext('2d', {willReadFrequently: true})!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, 256, 256).data,
      at = (x: number, y: number) => {
        const k = (clamp(y, 0, 255) * 256 + clamp(x, 0, 255)) * 4;
        return d[k + 3] ? d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768 : 1;
      },
      w: number[] = [];
    for (let r = 0; r <= SEG; r++)
      for (let c = 0; c <= SEG; c++) {
        const x = Math.round((c * 255) / SEG),
          y = Math.round((r * 255) / SEG);
        w.length = 0;
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) w.push(at(x + j, y + i));
        h[r * (SEG + 1) + c] = w.sort((a, b) => a - b)[12];
      }
  } catch (e) {
    if (!soft) throw e; // retried; after that, flat
  }
  return h;
}

const files: Record<string, PMTiles> = {},
  tiles = new Map<string, Promise<Feat[]>>(), // per city: parent tiles are shared by their chunks
  bytes = new Map<string, ArrayBuffer | null>(); // and their bytes
/** The browser's tile store (Cache API, kept between visits): the PMTiles range requests take ~1 s each and the
    browser does not keep them. Emptied when OVERTURE moves to another release. */
const store: Promise<Cache | null> = (async () => {
  if (!self.caches) return null; // (not a secure context)
  if (localStorage.getItem('pe-tiles') !== OVERTURE) {
    await caches.delete('pe-tiles');
    localStorage.setItem('pe-tiles', OVERTURE);
  }
  return caches.open('pe-tiles');
})().catch(() => null);
// ponytail: no size limit; a few hundred MB after many cities. Evict oldest if it grows too much.
/** One tile's bytes (null: none there), from the store or from Overture. */
async function stored(f: PMTiles, theme: string, z: number, tx: number, ty: number) {
  const url = `${OVERTURE}${theme}/${z}/${tx}/${ty}`,
    c = await store,
    hit = await c?.match(url).catch(() => undefined);
  if (hit) return hit.status === 204 ? null : hit.arrayBuffer();
  const r = await f.getZxy(z, tx, ty);
  c?.put(url, r ? new Response(r.data) : new Response(null, {status: 204})).catch(() => {});
  return r ? r.data : null;
}
/** A tile of the flat route map (routemap.ts): its ground and roads painted by a painter, px × px. */
export async function flatTile(z: number, tx: number, ty: number, px: number) {
  const get = (th: string) =>
      stored((files[th] ||= new PMTiles(OVERTURE + th + '.pmtiles')), th, z, tx, ty).then(b => b && b.slice(0)), // (a copy: moved to the painter)
    [base, roads] = await Promise.all([get('base'), get('transportation')]);
  return work<FlatOut>({id: 0, flat: px, z, tx, ty, base, roads}, [base, roads].filter(b => b) as ArrayBuffer[]);
}
/** Overture features of one tile of a theme; a failed tile rejects and is asked again next time. */
function overture(theme: string, z: number, tx: number, ty: number) {
  const key = `${theme}/${z}/${tx}/${ty}`;
  let t = tiles.get(key);
  if (!t) {
    const f = (files[theme] ||= new PMTiles(OVERTURE + theme + '.pmtiles'));
    t = stored(f, theme, z, tx, ty).then(
      r => {
        bytes.set(key, r); // (sent to the painters, which read it again: cheaper than copying the features)
        return r ? work<ReadOut>({id: 0, read: key, bytes: r.slice(0)}, []).then(o => o.feats!) : [];
      },
      e => {
        tiles.delete(key); // not cached: the chunk asks again
        if (files[theme] === f) delete files[theme]; // and a failed header would stay in the PMTiles cache
        throw e;
      }
    );
    tiles.set(key, t);
  }
  return t;
}

/** A road cars drive on: its points, distance along it, lane width (signed: to the driving side) and lanes each way,
    and the roads its ends lead to. ow: one-way (1 along its line, -1 against it, 0 both ways); a lane's middle is o0 +
    (lane + 0.5) * lw to the side of the line (to the right of the car's way when lw > 0). */
type Lane = {
  p: number[];
  s: number[];
  ow: number;
  o0: number;
  lw: number;
  nl: number;
  n: [Link[], Link[]];
  cl: string;
  c: Chunk;
  on: Car[]; // the cars on it now, by distance (only up close, see drive())
};
/** On to lane l at distance d, going its way (dir 1) or against it (-1). */
type Link = {l: Lane; d: number; dir: number};
/** A car: its road, distance along it, way (1 along its line, -1 against), lane (0 = the middle one), how fast its driver
    goes for the road (1 = its class's speed), speed (units/s), the roads it takes next, its place on the map (x, y, z,
    heading) and what is left of its last turn's jump, easing out. */
type Car = {
  l: Lane;
  d: number;
  dir: number;
  k: number;
  f: number;
  v: number;
  w: Link[];
  o: number; // its place across the road, eased when it changes lanes
  e: number[];
  x: number;
  y: number;
  z: number;
  yaw: number;
  up: number;
  c: THREE.Color;
  half: number; // half its length at size 1, units
  stop: number; // s standing still
};
type Chunk = {
  z: number; // Z (a chunk) or FZ (far land)
  tx: number;
  ty: number;
  Y: Float32Array | null;
  objs: THREE.Object3D[];
  seed?: [Lane, number, number, number, number][]; // where its cars start: road, distance, way, lane, driver's speed
  gone: boolean;
  late?: boolean; // its bridges are still to come (see load())
  free?: Uint8Array; // per ground texture pixel, what stops the facilities there (LOT_NO index + 1), 0 = free
  props?: Prop[]; // trees and filler blocks, hidden under the facilities
  lite?: boolean; // past the reach, only seen from afar: no traffic or street ribbons
  sunk?: Way[]; // its roads that go under the ground
  decks?: Way[]; // the raised ones: bridges and their ramps (see deckY())
  roads?: Lane[]; // the roads cars drive on (the truck too, see laneAt())
};
/** An instance of a tree or filler block: hidden (its matrix kept in o) where the facilities stand. */
type Prop = {m: THREE.InstancedMesh; i: number; x: number; z: number; o?: THREE.Matrix4};
export const chunks = new Map<string, Chunk>(); // (window.PE.chunks: tests/bridges.mjs)
const lands = new Map<string, Chunk>(), // far land: big tiles under the chunks, out to the horizon
  stash = new Map<string, Chunk>(); // chunks out of sight, still built (see stow())
let loading = 0,
  floading = 0;

/** Ground height of a chunk at a mercator point, on its mesh's triangles (what is draped on it lies there too). */
const yTri = (c: Chunk, gx: number, gy: number) =>
  tri(c.Y!, (gx * 2 ** c.z - c.tx) * SEG, (gy * 2 ** c.z - c.ty) * SEG);
/** Ground height under a point of the map: its chunk, else the far land, else 0. */
const yAt = (x: number, z: number) => {
  const [gx, gy] = xzM(x, z),
    c = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`),
    f = lands.get(`${Math.floor(gx * 2 ** FZ)},${Math.floor(gy * 2 ** FZ)}`);
  return c?.Y ? yTri(c, gx, gy) : f?.Y ? yTri(f, gx, gy) : 0;
};

/** The painters: web workers running paint.ts, one per spare core up to 6 (made on first use). */
let painters: {w: Worker; n: number}[] = [],
  jobs = 0;
const waits = new Map<number, [(p: Painted & ReadOut) => void, (e: Error) => void]>();
/** A job for the least busy painter (a ground to paint or a tile to read), its bytes moved to it. */
function work<T>(job: Job | Read | Flat, transfer: Transferable[]) {
  if (!painters.length)
    painters = Array.from({length: clamp((navigator.hardwareConcurrency || 4) - 1, 1, 6)}, () => {
      const p = {w: new Worker(new URL('./paint.ts', import.meta.url), {type: 'module'}), n: 0};
      p.w.onmessage = (e: MessageEvent<Painted & ReadOut>) => {
        const w = waits.get(e.data.id)!;
        p.n--;
        waits.delete(e.data.id);
        if (e.data.err) w[1](new Error(e.data.err));
        else w[0](e.data);
      };
      return p;
    });
  const p = painters.reduce((a, b) => (b.n < a.n ? b : a));
  job.id = ++jobs;
  p.n++;
  p.w.postMessage(job, transfer);
  return new Promise<T>((ok, no) => waits.set(job.id, [ok as (p: Painted & ReadOut) => void, no]));
}
/** A chunk's or far tile's ground painted by a painter. */
function raster(
  c: Chunk,
  h: Float32Array,
  base: string[],
  roads: string[],
  infra: string[],
  blds: string[] | null,
  vec?: Drape,
  route?: number[][]
) {
  const job: Job = {
    id: 0,
    z: c.z,
    tx: c.tx,
    ty: c.ty,
    h,
    tiles: Object.fromEntries([...base, ...roads, ...infra, ...(blds || [])].map(k => [k, bytes.get(k) || null])),
    base,
    roads,
    infra,
    blds,
    seed,
    pxM: TEXC / chunkM(c.z),
    vec,
    route,
    rw: (AIRPORTS.rw[ap.code] || []).map(w => [...llM(w[0], w[1]), ...llM(w[2], w[3]), w[4]])
  };
  return work<Painted>(job, []);
}
/** The texture of a painted ground; the floor under the map takes the mean colour of the ground loaded so far, so what
    has not loaded yet is plain land. */
function texOf(pt: Painted) {
  tone.lerp(new THREE.Color(pt.rgb[0], pt.rgb[1], pt.rgb[2]), 1 / ++tones);
  const tex = new THREE.DataTexture((pt.show || pt.px) as Uint8ClampedArray<ArrayBuffer>, TEXC, TEXC);
  tex.flipY = true; // (top row first, like a canvas)
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** A chunk's trees, read off its painted ground: on a grid of TREE px (jittered), where it is forest, and one in
    six where it is park. */
function trees(c: Chunk, d: Uint8ClampedArray, clr?: Uint8Array) {
  const fo = new THREE.Color(FOREST).getHex(),
    pk = new THREE.Color(GRASS[0]).getHex(),
    at: number[][] = [],
    G = c.lite ? TREE * 2 : TREE; // lite: a quarter of the trees
  for (let y = G / 2; y < TEXC; y += G)
    for (let x = G / 2; x < TEXC; x += G) {
      const X = c.tx * TEXC + x,
        Y = c.ty * TEXC + y,
        px = Math.min(TEXC - 1, Math.floor(x + (hash(X, Y) - 0.5) * G)),
        py = Math.min(TEXC - 1, Math.floor(y + (hash(Y, X) - 0.5) * G)),
        i = (py * TEXC + px) * 4,
        k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      if (clr?.[py * TEXC + px]) continue; // not on a road or the route
      if (k === fo || (k === pk && hash(X + 7, Y) < 0.17)) at.push([px, py, hash(X, Y + 3)]);
    }
  return treeMesh(c, at);
}
/** Trees at texture pixels [px, py, 0-1 for size and tint]. */
function treeMesh(c: Chunk, at: number[][]) {
  if (!at.length) return []; // (an empty one would build the shared material without instance colours)
  const m = new THREE.InstancedMesh(treeGeo, treeMat, at.length),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    sv = new THREE.Vector3(),
    cc = new THREE.Color();
  at.forEach(([px, py, h], n) => {
    const gx = (c.tx + px / TEXC) / NZ,
      gy = (c.ty + py / TEXC) / NZ,
      [x, z] = mXZ(gx, gy),
      s = 0.7 + h * 0.7;
    m4.compose(sv.set(x, yTri(c, gx, gy), z), q.setFromAxisAngle(up, h * 6.3), new THREE.Vector3(s, s, s));
    m.setMatrixAt(n, m4);
    m.setColorAt(n, cc.setHSL(0.25 + h * 0.07, 0.35 + h * 0.15, 0.13 + hash(px, py) * 0.07));
    c.props?.push({m, i: n, x, z});
  });
  return [m];
}

/** Filler blocks of flats: on residential land (and painted URBAN: no park, water or road over it) where Overture has
    no building, a block on each lot of a grid turned to the chunk's main street direction (like the street grid), a
    tree on some lots. The whole footprint and a margin round it must be clear: no road or rail (nor 12 m from one),
    no building, not on the trip's route; not on a slope steeper than half a unit across it; seated at its lowest
    corner, so it never floats (its walls go on below the ground). */
function houses(c: Chunk, pt: Painted, roads: Feat[]) {
  const d = pt.px,
    occ = pt.occ!,
    res = pt.res!,
    clr = pt.clr,
    urban = new THREE.Color(URBAN).getHex();
  c.free = pt.free;
  // the streets' main direction, modulo 90°
  let sc = 0,
    ss = 0;
  for (const f of roads)
    if (f.type === 2)
      for (const l of f.g)
        for (let i = 2; i < l.length; i += 2) {
          const dx = l[i] - l[i - 2],
            dy = l[i + 1] - l[i - 1],
            a = Math.atan2(dy, dx) * 4,
            w = Math.hypot(dx, dy);
          sc += Math.cos(a) * w;
          ss += Math.sin(a) * w;
        }
  const th = Math.atan2(ss, sc) / 4,
    ux = Math.cos(th),
    uy = Math.sin(th),
    pu = TEXC / (chunkM() / M), // px per unit
    built = (x: number, y: number) => {
      const X = Math.round(x),
        Y = Math.round(y);
      if (X < 0 || Y < 0 || X >= TEXC || Y >= TEXC) return false;
      const i = Y * TEXC + X;
      return !occ[i] && !clr?.[i] && res[i] && ((d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]) === urban;
    },
    gm = (x: number, y: number) => [(c.tx + x / TEXC) / NZ, (c.ty + y / TEXC) / NZ],
    // a block's footprint (half sides a, b px along the grid's axes, turned a quarter if q) and 4 m round it: clear,
    // looked at every 4 m (half a px); and its corners' heights
    fits = (x: number, y: number, q: boolean) => {
      const [a, b] = q ? [0.9 * pu + 0.5, 1.2 * pu + 0.5] : [1.2 * pu + 0.5, 0.9 * pu + 0.5];
      for (let i = -a; i <= a + 1e-6; i += Math.max(0.5, a / 4))
        for (let j = -b; j <= b + 1e-6; j += Math.max(0.5, b / 4))
          if (!built(x + i * ux - j * uy, y + i * uy + j * ux)) return null;
      const ys = [
        [-a, -b],
        [a, -b],
        [a, b],
        [-a, b]
      ].map(([i, j]) => yTri(c, ...(gm(x + i * ux - j * uy, y + i * uy + j * ux) as [number, number])));
      const lo = Math.min(...ys);
      return Math.max(...ys) - lo > 0.5 ? null : lo;
    },
    hs: number[][] = [],
    ts: number[][] = [],
    H = TEXC * 0.75; // the grid covers the chunk whatever its turn
  for (let a = -H; a < H && hs.length < LOTS; a += LOT)
    for (let b = -H; b < H && hs.length < LOTS; b += LOT) {
      const x = TEXC / 2 + a * ux - b * uy,
        y = TEXC / 2 + a * uy + b * ux;
      if (x < 0 || y < 0 || x >= TEXC || y >= TEXC) continue;
      const X = c.tx * TEXC + x,
        Y = c.ty * TEXC + y,
        h = hash(X, Y);
      if (h >= 0.9 || !built(x, y)) continue;
      if (h < 0.12) {
        ts.push([x, y, hash(Y, X)]);
        continue;
      }
      const lo = fits(x, y, h > 0.5);
      if (lo !== null) hs.push([x, y, h, lo]);
    }
  const out: THREE.Object3D[] = treeMesh(c, ts),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    sv = new THREE.Vector3(),
    sc3 = new THREE.Vector3(),
    cc = new THREE.Color();
  houseGeos.forEach((geo, k) => {
    const mine = hs.filter(([, , h]) => Math.floor(hash(h, 9) * 3) + (hash(h * 977, 3) < 0.3 ? 3 : 0) === k);
    if (!mine.length) return;
    const m = new THREE.InstancedMesh(geo, bldMats, mine.length);
    mine.forEach(([px, py, h, lo], n) => {
      const [gx, gy] = gm(px, py),
        [x, z] = mXZ(gx, gy);
      // along the street or across it; the mesh's y-rotation turns +x towards -z for +angle (z is south)
      m4.compose(sv.set(x, lo, z), q.setFromAxisAngle(up, -th + (h > 0.5 ? Math.PI / 2 : 0)), sc3.set(1, 1, 1));
      m.setMatrixAt(n, m4);
      m.setColorAt(n, cc.setScalar(0.9 + hash(h, 7) * 0.1));
      c.props?.push({m, i: n, x, z});
    });
    out.push(m);
  });
  return out;
}

/** A chunk's draped ground (from the painter): its shapes laid on its triangles, a draw per layer. */
function drapeMesh(pt: Painted) {
  if (!pt.pos?.length) return [];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pt.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(pt.nrm!, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(pt.col!, 3, true));
  let a = 0;
  pt.grp!.forEach((b, k) => {
    if (b > a) g.addGroup(a, b - a, Math.min(k, drapeMats.length - 1));
    a = b;
  });
  const m = new THREE.Mesh(g, drapeMats);
  m.renderOrder = FLAT.drape;
  return [m];
}

/** A chunk's ground mesh: (SEG+1)² vertices on the relief, and a skirt hanging from its edges that hides the gaps
    with neighbours whose heights were sampled a pixel apart. */
function ground(c: Chunk, tex: THREE.Texture) {
  const N = 2 ** c.z;
  const S = SEG + 3, // a ring of skirt vertices around the grid
    pos = new Float32Array(S * S * 3),
    uv = new Float32Array(S * S * 2),
    nrm = new Float32Array(S * S * 3),
    idx: number[] = [],
    cw = chunkM(c.z) / M / SEG, // a cell's side, units
    h = (r: number, col: number) => c.Y![clamp(r, 0, SEG) * (SEG + 1) + clamp(col, 0, SEG)],
    nv = new THREE.Vector3();
  for (let r = 0; r < S; r++)
    for (let col = 0; col < S; col++) {
      const rr = clamp(r - 1, 0, SEG),
        cc = clamp(col - 1, 0, SEG),
        skirt = rr !== r - 1 || cc !== col - 1,
        [x, z] = mXZ((c.tx + cc / SEG) / N, (c.ty + rr / SEG) / N),
        i = r * S + col;
      pos.set([x, c.Y![rr * (SEG + 1) + cc] - (skirt ? (c.z === Z ? 4 : 30) : 0), z], i * 3);
      uv.set([cc / SEG, 1 - rr / SEG], i * 2);
      // normals from the relief alone (the skirt's walls would tilt the edge ones: a light band along every chunk's
      // edge); a skirt vertex takes its edge vertex's
      const gx = (h(rr, cc + 1) - h(rr, cc - 1)) / ((Math.min(cc + 1, SEG) - Math.max(cc - 1, 0)) * cw),
        gz = (h(rr + 1, cc) - h(rr - 1, cc)) / ((Math.min(rr + 1, SEG) - Math.max(rr - 1, 0)) * cw);
      nv.set(-gx, 1, -gz)
        .normalize()
        .toArray(nrm, i * 3);
      if (r && col) idx.push(i - S - 1, i - 1, i - S, i - S, i - 1, i);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  // a chunk marks its pixels in the stencil; far land is only drawn where no chunk is, so it never shows through
  // (nor pokes up through) the chunks laid over it
  const far = c.z !== Z,
    m = new THREE.Mesh(
      geo,
      new THREE.MeshPhongMaterial({
        ...FACET,
        map: tex,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: far ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc,
        stencilZPass: far ? THREE.KeepStencilOp : THREE.ReplaceStencilOp,
        stencilZFail: far ? THREE.KeepStencilOp : THREE.ReplaceStencilOp
      })
    );
  m.renderOrder = far ? FLAT.far : FLAT.ground; // far land after the chunks (stencil)
  return m;
}

/** Every building of a chunk, extruded from its Overture footprint to its height in whole floors (3-5 when it has
    none), in one mesh with the filler blocks' look (bldMats: rows of windows lit at night, tiled roofs); and the lights
    seen at night: streetlights along the main roads, edge lights along the runways whose middle is in the chunk. */
function town(c: Chunk, blds: Feat[], roads: Feat[]) {
  const pos: number[] = [],
    col: number[] = [],
    uv: number[] = [],
    wix: number[] = [], // walls
    rix: number[] = [], // roofs
    pts: number[] = [],
    pcol: number[] = [],
    k = new THREE.Color(),
    glow = (x: number, y: number, z: number, hex: number) => {
      pts.push(x, y, z);
      k.set(hex);
      pcol.push(k.r, k.g, k.b);
    },
    mine = (gx: number, gy: number) => Math.floor(gx * NZ) === c.tx && Math.floor(gy * NZ) === c.ty;
  for (const f of blds) {
    if (f.type !== 3 || f.p.is_underground) continue;
    const m = f.g[0],
      n = m.length / 2 - 1; // the ring repeats its first point
    // a building cut by the tile edge: the tile with its first corner draws it
    if (n < 3 || !mine(m[0], m[1])) continue;
    const r: number[] = [];
    for (let i = 0; i <= n; i++) r.push(...mXZ(m[i * 2], m[i * 2 + 1]));
    // walls face out only with the ring one way round (drawn one-sided): turn it if it goes the other
    let area = 0;
    for (let i = 0; i < n; i++) area += r[i * 2] * r[i * 2 + 3] - r[i * 2 + 2] * r[i * 2 + 1];
    if (c.lite && Math.abs(area) * M * M < LITE_M2 * 2) continue; // lite: no small buildings
    if (area > 0)
      for (let i = 0, j = n; i < j; i++, j--) {
        [r[i * 2], r[j * 2]] = [r[j * 2], r[i * 2]];
        [r[i * 2 + 1], r[j * 2 + 1]] = [r[j * 2 + 1], r[i * 2 + 1]];
      }
    const hv = hash(r[0], r[1]),
      // whole floors, so the rows of windows fit
      floors = Math.max(1, Math.round(Number(f.p.height) / 3 || Number(f.p.num_floors) || 3 + Math.floor(hv * 3))),
      ht = floors * FLOOR,
      // seated at its lowest corner: on a slope its walls go on into the ground, never over it
      y0 = Math.min(...Array.from({length: n}, (_, i) => yTri(c, m[i * 2], m[i * 2 + 1]))) - 0.3,
      y1 = y0 + 0.3 + ht,
      b = -0.3 / FLOOR;
    const wall = new THREE.Color(WALL[Math.floor(hv * 97) % WALL.length]),
      // tiled roofs; tall or big blocks (area: twice the footprint, > 2000 m²): grey
      roofC = new THREE.Color(
        ROOF[floors > 5 || Math.abs(area) * M * M > 4000 ? 3 + (Math.floor(hv * 53) % 2) : Math.floor(hv * 53) % 3]
      );
    // walls, the texture running on round the building
    let u = Math.floor(hv * 8); // a different stretch of the lit windows each
    for (let i = 0; i < n; i++) {
      const ax = r[i * 2],
        az = r[i * 2 + 1],
        bx = r[i * 2 + 2],
        bz = r[i * 2 + 3],
        u2 = u + Math.hypot(bx - ax, bz - az) / BAY,
        v = pos.length / 3;
      pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
      uv.push(u, b, u2, b, u2, floors, u, floors);
      for (let j = 0; j < 4; j++) col.push(wall.r, wall.g, wall.b);
      wix.push(v, v + 1, v + 2, v, v + 2, v + 3);
      u = u2;
    }
    // roof
    const roof = pos.length / 3,
      ring: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) {
      pos.push(r[i * 2], y1, r[i * 2 + 1]);
      uv.push(r[i * 2] / BAY, r[i * 2 + 1] / BAY);
      col.push(roofC.r, roofC.g, roofC.b);
      ring.push(new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
    }
    for (const [a, bb, d] of THREE.ShapeUtils.triangulateShape(ring, [])) {
      const up =
        (ring[bb].y - ring[a].y) * (ring[d].x - ring[a].x) - (ring[bb].x - ring[a].x) * (ring[d].y - ring[a].y);
      rix.push(roof + a, roof + (up > 0 ? bb : d), roof + (up > 0 ? d : bb)); // facing up
    }
  }
  const out: THREE.Object3D[] = [];
  if (wix.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex([...wix, ...rix]);
    g.addGroup(0, wix.length, 0);
    g.addGroup(wix.length, rix.length, 1);
    g.computeVertexNormals();
    out.push(new THREE.Mesh(g, bldMats));
  }
  // streetlights every 80 m along the main roads, sodium orange
  const step = 80 / chunkM() / NZ; // 80 m in mercator
  for (const f of roads) {
    if (f.type !== 2 || !MAIN.includes(String(f.p.class))) continue;
    for (const l of f.g)
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2],
          ay = l[i - 1],
          steps = Math.floor(Math.hypot(l[i] - ax, l[i + 1] - ay) / step);
        for (let j = 0; j < steps; j++) {
          const gx = ax + ((l[i] - ax) * j) / steps,
            gy = ay + ((l[i + 1] - ay) * j) / steps;
          if (!mine(gx, gy)) continue;
          const [x, z] = mXZ(gx, gy);
          glow(x, yTri(c, gx, gy) + 0.5, z, GLOW[1]);
        }
      }
  }
  // runway edge lights every 60 m, white along the sides, green and red at the ends
  for (const w of AIRPORTS.rw[ap.code] || []) {
    const [x1, z1] = toXZ(w[0], w[1]),
      [x2, z2] = toXZ(w[2], w[3]),
      [mx, my] = xzM((x1 + x2) / 2, (z1 + z2) / 2);
    if (!mine(mx, my)) continue;
    const wd = w[4] / M,
      len = Math.hypot(x2 - x1, z2 - z1),
      nx = ((z2 - z1) / len) * (wd / 2 + 1),
      nz = (-(x2 - x1) / len) * (wd / 2 + 1),
      steps = Math.max(2, Math.round(len / 6)),
      y = yTri(c, mx, my) + 0.3;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        x = x1 + (x2 - x1) * t,
        z = z1 + (z2 - z1) * t,
        hex = j === 0 ? 0x5cff7a : j === steps ? 0xff4a4a : 0xfff6e0;
      glow(x + nx, y, z + nz, hex);
      glow(x - nx, y, z - nz, hex);
    }
  }
  if (pts.length) {
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    pg.setAttribute('color', new THREE.Float32BufferAttribute(pcol, 3));
    out.push(new THREE.Points(pg, glowMat));
  }
  return out;
}

/** Sea where Overture has ocean, land elsewhere (reclaimed land such as Haneda's runways is at ≤ 0 m in the
    elevation data); without Overture, sea where the elevation is ≤ 0 m. */
function coast(c: Chunk, h: Float32Array, base: Feat[]) {
  if (!base.length) return;
  const N = 2 ** c.z;
  const mk = document.createElement('canvas');
  mk.width = mk.height = SEG + 1;
  const g = mk.getContext('2d', {willReadFrequently: true})!,
    P = (ring: Float64Array, i: number): [number, number] => [
      (ring[i] * N - c.tx) * SEG + 0.5,
      (ring[i + 1] * N - c.ty) * SEG + 0.5
    ];
  g.fillStyle = '#fff';
  g.beginPath();
  for (const f of base)
    if (f.layer === 'water' && f.p.subtype === 'ocean' && f.type === 3)
      for (const ring of f.g) {
        g.moveTo(...P(ring, 0));
        for (let i = 2; i < ring.length; i += 2) g.lineTo(...P(ring, i));
      }
  g.fill('evenodd');
  const m = g.getImageData(0, 0, SEG + 1, SEG + 1).data;
  for (let i = 0; i < h.length; i++) h[i] = m[i * 4] > 127 ? Math.min(h[i], 0) : Math.max(h[i], 1);
}

/** Airports are flat: one height per airport (the median of the relief along its runways, the same in every chunk),
    the ground at it within FLAT_IN m of a runway, blending back into the relief out to FLAT_OUT m (the relief data
    is rough over runways: Mexico City's is a washboard). Runways of the large airports, from OurAirports. */
const FLAT_IN = 600,
  FLAT_OUT = 1500,
  levels = new Map<string, Promise<number>>(); // per airport, m
let strips: {code: string; lat: number; lon: number; rw: number[][]}[] | null = null;
function apLevel(code: string, rw: number[][]) {
  let p = levels.get(code);
  if (!p) {
    const pts = rw.flatMap(w => [0, 0.25, 0.5, 0.75, 1].map(f => [w[0] + (w[2] - w[0]) * f, w[1] + (w[3] - w[1]) * f]));
    p = Promise.all(
      pts.map(async ([lat, lon]) => {
        const [gx, gy] = llM(lat, lon),
          tx = Math.floor(gx * NZ),
          ty = Math.floor(gy * NZ),
          h = await elevation(tx, ty, true);
        return h[Math.round((gy * NZ - ty) * SEG) * (SEG + 1) + Math.round((gx * NZ - tx) * SEG)];
      })
    ).then(e => Math.max(1, e.sort((a, b) => a - b)[e.length >> 1]));
    levels.set(code, p);
  }
  return p;
}
async function level(c: Chunk, h: Float32Array) {
  strips ||= Object.entries(AIRPORTS.rw).map(([code, rw]) => ({
    code,
    lat: (rw[0][0] + rw[0][2]) / 2,
    lon: (rw[0][1] + rw[0][3]) / 2,
    rw
  }));
  const N = 2 ** c.z,
    ll = (gx: number, gy: number) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) / RAD, gx * 360 - 180],
    [lat0, lon0] = ll(c.tx / N, c.ty / N),
    [lat1, lon1] = ll((c.tx + 1) / N, (c.ty + 1) / N),
    pad = 0.06; // degrees (≈ 6 km: the runways themselves are up to 4 km long)
  for (const a of strips) {
    if (a.lat > lat0 + pad || a.lat < lat1 - pad || a.lon < lon0 - pad || a.lon > lon1 + pad) continue;
    const e = await apLevel(a.code, a.rw),
      kx = 111320 * Math.cos(a.lat * RAD),
      ky = 110574;
    for (let r = 0; r <= SEG; r++)
      for (let col = 0; col <= SEG; col++) {
        const [lat, lon] = ll((c.tx + col / SEG) / N, (c.ty + r / SEG) / N);
        let d = Infinity; // metres to the nearest runway centreline
        for (const w of a.rw) {
          const ax = (w[1] - lon) * kx,
            ay = (w[0] - lat) * ky,
            bx = (w[3] - lon) * kx,
            by = (w[2] - lat) * ky,
            vx = bx - ax,
            vy = by - ay,
            t = clamp(-(ax * vx + ay * vy) / (vx * vx + vy * vy || 1), 0, 1);
          d = Math.min(d, Math.hypot(ax + vx * t, ay + vy * t));
        }
        if (d >= FLAT_OUT) continue;
        const u = clamp((FLAT_OUT - d) / (FLAT_OUT - FLAT_IN), 0, 1),
          i = r * (SEG + 1) + col;
        h[i] += (e - h[i]) * u * u * (3 - 2 * u);
      }
  }
}

/** The trip's road route over a chunk (and 100 m round it), in mercator lines: no filler blocks or trees on it. */
function routeNear(c: Chunk) {
  const v = view(),
    r = v.route && road(...v.route, v.alt);
  if (!r || r === 'wait') return undefined;
  const m = 100 / chunkM(),
    inside = ([gx, gy]: number[]) =>
      gx * NZ > c.tx - m && gx * NZ < c.tx + 1 + m && gy * NZ > c.ty - m && gy * NZ < c.ty + 1 + m,
    out: number[][] = [];
  let run: number[] = [],
    prev: number[] | null = null;
  for (const [la, lo] of r.pts) {
    const p = llM(la, lo);
    // a segment over the chunk: its box over the chunk's (long straight segments cross it with no point in it)
    if (
      prev &&
      inside([
        clamp((c.tx + 0.5) / NZ, Math.min(p[0], prev[0]), Math.max(p[0], prev[0])),
        clamp((c.ty + 0.5) / NZ, Math.min(p[1], prev[1]), Math.max(p[1], prev[1]))
      ])
    ) {
      if (!run.length) run.push(...prev);
      run.push(...p);
    } else if (run.length) {
      out.push(run);
      run = [];
    }
    prev = p;
  }
  if (run.length) out.push(run);
  return out.length ? out : undefined;
}

/** Fetch and build one chunk. The airport's layout (Overture base at z13, heavy) only near the airport. */
/** Failed loads per chunk: a chunk whose data fails is dropped and asked again (a transient error would leave it bare
    for good); after FAILS tries it is built with what came (no network: flat land) and asked again every 20 s. */
const fails = new Map<string, number>(),
  FAILS = 3;
/** A chunk's heights, m: the relief, cut to the coast, with its airports flat. Its neighbours ask for them too. */
const grounds = new Map<string, Promise<Float32Array>>();
function heights(tx: number, ty: number) {
  const k = `${tx},${ty}`;
  let h = grounds.get(k);
  if (!h) {
    h = (async () => {
      const c = {z: Z, tx, ty} as Chunk,
        [e, base] = await Promise.all([elevation(tx, ty, false), overture('base', Z - 1, tx >> 1, ty >> 1)]);
      coast(c, e, base);
      await level(c, e);
      return e;
    })();
    h.catch(() => grounds.delete(k)); // asked again
    grounds.set(k, h);
  }
  return h;
}
/** Metres above the sea to the scene's height. */
const mY = (h: Float32Array) => h.map(e => ((Math.max(0, e) - low) / M) * RELIEF);
/** A chunk's heights with its edges halfway to its neighbours' (their samples are a pixel apart), so the ground and
    the roads go on without a step. */
function evened(c: Chunk, own: Float32Array, near: Near['Y']) {
  const Y = own.slice(),
    W = SEG + 1;
  near.set(`${c.tx},${c.ty}`, own);
  for (let r = 0; r < W; r++)
    for (let q = 0; q < W; q++) {
      if (r % SEG && q % SEG) continue;
      let sum = 0,
        n = 0;
      for (const y of r === 0 ? [0, -1] : r === SEG ? [0, 1] : [0])
        for (const x of q === 0 ? [0, -1] : q === SEG ? [0, 1] : [0]) {
          const o = near.get(`${c.tx + x},${c.ty + y}`);
          if (o) {
            sum += o[(r - y * SEG) * W + q - x * SEG];
            n++;
          }
        }
      Y[r * W + q] = sum / n;
    }
  return Y;
}
async function load(c: Chunk, painted: () => void) {
  let bare = false;
  const k = `${c.tx},${c.ty}`,
    soft = (fails.get(k) || 0) >= FAILS,
    ov = (theme: string, z: number, tx: number, ty: number) =>
      overture(theme, z, tx, ty).catch(e => {
        if (!soft) throw e;
        bare = true;
        return [] as Feat[];
      }),
    key = city,
    [gx, gy] = llM(ap.lat, ap.lon),
    nearAp = Math.abs(gx * NZ - c.tx - 0.5) < 1.6 && Math.abs(gy * NZ - c.ty - 0.5) < 1.6,
    besides = c.lite ? null : sides(c),
    // the roads around take the longest (some are followed over many tiles): the ground is painted meanwhile, and in a
    // first view only the chunks by the camera's target wait for them
    [ox, oy] = xzM(O.x, O.z),
    first = !ready && Math.max(Math.abs(ox * NZ - c.tx - 0.5), Math.abs(oy * NZ - c.ty - 0.5)) > 1,
    nearing = besides && (first ? inView(c) : Promise.resolve()).then(() => around(c, besides)),
    [h, , roads, beside, , blds] = await Promise.all([
      heights(c.tx, c.ty).catch(e => {
        if (!soft) throw e;
        bare = true;
        return elevation(c.tx, c.ty, true);
      }),
      ov('base', Z - 1, c.tx >> 1, c.ty >> 1),
      // streets only carry their class at z14: the chunk's four z14 tiles
      Promise.all([0, 1, 2, 3].map(i => ov('transportation', Z + 1, c.tx * 2 + (i & 1), c.ty * 2 + (i >> 1)))),
      besides,
      nearAp ? ov('base', Z, c.tx, c.ty) : [], // (for the painters)
      ov('buildings', Z, c.tx, c.ty)
    ]);
  if (c.gone || key !== city) return;
  const all = roads.flat(),
    t13 = `${Z}/${c.tx}/${c.ty}`,
    Y = beside ? evened(c, mY(h), beside) : mY(h),
    // a full chunk's ground is also draped as shapes (sharp up close); the painter needs its place in the scene
    vec: Drape | undefined = c.lite
      ? undefined
      : {
          Y,
          xs: Float32Array.from({length: SEG + 1}, (_, i) => mXZ((c.tx + i / SEG) / NZ, 0)[0]),
          zs: Float32Array.from({length: SEG + 1}, (_, i) => mXZ(0, (c.ty + i / SEG) / NZ)[1]),
          cw: chunkM() / M / SEG
        },
    pt = await raster(
      c,
      h,
      [`base/${Z - 1}/${c.tx >> 1}/${c.ty >> 1}`],
      [0, 1, 2, 3].map(i => `transportation/${Z + 1}/${c.tx * 2 + (i & 1)}/${c.ty * 2 + (i >> 1)}`),
      nearAp ? [`base/${t13}`] : [],
      [`buildings/${t13}`],
      vec,
      routeNear(c)
    ),
    near = await (painted(), first ? null : Promise.race([nearing, new Promise<null>(r => setTimeout(r, 4000, null))]));
  const ways = beside && (await sliced(c, streets(c, roads, near || {out: [], whole: new Map(), Y: beside}, Y)));
  if (c.gone || key !== city) return;
  c.Y = Y;
  bottom = Math.min(bottom, ...c.Y);
  c.objs = [
    ground(c, texOf(pt)),
    ...drapeMesh(pt),
    ...trees(c, pt.px, pt.clr),
    ...houses(c, pt, all),
    ...town(c, blds, all)
  ];
  c.objs.push(...(ways || []));
  // what stands casts a shadow (buildings, trees); the ground, its shapes and the roads take it
  for (const o of c.objs) {
    const m = (o as THREE.Mesh).material;
    o.castShadow = m === treeMat || m === bldMats;
    o.receiveShadow = !(o instanceof THREE.Points);
    if (o instanceof THREE.InstancedMesh && o.castShadow) cullable(o); // trees and buildings: they stand still
  }
  scene.add(...c.objs);
  clearLot(c);
  if (bare) setTimeout(() => !c.gone && key === city && drop(k, c), 20000); // built without its map: ask again
  if (nearing && !near) {
    // laid without the roads around: again when they are in, if there is any bridge or tunnel
    c.late = true;
    const all = await nearing;
    if ([...roads, ...all.out].flat().some(f => f.p.lv)) {
      const was = c.roads!,
        again = await sliced(c, streets(c, roads, all, Y));
      if (!again || c.gone || key !== city) return;
      rejoin(was, c.roads!);
      for (const o of again) o.receiveShadow = !(o instanceof THREE.Points);
      discard(ways || []);
      c.objs = c.objs.filter(o => !ways?.includes(o)).concat(again);
      if (chunks.get(k) === c) scene.add(...again); // (not while stowed)
    }
    c.late = false;
  }
}
let slicing: Promise<unknown> = Promise.resolve();
/** A chunk's long work done in short slices, frames between, one chunk at a time. Null if the chunk went meanwhile. */
function sliced<T>(c: Chunk, g: Generator<void, T>) {
  const run = async () => {
    while (!c.gone) {
      const end = performance.now() + (ready ? 5 : 40); // ms (longer behind the loading screen)
      let r = g.next();
      while (!r.done && performance.now() < end) r = g.next();
      if (r.done) return r.value;
      await new Promise(go => (ready && !document.hidden ? requestAnimationFrame(go) : setTimeout(go)));
    }
    return null;
  };
  const p = slicing.then(run);
  slicing = p.catch(() => {});
  return p;
}
/** When the first view is in (or the chunk gone). */
async function inView(c: Chunk) {
  while (!ready && !c.gone) await new Promise(r => setTimeout(r, 100));
}

/** The streets of a chunk as ribbons over the ground at their width (sharp up close, where the ground texture
    blurs), and the cars on them: block cars on the right (or left) of the road, each way, with head and tail lights
    for the night. roads: the chunk's four z14 tiles, in order. */
/** Join a chunk's lanes so a car goes on at the end of one: Overture splits roads at every junction, and its
    segments meet end to end there (a car picks one way at random). A road cut at a tile's edge ends inside the next
    tile's copy of it: it goes on along that copy, where it lies within 15 m and runs the same way. Where nothing goes
    on (a dead end, or the chunk's edge) the car turns round. */
function link(lanes: Lane[]) {
  const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`,
    ends = new Map<string, [Lane, number][]>(),
    end = (l: Lane, e: number) => (e ? l.p.length - 3 : 0),
    len = (l: Lane) => l.s[l.s.length - 1],
    add = <T>(m: Map<string, T[]>, k: string, v: T) => (m.get(k) || m.set(k, []).get(k)!).push(v);
  for (const l of lanes) for (const e of [0, 1]) add(ends, key(l.p[end(l, e)], l.p[end(l, e) + 2]), [l, e]);
  // segments on a 4-unit grid, for the cut ends
  const G = 4,
    grid = new Map<string, [Lane, number][]>();
  for (const l of lanes)
    for (let i = 3; i < l.p.length; i += 3) {
      const x0 = Math.floor(Math.min(l.p[i - 3], l.p[i]) / G),
        x1 = Math.floor(Math.max(l.p[i - 3], l.p[i]) / G),
        z0 = Math.floor(Math.min(l.p[i - 1], l.p[i + 2]) / G),
        z1 = Math.floor(Math.max(l.p[i - 1], l.p[i + 2]) / G);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) add(grid, `${gx},${gz}`, [l, i]);
    }
  for (const l of lanes)
    for (const e of [0, 1]) {
      const j = end(l, e),
        x = l.p[j],
        z = l.p[j + 2];
      for (const [m, me] of ends.get(key(x, z)) || [])
        if ((m !== l || me !== e) && m.ow !== (me ? 1 : -1))
          l.n[e].push(me ? {l: m, d: len(m), dir: -1} : {l: m, d: 0, dir: 1});
      if (l.n[e].length) continue;
      // the way out of this end
      const o = e ? j - 3 : j + 3,
        hl = Math.hypot(x - l.p[o], z - l.p[o + 2]) || 1,
        hx = (x - l.p[o]) / hl,
        hz = (z - l.p[o + 2]) / hl;
      let best: Link | null = null,
        bd = 1.5;
      for (const [m, i] of grid.get(`${Math.floor(x / G)},${Math.floor(z / G)}`) || []) {
        if (m === l) continue;
        const ax = m.p[i - 3],
          az = m.p[i - 1],
          sx = m.p[i] - ax,
          sz = m.p[i + 2] - az,
          sl = Math.hypot(sx, sz) || 1,
          dot = (sx * hx + sz * hz) / sl;
        if (Math.abs(dot) < 0.8) continue;
        const u = clamp(((x - ax) * sx + (z - az) * sz) / (sl * sl), 0, 1),
          dd = Math.hypot(ax + sx * u - x, az + sz * u - z);
        if (dd < bd && m.ow !== (dot > 0 ? -1 : 1)) {
          bd = dd;
          best = {l: m, d: m.s[i / 3 - 1] + u * sl, dir: dot > 0 ? 1 : -1};
        }
      }
      if (best) l.n[e].push(best);
    }
}

/** Ground height at a point (in chunks) of a chunk or of the ones around it. */
function groundOf(c: Chunk, near: Near['Y'], x: number, y: number) {
  const inside = x >= c.tx && x <= c.tx + 1 && y >= c.ty && y <= c.ty + 1,
    [tx, ty] = [Math.floor(x), Math.floor(y)],
    Y = inside ? undefined : near.get(`${tx},${ty}`);
  return Y ? tri(Y, (x - tx) * SEG, (y - ty) * SEG) : tri(c.Y!, (x - c.tx) * SEG, (y - c.ty) * SEG);
}
/** A line (mercator) laid on a chunk's ground: x, y (+ lift), z, with a point wherever it crosses a cell's side or
    diagonal, so it bends with the ground's triangles and does not cut through them. */
function drapeLine(c: Chunk, l: ArrayLike<number>, lift: number, near: Near['Y']) {
  const N = 2 ** c.z,
    out: number[] = [],
    put = (u: number, v: number) => {
      const [x, z] = mXZ((c.tx + u / SEG) / N, (c.ty + v / SEG) / N);
      out.push(x, groundOf(c, near, c.tx + u / SEG, c.ty + v / SEG) + lift, z);
    };
  let au = 0,
    av = 0;
  for (let i = 0; i < l.length; i += 2) {
    const bu = (l[i] * N - c.tx) * SEG,
      bv = (l[i + 1] * N - c.ty) * SEG;
    if (i) {
      const ts: number[] = [],
        cross = (a: number, b: number) => {
          for (let k = Math.ceil(Math.min(a, b)); k < Math.max(a, b); k++) if (a !== b) ts.push((k - a) / (b - a));
        };
      cross(au, bu);
      cross(av, bv);
      cross(au + av, bu + bv);
      ts.sort((a, b) => a - b);
      for (const t of ts) if (t > 1e-6 && t < 1 - 1e-6) put(au + (bu - au) * t, av + (bv - av) * t);
    }
    put(bu, bv);
    au = bu;
    av = bv;
  }
  return out;
}

const CAP = 10, // sides of a road's round end
  MARK = 0.02, // a lane marking's half width, units (0.4 m wide: wider than real, to read in big pixels)
  DASH = [0.8, 1]; // a dash and the gap after it, units
/** Lanes each way on a road whose one way is w metres wide as drawn: as many as fit LANE_M wide, 1 to 3 (Overture
    gives no lane count). */
const LANE_M = 3.5, // a real lane (a car is drawn 1.5 times its size close up, where it still fits)
  lanesOf = (w: number) => clamp(Math.floor(w / LANE_M), 1, 3);
/** A lane marking o units to the side of a road's middle line (w.p; w.n: the mitred normals of its points), solid or
    dashed, into mk; only between lo and hi along the line (it stops short of the junctions) and not where hid says (at a
    point x, y, z): on another road. */
function marks(
  mk: {pos: number[]; idx: number[]},
  w: Way,
  o: number,
  solid: boolean,
  lo: number,
  hi: number,
  hid: (x: number, y: number, z: number) => boolean
) {
  const {p, n, s} = w,
    q = (i: number) => [p[i * 3] + n[i * 2] * o, p[i * 3 + 1] + 0.01, p[i * 3 + 2] + n[i * 2 + 1] * o],
    per = DASH[0] + DASH[1];
  for (let i = 1; i < p.length / 3; i++) {
    const s0 = s[i - 1],
      L = s[i] - s0,
      u0 = Math.max(s0, lo),
      u1 = Math.min(s[i], hi);
    if (L < 1e-6 || u1 <= u0) continue;
    const a = q(i - 1),
      b = q(i),
      len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1,
      ux = (b[0] - a[0]) / len,
      uz = (b[2] - a[2]) / len,
      // from t0 to t1 along the middle line, on this piece
      piece = (t0: number, t1: number) => {
        const v = mk.pos.length / 3,
          m = ((t0 + t1) / 2 - s0) / L;
        if (hid(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m)) return;
        for (const t of [t0, t1])
          for (const e of [1, -1]) {
            const f = (t - s0) / L;
            mk.pos.push(
              a[0] + (b[0] - a[0]) * f - uz * MARK * e,
              a[1] + (b[1] - a[1]) * f,
              a[2] + (b[2] - a[2]) * f + ux * MARK * e
            );
          }
        mk.idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      };
    if (solid) for (let t = u0, d = (u1 - u0) / Math.ceil(u1 - u0); t < u1 - 1e-6; t += d) piece(t, t + d);
    else
      for (let k = Math.floor(u0 / per) * per; k < u1; k += per) {
        const t0 = Math.max(k, u0),
          t1 = Math.min(k + DASH[0], u1);
        if (t1 > t0) piece(t0, t1);
      }
  }
}

/** The roads just outside a chunk (their bridges' ramps come in, its own go out: both chunks work out the same ones)
    and the whole line of every road near it that has a bridge or a tunnel but is cut by the tiles, by id. */
type Near = {out: Feat[][]; whole: Map<unknown, Line>; Y: Map<string, Float32Array>}; // Y: heights around, by chunk
type Line = {p: number[]; s: number[]};
/** The heights of some more chunks ("x,y") put into Y (none where they do not load: as at the chunk's edge). */
async function groundsAt(at: Iterable<string>, Y: Near['Y']) {
  await Promise.all(
    [...at].map(k => {
      const [x, y] = k.split(',').map(Number);
      return Y.has(k)
        ? null
        : heights(x, y).then(
            h => Y.set(k, mY(h)),
            () => {}
          );
    })
  );
  return Y;
}
/** The heights of the eight chunks beside one. */
const sides = (c: Chunk) =>
  groundsAt(
    [-1, 0, 1].flatMap(y => [-1, 0, 1].filter(x => x || y).map(x => `${c.tx + x},${c.ty + y}`)),
    new Map()
  );
/** The z14 tiles of a chunk (its own four, then the ones around them), from its first. */
const AROUND = [0, 1, 2, 3].map(i => [i & 1, i >> 1]);
for (let y = -1; y < 3; y++) for (let x = -1; x < 3; x++) if (x < 0 || y < 0 || x > 1 || y > 1) AROUND.push([x, y]);
async function around(c: Chunk, beside: Promise<Near['Y']>): Promise<Near> {
  const all = AROUND.map(([x, y]) => [c.tx * 2 + x, c.ty * 2 + y]),
    own = all.slice(0, 4),
    ring = all.slice(4);
  const get = ([x, y]: number[]) => overture('transportation', Z + 1, x, y).catch(() => [] as Feat[]),
    m = ((RAMP * 3 + 4) * M) / chunkM(), // how far out they matter, in chunks
    near = (f: Feat) =>
      f.g.some(l => {
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < l.length; i += 2) {
          x0 = Math.min(x0, l[i]);
          x1 = Math.max(x1, l[i]);
          y0 = Math.min(y0, l[i + 1]);
          y1 = Math.max(y1, l[i + 1]);
        }
        return x1 * NZ > c.tx - m && x0 * NZ < c.tx + 1 + m && y1 * NZ > c.ty - m && y0 * NZ < c.ty + 1 + m;
      }),
    [ins, outs] = await Promise.all([Promise.all(own.map(get)), Promise.all(ring.map(get))]),
    out = outs.map(fs => fs.filter(f => f.type === 2 && f.p.subtype === 'road' && near(f))),
    whole: Near['whole'] = new Map(),
    ask = new Map<unknown, number[]>();
  [...ins, ...out].forEach((fs, i) => {
    for (const f of fs) if (f.p.cut && !ask.has(f.p.id)) ask.set(f.p.id, all[i]);
  });
  await Promise.all(
    [...ask].map(async ([id, t]) => {
      const l = await wholeRoad(id, t);
      if (l) whole.set(id, lineOf(l));
    })
  );
  // the ground where the bridges end (it may be further than the chunks beside)
  const at = new Set<string>(),
    Y = await beside;
  for (const f of [...ins, ...out].flat()) {
    const w = f.p.cut && whole.get(f.p.id);
    if (w)
      for (const [a, b] of rules(f))
        for (const e of [a, b]) {
          atLine(w, e * w.s[w.s.length - 1]);
          const [gx, gy] = xzM(AT[0], AT[2]);
          at.add(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`);
        }
  }
  at.delete(`${c.tx},${c.ty}`);
  await groundsAt(at, Y);
  return {out, whole, Y};
}
/** A road's levels: [from, to (fractions of its length), level]. */
const rules = (f: Feat) =>
  f.p.lv
    ? String(f.p.lv)
        .split(';')
        .map(r => r.split(',').map(Number))
    : [];
const atLine = (l: Line, d: number) => at(l as Lane, d);
/** A line (mercator) on the map, with the distances along it. */
function lineOf(l: ArrayLike<number>): Line {
  const p: number[] = [],
    s: number[] = [];
  for (let i = 0; i < l.length; i += 2) {
    const [x, z] = mXZ(l[i], l[i + 1]);
    s.push(i ? s[s.length - 1] + Math.hypot(x - p[p.length - 3], z - p[p.length - 1]) : 0);
    p.push(x, 0, z);
  }
  return {p, s};
}
export const wholes = new Map<unknown, Promise<number[] | null>>();
/** The whole line (mercator x, y…) of a road cut by the z14 tiles, put together from the one it was seen in on,
    through as many as it crosses; null if a piece is missing. */
function wholeRoad(id: unknown, from: number[]) {
  let w = wholes.get(id);
  if (!w) {
    if (wholes.size > 5000) wholes.clear(); // ponytail: crude bound, an LRU if it ever matters
    w = joinRoad(id, from).catch(() => (wholes.delete(id), null)); // no net: asked again by the next chunk
    wholes.set(id, w);
  }
  return w;
}
async function joinRoad(id: unknown, from: number[]) {
  const N = NZ * 2,
    e = 1e-6,
    pieces: number[][] = [],
    seen = new Set([from.join()]);
  // ponytail: a road over more than 60 tiles (≈ 100 km without a break) lies flat
  for (let todo = [from]; todo.length;) {
    if (seen.size > 60) return null;
    const got = await Promise.all(todo.map(([x, y]) => overture('transportation', Z + 1, x, y))),
      next: number[][] = [];
    todo.forEach(([tx, ty], i) => {
      for (const f of got[i])
        if (f.p.id === id)
          for (const l of f.g) {
            // (it may only be in this tile's margin)
            if (!clipTile(l, N, tx, ty).length) {
              const t = [Math.floor(l[0] * N), Math.floor(l[1] * N)];
              if (!seen.has(t.join())) next.push(t);
              seen.add(t.join());
            }
            for (const p of clipTile(l, N, tx, ty)) {
              pieces.push(p);
              // on through the side it leaves by
              for (const j of [0, p.length - 2]) {
                const u = p[j] * N - tx,
                  v = p[j + 1] * N - ty,
                  t = [tx + (u < e ? -1 : u > 1 - e ? 1 : 0), ty + (v < e ? -1 : v > 1 - e ? 1 : 0)];
                if (seen.has(t.join())) continue;
                seen.add(t.join());
                next.push(t);
              }
            }
          }
    });
    todo = next;
  }
  // end to start, all along
  const gap = (a: number[], b: number[]) => Math.hypot(a[a.length - 2] - b[0], a[a.length - 1] - b[1]) * N * 4096,
    first = pieces.findIndex((p, i) => !pieces.some((q, j) => j !== i && gap(q, p) < 6));
  let line = pieces.splice(Math.max(first, 0), 1)[0];
  while (line && pieces.length) {
    let k = 0;
    pieces.forEach((p, i) => gap(line, p) < gap(line, pieces[k]) && (k = i));
    if (gap(line, pieces[k]) > 6) break;
    line = line.concat(pieces.splice(k, 1)[0]);
  }
  // (slivers along a tile's edge may be left over)
  return line && !pieces.some(p => Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]) * N > 0.01) ? line : null;
}
/** The parts of a line (mercator) inside a tile. */
function clipTile(l: ArrayLike<number>, N: number, tx: number, ty: number) {
  const out: number[][] = [];
  let on = false;
  for (let i = 2; i < l.length; i += 2) {
    const a = [l[i - 2] * N - tx, l[i - 1] * N - ty],
      d = [l[i] * N - tx - a[0], l[i + 1] * N - ty - a[1]];
    let [t0, t1] = [0, 1];
    for (const k of [0, 1])
      if (d[k]) {
        const [q, r] = [-a[k] / d[k], (1 - a[k]) / d[k]];
        t0 = Math.max(t0, Math.min(q, r));
        t1 = Math.min(t1, Math.max(q, r));
      } else if (a[k] < 0 || a[k] > 1) t1 = -1;
    if (t1 <= t0) {
      on = false;
      continue;
    }
    const at = (t: number) => [(a[0] + d[0] * t + tx) / N, (a[1] + d[1] * t + ty) / N];
    if (!on || t0 > 0) out.push(at(t0));
    out[out.length - 1].push(...at(t1));
    on = t1 === 1;
  }
  return out;
}

/** A road's line in a chunk, ready to draw: its class, colour, one-way rule, half width, shoulder, lanes (each way, or
    in all on a one-way road), points (x, y, z), distance to each, mitred normals, how far each point is raised over
    the ground (a bridge and its ramps, or under it: a tunnel), its bridges (from, to: distances along it) and its
    map points [key, distance] (roads that meet share one). */
type Way = {
  cl: string;
  k: THREE.Color;
  ow: number;
  hw: number;
  sh: number;
  nl: number;
  p: number[];
  s: number[];
  n: number[];
  up: number[];
  f: number[]; // of up, what a bridge's straight deck is over the dips of the ground
  sp: number[][]; // bridges and tunnels: from, to, level
  jt: [string, number][];
  out?: boolean; // of the next chunk: only there for its ramps and joints
};
const LV = 0.8, // a level up or down (a bridge over a road, a tunnel), units (8 m: the truck, drawn large, fits under)
  SINK = 1.1, // a level down: the truck's roof stays under the ground over the tunnel
  DIVE = 0.1, // how steep the ramp down is: steeper than a bridge's, it takes the roads that join it down too
  RAMP = 14, // the ramp up to a bridge or down into a tunnel, units (140 m), over as many roads as it takes
  SLAB = 0.14, // a bridge's thickness, its railing's height and width, and a pillar every so far, units
  RAIL = [0.11, 0.05],
  PILLAR = 3,
  WALLC = [0x8f897e, 0x6f6a61].map(h => new THREE.Color(h)), // railings; slabs, ramp walls and pillars
  MOUTH = new THREE.Color(0x14161a), // a tunnel's
  wayLen = (w: Way) => w.s[w.s.length - 1],
  inSpan = (w: Way, d: number, m = 1e-3) => w.sp.some(([a, b]) => d > a - m && d < b + m);
/** Points put into a way at distances ds along it (its height and rise as on its line there). */
function insert(w: Way, ds: number[]) {
  const p: number[] = [],
    s: number[] = [],
    f: number[] = [];
  let j = 0;
  ds = ds.filter(d => d > 1e-3 && d < wayLen(w) - 1e-3).sort((a, b) => a - b);
  for (let i = 0; i < w.s.length; i++) {
    for (; j < ds.length && ds[j] < w.s[i]; j++) {
      const d = ds[j],
        t = (d - w.s[i - 1]) / (w.s[i] - w.s[i - 1]);
      if (d - Math.max(w.s[i - 1], s[s.length - 1]) < 1e-3 || w.s[i] - d < 1e-3) continue;
      for (let c = 0; c < 3; c++) p.push(w.p[i * 3 - 3 + c] + (w.p[i * 3 + c] - w.p[i * 3 - 3 + c]) * t);
      s.push(d);
      f.push(w.f[i - 1] + (w.f[i] - w.f[i - 1]) * t);
    }
    p.push(w.p[i * 3], w.p[i * 3 + 1], w.p[i * 3 + 2]);
    s.push(w.s[i]);
    f.push(w.f[i]);
  }
  Object.assign(w, {p, s, f});
}
/** The ways' pieces on a grid (G units), each in every cell its ribbon (or pad units around it) touches: [way, index of its end point]. */
type Grid = Map<number, [Way, number][]>;
const G4 = 4,
  gkey = (x: number, z: number) => x * 1e6 + z,
  cell = (g: Grid, x: number, z: number) => g.get(gkey(Math.floor(x / G4), Math.floor(z / G4))) || [];
function gridOf(ways: Way[], pad?: number) {
  const g: Grid = new Map();
  for (const w of ways)
    for (let i = 1, p = w.p; i < w.s.length; i++) {
      const [ax, az, bx, bz] = [p[i * 3 - 3], p[i * 3 - 1], p[i * 3], p[i * 3 + 2]],
        lo = (a: number, b: number) => Math.floor((Math.min(a, b) - (pad ?? w.hw)) / G4),
        hi = (a: number, b: number) => Math.floor((Math.max(a, b) + (pad ?? w.hw)) / G4);
      for (let x = lo(ax, bx); x <= hi(ax, bx); x++)
        for (let z = lo(az, bz); z <= hi(az, bz); z++) {
          const k = gkey(x, z),
            l = g.get(k);
          if (l) l.push([w, i]);
          else g.set(k, [[w, i]]);
        }
    }
  return g;
}
/** The nearest point to (x, z) on a way's piece i: how far it is, how far along the piece (0-1) and its height. */
function nearOn(w: Way, i: number, x: number, z: number) {
  const p = w.p,
    ax = p[i * 3 - 3],
    az = p[i * 3 - 1],
    sx = p[i * 3] - ax,
    sz = p[i * 3 + 2] - az,
    u = clamp(((x - ax) * sx + (z - az) * sz) / (sx * sx + sz * sz || 1), 0, 1);
  return {
    dd: Math.hypot(ax + sx * u - x, az + sz * u - z),
    u,
    y: p[i * 3 - 2] + (p[i * 3 + 1] - p[i * 3 - 2]) * u
  };
}
const CLEAR = 0.6, // what a bridge leaves over the road under it
  STEEP = 0.06, // how fast that fades along the roads
  STEEPEST = 0.11,
  ROUNDS = 4;
/** The height of every road over the ground (up): LV per level on the bridges (less in the tunnels), falling evenly to
    nothing along the roads and on over the ones they meet, so no road ends in a step whatever joins what. */
function* ramps(ways: Way[]): Generator<void, void> {
  for (const w of ways) w.up = w.s.map(() => 0);
  if (!ways.some(w => w.sp.length)) return;
  const joints = new Map<string, [Way, number][]>(),
    join = (k: string, w: Way, d: number) => (joints.get(k) || joints.set(k, []).get(k)!).push([w, d]);
  for (const w of ways) for (const [k, d] of w.jt) join(k, w, d);
  // a road cut at a tile's edge goes on in the next tile's copy of it, with no point in common
  const g = gridOf(ways),
    more = new Map<Way, number[]>();
  for (const w of ways)
    for (const [k, d] of [w.jt[0], w.jt[w.jt.length - 1]]) {
      if (joints.get(k)!.length > 1) continue;
      const j = d ? w.p.length - 3 : 0,
        x = w.p[j],
        z = w.p[j + 2];
      let bd = 0.15,
        to: [Way, number] | null = null;
      for (const [m, i] of cell(g, x, z)) {
        if (m === w) continue;
        const q = nearOn(m, i, x, z);
        if (q.dd < bd) {
          bd = q.dd;
          to = [m, m.s[i - 1] + q.u * (m.s[i] - m.s[i - 1])];
        }
      }
      if (to) {
        join(k, ...to);
        more.set(to[0], [...(more.get(to[0]) || []), to[1]]);
      }
    }
  for (const [w, ds] of more) insert(w, ds);
  // the network: every point of every way, and which ones are the same place
  const first = new Map<Way, number>(),
    same = new Map<number, number[]>();
  let owner: Way[] = [],
    hi: Float64Array = new Float64Array(0), // over the ground
    lo: Float64Array = hi; // under it
  const index = () => {
      same.clear();
      owner = [];
      for (const w of ways) {
        first.set(w, owner.length);
        for (let i = 0; i < w.s.length; i++) owner.push(w);
      }
      for (const l of joints.values()) {
        if (l.length < 2) continue;
        const ids = l.map(([w, d]) => first.get(w)! + pointAt(w, d));
        for (const id of ids) same.set(id, [...(same.get(id) || []), ...ids.filter(o => o !== id)]);
      }
    },
    raise: [Way, number, number][] = [], // where a bridge must be higher than its level: [way, distance, height]
    // heights spread from the points that have one: falling evenly along the roads, the same where they meet
    spread = (v: Float64Array, fall: number) => {
      let todo: number[] = [];
      v.forEach((h, a) => h && todo.push(a));
      while (todo.length) {
        const then: number[] = [];
        for (const a of todo) {
          const w = owner[a],
            i = a - first.get(w)!,
            go = (b: number, dl: number) => {
              const h = v[a] - dl * fall;
              if (h > v[b] + 1e-4) {
                v[b] = h;
                then.push(b);
              }
            };
          if (i) go(a - 1, w.s[i] - w.s[i - 1]);
          if (i < w.s.length - 1) go(a + 1, w.s[i + 1] - w.s[i]);
          for (const b of same.get(a) || []) go(b, 0);
        }
        todo = then;
      }
      return v;
    },
    // a value for the points on bridges (sign 1) or in tunnels (-1), the highest where there are several
    spans = (sign: number, h: (w: Way, i: number, l: number) => number) => {
      const v = new Float64Array(owner.length);
      for (const w of ways)
        for (const [a, b, l] of w.sp)
          if (l * sign > 0)
            for (let i = 0, o = first.get(w)!; i < w.s.length; i++)
              if (w.s[i] > a - 1e-3 && w.s[i] < b + 1e-3) v[o + i] = Math.max(v[o + i], h(w, i, Math.abs(l)));
      return v;
    },
    measure = () => {
      hi = spread(
        spans(1, (w, i, l) => l * LV + w.f[i]),
        LV / RAMP
      );
      const up = new Float64Array(owner.length);
      for (const [w, d, h] of raise) {
        const a = first.get(w)! + pointAt(w, d);
        up[a] = Math.max(up[a], h);
      }
      spread(up, STEEP).forEach((h, a) => (hi[a] = Math.max(hi[a], h)));
      // (a tunnel does not sink the bridge it comes to)
      lo = spread(
        spans(-1, (_, __, l) => l * SINK),
        DIVE
      );
      spread(
        spans(1, () => 3 * LV),
        DIVE
      ).forEach((h, a) => (lo[a] = Math.min(lo[a], Math.max(0, 3 * LV - h))));
    },
    level = (w: Way, d: number) => Math.max(0, ...w.sp.filter(([a, b]) => d > a && d < b).map(q => q[2]));
  // a road on its ramp may pass under another's bridge: that bridge goes up to clear it (never the ramp down: it would
  // be too steep), and its ramps with it, which may reach another bridge: a few rounds
  for (let round = 0; ; round++) {
    yield;
    index();
    measure();
    yield;
    // points close enough on the slopes to end them where they should
    let added = false;
    for (const w of ways) {
      const o = first.get(w)!,
        ds: number[] = [];
      for (let i = 1; i < w.s.length; i++) {
        const L = w.s[i] - w.s[i - 1],
          k = Math.ceil(L / 1.5);
        if (hi[o + i] || hi[o + i - 1] || lo[o + i] || lo[o + i - 1])
          for (let j = 1; j < k; j++) ds.push(w.s[i - 1] + (L * j) / k);
      }
      if (ds.length) {
        insert(w, ds);
        added = true;
      }
    }
    if (added) {
      yield;
      index();
      measure();
    }
    yield;
    if (round === ROUNDS) break;
    const over = gridOf(ways.filter(w => w.sp.some(q => q[2] > 0))),
      had = raise.length;
    for (const w of ways) {
      const o = first.get(w)!,
        p = w.p;
      for (let i = 1; i < w.s.length; i++) {
        const h = Math.max(hi[o + i] - lo[o + i], hi[o + i - 1] - lo[o + i - 1]);
        if (h < LV - CLEAR) continue;
        const d = (w.s[i - 1] + w.s[i]) / 2,
          x = (p[i * 3 - 3] + p[i * 3]) / 2,
          z = (p[i * 3 - 1] + p[i * 3 + 2]) / 2,
          L = w.s[i] - w.s[i - 1] || 1,
          l = level(w, d);
        for (const [m, k] of cell(over, x, z)) {
          if (m === w) continue;
          const q = m.p,
            r = nearOn(m, k, x, z),
            at = m.s[k - 1] + r.u * (m.s[k] - m.s[k - 1]),
            a = first.get(m)! + k;
          if (r.dd > m.hw || level(m, at) <= l || Math.min(hi[a], hi[a - 1]) > h + CLEAR - 0.01) continue;
          const cos =
            ((p[i * 3] - p[i * 3 - 3]) * (q[k * 3] - q[k * 3 - 3]) +
              (p[i * 3 + 2] - p[i * 3 - 1]) * (q[k * 3 + 2] - q[k * 3 - 1])) /
            (L * (m.s[k] - m.s[k - 1] || 1));
          // (nor side by side, nor roads that meet there)
          if (Math.abs(cos) > 0.95) continue;
          if (w.jt.some(([key, e]) => Math.abs(e - d) < 3 && m.jt.some(t => t[0] === key))) continue;
          raise.push([m, m.s[k - 1], h + CLEAR], [m, m.s[k], h + CLEAR]);
        }
      }
    }
    if (raise.length === had) break;
  }
  // where a ramp down starts on a bridge's ramp the two slopes add up: no steeper than STEEPEST (99: spread() takes only
  // what is over 0)
  yield;
  const up = spread(
    hi.map((h, a) => 99 + h - lo[a]),
    STEEPEST
  );
  for (const w of ways) for (let i = 0, o = first.get(w)!; i < w.s.length; i++) w.up[i] = up[o + i] - 99;
}
/** Of two roads one on the other, which goes first: the one that is over (or whose lane lines show) is the later one,
    the same in both chunks. */
const order = (a: Way, b: Way) => a.hw - b.hw || a.p[0] - b.p[0] || a.p[2] - b.p[2];
/** The index of a way's point at distance d. */
function pointAt(w: Way, d: number) {
  let [a, b] = [0, w.s.length - 1];
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (w.s[m] <= d) a = m;
    else b = m;
  }
  return d - w.s[a] < w.s[b] - d ? a : b;
}
type Strip = {pos: number[]; col: number[]; idx: number[]};
/** Four corners as a face, one colour. */
function quad(b: Strip, k: THREE.Color, ...q: number[][]) {
  const v = b.pos.length / 3;
  for (const p of q) {
    b.pos.push(p[0], p[1], p[2]);
    b.col.push(k.r, k.g, k.b);
  }
  b.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
}
/** What stands along a raised road: a bridge's slab, railings and pillars, and the walls of the ramps up to it. None
    where another road joins at its height; no wall or pillar over a road that passes under it. */
function rails(b: Strip, w: Way, g: Grid) {
  const {p, n, s, up, hw} = w,
    // is (x, z) on another road at about this height; is one under it
    on = (x: number, z: number, y: number, low: boolean) =>
      cell(g, x, z).some(([m, i]) => {
        if (m === w) return false;
        const q = nearOn(m, i, x, z);
        return low ? q.dd < m.hw + 0.1 && q.y < y - 0.35 : q.dd < m.hw - 0.05 && Math.abs(q.y - y) < 0.3;
      }),
    [light, dark] = WALLC;
  let next = 0;
  for (let i = 1; i < s.length; i++) {
    const h = Math.max(up[i - 1], up[i]);
    if (h < 0.03) continue;
    const mx = (p[i * 3 - 3] + p[i * 3]) / 2,
      mz = (p[i * 3 - 1] + p[i * 3 + 2]) / 2,
      my = (p[i * 3 - 2] + p[i * 3 + 1]) / 2,
      span = inSpan(w, (s[i - 1] + s[i]) / 2) || on(mx, mz, my, true);
    for (const sd of [1, -1]) {
      const c = (q: number, o: number, y: number) => [
          p[q * 3] + n[q * 2] * (hw + o) * sd,
          p[q * 3 + 1] + y,
          p[q * 3 + 2] + n[q * 2 + 1] * (hw + o) * sd
        ],
        [a, e] = [c(i - 1, 0, 0), c(i, 0, 0)];
      if (on((a[0] + e[0]) / 2, (a[2] + e[2]) / 2, my, false)) continue;
      const rail = h > 0.2 ? RAIL[0] : 0,
        ow = rail ? RAIL[1] : 0,
        // down to the slab's bottom, or into the ground (which may fall away under the edge)
        foot = (q: number) => (span ? -SLAB : -Math.max(0, up[q]) - 0.3);
      quad(b, dark, c(i - 1, ow, 0), c(i, ow, 0), c(i, ow, foot(i)), c(i - 1, ow, foot(i - 1)));
      if (!rail) continue;
      quad(b, light, c(i - 1, ow, rail), c(i, ow, rail), c(i, ow, 0), c(i - 1, ow, 0));
      quad(b, light, c(i - 1, 0, rail), c(i, 0, rail), c(i, ow, rail), c(i - 1, ow, rail));
      quad(b, light, c(i - 1, 0, 0), c(i, 0, 0), c(i, 0, rail), c(i - 1, 0, rail));
    }
    if (!span || h < 0.4) continue;
    // pillars, across the road, clear of the roads under it
    const L = s[i] - s[i - 1],
      ux = (p[i * 3] - p[i * 3 - 3]) / L,
      uz = (p[i * 3 + 2] - p[i * 3 - 1]) / L;
    for (next = Math.max(next, s[i - 1]); next < s[i]; next += PILLAR) {
      const f = (next - s[i - 1]) / L,
        x = p[i * 3 - 3] + ux * L * f,
        z = p[i * 3 - 1] + uz * L * f,
        y = p[i * 3 - 2] + (p[i * 3 + 1] - p[i * 3 - 2]) * f,
        r = hw * 0.6;
      if ([-r, 0, r].some(o => on(x - uz * o, z + ux * o, y, true))) continue;
      const k = (a: number, o: number, y: number) => [x + ux * a - uz * o, y, z + uz * a + ux * o],
        c4 = [k(-0.1, -r, 0), k(0.1, -r, 0), k(0.1, r, 0), k(-0.1, r, 0)],
        bot = y - (up[i - 1] + (up[i] - up[i - 1]) * f) - 0.3;
      c4.forEach((a, j) => {
        const e = c4[(j + 1) % 4];
        quad(b, dark, [a[0], y - 0.02, a[2]], [e[0], y - 0.02, e[2]], [e[0], bot, e[2]], [a[0], bot, a[2]]);
      });
    }
  }
}

/** A road that goes under the ground: an open cut with walls and a kerb down to the tunnel's mouth. From there on the
    ground hides it. */
function trench(b: Strip, lid: Strip, w: Way, g: Grid, gnd: (x: number, z: number) => number) {
  const {p, n, s, up, hw} = w,
    [light, dark] = WALLC,
    under = (i: number) => {
      const d = (s[i - 1] + s[i]) / 2;
      return (
        i > 0 && i < s.length && Math.min(-up[i - 1], -up[i]) > 0.6 && w.sp.some(q => q[2] < 0 && d > q[0] && d < q[1])
      );
    },
    side = (q: number, o: number) => [p[q * 3] + n[q * 2] * o, p[q * 3 + 2] + n[q * 2 + 1] * o],
    // the kerb's height at point q, on a side
    top = (q: number, sd: number) => {
      const [x, z] = side(q, hw * sd);
      return Math.max(gnd(x, z), p[q * 3 + 1] - up[q]) + Math.min(0.1, Math.max(0, -up[q]));
    },
    // on another road at this height: they meet there, no wall
    on = (x: number, z: number, y: number) =>
      cell(g, x, z).some(([m, i]) => {
        if (m === w) return false;
        const q = nearOn(m, i, x, z);
        return q.dd < m.hw - 0.05 && q.y - y < 0.3 && (y - q.y < 0.3 || Math.min(m.up[i], m.up[i - 1]) < -0.02);
      });
  for (let i = 1; i < s.length; i++) {
    if (Math.min(up[i - 1], up[i]) > -0.02 || under(i)) continue;
    const at = (q: number, o: number, y: number) => {
      const [x, z] = side(q, o);
      return [x, y, z];
    };
    quad(
      lid,
      dark,
      at(i - 1, hw, top(i - 1, 1)),
      at(i, hw, top(i, 1)),
      at(i, -hw, top(i, -1)),
      at(i - 1, -hw, top(i - 1, -1))
    );
    for (const sd of [1, -1]) {
      const [a, e] = [side(i - 1, hw * sd), side(i, hw * sd)],
        [t0, t1] = [top(i - 1, sd), top(i, sd)],
        o = (hw + RAIL[1]) * sd;
      if (on((a[0] + e[0]) / 2, (a[1] + e[1]) / 2, (p[i * 3 - 2] + p[i * 3 + 1]) / 2)) continue;
      quad(
        b,
        dark,
        at(i - 1, hw * sd, p[i * 3 - 2]),
        at(i, hw * sd, p[i * 3 + 1]),
        at(i, hw * sd, t1),
        at(i - 1, hw * sd, t0)
      );
      quad(b, light, at(i - 1, hw * sd, t0), at(i, hw * sd, t1), at(i, o, t1), at(i - 1, o, t0));
      quad(b, light, at(i - 1, o, t0), at(i, o, t1), at(i, o, t1 - 0.3), at(i - 1, o, t0 - 0.3));
    }
    // the mouth: dark, under a lintel
    for (const [q, next] of [
      [i - 1, i - 1],
      [i, i + 1]
    ]) {
      if (!under(next)) continue;
      const y = p[q * 3 + 1],
        [a, e] = [top(q, 1), top(q, -1)],
        h = y + (Math.min(a, e) - y) * 0.8;
      quad(b, MOUTH, at(q, hw, y), at(q, -hw, y), at(q, -hw, h), at(q, hw, h));
      quad(b, light, at(q, hw, h), at(q, -hw, h), at(q, -hw, e), at(q, hw, a));
    }
  }
}

/** The ways with the pieces the map cuts a road into made one again: where just two alike meet, end to end. One line,
    so its sides, its lanes and its cars go on without a joint. */
function joined(ways: Way[]) {
  const ends = new Map<string, Way[]>(),
    gone = new Set<Way>(),
    key = (w: Way, e: number) => {
      const j = e ? w.p.length - 3 : 0;
      return `${Math.round(w.p[j] * 50)},${Math.round(w.p[j + 2] * 50)}`;
    },
    turn = (w: Way) => {
      const L = wayLen(w),
        p: number[] = [];
      for (let i = w.p.length - 3; i >= 0; i -= 3) p.push(w.p[i], w.p[i + 1], w.p[i + 2]);
      w.p = p;
      w.s = w.s.map(d => L - d).reverse();
      w.up.reverse();
      w.f.reverse();
      w.sp = w.sp.map(([a, b, l]) => [L - b, L - a, l]).reverse();
      w.jt = w.jt.map(([k, d]): [string, number] => [k, L - d]).reverse();
      w.ow = -w.ow || 0;
    };
  for (const w of ways)
    for (const e of [0, 1]) (ends.get(key(w, e)) || ends.set(key(w, e), []).get(key(w, e))!).push(w);
  for (const w of ways) {
    if (gone.has(w) || w.out) continue;
    for (let e = 0; e < 2; e++) {
      for (;;) {
        const k = key(w, 1),
          two = ends.get(k)!,
          m = two[0] === w ? two[1] : two[0];
        if (two.length !== 2 || m === w || m.out || m.cl !== w.cl || m.hw !== w.hw || m.nl !== w.nl) break;
        const back = key(m, 0) !== k;
        if ((back ? -m.ow || 0 : m.ow) !== w.ow) break;
        const L = wayLen(w);
        if (back) turn(m);
        w.p.push(...m.p.slice(3));
        w.s.push(...m.s.slice(1).map(d => d + L));
        w.up.push(...m.up.slice(1));
        w.f.push(...m.f.slice(1));
        w.sp.push(...m.sp.map(([a, b, l]) => [a + L, b + L, l]));
        w.jt.push(...m.jt.map(([q, d]): [string, number] => [q, d + L]));
        gone.add(m);
        ends.delete(k);
        const far = ends.get(key(w, 1))!;
        far[far.indexOf(m)] = w;
      }
      turn(w); // the other end; then back as it was
    }
  }
  return ways.filter(w => !gone.has(w));
}

/** A chunk's roads, on its ground Y. It takes a while: in steps, a few a frame (see sliced()). */
function* streets(c: Chunk, roads: Feat[][], near: Near, Y: Float32Array): Generator<void, THREE.Object3D[]> {
  const flat = {pos: [] as number[], col: [] as number[], idx: [] as number[]},
    deck = {pos: [] as number[], col: [] as number[], idx: [] as number[]}, // bridges and their ramps
    cut = {pos: [] as number[], col: [] as number[], idx: [] as number[]}, // roads under the ground, their walls
    lid = {pos: [] as number[], col: [] as number[], idx: [] as number[]}, // the open ground over them
    lanes: Lane[] = [],
    cars: NonNullable<Chunk['seed']> = [],
    mk = {pos: [] as number[], idx: [] as number[]}, // lane markings
    k = new THREE.Color(),
    side = LEFT.has(cur!.cc) ? -1 : 1,
    ways: Way[] = [],
    // the ways' ends at each point: [way, which end, its way out (x, z)]
    nodes = new Map<string, [Way, number, number, number][]>(),
    key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`,
    node = (x: number, z: number) => nodes.get(key(x, z)) || nodes.set(key(x, z), []).get(key(x, z))!,
    cum = (p: number[]) => {
      const s = [0];
      for (let i = 3; i < p.length; i += 3) s.push(s[s.length - 1] + Math.hypot(p[i] - p[i - 3], p[i + 2] - p[i - 1]));
      return s;
    };
  // first every way, raised where it is a bridge (sunk in a tunnel)
  for (const [ti, fs] of [...roads, ...near.out].entries()) {
    const [t14x, t14y] = AROUND[ti];
    for (const f of fs) {
      yield;
      const cl = String(f.p.class),
        wd = roadW(f.p);
      if (f.type !== 2 || f.p.subtype !== 'road' || !wd) continue;
      // one-way (Overture's access restrictions, see oneway() in paint.ts): narrower, all its lanes the same way
      const ow = Number(f.p.oneway) || 0,
        slip = f.p.subclass === 'link',
        high = cl === 'motorway' || cl === 'trunk',
        hw = ((ow && !slip ? 0.6 : 1) * wd) / M / 2,
        sh = high ? 0.2 : 0,
        lift = 0.05 + wd / 1000, // wider roads over narrower ones where they cross
        lv = rules(f);
      // (each tile's own part: the tiles overlap)
      for (const l of f.g.flatMap(l => clipTile(l, NZ * 2, c.tx * 2 + t14x, c.ty * 2 + t14y))) {
        const p = drapeLine({...c, Y}, l, lift, near.Y),
          jt: [string, number][] = [];
        for (let i = 0, d = 0, was: number[] | null = null; i < l.length; i += 2) {
          const q = mXZ(l[i], l[i + 1]);
          if (was) d += Math.hypot(q[0] - was[0], q[1] - was[1]);
          was = q;
          jt.push([`${Math.round(l[i] * 2 ** 26)},${Math.round(l[i + 1] * 2 ** 26)}`, d]); // (the z14 tiles' own grid)
        }
        const w: Way = {
            cl,
            k: new THREE.Color(high ? HIGHWAY : ROAD),
            ow,
            hw,
            sh,
            nl: slip ? 1 : lanesOf(hw * M * (ow ? 2 : 1)),
            p,
            s: cum(p),
            n: [],
            up: [],
            f: new Array(p.length / 3).fill(0),
            sp: [],
            jt,
            out: ti > 3
          },
          len = wayLen(w);
        if (len < 1e-6) continue;
        if (lv.length) {
          // the whole road (this may be a piece of it, cut at the tile's edge) and where this piece starts on it
          const line = f.p.cut ? near.whole.get(f.p.id) : lineOf(l),
            L = line ? line.s[line.s.length - 1] : 0;
          let from = 0,
            bd = Infinity;
          if (line && f.p.cut)
            for (let i = 1; i < line.s.length; i++) {
              const n = nearOn(line as Way, i, p[0], p[2]);
              if (n.dd < bd) {
                bd = n.dd;
                from = line.s[i - 1] + n.u * (line.s[i] - line.s[i - 1]);
              }
            }
          for (const [a, b, v] of line ? lv : []) {
            const d0 = clamp(a * L - from, 0, len),
              d1 = clamp(b * L - from, 0, len);
            if (d1 - d0 < 0.05) continue;
            insert(w, [d0, d1]);
            // a bridge's deck is straight from end to end, over the ground
            const y = (d: number) => {
                atLine(line!, d);
                const [gx, gy] = xzM(AT[0], AT[2]);
                const [tx, ty] = [Math.floor(gx * NZ), Math.floor(gy * NZ)]; // (the same from either chunk)
                return tri(near.Y.get(`${tx},${ty}`) || Y, (gx * NZ - tx) * SEG, (gy * NZ - ty) * SEG) + lift;
              },
              [y0, y1] = [y(a * L), y(b * L)];
            for (let i = 0; v > 0 && i < w.s.length; i++)
              if (w.s[i] > d0 - 1e-3 && w.s[i] < d1 + 1e-3) {
                const t = clamp((w.s[i] + from - a * L) / ((b - a) * L), 0, 1);
                w.f[i] = Math.max(0, y0 + (y1 - y0) * t - w.p[i * 3 + 1]);
              }
            w.sp.push([d0, d1, v]);
          }
        }
        ways.push(w);
      }
    }
  }
  yield* ramps(ways);
  const all = joined(ways);
  yield;
  for (const w of all)
    for (const e of [0, 1]) {
      const j = e ? w.p.length - 3 : 0,
        o = e ? j - 3 : j + 3,
        dl = Math.hypot(w.p[o] - w.p[j], w.p[o + 2] - w.p[j + 2]) || 1;
      node(w.p[j], w.p[j + 2]).push([w, e, (w.p[o] - w.p[j]) / dl, (w.p[o + 2] - w.p[j + 2]) / dl]);
    }
  // where three roads or more meet (copies of a road from the next tile go the same way: one), its lane markings stop
  // short of the widest one's side
  const trim = (w: Way, e: number) => {
    const j = e ? w.p.length - 3 : 0,
      nd = nodes.get(key(w.p[j], w.p[j + 2]));
    // (a motorway's slip roads and halves just merge)
    if (!nd || nd.every(a => a[0].sh)) return 0;
    const dirs: number[][] = [];
    for (const [, , x, z] of nd) if (!dirs.some(d => d[0] * x + d[1] * z > 0.98)) dirs.push([x, z]);
    return dirs.length > 2 ? Math.max(...nd.map(a => a[0].hw)) + 0.3 : 0;
  };
  for (const w of all) for (let i = 0; i < w.up.length; i++) w.p[i * 3 + 1] += w.up[i];
  const raised = all.filter(w => !w.out && w.up.some(u => u > 0.02)),
    grid = gridOf(all);
  // the ground's height
  const gnd = (x: number, z: number) => {
    const [gx, gy] = xzM(x, z),
      [tx, ty] = [Math.floor(gx * NZ), Math.floor(gy * NZ)];
    return tri(near.Y.get(`${tx},${ty}`) || Y, (gx * NZ - tx) * SEG, (gy * NZ - ty) * SEG);
  };
  yield;
  for (const w of all) {
    if (w.out) continue;
    yield;
    const {p, cl, k, ow, hw, sh, nl} = w;
    // one strip along the whole line, its sides mitred at the bends (a rectangle per piece left saw teeth on the
    // curves), and a round cap at each end that fills the joints where roads meet; a bridge (and its ramps) apart
    const n = p.length / 3,
      // where the piece up to point i goes: raised, under the ground or on it
      part = (i: number) =>
        Math.max(w.up[i], w.up[i - 1]) > 0.02 ? deck : Math.min(w.up[i], w.up[i - 1]) < -0.02 ? cut : flat,
      into = [flat, deck, cut].filter(b => w.s.some((_, i) => i && part(i) === b)),
      v0 = into.map(b => b.pos.length / 3),
      dir = (i: number) => {
        const dx = p[i * 3 + 3] - p[i * 3],
          dz = p[i * 3 + 5] - p[i * 3 + 2],
          d = Math.hypot(dx, dz) || 1;
        return [dx / d, dz / d];
      },
      nrm = w.n;
    for (let i = 0; i < n; i++) {
      const [ax, az] = dir(Math.max(i - 1, 0)),
        [bx, bz] = dir(Math.min(i, n - 2)),
        mx = ax + bx,
        mz = az + bz,
        ml = Math.hypot(mx, mz) || 1,
        // the miter: the sides' normal at the joint, longer the sharper the bend (at most twice)
        sc = 1 / Math.max(0.5, (mx * bx + mz * bz) / ml);
      nrm.push((-mz / ml) * sc, (mx / ml) * sc);
      const nx = nrm[i * 2] * hw,
        nz = nrm[i * 2 + 1] * hw;
      into.forEach((b, j) => {
        const v = v0[j] + i * 2;
        b.pos.push(p[i * 3] + nx, p[i * 3 + 1], p[i * 3 + 2] + nz, p[i * 3] - nx, p[i * 3 + 1], p[i * 3 + 2] - nz);
        b.col.push(k.r, k.g, k.b, k.r, k.g, k.b);
        if (i && part(i) === b) b.idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
      });
    }
    if (into.includes(deck)) rails(deck, w, grid);
    if (into.includes(cut)) trench(cut, lid, w, grid, gnd);
    for (const e of n > 1 ? [0, n - 1] : []) {
      const b = part(e || 1),
        v = b.pos.length / 3;
      b.pos.push(p[e * 3], p[e * 3 + 1], p[e * 3 + 2]);
      for (let j = 0; j < CAP; j++) {
        const a = (j / CAP) * Math.PI * 2;
        b.pos.push(p[e * 3] + Math.cos(a) * hw, p[e * 3 + 1], p[e * 3 + 2] + Math.sin(a) * hw);
        b.idx.push(v, v + 1 + j, v + 1 + ((j + 1) % CAP));
      }
      for (let j = 0; j <= CAP; j++) b.col.push(k.r, k.g, k.b);
    }
    // lane markings on the main roads: on a two-way road the middle line (solid with two lanes or more each way)
    // and dashes between the lanes; on a one-way road only the dashes; a motorway's edge lines, a shoulder in from its
    // sides.
    const in2 = hw - sh, // half the width of its lanes
      len = wayLen(w),
      lo = trim(w, 0),
      hi = len - trim(w, 1),
      // on another main road's lanes at this height: no edge line (they merge), and only one road's lane lines
      hid = (edge: boolean) => (x: number, y: number, z: number) =>
        cell(grid, x, z).some(([m, i]) => {
          if (m === w || !MAIN.includes(m.cl)) return false;
          if (!edge && order(m, w) <= 0) return false;
          const q = nearOn(m, i, x, z);
          return q.dd < m.hw - m.sh - 0.06 && Math.abs(q.y - y) < 0.3;
        });
    if (MAIN.includes(cl)) {
      if (ow) for (let j = 1; j < nl; j++) marks(mk, w, ((2 * j) / nl - 1) * in2, false, lo, hi, hid(false));
      else for (let j = 1 - nl; j < nl; j++) marks(mk, w, (j * in2) / nl, j === 0 && nl > 1, lo, hi, hid(false));
      if (sh) for (const e of [-in2, in2]) marks(mk, w, e, true, lo, hi, hid(true));
    }
    const every = CARS[cl];
    if (!every) continue;
    const s = w.s,
      lane: Lane = ow
        ? {p, s, ow, o0: -in2, lw: (2 * in2) / nl, nl, n: [[], []], cl, c, on: []}
        : {p, s, ow, o0: 0, lw: (side * in2) / nl, nl, n: [[], []], cl, c, on: []};
    lanes.push(lane);
    for (let d = hash(p[0], p[2]) * (every / M); d < len; d += (every / M) * (0.5 + hash(d, p[0]))) {
      at(lane, d);
      const x = AT[0],
        z = AT[2];
      cars.push([lane, d, ow || (hash(z, d) < 0.5 ? 1 : -1), Math.floor(hash(x, d) * nl), 0.85 + 0.3 * hash(d, z)]);
    }
  }
  yield;
  link(lanes);
  c.roads = lanes;
  c.decks = raised;
  c.sunk = all.filter(w => !w.out && w.up.some(u => u < -0.02));
  const out: THREE.Object3D[] = [];
  for (const [b, mat, order] of [
    [flat, roadMat, FLAT.road],
    [deck, deckMat, FLAT.deck],
    [cut, deckMat, FLAT.cut],
    [lid, lidMat, FLAT.lid],
    [lid, holeMat, FLAT.hole]
  ] as const) {
    if (!b.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.setIndex(b.idx);
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = order;
    out.push(m);
  }
  if (mk.idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(mk.pos, 3));
    g.setIndex(mk.idx);
    const m = new THREE.Mesh(g, markMat);
    m.renderOrder = FLAT.mark;
    out.push(m);
  }
  // at most CARS_MAX a chunk, spread over all of it
  c.seed = cars.filter((_, i) => i % Math.ceil(cars.length / CARS_MAX) === 0);
  return out;
}

/** Where a car is on its lane at distance d from the lane's start: x, y, z and its heading (dx, dz) and slope, in AT (shared,
    read it before the next call). */
const AT = new Float64Array(6);
const at = (l: Lane, d: number) => {
  const s = l.s;
  let lo = 1,
    hi = s.length - 1; // first j with s[j] >= d (binary search: motorways have hundreds of points)
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (s[m] < d) lo = m + 1;
    else hi = m;
  }
  const j = lo,
    a = (j - 1) * 3,
    b = j * 3,
    sl = s[j] - s[j - 1] || 1,
    f = clamp((d - s[j - 1]) / sl, 0, 1),
    p = l.p;
  AT[0] = p[a] + (p[b] - p[a]) * f;
  AT[1] = p[a + 1] + (p[b + 1] - p[a + 1]) * f;
  AT[2] = p[a + 2] + (p[b + 2] - p[a + 2]) * f;
  AT[3] = (p[b] - p[a]) / sl;
  AT[4] = (p[b + 2] - p[a + 2]) / sl;
  AT[5] = (p[b + 1] - p[a + 1]) / sl;
  return AT;
};

const mtx = new THREE.Matrix4(),
  rot = new THREE.Quaternion(),
  where = new THREE.Vector3(),
  size = new THREE.Vector3(),
  tilt = new THREE.Euler(0, 0, 0, 'YZX');
/** Car (and truck) size: three times real size from afar (the roads are wide too), down to 1.5 close up. */
const carG = () => clamp(O.d / 30, 1.5, 3),
  PLANE_S = 1; // the plane: real size, whatever the camera's distance
const cars: Car[] = [],
  live = new Set<Chunk>(), // the chunks with traffic
  CARS_MAX = 1200, // cars a chunk starts with, at most
  BLOCKS = 8000, // drawn at once, up close
  DOTS = 60000, // and from afar
  DOTS_EVERY = 4, // from afar a car is a pixel and moves every 4th frame, by 4 frames' time
  LOOK = 8, // how far ahead a driver looks, units
  KMH: Record<string, number> = {motorway: 100, trunk: 80, primary: 55, secondary: 50, tertiary: 45},
  carMesh = new THREE.InstancedMesh(carGeo, carMat, BLOCKS),
  carLights = new THREE.Points(new THREE.BufferGeometry(), carGlow),
  carDots = new THREE.Points(new THREE.BufferGeometry(), dotMat);
{
  const lc = new Float32Array(BLOCKS * 12),
    dc = new Float32Array(DOTS * 3);
  for (let i = 0; i < BLOCKS; i++) lc.set([1, 0.95, 0.8, 1, 0.95, 0.8, 1, 0.15, 0.1, 1, 0.15, 0.1], i * 12); // two white ahead, two red behind
  for (let i = 0; i < DOTS; i++) dc.set(hash(i, 7) < 0.5 ? [0.85, 0.93, 1] : [1, 0.82, 0.5], i * 3);
  carLights.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BLOCKS * 12), 3));
  carLights.geometry.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  carDots.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DOTS * 3), 3));
  carDots.geometry.setAttribute('color', new THREE.BufferAttribute(dc, 3));
  carMesh.setColorAt(0, new THREE.Color());
  // they move: no bounding box to cull by
  carMesh.frustumCulled = carLights.frustumCulled = carDots.frustumCulled = false;
  scene.add(carMesh, carLights, carDots);
}
const laneLen = (l: Lane) => l.s[l.s.length - 1],
  speedOf = (l: Lane) => (KMH[l.cl] || 35) / 3.6 / M,
  acrossOf = (l: Lane, k: number) => l.o0 + (Math.min(k, l.nl - 1) + 0.5) * l.lw, // a lane's middle
  CARCOL = CARC.map(c => new THREE.Color(c)),
  /** The way a road goes at one of its ends, in (x, z) for a car going its way dir. */
  wayAt = (l: Lane, d: number, dir: number) => (at(l, d), [AT[3] * dir, AT[4] * dir]);
/** A road's way on past the chunk's edge (a road is cut there): the piece of it in the next chunk, if it has traffic. */
function across(l: Lane, e: number): Link[] {
  const [hx, hz] = wayAt(l, e ? laneLen(l) : 0, e ? 1 : -1),
    x = AT[0],
    z = AT[2],
    [gx, gy] = xzM(x + hx * 0.3, z + hz * 0.3),
    c = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`),
    out: Link[] = [];
  if (!c || c === l.c || !live.has(c)) return out;
  for (const m of c.roads || [])
    for (const me of [0, 1]) {
      const j = me ? m.p.length - 3 : 0;
      if (Math.hypot(m.p[j] - x, m.p[j + 2] - z) < 0.3 && m.ow !== (me ? 1 : -1))
        out.push(me ? {l: m, d: laneLen(m), dir: -1} : {l: m, d: 0, dir: 1});
    }
  return out;
}
/** The road a car takes at the end of one: mostly straight on, and rather a busy class of road than a quiet one, so
    each keeps about its share of the traffic; hardly ever one that is full already. */
function pick(l: Lane, dir: number): Link | null {
  const e = dir > 0 ? 1 : 0,
    ls = l.n[e].length ? l.n[e] : across(l, e);
  if (ls.length < 2) return ls[0] || null;
  const [hx, hz] = wayAt(l, e ? laneLen(l) : 0, dir),
    w = ls.map(q => {
      const [x, z] = wayAt(q.l, q.d, q.dir),
        dot = x * hx + z * hz;
      return (
        ((dot > 0.7 ? 3 : dot > -0.5 ? 1 : 0.02) * q.l.nl) /
        CARS[q.l.cl] /
        (1 + (q.l.on.length * CARS[q.l.cl]) / M / (laneLen(q.l) + 5))
      );
    });
  let r = Math.random() * w.reduce((a, b) => a + b);
  return ls[w.findIndex(q => (r -= q) <= 0)] || ls[0];
}
/** A car whose road goes nowhere on: into the traffic somewhere else, out of sight of the camera's target. False: no
    room for it. */
function elsewhere(q: Car) {
  const cs = [...live];
  for (let n = 0; n < 20; n++) {
    const s = cs[Math.floor(Math.random() * cs.length)]?.seed,
      a = s?.[Math.floor(Math.random() * s.length)];
    if (!a) continue;
    at(a[0], a[1]);
    if (Math.hypot(AT[0] - O.x, AT[2] - O.z) < O.d * 2 + 60 || a[0].on.some(o => Math.abs(o.d - a[1]) < 3)) continue;
    [q.l, q.d, q.dir, q.k] = a;
    q.w = [];
    q.x = NaN;
    return true;
  }
  return false;
}
/** A chunk's streets were built again (see load()): its cars go on where they were. The roads are the same ones, in the
    same order; only their heights change. */
function rejoin(was: Lane[], now: Lane[]) {
  const to = new Map(was.map((l, i) => [l, now[i]]));
  for (const q of cars) {
    q.w = [];
    q.l = to.get(q.l) || q.l;
  }
}
/** On by dt seconds along its road and the next ones. False: nowhere to go. */
function go(q: Car, dt: number, near: boolean) {
  q.d += q.dir * q.v * dt;
  let hop = false;
  for (let i = 0; i < 6; i++) {
    const len = laneLen(q.l),
      over = q.dir > 0 ? q.d - len : -q.d;
    if (over <= 0) break;
    hop = true;
    let n = q.w.shift() || pick(q.l, q.dir);
    if (n && !live.has(n.l.c)) n = null;
    if (n) {
      q.l = n.l;
      q.dir = n.dir;
      q.d = n.d + over * n.dir;
    } else if (q.l.ow || q.l.n[q.dir > 0 ? 1 : 0].length) {
      if (!elsewhere(q)) return false;
    } else {
      // a dead end: turn back
      q.dir = -q.dir;
      q.d = q.dir > 0 ? over : len - over;
    }
  }
  q.d = clamp(q.d, 0, laneLen(q.l));
  at(q.l, q.d);
  const fx = AT[3] * q.dir,
    fz = AT[4] * q.dir,
    yaw = Math.atan2(-fz, fx),
    o = acrossOf(q.l, q.k);
  // keep to the right of the way it goes (-fz, fx), or the left
  q.o = hop || !near || isNaN(q.x) ? o : q.o + (o - q.o) * Math.min(1, dt * 1.5);
  const x = AT[0] - fz * q.o,
    y = AT[1],
    z = AT[2] + fx * q.o;
  if (!near || isNaN(q.x)) {
    q.e = [0, 0, 0];
    q.yaw = yaw;
  } else {
    const k = Math.exp(-dt * 4);
    q.e = hop ? [q.x - x, q.y - y, q.z - z] : q.e.map(a => a * k);
    if (Math.hypot(...q.e) > 3) q.e = [0, 0, 0];
    q.yaw += Math.atan2(Math.sin(yaw - q.yaw), Math.cos(yaw - q.yaw)) * Math.min(1, dt * 5);
  }
  q.x = x + q.e[0];
  q.y = y + q.e[1];
  q.z = z + q.e[2];
  q.up = AT[5] * q.dir;
  return true;
}
/** Speeds up close: each driver keeps behind the car ahead in its lane (on the next roads too), goes round it by the
    next lane if that is free, slows for turns, and where roads meet lets the ones nearer the junction go first. */
function follow(dt: number, g: number, rig: Car[]) {
  const roads = new Set<Lane>(),
    heads = new Map<string, {q: Car; rest: number; hx: number; hz: number}[]>(),
    node = (l: Lane, dir: number) => {
      const j = dir > 0 ? l.p.length - 3 : 0;
      return `${Math.round(l.p[j] * 2)},${Math.round(l.p[j + 2] * 2)}`;
    },
    lane = (q: Car, l: Lane) => Math.min(q.k, l.nl - 1),
    gapOf = (a: Car, b: Car, d: number) => d - (a.half + b.half) * g,
    // (too far from the camera's target to see how they drive: at their own speed)
    off = (q: Car) => Math.abs(q.x - O.x) > MIND || Math.abs(q.z - O.z) > MIND;
  for (const q of cars) q.l.on.length = 0;
  for (const q of rig) q.l.on.length = 0;
  for (const q of [...cars, ...rig]) {
    q.l.on.push(q);
    if (off(q)) q.v = speedOf(q.l) * q.f;
    else roads.add(q.l);
  }
  for (const l of roads) {
    if (l.on.length > 1) l.on.sort((a, b) => a.d - b.d);
    for (const q of l.on) {
      const rest = q.dir > 0 ? laneLen(l) - q.d : q.d;
      if (rest > LOOK / 2) continue;
      const [hx, hz] = wayAt(l, q.dir > 0 ? laneLen(l) : 0, q.dir),
        k = node(l, q.dir);
      (heads.get(k) || heads.set(k, []).get(k)!).push({q, rest, hx, hz});
    }
  }
  for (const l of roads)
    for (let i = 0; i < l.on.length; i++) {
      const q = l.on[i];
      if (rig.includes(q) || off(q)) continue;
      const rest = q.dir > 0 ? laneLen(l) - q.d : q.d,
        top = speedOf(l) * q.f;
      let gap = LOOK,
        lead = 0, // its speed
        want = top;
      const see = (o: Car, d: number) => {
        const a = gapOf(q, o, d);
        if (a < gap) [gap, lead] = [a, o.v];
      };
      for (let j = i + q.dir; j >= 0 && j < l.on.length; j += q.dir) {
        const o = l.on[j];
        if (o.dir !== q.dir || lane(o, l) !== lane(q, l)) continue;
        see(o, Math.abs(o.d - q.d));
        break;
      }
      // the roads ahead
      let far = rest,
        from = l,
        dir = q.dir;
      for (let h = 0; far < LOOK && h < 4; h++) {
        if (!q.w[h]) {
          const n = pick(from, dir);
          if (!n) break;
          q.w.push(n);
        }
        const n = q.w[h];
        if (!h && far < 4) {
          const [ax, az] = wayAt(from, dir > 0 ? laneLen(from) : 0, dir),
            [bx, bz] = wayAt(n.l, n.d, n.dir);
          want = Math.min(
            want,
            Math.max(0.6, speedOf(n.l) * q.f, top * 0.5) * (ax * bx + az * bz > 0.8 ? 1 : 0.4) + far * 0.3
          );
        }
        for (const o of n.l.on)
          if (o !== q && o.dir === n.dir && lane(o, n.l) === lane(q, n.l) && (o.d - n.d) * n.dir >= 0)
            see(o, far + Math.abs(o.d - n.d));
        far += laneLen(n.l);
        from = n.l;
        dir = n.dir;
      }
      // where roads meet: behind whoever is nearer the junction, but for the ones coming the other way
      if (rest < LOOK / 2 && q.stop < 5) {
        const all = heads.get(node(l, q.dir))!;
        if (all.length > 1) {
          const [hx, hz] = wayAt(l, q.dir > 0 ? laneLen(l) : 0, q.dir),
            n = q.w[0];
          for (const o of all) {
            if (o.q.l === l || o.rest > rest || (o.rest === rest && o.q.x <= q.x)) continue;
            if (o.hx * hx + o.hz * hz < -0.7) continue;
            const m = o.q.w[0];
            if (n && m && n.l === m.l && lane(q, n.l) !== lane(o.q, n.l)) continue; // merging side by side
            see(o.q, rest - o.rest);
          }
        }
      }
      // held up: the next lane, if there is room
      if (l.nl > 1 && gap < 4 && lead < top * 0.9 && rest > 3 && Math.random() < dt * 2) {
        for (const k of [lane(q, l) - 1, lane(q, l) + 1]) {
          if (k < 0 || k >= l.nl) continue;
          const room = l.on.every(
            o =>
              o === q ||
              o.dir !== q.dir ||
              lane(o, l) !== k ||
              gapOf(q, o, Math.abs(o.d - q.d)) > ((o.d - q.d) * q.dir > 0 ? 1.5 : 1)
          );
          if (!room || q.d < 1.5) continue;
          q.k = k;
          break;
        }
      }
      const keep = 0.12 * g; // bumper to bumper
      want = Math.min(want, Math.max(0, (gap - keep) / 1.2 + lead * 0.6));
      q.v = gap < keep * 0.5 ? Math.min(q.v, lead * 0.8) : q.v + clamp(want - q.v, -1.2 * dt, 0.3 * dt);
      q.v = Math.max(0, q.v);
      q.stop = q.v < 0.05 ? q.stop + dt : 0;
    }
}
const MIND = 150;
let tick = 0;
/** The traffic, dt seconds on. Cars go from road to road (see link() and across()), chunk to chunk. Up close they are
    block cars (carG times real size) that mind each other (rig: the truck's ends, on their roads); from afar, where one
    would be under a pixel, one pixel for its headlight; farther still, none. */
function drive(dt: number, rig: Car[]) {
  tick++;
  const g = carG(),
    near = O.d < CARS_NEAR,
    [ox, oy] = xzM(O.x, O.z),
    ts = chunkM() / M,
    want = new Set<Chunk>();
  if (O.d < CARS_FAR)
    for (const c of chunks.values())
      if (c.seed && Math.hypot(c.tx + 0.5 - ox * NZ, c.ty + 0.5 - oy * NZ) * ts < O.d * 1.6 + ts) want.add(c);
  if ([...live].some(c => !want.has(c))) {
    for (const c of live) if (!want.has(c)) live.delete(c);
    let n = 0;
    for (const q of cars) if (live.has(q.l.c)) cars[n++] = q;
    cars.length = n;
    for (const q of cars) q.w = [];
  }
  for (const c of want) {
    if (live.has(c)) continue;
    live.add(c);
    for (const [l, d, dir, k, f] of c.seed!)
      cars.push({
        ...{l, d, dir, k, f, v: speedOf(l) * f, w: [], o: 0, e: [0, 0, 0], x: NaN, y: 0, z: 0, yaw: 0, up: 0},
        c: CARCOL[Math.floor(hash(d, l.p[0]) * CARCOL.length)],
        half: 0.23,
        stop: 0
      });
  }
  carMesh.visible = carLights.visible = near;
  carDots.visible = !near && cars.length > 0;
  if (near) follow(dt, g, rig);
  let n = 0;
  for (let i = 0; i < cars.length; i++) {
    const q = cars[i];
    if (!near) q.v = speedOf(q.l) * q.f;
    if ((near || (i + tick) % DOTS_EVERY === 0 || isNaN(q.x)) && !go(q, near ? dt : dt * DOTS_EVERY, near)) q.x = NaN;
    if (!isNaN(q.x)) cars[n++] = q;
  }
  cars.length = n;
  const dp = carDots.geometry.getAttribute('position') as THREE.BufferAttribute,
    lp = carLights.geometry.getAttribute('position') as THREE.BufferAttribute;
  if (!near) {
    n = Math.min(n, DOTS);
    for (let i = 0; i < n; i++) dp.setXYZ(i, cars[i].x, cars[i].y + 0.3, cars[i].z);
    carDots.geometry.setDrawRange(0, n);
    dp.needsUpdate = true;
    return;
  }
  const eye = cam.position,
    ahead = cam.getWorldDirection(where).clone(),
    r = 0.23 * g, // nose and tail
    w = 0.065 * g; // each light, either side of the middle
  size.set(g, g, g);
  n = 0;
  for (const q of cars) {
    // only the ones in front of the camera
    if ((q.x - eye.x) * ahead.x + (q.y - eye.y) * ahead.y + (q.z - eye.z) * ahead.z < -2 || n >= BLOCKS) continue;
    const fx = Math.cos(q.yaw),
      fz = -Math.sin(q.yaw);
    rot.setFromEuler(tilt.set(0, q.yaw, Math.atan(q.up)));
    carMesh.setMatrixAt(n, mtx.compose(where.set(q.x, q.y, q.z), rot, size));
    carMesh.setColorAt(n, q.c);
    for (let j = 0; j < 4; j++) {
      const a = j < 2 ? r : -r,
        b = j & 1 ? w : -w;
      lp.setXYZ(n * 4 + j, q.x + fx * a - fz * b, q.y + q.up * a + 0.07 * g, q.z + fz * a + fx * b);
    }
    n++;
  }
  carMesh.count = n;
  carLights.geometry.setDrawRange(0, n * 4);
  carMesh.instanceMatrix.needsUpdate = carMesh.instanceColor!.needsUpdate = lp.needsUpdate = true;
}

/** A built chunk out of sight: kept aside (the last STASH), back at once if the camera turns to it again. */
function stow(k: string, c: Chunk) {
  if (!c.Y) return drop(k, c); // still loading
  chunks.delete(k);
  scene.remove(...c.objs);
  stash.set(k, c);
  for (const [k2, o] of stash) {
    if (stash.size <= STASH) break;
    drop(k2, o);
  }
}

/** An instanced mesh (trees, buildings) drawn only when on screen: three culls it by its geometry's bounding sphere,
    which for a shared geometry is one instance's at the origin, so it gets its own geometry (on the same buffers)
    whose sphere wraps every instance. Trees also get the far one (treeLow), swapped in by lod(). */
function cullable(m: THREE.InstancedMesh) {
  const src = m.geometry,
    b = new THREE.Box3(),
    p = new THREE.Vector3(),
    m4 = new THREE.Matrix4();
  if (!src.boundingSphere) src.computeBoundingSphere();
  let sc = 0;
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, m4);
    b.expandByPoint(p.setFromMatrixPosition(m4));
    sc = Math.max(sc, m4.getMaxScaleOnAxis());
  }
  const sphere = b.getBoundingSphere(new THREE.Sphere());
  sphere.radius += (src.boundingSphere!.center.length() + src.boundingSphere!.radius) * sc;
  const own = (g: THREE.BufferGeometry) => {
    const o = new THREE.BufferGeometry();
    for (const k in g.attributes) o.setAttribute(k, g.attributes[k]);
    o.index = g.index;
    for (const gr of g.groups) o.addGroup(gr.start, gr.count, gr.materialIndex);
    o.boundingSphere = sphere;
    o.userData.shared = true; // its buffers are the shared geometry's: never disposed (see drop())
    return o;
  };
  m.geometry = own(src);
  m.frustumCulled = true; // (an InstancedMesh starts with it off)
  if (src === treeGeo) {
    m.userData.lod = [m.geometry, own(treeLow)];
    lods.add(m);
  }
}
const lods = new Set<THREE.InstancedMesh>(), // tree meshes with a near and a far geometry
  TREE_LOD = 250; // units from the camera to a chunk's trees where they turn into crowns alone (a trunk ≈ 2 px there)
/** Near trees whole, far ones crowns alone: each chunk's by the distance from the camera to its nearest tree. */
function lod() {
  for (const m of lods) {
    const [near, far] = m.userData.lod as THREE.BufferGeometry[],
      s = near.boundingSphere!;
    m.geometry = s.center.distanceTo(cam.position) - s.radius < TREE_LOD ? near : far;
  }
}

function drop(k: string, c: Chunk) {
  c.gone = true;
  const m = c.z === Z ? chunks : lands;
  if (m.get(k) === c) m.delete(k);
  if (stash.get(k) === c) stash.delete(k);
  discard(c.objs);
}
/** Objects of a chunk off the scene and freed. */
function discard(objs: THREE.Object3D[]) {
  for (const o of objs) {
    scene.remove(o);
    const m = o as THREE.Mesh;
    lods.delete(m as THREE.InstancedMesh);
    if (m.geometry === carGeo || m.geometry.userData.shared || houseGeos.includes(m.geometry)) continue; // shared
    m.geometry.dispose();
    if (m.material instanceof THREE.MeshLambertMaterial) {
      m.material.map?.dispose();
      m.material.dispose();
    }
  }
}

/** How far the ground is built around the camera's target, units (the fog hides the edge). */
const reach = () => clamp(O.d * 2.5, 1500, 2400);

/** Keep the chunks within reach loaded, nearest first, and drop the ones well out of it. On a trip also the road
    ahead of the truck (half the reach around the point one reach ahead, after the ones around the truck), so they are
    in when it gets there. */
function stream() {
  const fn = cur?.fly ? flightNow() : null,
    // a plane well up: the far land only (cheap, and nothing of a chunk shows from there)
    high = !!fn && Math.min(climbM(fn.fl, fn.s), glideM(fn.fl, fn.s)) > HIGH_M,
    ts = chunkM() / M, // chunk side, units
    R = reach(),
    spots = [[O.x, O.z, R], ...(ahead ? [[ahead[0], ahead[1], R / 2]] : [])].map(([x, z, r]) => {
      const [gx, gy] = xzM(x, z);
      return {cx: gx * NZ, cy: gy * NZ, r};
    }),
    // distance to the nearest spot, past its reach (< 0: within it)
    past = (tx: number, ty: number) =>
      Math.min(...spots.map(p => Math.hypot(tx + 0.5 - p.cx, ty + 0.5 - p.cy) * ts - p.r)),
    dist = (tx: number, ty: number) => Math.hypot(tx + 0.5 - spots[0].cx, ty + 0.5 - spots[0].cy) * ts,
    // past the reach, what the camera sees out to SEEN: lite chunks (no traffic or street ribbons)
    seen = (tx: number, ty: number, m = 0) => dist(tx, ty) < SEEN + m && inFrame(Z, tx, ty),
    want: [number, number, number][] = [],
    asked = new Set<string>(),
    ask = (tx: number, ty: number) => {
      const k = `${tx},${ty}`;
      if (asked.has(k) || chunks.has(k)) return;
      asked.add(k);
      want.push([dist(tx, ty), tx, ty]);
    };
  aimFrame();
  for (const [k, c] of chunks) {
    const p = past(c.tx, c.ty);
    // out of reach and out of sight; or lite and now within reach (built again whole)
    if (c.lite && c.Y && p < 0) drop(k, c);
    else if (p > ts && !seen(c.tx, c.ty, ts)) stow(k, c);
  }
  for (const p of high ? [] : spots) {
    const n = Math.ceil(p.r / ts) + 1;
    for (let ty = Math.floor(p.cy) - n; ty <= Math.floor(p.cy) + n; ty++)
      for (let tx = Math.floor(p.cx) - n; tx <= Math.floor(p.cx) + n; tx++) if (past(tx, ty) < ts / 2) ask(tx, ty);
  }
  const n = Math.ceil(SEEN / ts) + 1,
    cx = Math.floor(spots[0].cx),
    cy = Math.floor(spots[0].cy);
  if (!high)
    for (let ty = cy - n; ty <= cy + n; ty++) for (let tx = cx - n; tx <= cx + n; tx++) if (seen(tx, ty)) ask(tx, ty);
  want.sort((a, b) => a[0] - b[0]);
  for (const [, tx, ty] of want) {
    const lite = past(tx, ty) >= ts / 2,
      k = `${tx},${ty}`,
      s = stash.get(k);
    if (s) {
      stash.delete(k);
      if (s.lite === lite) {
        chunks.set(k, s);
        scene.add(...s.objs);
        continue;
      }
      drop(k, s);
    }
    if (loading >= LOADS) continue;
    const c: Chunk = {z: Z, tx, ty, Y: null, objs: [], gone: false, props: [], lite},
      key = city;
    chunks.set(`${tx},${ty}`, c);
    loading++;
    // its turn ends once painted: waiting for its long roads does not hold the next one
    let turn = true;
    const done = () => {
      if (turn && key === city) loading--;
      turn = false;
    };
    load(c, done)
      .catch(e => {
        console.warn('chunk', tx, ty, e);
        const k = `${tx},${ty}`;
        fails.set(k, (fails.get(k) || 0) + 1);
        setTimeout(() => !c.gone && key === city && drop(k, c), 3000); // stream() asks for it again
      })
      .finally(done);
  }
  // the loading screen stays until every chunk in the frame is in (queued ones too); at least one is in, so the camera
  // has moved to this city's view
  if (!ready) {
    const vals = [...chunks.values()];
    // the lite ones past the reach come in after it (the far land is under them)
    ready =
      high ||
      (vals.some(c => c.Y) &&
        !want.some(w => past(w[1], w[2]) < ts / 2 && inFrame(Z, w[1], w[2])) &&
        !vals.some(c => !c.Y && !c.lite && inFrame(Z, c.tx, c.ty)));
  }
  streamFar();
}

/** The far land around the camera's target out to FAR, nearest first (slowly until the first view is in). */
const ffails = new Set<string>(); // far tiles that failed once
function streamFar() {
  const [gx, gy] = xzM(O.x, O.z),
    N = 2 ** FZ,
    cx = gx * N,
    cy = gy * N,
    ts = chunkM(FZ) / M,
    n = Math.ceil(FAR / ts) + 1,
    dist = (tx: number, ty: number) => Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy) * ts,
    want: [number, number, number][] = [];
  for (const [k, c] of lands) if (dist(c.tx, c.ty) > FAR + ts) drop(k, c);
  for (let ty = Math.floor(cy) - n; ty <= Math.floor(cy) + n; ty++)
    for (let tx = Math.floor(cx) - n; tx <= Math.floor(cx) + n; tx++) {
      const d = dist(tx, ty);
      if (d < FAR + ts / 2 && !lands.has(`${tx},${ty}`)) want.push([d, tx, ty]);
    }
  want.sort((a, b) => a[0] - b[0]);
  if (!shown) {
    aimFrame();
    shown =
      ready &&
      !want.some(w => inFrame(FZ, w[1], w[2])) &&
      ![...lands].some(([k, c]) => !c.Y && !ffails.has(k) && inFrame(FZ, c.tx, c.ty));
  }
  for (const [, tx, ty] of want) {
    if (floading >= (shown || !ready ? FLOADS : FLOADS * 3)) break; // before the chunks are in: slowly
    const c: Chunk = {z: FZ, tx, ty, Y: null, objs: [], gone: false, props: []},
      key = city;
    lands.set(`${tx},${ty}`, c);
    floading++;
    loadFar(c)
      .catch(e => {
        console.warn('far land', tx, ty, e);
        ffails.add(`${tx},${ty}`); // the loading screen does not wait for it again
        setTimeout(() => !c.gone && key === city && drop(`${tx},${ty}`, c), 3000);
      })
      .finally(() => {
        if (key === city) floading--;
      });
  }
}

/** Fetch and build one far tile: relief and the painted ground (land cover, water, the main roads; towns and forest
    speckled, see speckle()), no 3D buildings or trees. Without its map it is built bare and asked again in 20 s. */
async function loadFar(c: Chunk) {
  let bare = false;
  const key = city,
    [h, base, roads] = await Promise.all([
      elevation(c.tx, c.ty, true, FZ),
      overture('base', FZ, c.tx, c.ty).catch(() => ((bare = true), [] as Feat[])),
      // main roads only: those with a class at this zoom; the parent tile, shared by four far tiles
      overture('transportation', FZ - 1, c.tx >> 1, c.ty >> 1).catch(() => [] as Feat[])
    ]);
  if (c.gone || key !== city) return;
  coast(c, h, base);
  await level(c, h);
  if (c.gone || key !== city) return;
  const pt = await raster(
    c,
    h,
    [`base/${FZ}/${c.tx}/${c.ty}`],
    [`transportation/${FZ - 1}/${c.tx >> 1}/${c.ty >> 1}`],
    [],
    null
  );
  if (c.gone || key !== city) return;
  c.Y = h.map(e => ((Math.max(0, e) - low) / M) * RELIEF);
  c.objs = [ground(c, texOf(pt))];
  scene.add(...c.objs);
  for (const y of c.Y) bottom = Math.min(bottom, y);
  if (bare) setTimeout(() => !c.gone && drop(`${c.tx},${c.ty}`, c), 20000);
}

/** A flight's next stretch: the map's centre moves on, the land in sight, the clouds and the camera stay (moved to the
    new centre's coordinates: x' = k·x + dx, as the map is flat; heights from its own lowest land). Always up high
    (stretches end far from the airports), so there are no chunks to keep. */
async function recentre(v: View) {
  const key = city;
  moving = true;
  const [gx, gy] = llM(v.lat, v.lon),
    h = await elevation(Math.floor(gx * NZ), Math.floor(gy * NZ), true);
  moving = false;
  if (city !== key) return; // (another map meanwhile)
  for (const m of [chunks, stash]) for (const [k, c] of m) drop(k, c);
  for (const [k, c] of lands) if (!c.Y) drop(k, c); // on their way: asked again
  for (const m of [tiles, grounds, bytes, levels, fails, ffails]) m.clear();
  loading = floading = 0;
  const was = {...ctr, c: cosC(), low};
  city = v.key;
  cur = v;
  ctr = {lat: v.lat, lon: v.lon};
  ap = {code: v.ap, ...(apLL(v.ap) || ctr)};
  low = Math.min(...h.map(e => Math.max(0, e)));
  parked.clear();
  parkedFor = '';
  const k = cosC() / was.c,
    [dx, dz] = toXZ(was.lat, was.lon),
    dy = ((was.low - low) / M) * RELIEF,
    move = (o: {x: number; z: number}) => ((o.x = o.x * k + dx), (o.z += dz));
  bottom = 0;
  for (const c of lands.values()) {
    c.Y = c.Y!.map(y => y + dy);
    for (const y of c.Y) bottom = Math.min(bottom, y);
    for (const o of c.objs) {
      move(o.position);
      o.position.y += dy;
      o.scale.x *= k;
    }
  }
  move(clouds.position);
  clouds.scale.x *= k;
  move(O);
}

/** A new city: drop everything and start again around it. */
async function start() {
  const v = view(),
    key = v.key;
  starting = true;
  starts++;
  turn = v.hq?.rot || 0;
  siteMsg = '';
  for (const [k, c] of chunks) drop(k, c);
  for (const [k, c] of stash) drop(k, c);
  for (const [k, c] of lands) drop(k, c);
  floading = 0;
  ahead = null;
  tiles.clear();
  grounds.clear();
  bytes.clear();
  levels.clear();
  fails.clear();
  ffails.clear();
  city = key;
  cur = v;
  parked.clear();
  parkedFor = cloudsAt = '';
  clouds.count = 0;
  clouds.position.set(0, 0, 0);
  clouds.scale.x = 1;
  wxOn = false;
  wx = {low: 0, mid: 0, wet: 0, snow: false};
  ready = shown = false;
  loading = 0;
  bottom = 0;
  tones = 0;
  setSeed(Math.round(v.lat * 37 + v.lon * 101) % 997);
  ctr = {lat: v.lat, lon: v.lon};
  ap = {code: v.ap, ...(apLL(v.ap) || ctr)};
  span = v.span;
  // city and airport in the frame, in the width the side panel leaves
  const vw = $('side').getBoundingClientRect().left || innerWidth,
    fit = (span * 1.4) / (2 * Math.tan((cam.fov * RAD) / 2) * Math.min(1, vw / innerHeight));
  Object.assign(
    O,
    v.follow === undefined
      ? {x: 0, z: 0, d: clamp(fit, 300, ZOOM[1]), yaw: Math.PI / 2, pitch: 0.45}
      : {x: 0, z: 0, d: v.fly ? 60 : 15, yaw: 0, pitch: 0.3} // chase: yaw is from behind the truck (plane)
  );
  head = NaN;
  // heights from the lowest land at the centre
  const [gx, gy] = xzM(0, 0),
    h = await elevation(Math.floor(gx * NZ), Math.floor(gy * NZ), true);
  if (city !== key) return;
  low = Math.min(...h.map(e => Math.max(0, e)));
  starting = false;
}

/* left drag = orbit, right drag (or Shift) = pan, wheel or pinch = distance */
export function siteDrag(dx: number, dy: number, pan: boolean) {
  if (pan && cur?.follow === undefined) {
    const s = (O.d * 2 * Math.tan((cam.fov * RAD) / 2)) / innerHeight,
      fx = -Math.cos(O.yaw),
      fz = -Math.sin(O.yaw),
      k = 1 / Math.max(0.3, Math.sin(O.pitch));
    O.x = clamp(O.x + fz * dx * s + fx * dy * s * k, -PAN, PAN);
    O.z = clamp(O.z - fx * dx * s + fz * dy * s * k, -PAN, PAN);
  } else {
    O.yaw += dx * 0.008;
    // in flight the camera may go under the plane to see it from below (never under the ground, see frameSite)
    O.pitch = clamp(O.pitch + dy * 0.006, cur?.fly ? -1.3 : 0.2, 1.5);
  }
}
export const siteZoom = (f: number) => {
  const [a, b] = cur?.follow === undefined ? ZOOM : CHASE;
  O.d = clamp(O.d / f, a, b);
};

const tmp = new THREE.Vector3();
let last = 0;
function tags(v: View) {
  return v.pins
    .map(p => {
      const [x, z] = toXZ(p.lat, p.lon);
      tmp.set(x, yAt(x, z) + (p.up || 0), z).project(cam);
      if (tmp.z > 1) return '';
      return `<div class="gtag ${p.cls}" style="left:${((tmp.x + 1) / 2) * innerWidth}px;top:${((1 - tmp.y) / 2) * innerHeight}px">${p.text}</div>`;
    })
    .join('');
}
type At = ReturnType<typeof along>;
let routeT = 0; // when the route on the ground was last laid
/** A route (scene units) laid on the ground out to the haze, as a thin ribbon (as wide on screen near or far)
    hidden by what stands in front of it: amber dashes, like on the globe; with a truck on it, white
    behind it and a gap around it so the line doesn't cover it. Laid again every 150 ms (it follows the camera). */
function layRoute(xz: number[][], gap?: [At, At]) {
  const now = performance.now();
  if (now - routeT < 150) return;
  routeT = now;
  const R = reach() * 0.7,
    cp = cam.position,
    dash = clamp(O.d * 0.03, 2, 40),
    pos: number[] = [],
    col: number[] = [],
    run = (line: number[][], white: boolean) => {
      let s = 0;
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1],
          [bx, bz] = line[i],
          len = Math.hypot(bx - ax, bz - az),
          // short pieces near the camera (they follow the ground's folds), longer far away
          n = Math.ceil(len / clamp(Math.hypot(ax - cp.x, az - cp.z) * 0.01, 0.5, 4));
        if (!len || (Math.hypot(ax - O.x, az - O.z) > R && Math.hypot(bx - O.x, bz - O.z) > R)) {
          s += len;
          continue;
        }
        const ux = (bx - ax) / len,
          uz = (bz - az) / len;
        for (let k = 0; k < n; k++) {
          const s0 = s + (len * k) / n;
          if (!white && Math.floor(s0 / dash) % 2) continue;
          const x0 = ax + ((bx - ax) * k) / n,
            z0 = az + ((bz - az) * k) / n,
            x1 = ax + ((bx - ax) * (k + 1)) / n,
            z1 = az + ((bz - az) * (k + 1)) / n,
            up1 = deckY(x1, z1, ux, uz);
          if (Math.hypot(x0 - O.x, z0 - O.z) > R) continue;
          // as wide on screen near and far: half a width ∝ the distance from the camera; each corner on the ground
          // under it (on a slope across the route a corner at the middle's height sank), lifted more far away
          const far = Math.hypot(x0 - cp.x, yAt(x0, z0) - cp.y, z0 - cp.z),
            hw = far * 0.0018,
            lift = 0.1 + far * 0.001,
            dx = ux * hw,
            dz = uz * hw,
            up = deckY(x0, z0, ux, uz),
            v = (x: number, z: number, u = up) => {
              const y = yAt(x, z);
              pos.push(x, (u > y - 0.15 || u === -Infinity ? Math.max(y, u) : u) + lift, z); // (or down into a tunnel)
            };
          v(x0 - dz, z0 + dx);
          v(x1 - dz, z1 + dx, up1);
          v(x1 + dz, z1 - dx, up1);
          v(x0 - dz, z0 + dx);
          v(x1 + dz, z1 - dx, up1);
          v(x0 + dz, z0 - dx);
          for (let q = 0; q < 6; q++) col.push(...(white ? [1, 1, 1] : [0.965, 0.72, 0.235]));
        }
        s += len;
      }
    };
  if (!gap) run(xz, false);
  else {
    const [b, a] = gap;
    run([[a.x, a.z], ...xz.slice(a.i + 1)], false);
    run([...xz.slice(0, b.i + 1), [b.x, b.z]], true);
  }
  const g = routeMesh.geometry;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}

const deckGrids = new WeakMap<Way[], Grid>(); // a chunk's raised and sunk roads, by its decks
/** The height of the bridge (or ramp) at (x, z) that runs along (hx, hz), or -Infinity with none there. */
function deckY(x: number, z: number, hx: number, hz: number) {
  const [gx, gy] = xzM(x, z);
  let y = -Infinity,
    bd = 1.5;
  const c = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`);
  if (!c?.decks) return y;
  let g = deckGrids.get(c.decks);
  if (!g) deckGrids.set(c.decks, (g = gridOf([...c.decks, ...(c.sunk ?? [])], bd)));
  for (const [w, i] of cell(g, x, z)) {
    const q = nearOn(w, i, x, z);
    if (q.dd >= bd) continue;
    const dx = w.p[i * 3] - w.p[i * 3 - 3],
      dz = w.p[i * 3 + 2] - w.p[i * 3 - 1];
    if (Math.abs(dx * hx + dz * hz) < 0.9 * Math.hypot(dx, dz)) continue;
    bd = q.dd;
    y = q.y;
  }
  return y;
}

type OnRoad = {l: Lane; d: number; dir: number; k: number} | null;
let onRoad: OnRoad = null; // the road laneAt() found
/** The middle of the outer lane of the nearest road going the truck's way (hx, hz) within 3 units (30 m) of (x, z),
    on the driving side (left: LEFT), and the road's height there (on a bridge, the deck's), or null. The road
    it was on (its lane's place was: x, y, z) wins over one a little nearer: no hopping between a road and the one
    beside, or over, it. */
function laneAt(x: number, z: number, hx: number, hz: number, left: boolean, was?: number[]): number[] | null {
  const [gx, gy] = xzM(x, z),
    c = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`);
  let best: number[] | null = null,
    bd = 3;
  onRoad = null;
  for (const l of c?.roads ?? []) {
    const p = l.p;
    for (let i = 3; i < p.length; i += 3) {
      const ax = p[i - 3],
        az = p[i - 1],
        sx = p[i] - ax,
        sz = p[i + 2] - az,
        sl = Math.hypot(sx, sz);
      if (sl < 1e-6) continue;
      const dot = (sx * hx + sz * hz) / sl,
        dir = dot > 0 ? 1 : -1;
      if (Math.abs(dot) < 0.9 || (l.ow && l.ow !== dir)) continue;
      const u = clamp(((x - ax) * sx + (z - az) * sz) / (sl * sl), 0, 1),
        px = ax + sx * u,
        pz = az + sz * u,
        dd = Math.hypot(px - x, pz - z);
      if (dd >= bd) continue;
      const fx = (sx / sl) * dir,
        fz = (sz / sl) * dir,
        // the outer lane: on a one-way road its lanes count from the left
        k = l.ow && left ? 0 : l.nl - 1,
        off = l.o0 + (k + 0.5) * l.lw;
      const to = [px - fz * off, p[i - 2] + (p[i + 1] - p[i - 2]) * u, pz + fx * off],
        cost = was ? dd + Math.min(1, Math.hypot(to[0] - was[0], 2 * (to[1] - was[1]), to[2] - was[2])) : dd;
      if (cost >= bd) continue;
      bd = cost;
      best = to;
      onRoad = {l, d: l.s[i / 3 - 1] + sl * u, dir, k};
    }
  }
  return best;
}

/** The truck's front and rear axles: how far along it (nose ahead, m at size 1, units) and, while the map under it
    changes (its roads load), what is left of the jump, easing out. */
const axles = [0.7, -0.635].map(at => ({at, was: [NaN, NaN, NaN], off: [0, 0, 0], rig: null as Car | null}));
/** How far the truck shows along its road: where the clock says (d), but at an even pace frame by frame. The clock is
    read at another point of each frame, and a slow frame would be a leap. */
const pace = {d: NaN, was: NaN, v: 0};
function evenly(d: number, dt: number) {
  const v = (d - pace.was) / (dt || 1);
  pace.was = d;
  if (!(Math.abs(d - pace.d) < 2)) Object.assign(pace, {d, v: 0});
  else {
    if (dt) pace.v += (clamp(v, 0, 5) - pace.v) * Math.min(1, dt * 2);
    pace.d += pace.v * dt + (d - pace.d - pace.v * dt) * Math.min(1, dt * 1.5);
  }
  return pace.d;
}
/** The truck's way: every STEP units along the route, its lane there (see laneAt()), and a smooth curve through them (a
    cubic B-spline): the map's roads are straight pieces with corners, and it would jerk and jump at each one. */
const STEP = 2,
  knots = new Map<number, {to: number[]; roads: Lane[] | undefined; on: OnRoad}>();
let knotsOf: number[][] | null = null;
function knot(pts: number[][], i: number, left: boolean) {
  const {xz} = xzOf(pts);
  if (knotsOf !== xz) {
    knots.clear();
    knotsOf = xz;
  }
  const t = along(pts, i * STEP),
    [gx, gy] = xzM(t.x, t.z),
    roads = chunks.get(`${Math.floor(gx * NZ)},${Math.floor(gy * NZ)}`)?.roads,
    had = knots.get(i);
  if (had && had.roads === roads && roads) return had;
  const hx = Math.cos(t.yaw),
    hz = Math.sin(t.yaw),
    o = left ? -0.3 : 0.3,
    x = t.x - hz * o,
    z = t.z + hx * o,
    to = laneAt(t.x, t.z, hx, hz, left, knots.get(i - 1)?.to) ?? [x, yAt(x, z) + 0.1, z],
    k = {to, roads, on: onRoad as OnRoad};
  knots.set(i, k);
  if (knots.size > 60) for (const j of knots.keys()) if (Math.abs(j - i) > 12) knots.delete(j);
  return k;
}
/** The truck's way at distance d along the route: x, y, z. */
function truckWay(pts: number[][], d: number, left: boolean) {
  const i = Math.floor(d / STEP),
    u = d / STEP - i,
    w = [(1 - u) ** 3, 3 * u ** 3 - 6 * u * u + 4, -3 * u ** 3 + 3 * u * u + 3 * u + 1, u ** 3],
    q = [0, 0, 0];
  for (let j = 0; j < 4; j++) {
    const to = knot(pts, i - 1 + j, left).to;
    for (let a = 0; a < 3; a++) q[a] += (to[a] * w[j]) / 6;
  }
  return q;
}
let path: {pts: number[][]; key: string; xz: number[][]; cum: number[]} | null = null, // the route in scene units
  head = NaN, // the chase camera's heading, eased
  bank = 0, // a plane's, eased
  spoil = 0, // its spoilers' deflection, 0-1, eased
  flap = 0, // its flaps' setting, 0-1 (full), eased
  face = NaN; // the truck's, eased a little (no snapping at the route's kinks)
/** A route in scene units, with the distance along it at each point (kept for the route on screen). */
function xzOf(pts: number[][]) {
  if (path?.pts !== pts || path.key !== city) {
    const xz = pts.map(([la, lo]) => toXZ(la, lo)),
      cum = [0];
    for (let i = 1; i < xz.length; i++)
      cum.push(cum[i - 1] + Math.hypot(xz[i][0] - xz[i - 1][0], xz[i][1] - xz[i - 1][1]));
    path = {pts, key: city, xz, cum};
  }
  return path;
}
/** The point d units along a route: x, z, heading (the road's own, over 30 m each way) and the index of the route
    point just behind it. */
function along(pts: number[][], d: number) {
  const {xz, cum} = xzOf(pts),
    end = cum[cum.length - 1],
    on = (d: number) => {
      d = clamp(d, 0, end);
      let lo = 0,
        hi = cum.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cum[m] <= d) lo = m;
        else hi = m;
      }
      const u = (d - cum[lo]) / (cum[hi] - cum[lo] || 1);
      return {x: xz[lo][0] + (xz[hi][0] - xz[lo][0]) * u, z: xz[lo][1] + (xz[hi][1] - xz[lo][1]) * u, i: lo};
    },
    p = on(d),
    b = on(d - 3),
    a = on(d + 3);
  return {...p, yaw: Math.atan2(a.z - b.z, a.x - b.x)};
}

/** A truck's road route from a parked plane's stand: the stand first, when it is near the route's start (< 3 km). */
let fromed: [number[][], LatLon, number[][]] | null = null;
function fromStand(pts: number[][], at?: LatLon) {
  if (!at || KM(at, {lat: pts[0][0], lon: pts[0][1]}) > 3) return pts;
  if (fromed?.[0] !== pts || fromed[1] !== at) fromed = [pts, at, [[at.lat, at.lon], ...pts]];
  return fromed[2];
}

export function frameSite() {
  const v = view();
  if (v.key !== city) {
    // a flight's next stretch, unless the plane has leapt past the land loaded (a tab left in the background)
    const p = v.fly ? flightAt(v.fly, flightNow()!.s) : v,
      [x, z] = toXZ(p.lat, p.lon);
    if (v.leg && v.leg === cur?.leg && shown && Math.hypot(x - O.x, z - O.z) < FAR) {
      if (!moving) recentre(v);
    } else start();
  }
  // the city's own time of day (solar time from its longitude)
  const hr = (((Date.now() / 3.6e6 + v.lon / 15) % 24) + 24) % 24,
    night = clamp(nightF(hr), 0, 1),
    dusk = clamp(duskF(hr), 0, 1);
  skyC
    .copy(skyDay)
    .lerp(skyDusk, dusk)
    .lerp(skyNight, night)
    .lerp(GREY.setScalar(0.55 - night * 0.45), Math.max(wx.low, wx.mid) * 0.5);
  fog.color.copy(skyC);
  floor.material.color.copy(tones ? tone : skyC);
  dome.material.color.copy(skyC).multiply(skyK);
  sun.intensity = (0.85 - night * 0.75) * (1 - Math.max(wx.low, wx.mid) * 0.5); // (overcast: dimmer)
  sun.color.set(dusk > 0.2 && night < 0.8 ? 0xffc08a : 0xffffff);
  hemi.intensity = 0.6 - night * 0.42;
  wallMat.emissiveIntensity = clamp(night * 1.1 + dusk * 0.2, 0, 1);
  // only near the ground: from higher up a house's shadow is a pixel or two, and the shadow pass halved the frame rate
  sun.castShadow = GFX.shadows && night < 0.9 && O.d < NO_SHADOW; // (and not from a plane high up: below)
  const now = performance.now(),
    dt = Math.min(0.1, (now - last) / 1000),
    r = v.route && road(...v.route, v.alt),
    pts = v.way || (r && r !== 'wait' ? fromStand(r.pts, v.from) : null);
  last = now;
  // the truck: the orbit's centre, the camera behind it (drag turns around it)
  let gap: [At, At] | undefined,
    deckAt: number | null = null, // the truck's height: the camera looks at it
    lift = 0; // a plane's height over the ground: the camera looks at it
  // (in customs the truck waits at the parked plane's stand)
  truck.visible = v.follow !== undefined && (!v.fly || (v.follow * v.len! - v.pre! > v.fly.S && v.follow > 0.9999));
  plane.visible = v.follow !== undefined && (!!v.fly || !!v.parked);
  if (plane.visible) pickPlane();
  park(v);
  weather(v, dt);
  rain(dt);
  loader.visible = false; // (customs only, below)
  if (v.follow === undefined) ahead = null;
  if (v.follow !== undefined) {
    const d = pts ? v.follow * xzOf(pts).cum.at(-1)! : 0,
      t = pts ? along(pts, d) : {x: 0, z: 0, yaw: isNaN(head) ? 0 : head, i: 0};
    if (pts) {
      gap = [along(pts, d - 4), along(pts, d + 4)];
      const a = along(pts, d + reach());
      ahead = [a.x, a.z];
    }
    head = isNaN(head)
      ? t.yaw
      : !v.fly
        ? head // (the truck's own, below)
        : head + Math.atan2(Math.sin(t.yaw - head), Math.cos(t.yaw - head)) * Math.min(1, dt * 1.5);
    O.x = t.x;
    O.z = t.z;
    face = isNaN(face)
      ? t.yaw
      : face + Math.atan2(Math.sin(t.yaw - face), Math.cos(t.yaw - face)) * Math.min(1, dt * 8);
  }
  if (v.follow !== undefined && v.fly) {
    // the plane's height: over the departure runway while climbing, down a 3° glide path to the arrival one, never
    // over the cruise level (real heights, over the relief exaggerated ×RELIEF; airports at their own level)
    const fl = v.fly,
      s = Math.max(0, v.follow * v.len! - v.pre!), // m along the flight (0 at the stand and taxiing out)
      ground = yAt(O.x, O.z),
      lvl = (a: Spot) => {
        const e = elevOf(a.ap!, a),
          [x, z] = toXZ(a.lat, a.lon);
        return isNaN(e) ? [0, yAt(x, z)] : [e, ((Math.max(0, e) - low) / M) * RELIEF];
      },
      [eA, yA] = lvl(fl.f),
      [eB, yB] = lvl(fl.t),
      up = climbM(fl, s),
      dn = glideM(fl, s),
      ym = (s: number) => Math.min(eA + climbM(fl, s), eB + glideM(fl, s), CRUISE_M);
    // (on its wheels it stands on the ground drawn: a stand far from the runways is not at the airport's level)
    lift =
      (Math.min(up, dn) > 0
        ? Math.max(Math.min(yA + up / M, yB + dn / M, Math.max(yA, yB) + (CRUISE_M - Math.max(eA, eB)) / M), ground) -
          ground
        : 0) + SEAT;
    // pitch = the flight path's angle + the wing's angle of attack (more the slower it flies: ~6° at take-off and
    // landing, ~2.5° in the cruise): rotating ~4°/s just before lift-off, ~11° up the climb, ~2.5° down the glide
    // path, ~6° in the flare (glideM), the nose coming down over 250 m after touchdown; banked in turns (tan bank =
    // v² × curvature / g, at most the standard 25°)
    const air = clamp((s - fl.lo + 250) / 250, 0, 1) * clamp((fl.S - s - fl.td + 250) / 250, 0, 1),
      gam = Math.atan2(ym(s + 100) - ym(s - 100), 200),
      d = v.follow * xzOf(pts!).cum.at(-1)!,
      y0 = along(pts!, d - 20).yaw,
      y1 = along(pts!, d + 20).yaw,
      sp = speedAt(fl, s),
      tilt = clamp(
        Math.atan((sp * sp * Math.atan2(Math.sin(y1 - y0), Math.cos(y1 - y0))) / (40 * M * 9.81)),
        -0.44,
        0.44
      ),
      aoa = clamp(2 + 4 * (78 / Math.max(sp, 1)) ** 2, 2, 7) * RAD,
      h = Math.min(up, dn);
    bank += (tilt * air - bank) * Math.min(1, dt * 1.5);
    plane.rotation.set(bank, -face, air * (gam + aoa), 'YZX');
    // landing lights below 10,000 ft and on the runway; contrails in the cruise
    for (const o of landL) o.visible = h < 3048 && sp > 3;
    trailMat.opacity = clamp((h - CON_M) / 1000, 0, 1);
    for (const o of trails) o.visible = trailMat.opacity > 0;
    const tdS = fl.S - fl.td,
      rev = s >= tdS + 60 && s < fl.S && sp > 36; // reversers open ~1 s after touchdown, idle at ~70 kt
    // tyre smoke over the first ~40 m after the main wheels touch down, and the reversers' blown air
    smoke(performance.now() / 1000, dt, s >= tdS && s < tdS + 40, rev);
    // spoilers up 50° on touchdown until slowed to a taxi
    spoil += ((s >= tdS && s < fl.S && sp > 12 ? 1 : 0) - spoil) * Math.min(1, dt * 3);
    for (const o of spoilers) {
      o.rotation.z = spoil * 0.87;
      o.visible = spoil > 0.02;
    }
    for (const o of revs) o.visible = rev;
    // flaps: take-off setting (~15°) from the stand until 300-900 m up, then in; for landing out in steps from
    // ~3,000 m above the runway, full (~35°) by ~600 m, and in again once off the runway. Slats droop with them
    const fT =
      s < fl.S / 2
        ? up < 300
          ? 0.45
          : clamp((900 - up) / 600, 0, 0.45)
        : s < fl.S
          ? clamp((3000 - dn) / 2400, 0, 1)
          : 0;
    flap += (fT - flap) * Math.min(1, dt * 0.6);
    for (const o of flaps) {
      o.rotation.z = -flap * 0.61;
      o.position.x = o.userData.x + flap * 0.12 * o.userData.c;
      o.visible = flap > 0.02;
    }
    for (const o of slats) {
      o.rotation.z = Math.min(flap, 0.6) * 0.5;
      o.position.x = o.userData.x - Math.min(flap, 0.6) * 0.08 * o.userData.c;
      o.visible = flap > 0.02;
    }
    // the gear folds up just after lift-off and comes down again 450 m over the arrival runway
    const g = s < fl.S / 2 ? clamp((up - 15) / 100, 0, 1) : clamp((dn - 450) / 150, 0, 1);
    const t = performance.now() / 1000,
      f = t % 1.2;
    for (const o of strobes) o.visible = f < 0.05 || (f > 0.15 && f < 0.2); // a double flash
    for (const o of beacons) o.visible = (t + 0.5) % 1 < 0.12;
    for (const [pv, ax, k] of gear) {
      pv.rotation[ax] = ((k * Math.PI) / 2) * g;
      pv.visible = g < 1;
    }
    plane.position.set(O.x, yAt(O.x, O.z) + lift, O.z);
    plane.scale.setScalar(PLANE_S);
    // customs: the truck backed up to the loader at the main-deck door, a container coming down every 50 s (out of
    // the door at its sill, lowered to the truck's bed, into the truck; the platform back up)
    if (truck.visible) {
      loader.visible = true;
      const k = doorOf(v.way!, glbNow()),
        yaw = Math.atan2(k.out[1], k.out[0]), // rotation.y for the way out (scene z is south)
        [tx, tz] = toXZ(k.truck.lat, k.truck.lon),
        [lx, lz] = toXZ(k.loader.lat, k.loader.lon),
        ly = yAt(lx, lz) + SEAT,
        sill = (plane.position.y - ly) * M + LAMPS[glbNow()].door[1],
        bed = 1.3,
        p = (performance.now() / 1000) % 50,
        ease = (a: number, b: number) => {
          const u = clamp((p - a) / (b - a), 0, 1);
          return u * u * (3 - 2 * u);
        },
        h = sill + (bed - sill) * (ease(8, 20) - ease(28, 40));
      truck.position.set(tx, yAt(tx, tz) + SEAT, tz);
      truck.rotation.set(0, yaw, 0);
      truck.scale.setScalar(1);
      cabMat.color.set(LIVERIES[G.livery].c);
      loader.position.set(lx, ly, lz);
      loader.rotation.y = yaw;
      platform.position.y = h;
      uld.visible = p < 27;
      uld.position.set(-6 + 3.8 * ease(0, 8) + 9 * ease(20, 27), (p < 8 ? sill : h) + 0.01, 0);
    }
  } else if (v.follow !== undefined && pts) {
    // each axle in the outer lane of the map's road under it (the route's line is not the map's), on that road (a
    // bridge's deck, a ramp), or else a little to the country's driving side (right, or left in LEFT); the truck lies
    // on the two, so it turns and tilts with the road
    const g = carG(),
      left = LEFT.has(v.cc),
      d = evenly(v.follow * xzOf(pts).cum.at(-1)!, dt),
      [F, B] = axles.map(a => {
        const to = truckWay(pts, d + a.at * g, left),
          jump = Math.hypot(...to.map((q, i) => q - a.was[i])),
          e = Math.exp(-dt * 2);
        // the roads under it changed: eases over; a leap (a new trip, a tab left in the background) does not
        a.off = a.off.map((q, i) => (!(jump < 5) ? 0 : (jump > 0.05 + 6 * dt ? q + a.was[i] - to[i] : q) * e));
        a.was = to;
        const p = to.map((q, i) => q + a.off[i]);
        // its place in the traffic
        const on = knot(pts, Math.round((d + a.at * g) / STEP), left).on;
        a.rig = null;
        if (on) {
          let bd = 1.5;
          for (const l of [on.l, ...on.l.n.flat().map(n => n.l)])
            for (let i = 1; i < l.s.length; i++) {
              const n = nearOn(l as unknown as Way, i, p[0], p[2]);
              if (n.dd >= bd) continue;
              bd = n.dd;
              const dir = l === on.l ? on.dir : l.ow || on.dir;
              a.rig = {
                ...{l, d: l.s[i - 1] + n.u * (l.s[i] - l.s[i - 1]), dir, k: on.k, f: 1, w: [], o: 0, e: [0, 0, 0]},
                ...{
                  v: jump < 1 && dt > 0 ? jump / dt : 0,
                  x: p[0],
                  y: p[1],
                  z: p[2],
                  yaw: 0,
                  up: 0,
                  c: CARCOL[0],
                  half: 0.35,
                  stop: 0
                }
              };
            }
        }
        return p;
      }),
      k = axles[1].at / (axles[1].at - axles[0].at), // where its middle is, from the rear axle to the front one
      flatL = Math.hypot(F[0] - B[0], F[2] - B[2]) || 1;
    truck.position.set(B[0] + (F[0] - B[0]) * k, B[1] + (F[1] - B[1]) * k, B[2] + (F[2] - B[2]) * k);
    truck.rotation.set(0, Math.atan2(B[2] - F[2], F[0] - B[0]), Math.atan2(F[1] - B[1], flatL), 'YZX');
    truck.scale.setScalar(g);
    // the camera goes with the truck, not with the route's line and the ground under it
    O.x = truck.position.x;
    O.z = truck.position.z;
    deckAt = truck.position.y;
    const to = Math.atan2(F[2] - B[2], F[0] - B[0]);
    head += Math.atan2(Math.sin(to - head), Math.cos(to - head)) * Math.min(1, dt * 1.5);
    cabMat.color.set(LIVERIES[G.livery].c);
    for (const [w, r] of wheels) w.rotation.z = (d * M) / r; // rolling (nose at the model's −x): metres / radius
    if (v.parked) {
      // the plane the cargo came on, parked at its stand (facing the way it taxied in), gear down
      const [, b] = v.parked.slice(-2).map(([la, lo]) => toXZ(la, lo)),
        h = endHead(v.parked);
      plane.position.set(b[0], yAt(b[0], b[1]) + SEAT, b[1]);
      plane.rotation.set(0, Math.atan2(h[1], h[0]), 0, 'YZX');
      plane.scale.setScalar(PLANE_S);
      for (const [pv, ax] of gear) {
        pv.rotation[ax] = 0;
        pv.visible = true;
      }
      for (const o of [...landL, ...trails]) o.visible = false;
    }
  }
  drive(dt, truck.visible ? axles.flatMap(a => a.rig || []) : []);
  // load around the camera's target: on a trip only once the road says where the truck is (before that the map
  // would load at the start of the leg and call itself ready while the truck is far down the road)
  if (!starting && !(v.follow !== undefined && r === 'wait')) stream();
  glowMat.opacity = clamp(night * 1.2 + dusk * 0.3, 0, 1);
  glowMat.visible = glowMat.opacity > 0.02;
  carGlow.opacity = glowMat.opacity;
  carGlow.visible = glowMat.visible;
  carGlow.size = clamp(24 / O.d, 1.6, 5);
  cam.aspect = innerWidth / innerHeight;
  const p = O.pitch,
    ground = yAt(O.x, O.z),
    gy = deckAt ?? ground + lift,
    R = reach(),
    fc = v.fly && v.follow !== undefined ? flyCam : 'chase',
    yaw = O.yaw + (v.follow === undefined ? 0 : head + (fc === 'side' ? Math.PI / 2 : Math.PI));
  const cx = O.x + Math.cos(yaw) * Math.cos(p) * O.d,
    cz = O.z + Math.sin(yaw) * Math.cos(p) * O.d,
    twr =
      fc === 'tower' &&
      [v.fly!.f, v.fly!.t]
        .map(a => {
          const [x, z] = toXZ(a.lat, a.lon);
          return {x, z, d: Math.hypot(x - O.x, z - O.z)};
        })
        .sort((a, b) => a.d - b.d)
        .find(a => a.d < 1200);
  cam.fov = 50;
  cam.far = FAR * 1.2 + O.d * 2; // the far land to the horizon
  cam.near = clamp(O.d * 0.05, 0.2, 5); // zoomed in on the truck the near plane must not cut the street
  if (fc === 'cockpit') {
    // from the pilots' seat, looking ahead and a little down (inside, the fuselage's faces are not drawn)
    const e = LAMPS[glbNow()].eye,
      at = (x: number, y: number) => plane.localToWorld(new THREE.Vector3(-x / 10, y / 10, 0));
    plane.updateMatrixWorld(true);
    cam.position.copy(at(e[0], e[1]));
    cam.lookAt(at(e[0] - 100, e[1] - 6));
    cam.near = 0.05;
  } else if (twr) {
    // from the tower (an airport's reference point, 40 m up), zoomed on the plane like a TV camera
    cam.position.set(twr.x, yAt(twr.x, twr.z) + 4, twr.z);
    cam.lookAt(O.x, gy, O.z);
    cam.fov = clamp((2 * Math.atan(12 / Math.max(1, cam.position.distanceTo(plane.position))) * 180) / Math.PI, 1, 50);
  } else {
    // never below the ground under the camera: low and close, a slope behind the truck would hide the map (the
    // terrain seen from below is not drawn, only the flat floor)
    cam.position.set(cx, Math.max(gy + Math.sin(p) * O.d, yAt(cx, cz) + 1.5), cz);
    cam.lookAt(O.x, gy, O.z);
  }
  // a light haze over the chunks, thicker over the far land; its edge fades into the sky
  fog.near = O.d * 0.6 + R * 0.5 + lift * 0.8; // (from a plane up high the ground is that much farther)
  fog.far = Math.hypot(FAR, lift) + O.d * Math.cos(p); // nothing past FAR shows
  dome.position.copy(cam.position);
  dome.scale.setScalar((cam.far * 0.9) / 4500); // the dome's radius
  floor.position.set(O.x, bottom - 6, O.z);
  hq.visible = !!v.hq;
  if (v.hq) {
    const [x, z] = toXZ(v.hq.lat, v.hq.lon);
    hq.position.set(x, yAt(x, z), z);
    hq.rotation.y = v.hq.rot || 0;
  }
  if (!v.pick) ghost.visible = false;
  viewOffset(cam); // centred in the space the side panel leaves
  cam.updateProjectionMatrix();
  // the shadow covers the ground around the target, more of it from farther (coarser: big pixels, like the render)
  // (a plane's shadow falls away from it: the frame takes in both)
  const S = clamp(O.d * 1.3, 60, 260) + lift * 0.7,
    sc = sun.shadow.camera,
    sx = O.x + lift * 0.6,
    sz = O.z - lift * 0.35;
  sun.target.position.set(sx, ground, sz);
  sun.position.set(sx - 1800, ground + 1500, sz + 1050);
  if (sc.right !== S) {
    sc.left = sc.bottom = -S;
    sc.right = sc.top = S;
    sc.updateProjectionMatrix();
    // one shadow pixel's worth: enough against stripes on the ground, and low things (a plane's wheels, 0.1 units)
    // keep their shadow up close
    sun.shadow.bias = (-2 * S) / sun.shadow.mapSize.x / (sc.far - sc.near);
  }
  if (lift > 100) sun.castShadow = false;
  renderer.setClearColor(skyC);
  routeMesh.visible = !!pts && !v.fly && siteReady(); // no line under a flight
  if (routeMesh.visible) layRoute(xzOf(pts!).xz, gap);
  lod();
  renderer.render(scene, cam);
  $('tags').innerHTML = siteReady() ? tags(v) : '';
}
export {cam, cars, truck}; // for tests (window.PE)
