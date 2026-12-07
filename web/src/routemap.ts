import {$, CIRCUIT, esc, km0, legEnds, legsOf, modes, road, tripLeg, type LatLon} from './data';
import {G, save} from './save';
/* ================= 2D route map (Transport step) =================
   While the transport is planned: a flat pixel map (Natural Earth borders, web/public/world.js) with the chosen
   mode's legs traced one after another as their routes come in: truck legs along the real road (OSRM, the same
   requests the trip's 3D map uses later), the flight as a great-circle arc, over the Blue Marble (web/public/earth.jpg
   and its 22.5° tiles). Tapping a company frames its leg. The
   3D map only loads once the truck leaves. */
const PX = 2, // screen pixels per map pixel
  TRACE = 1.2; // seconds to trace a leg
export const routeMapOn = () =>
  !!save.base &&
  ((G.phase === 'paddock' && G.step === 'transport' && modes(save.base).includes(G.mode)) ||
    (G.phase === 'trip' && !!G.trans && G.tripMap === '2d'));
let key = '',
  done: number[] = [], // how much of each leg is traced, 0-1
  box: number[][] | null = null, // [lon min, lon max, lat min, lat max] of each border line
  cam: {lon: number; lat: number; s: number} | null = null; // view centre and pixels per degree, eased
const DET = 22.5, // the Blue Marble tiles: web/public/earth/<row>_<col>.jpg, row 0 from 90° N, col 0 from 180° W
  earth = Object.assign(new Image(), {src: 'earth.jpg'}),
  tiles = new Map<string, HTMLImageElement>();
/** A detail tile once loaded (asked the first time it is on view). */
function tile(k: string) {
  if (!tiles.has(k)) tiles.set(k, Object.assign(new Image(), {src: `earth/${k}.jpg`}));
  const t = tiles.get(k)!;
  return t.complete && t.naturalWidth ? t : null;
}
/** The part on view of an image covering lon L → L + dw, lat T → T − dh. */
function paint(
  x: CanvasRenderingContext2D,
  P: (la: number, lo: number) => number[],
  im: HTMLImageElement,
  L: number,
  T: number,
  dw: number,
  dh: number,
  vl0: number,
  vl1: number,
  va0: number,
  va1: number
) {
  if (!im.complete || !im.naturalWidth) return;
  const l0 = Math.max(L, vl0),
    l1 = Math.min(L + dw, vl1),
    a1 = Math.min(T, va1),
    a0 = Math.max(T - dh, va0);
  if (l1 <= l0 || a1 <= a0) return;
  const fx = im.naturalWidth / dw,
    fy = im.naturalHeight / dh,
    sx = Math.floor((l0 - L) * fx),
    sy = Math.floor((T - a1) * fy),
    sw = Math.ceil((l1 - L) * fx) - sx,
    sh = Math.ceil((T - a0) * fy) - sy,
    [px, py] = P(T - sy / fy, L + sx / fx),
    [qx, qy] = P(T - (sy + sh) / fy, L + (sx + sw) / fx);
  x.drawImage(im, sx, sy, sw, sh, px, py, qx - px, qy - py);
}
/** A great-circle arc, [lat, lon]. */
function arc(a: LatLon, b: LatLon) {
  const r = Math.PI / 180,
    v = (p: LatLon) => [
      Math.cos(p.lat * r) * Math.cos(p.lon * r),
      Math.cos(p.lat * r) * Math.sin(p.lon * r),
      Math.sin(p.lat * r)
    ],
    [p, q] = [v(a), v(b)],
    out: number[][] = [];
  for (let i = 0; i <= 64; i++) {
    const w = p.map((x, k) => x + (q[k] - x) * (i / 64));
    out.push([Math.atan2(w[2], Math.hypot(w[0], w[1])) / r, Math.atan2(w[1], w[0]) / r]);
  }
  return out;
}
/** Longitudes made continuous (no jump at ±180), so a route over the Pacific stays one line. */
const unwrap = (pts: number[][]) => {
  let o = 0;
  return pts.map(([la, lo], i) => {
    if (i) o += Math.round((pts[i - 1][1] - lo) / 360) * 360;
    return [la, lo + o];
  });
};
export function frameRouteMap(dt: number) {
  const b = save.base!,
    c = $('rmap') as HTMLCanvasElement,
    side = $('side'),
    sw = !side.hidden && innerWidth > 760 ? side.offsetWidth : 0,
    W = Math.ceil(innerWidth / PX),
    H = Math.ceil(innerHeight / PX),
    x = c.getContext('2d')!;
  if (c.width !== W || c.height !== H) Object.assign(c, {width: W, height: H});
  const trip = G.phase === 'trip' ? tripLeg() : null, // on the way: the legs drawn as far as the cargo has gone
    mode = trip ? G.trans!.kind : G.mode,
    pick = trip ? trip.i : G.leg, // on the way: the leg the cargo is on
    legs = legsOf(b, mode).map(([, kind, km, wait], i) => {
      const [f, t] = legEnds(b, mode, i),
        r = kind === 'road' ? road(f, t) : null;
      return {
        f,
        t,
        kind,
        km,
        wait,
        pts: unwrap(
          kind === 'air'
            ? arc(f, t)
            : r && r !== 'wait'
              ? r.pts
              : [
                  [f.lat, f.lon],
                  [t.lat, t.lon]
                ]
        )
      };
    });
  if (key !== mode + b.n) {
    key = mode + b.n;
    done = legs.map(() => 0);
    cam = null;
  }
  // trace the legs in order, each once its route is in (a failed one as a straight line)
  const i = done.findIndex(d => d < 1);
  if (trip) done = legs.map((_, n) => (n < trip.i ? 1 : n > trip.i ? 0 : trip.p));
  else if (i >= 0 && !legs[i].wait) done[i] = Math.min(1, done[i] + dt / TRACE);
  // frame the picked leg, or the whole trip; the legs join, so shift each to start where the last one ended
  let o = 0;
  legs.forEach((l, k) => {
    if (k) o += Math.round((legs[k - 1].pts.at(-1)![1] - l.pts[0][1]) / 360) * 360;
    l.pts = l.pts.map(([la, lo]) => [la, lo + o]);
  });
  const show = pick >= 0 && legs[pick] ? [legs[pick]] : legs,
    all = show.flatMap(l => l.pts),
    la0 = Math.min(...all.map(p => p[0])),
    la1 = Math.max(...all.map(p => p[0])),
    lo0 = Math.min(...all.map(p => p[1])),
    lo1 = Math.max(...all.map(p => p[1])),
    k = Math.cos((((la0 + la1) / 2) * Math.PI) / 180), // degrees of longitude are this short
    aw = (W - sw / PX) * 0.7,
    ah = H * 0.55,
    to = {
      lon: (lo0 + lo1) / 2,
      lat: (la0 + la1) / 2,
      s: Math.min(aw / Math.max(0.05, (lo1 - lo0) * k), ah / Math.max(0.05, la1 - la0), 600) // ponytail: zoom stops at 10 map px per Blue Marble cell
    };
  if (!cam) cam = {...to};
  const e = Math.min(1, dt * 4);
  cam.lon += (to.lon - cam.lon) * e;
  cam.lat += (to.lat - cam.lat) * e;
  cam.s *= Math.pow(to.s / cam.s, e);
  const C = cam,
    cx = (W - sw / PX) / 2,
    cy = H * 0.56, // a bit low: the step's card is at the top left
    P = (la: number, lo: number) => [cx + (lo - C.lon) * k * C.s, cy - (la - C.lat) * C.s];
  const vl0 = C.lon - cx / (k * C.s),
    vl1 = C.lon + (W - cx) / (k * C.s),
    va0 = C.lat - (H - cy) / C.s,
    va1 = C.lat + cy / C.s;
  // the Blue Marble, sharp cells like the globe: the whole-world image, then the 22.5° tiles on view as they load
  x.fillStyle = '#0c1820';
  x.fillRect(0, 0, W, H);
  x.imageSmoothingEnabled = false;
  for (const off of [-360, 0, 360]) {
    paint(x, P, earth, -180 + off, 90, 360, 180, vl0, vl1, va0, va1);
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 16; c++) {
        const L = -180 + c * DET + off,
          T = 90 - r * DET;
        if (L > vl1 || L + DET < vl0 || T < va0 || T - DET > va1) continue;
        const t = tile(r + '_' + c);
        if (t) paint(x, P, t, L, T, DET, DET, vl0, vl1, va0, va1);
      }
  }
  x.fillStyle = 'rgba(8, 16, 24, 0.3)'; // a bit darker: the route stands out
  x.fillRect(0, 0, W, H);
  // borders and coasts on view (and one turn of the world either side, for routes past ±180)
  box ||= WORLD.borders.map(l => {
    const xs = l.map(p => p[0]),
      ys = l.map(p => p[1]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  });
  x.strokeStyle = '#46f07a';
  x.lineWidth = 1;
  x.setLineDash([]);
  x.beginPath();
  for (const off of [-360, 0, 360])
    WORLD.borders.forEach((l, n) => {
      const bb = box![n];
      if (bb[1] + off < vl0 || bb[0] + off > vl1 || bb[3] < va0 || bb[2] > va1) return;
      l.forEach(([lo, la], m) => {
        const [px, py] = P(la, lo + off);
        if (m) x.lineTo(px, py);
        else x.moveTo(px, py);
      });
    });
  x.stroke();
  // the legs: the one framed bright, still to trace dashed and dim
  const tags: string[] = [],
    at: number[][] = [],
    tag = (p: number[], cls: string, text: string) => {
      if (at.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 12)) return; // too close to one already up: skip
      at.push(p);
      tags.push(`<div class="gtag ${cls}" style="left:${p[0] * PX}px;top:${p[1] * PX}px">${text}</div>`);
    },
    line = (pts: number[][]) => {
      x.beginPath();
      pts.forEach(([la, lo], m) =>
        m ? x.lineTo(...(P(la, lo) as [number, number])) : x.moveTo(...(P(la, lo) as [number, number]))
      );
      x.stroke();
    };
  legs.forEach((l, n) => {
    const lit = pick < 0 || pick === n,
      col = l.kind === 'air' ? '#7cc4ff' : '#f6b83c',
      cum = [0];
    for (let m = 1; m < l.pts.length; m++)
      cum.push(cum[m - 1] + Math.hypot((l.pts[m][1] - l.pts[m - 1][1]) * k, l.pts[m][0] - l.pts[m - 1][0]));
    const d = done[n] * cum.at(-1)!,
      m = Math.max(
        1,
        cum.findIndex(c => c >= d)
      ),
      u = (d - cum[m - 1]) / (cum[m] - cum[m - 1] || 1),
      head = l.pts[m - 1].map((v, q) => v + (l.pts[m][q] - v) * u);
    x.globalAlpha = lit ? 1 : 0.35;
    x.strokeStyle = trip ? '#f6b83c' : col; // on the way: still to go amber, travelled white (like the globe)
    x.setLineDash([2, 2]);
    x.globalAlpha *= 0.4;
    line(l.pts);
    x.globalAlpha = lit ? 1 : 0.35;
    x.setLineDash(l.kind === 'air' && !trip ? [4, 3] : []);
    if (trip) x.strokeStyle = '#fff';
    x.lineWidth = 2;
    if (done[n] > 0) line([...l.pts.slice(0, m), head]);
    x.lineWidth = 1;
    const hp = P(head[0], head[1]);
    if (trip && n === trip.i) {
      // the cargo: a truck or plane, and the time left
      x.fillStyle = l.kind === 'air' ? '#7cc4ff' : '#f6b83c';
      x.fillRect(Math.round(hp[0]) - 3, Math.round(hp[1]) - 3, 7, 7);
      tag(hp, 'a', `${l.kind === 'air' ? 'FLIGHT' : 'TRUCK'} ${km0(l.km * done[n])} / ${km0(l.km)}`);
    } else if (!trip && done[n] > 0 && done[n] < 1) {
      x.fillStyle = '#fff';
      x.fillRect(Math.round(hp[0]) - 1, Math.round(hp[1]) - 1, 3, 3);
      if (lit) tag(hp, 'w', km0(l.km * done[n]));
    }
    if (l.wait && lit) tag(P(l.pts[0][0], l.pts[0][1]), 'w', 'CALCULATING ROUTE…');
    x.globalAlpha = 1;
  });
  // the stops: home, airports, the circuit
  const team = esc((save.team || 'Base').toUpperCase());
  legs.forEach((l, n) => {
    const p = P(l.pts[0][0], l.pts[0][1]);
    x.fillStyle = n ? '#7cc4ff' : '#f6b83c';
    x.fillRect(Math.round(p[0]) - 2, Math.round(p[1]) - 2, 5, 5);
    tag(p, n ? '' : 'a', n ? esc(l.f.n) : team);
  });
  const end = legs.at(-1)!.pts.at(-1)!,
    ep = P(end[0], end[1]);
  x.fillStyle = '#fff';
  x.fillRect(Math.round(ep[0]) - 2, Math.round(ep[1]) - 2, 5, 5);
  tag(ep, 'w', esc(CIRCUIT.n.toUpperCase()));
  $('tags').innerHTML = tags.join('');
}
