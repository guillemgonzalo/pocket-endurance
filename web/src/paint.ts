/* The city map's ground, painted off the main thread: each chunk's (and far tile's) texture from its relief and
   Overture features, and the masks its trees, filler blocks and facilities are read from. Run in a pool of web
   workers by site.ts (painting and reading back 512 px canvases was most of a chunk's build). Also the map's
   numbers and palette, shared by both. */
import {Color, ShapeUtils, Vector2} from 'three';
import {VectorTile} from '@mapbox/vector-tile';
import {PbfReader} from 'pbf';

export const M = 10, // metres per scene unit
  RELIEF = 1.5,
  RAD = Math.PI / 180,
  Z = 13, // chunk zoom
  NZ = 2 ** Z,
  FZ = 10, // far land zoom: one tile = 8 × 8 chunks (≈ 30-40 km), relief and painted ground only
  FAR = 3000, // how far the far land goes around the camera's target, units (30 km: the fog closes there)
  FLOADS = 2, // far tiles loading at once
  SEG = 32, // chunk mesh cells per side
  TEXC = 512, // chunk ground texture, px
  TREE = 3, // tree grid on it, px (≈ 25 m)
  FLOOR = 0.3 * RELIEF, // a floor's height (3 m), units: one row of windows
  BAY = 0.8, // the wall texture's width (8 m, two windows), units
  LOT = 5, // filler houses: one per lot, px (≈ 40 m)
  LOTS = 8000, // at most per chunk
  LOADS = 8, // chunks loading at once
  STASH = 60, // chunks kept built out of sight
  LITE_M2 = 200, // lite chunks leave out buildings with less floor than this, m²
  SEEN = 3000, // chunks are built out to here where the camera sees them (beyond: far land only), units
  PAN = 6000, // how far the camera may wander from the centre, units
  CARS_NEAR = 250, // camera distance under which cars are blocks (farther, a pixel each)
  CARS_FAR = 1500, // and over which they are not drawn
  TER = (z: number, x: number, y: number) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  OVERTURE = 'https://tiles.overturemaps.org/2026-11-18.0/', // PMTiles, one file per theme, read by HTTP range
  SKY = 0x8fc3e8,
  GRASS = ['#4c6a30', '#566f36', '#62773f', '#747d4c'], // muted olive, like the Sebring ground
  FOREST = '#2a4524',
  LAND = '#5f7040', // land with no cover data
  SNOW = '#eef1f4',
  SEA = ['#36607e', '#3e6a88', '#4a7792'], // grey-blue, like the references
  URBAN = '#84837c', // built-up land between the buildings
  CROP = '#88875a',
  BARE = '#ab9e7e',
  WET = '#46604a',
  ROAD = '#4a4c50',
  WALL = [0xe6dcc6, 0xd9cdb5, 0xcfc8bc, 0xe2d2b4], // cream walls
  ROOF = [0x9e5a48, 0x8f5242, 0xa86a52, 0x9a958e, 0x85888c], // terracotta tiles, some flat grey
  GLOW = [0xffd27a, 0xffb347, 0xfff2d0, 0xffe0a0, 0xbfd8ff],
  RUNWAY = '#3a3c40',
  APRON = '#9a9a94',
  // painted ground the facilities cannot stand on, and why (a real building is the 4th)
  LOT_NO = [SEA, [ROAD], [RUNWAY, APRON, '#e8e8e8']],
  LOT_WHY = ['water', 'a road', 'the airport', 'a building'],
  // Overture land cover and land use → ground colour
  COVER: Record<string, string> = {
    forest: FOREST,
    mangrove: FOREST,
    shrub: '#5b6a3c',
    grass: GRASS[1],
    moss: '#66705a',
    crop: CROP,
    barren: BARE,
    wetland: WET,
    snow: SNOW,
    urban: URBAN
  },
  USE: Record<string, string> = {
    developed: URBAN,
    residential: URBAN,
    education: URBAN,
    medical: URBAN,
    military: URBAN,
    religious: URBAN,
    entertainment: URBAN,
    park: GRASS[0],
    golf: GRASS[1],
    grass: GRASS[1],
    recreation: GRASS[0],
    cemetery: GRASS[2],
    agriculture: CROP,
    horticulture: CROP,
    construction: BARE,
    landfill: BARE,
    resource_extraction: BARE
  },
  // road width in metres; drawn a little wider than real so the street grid reads from above
  ROADW: Record<string, number> = {
    motorway: 30,
    trunk: 26,
    primary: 22,
    secondary: 18,
    tertiary: 15,
    residential: 11,
    unclassified: 10,
    living_street: 9,
    unknown: 9,
    service: 6,
    track: 5 // (no cars: dirt roads a truck's route may take)
  },
  LINKW = 9, // a slip road (Overture's subclass link), whatever its class: one lane
  roadW = (p: Feat['p']) => (p.subclass === 'link' ? LINKW : ROADW[String(p.class)]),
  MAIN = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], // streetlights
  HIGHWAY = '#6e6a62',
  // traffic: one car per this many metres of road, each way
  CARS: Record<string, number> = {
    motorway: 45,
    trunk: 55,
    primary: 70,
    secondary: 100,
    tertiary: 150,
    residential: 300,
    unclassified: 300,
    unknown: 400
  },
  CARC = [0xe4e4e4, 0x2a2c30, 0xb83a32, 0x3a64b0, 0xa0a6ae, 0xe2c044, 0x4a7a4a, 0xf2f2ee],
  // countries that drive on the left
  LEFT = new Set(
    'JP GB IE AU NZ IN ZA HK MO SG MY TH ID PK BD LK NP BT KE TZ UG MZ MW ZM ZW BW NA LS SZ MU JM TT BS BB GY SR CY MT FJ PG TL BN'.split(
      ' '
    )
  );

/** A feature from the Overture tiles, its rings (polygons) or lines as flat [gx, gy, gx, gy…] in web mercator. */
export type Feat = {layer: string; p: Record<string, string | number | boolean>; type: number; g: Float64Array[]};
/** What to paint: a chunk (z Z, with blds: also its masks) or far tile (z FZ), its elevation (m, sea and depth), its
    Overture tiles (keys of tiles), the airport's runways ([gx, gy, gx, gy, width m]), px per metre and the city's noise seed. */
export type Job = {
  id: number;
  z: number;
  tx: number;
  ty: number;
  h: Float32Array;
  tiles: Record<string, ArrayBuffer | null>; // Overture tiles' bytes by theme/z/x/y (null: none or failed)
  base: string[];
  roads: string[];
  infra: string[]; // (its infrastructure layer)
  rw: number[][];
  pxM: number;
  seed: number;
  blds: string[] | null;
  vec?: Drape; // a chunk within reach: its ground as draped shapes too
  route?: number[][]; // the trip's road route near it (mercator lines): no filler blocks or trees on it
};
/** A chunk's place in the scene, for its draped ground: its (SEG+1)² vertex heights, their x (per column) and z (per
    row), units, and a cell's side, units (the normals, as ground() makes them). */
export type Drape = {Y: Float32Array; xs: Float32Array; zs: Float32Array; cw: number};
/** The painted ground (RGBA, top row first), its mean colour (0-1) and, for a chunk: per pixel, what stops the
    facilities there (LOT_NO index + 1, 4 = a building, 0 = free), real buildings with a margin and residential land. */
export type Painted = {
  id: number;
  px: Uint8ClampedArray;
  rgb: number[];
  free?: Uint8Array;
  occ?: Uint8Array;
  res?: Uint8Array;
  clr?: Uint8Array; // roads and rails with a margin, and the trip's route: no filler blocks or trees
  // the draped ground (see drape()): triangles in scene units, their normals and colours
  pos?: Float32Array;
  nrm?: Int8Array;
  col?: Uint8Array;
  grp?: number[]; // where each of its layers ends, in vertices (drawn each a little over the one before)
  show?: Uint8ClampedArray; // a draped chunk's texture: the ground without its roads (they are ribbons of their own)
  err?: string;
};

/** Cheap repeatable noise in 0-1 (tree jitter, size and tint). */
export let seed = 0; // per city
export const setSeed = (s: number) => (seed = s);
export const hash = (x: number, y: number) => {
  const s = Math.sin((x + seed) * 127.1 + (y + seed * 0.7) * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Ground height at grid point (u, v) (0-SEG) of a chunk's vertex heights Y: on the plane of the mesh triangle there
    (ground() splits each cell along its (0, 1)-(1, 0) diagonal), so what is draped lies on the mesh. */
export function tri(Y: ArrayLike<number>, u: number, v: number) {
  u = clamp(u, 0, SEG);
  v = clamp(v, 0, SEG);
  const W = SEG + 1,
    i = Math.min(Math.floor(u), SEG - 1),
    j = Math.min(Math.floor(v), SEG - 1),
    fu = u - i,
    fv = v - j,
    h01 = Y[(j + 1) * W + i],
    h10 = Y[j * W + i + 1];
  if (fu + fv <= 1) {
    const h00 = Y[j * W + i];
    return h00 + fu * (h10 - h00) + fv * (h01 - h00);
  }
  const h11 = Y[(j + 1) * W + i + 1];
  return h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
}
/** Smooth normals of a chunk's vertex heights, from the relief alone; cw: a cell's side, units. */
export function normals(Y: ArrayLike<number>, cw: number) {
  const W = SEG + 1,
    n = new Float32Array(W * W * 3),
    h = (r: number, c: number) => Y[clamp(r, 0, SEG) * W + clamp(c, 0, SEG)];
  for (let r = 0; r <= SEG; r++)
    for (let c = 0; c <= SEG; c++) {
      const gx = (h(r, c + 1) - h(r, c - 1)) / ((Math.min(c + 1, SEG) - Math.max(c - 1, 0)) * cw),
        gz = (h(r + 1, c) - h(r - 1, c)) / ((Math.min(r + 1, SEG) - Math.max(r - 1, 0)) * cw),
        l = Math.hypot(gx, 1, gz);
      n.set([-gx / l, 1 / l, -gz / l], (r * W + c) * 3);
    }
  return n;
}

/** A polygon ([u, v, u, v…]) cut to the side of the line a·u + b·v = k where a·u + b·v ≤ k (Sutherland-Hodgman). */
function half(p: number[], a: number, b: number, k: number) {
  const o: number[] = [],
    n = p.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n,
      dp = a * p[i] + b * p[i + 1] - k,
      dq = a * p[j] + b * p[j + 1] - k;
    if (dp <= 0) o.push(p[i], p[i + 1]);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      o.push(p[i] + (p[j] - p[i]) * t, p[i + 1] + (p[j + 1] - p[i + 1]) * t);
    }
  }
  return o;
}

/** A chunk's ground as flat coloured shapes laid on its relief mesh (sharp at any distance, where a texture is a
    blur of pixels): Overture's land cover and use, water and the airport, then OurAirports runways, in the order the
    painter draws them (drawn in that order over the ground, see site.ts). Each triangle is cut to the mesh's cells
    and their diagonals, so every piece lies on one triangle of the mesh. Roads are ribbons of their own (site.ts). */
function drape(j: Job, base: Feat[], infra: Feat[]) {
  const {Y, xs, zs, cw} = j.vec!,
    W = SEG + 1,
    N = 2 ** j.z,
    gn = normals(Y, cw),
    gm = SEG / (TEXC / j.pxM), // grid units per metre
    pos: number[] = [],
    nrm: number[] = [],
    col: number[] = [],
    grp: number[] = [], // where each layer ends, in vertices
    k = new Color(),
    rgb = [0, 0, 0],
    U = (gx: number) => (gx * N - j.tx) * SEG,
    V = (gy: number) => (gy * N - j.ty) * SEG,
    // a point of cell (i, jj), its lower (A) or upper (B) triangle: its place, height and normal
    put = (u: number, v: number, i: number, jj: number, up: boolean) => {
      const fu = u - i,
        fv = v - jj,
        a = jj * W + i,
        b10 = a + 1,
        b01 = a + W,
        c0 = up ? a + W + 1 : a, // the triangle's third corner: (1, 1) or (0, 0)
        y = up
          ? Y[c0] + (1 - fu) * (Y[b01] - Y[c0]) + (1 - fv) * (Y[b10] - Y[c0])
          : Y[a] + fu * (Y[b10] - Y[a]) + fv * (Y[b01] - Y[a]),
        w0 = up ? fu + fv - 1 : 1 - fu - fv,
        w1 = up ? 1 - fv : fu, // the (1, 0) corner
        w2 = up ? 1 - fu : fv; // the (0, 1) corner
      pos.push(xs[i] + fu * (xs[i + 1] - xs[i]), y, zs[jj] + fv * (zs[jj + 1] - zs[jj]));
      for (let q = 0; q < 3; q++) nrm.push((gn[c0 * 3 + q] * w0 + gn[b10 * 3 + q] * w1 + gn[b01 * 3 + q] * w2) * 127);
      col.push(rgb[0], rgb[1], rgb[2]);
    },
    // a convex piece within cell (i, jj): a fan of triangles facing up
    piece = (p: number[], i: number, jj: number, up: boolean) => {
      for (let q = 4; q < p.length; q += 2) {
        const s = (p[q - 1] - p[1]) * (p[q] - p[0]) - (p[q - 2] - p[0]) * (p[q + 1] - p[1]);
        if (Math.abs(s) < 1e-9) continue;
        const [b, c] = s > 0 ? [q - 2, q] : [q, q - 2];
        put(p[0], p[1], i, jj, up);
        put(p[b], p[b + 1], i, jj, up);
        put(p[c], p[c + 1], i, jj, up);
      }
    },
    // a triangle ([u, v] × 3), cut to the cells it covers and their diagonals
    cells = (t: number[]) => {
      const v0 = Math.max(0, Math.floor(Math.min(t[1], t[3], t[5]))),
        v1 = Math.min(SEG - 1, Math.ceil(Math.max(t[1], t[3], t[5])) - 1);
      for (let jj = v0; jj <= v1; jj++) {
        const row = half(half(t, 0, -1, -jj), 0, 1, jj + 1);
        if (row.length < 6) continue;
        let lo = Infinity,
          hi = -Infinity;
        for (let q = 0; q < row.length; q += 2) {
          lo = Math.min(lo, row[q]);
          hi = Math.max(hi, row[q]);
        }
        for (let i = Math.max(0, Math.floor(lo)); i <= Math.min(SEG - 1, Math.ceil(hi) - 1); i++) {
          const c = half(half(row, -1, 0, -i), 1, 0, i + 1);
          if (c.length < 6) continue;
          const d = i + jj + 1,
            a = half(c, 1, 1, d),
            b = half(c, -1, -1, -d);
          if (a.length >= 6) piece(a, i, jj, false);
          if (b.length >= 6) piece(b, i, jj, true);
        }
      }
    },
    // wholly off the chunk
    off = (p: number[]) => {
      let a = Infinity,
        b = -Infinity,
        c = Infinity,
        d = -Infinity;
      for (let q = 0; q < p.length; q += 2) {
        a = Math.min(a, p[q]);
        b = Math.max(b, p[q]);
        c = Math.min(c, p[q + 1]);
        d = Math.max(d, p[q + 1]);
      }
      return b <= 0 || a >= SEG || d <= 0 || c >= SEG;
    },
    box = (p: number[]) => half(half(half(half(p, 1, 0, SEG), -1, 0, 0), 0, 1, SEG), 0, -1, 0),
    v2 = (p: number[]) => Array.from({length: p.length / 2}, (_, q) => new Vector2(p[q * 2], p[q * 2 + 1])),
    tint = (hex: string) => {
      k.set(hex);
      rgb[0] = k.r * 255;
      rgb[1] = k.g * 255;
      rgb[2] = k.b * 255;
    },
    // an outer ring and its holes, cut to the chunk and triangulated
    shape = (ex: number[], holes: number[][]) => {
      ex = box(ex);
      if (ex.length < 6) return;
      const pts = v2(ex),
        hv = holes
          .filter(h => !off(h))
          .map(box)
          .filter(h => h.length >= 6)
          .map(v2),
        all = [...pts, ...hv.flat()];
      for (const [a, b, c] of ShapeUtils.triangulateShape(pts, hv))
        cells([all[a].x, all[a].y, all[b].x, all[b].y, all[c].x, all[c].y]);
    },
    // polygon features: their rings in grid units, outer rings with their holes (the sign of the area tells them apart)
    fill = (fs: Feat[], colour: (f: Feat) => string | undefined) => {
      for (const f of fs) {
        const hex = f.type === 3 && colour(f);
        if (!hex) continue;
        tint(hex);
        let sign = 0,
          ex: number[] | null = null,
          holes: number[][] = [];
        for (const g of f.g) {
          const p: number[] = [];
          for (let q = 0; q < g.length; q += 2) p.push(U(g[q]), V(g[q + 1]));
          if (p.length > 2 && p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) p.length -= 2; // closed: once
          let area = 0;
          for (let q = 0; q < p.length; q += 2) {
            const r = (q + 2) % p.length;
            area += p[q] * p[r + 1] - p[r] * p[q + 1];
          }
          if (p.length < 6 || !area) continue;
          sign ||= Math.sign(area);
          if (Math.sign(area) === sign) {
            if (ex) shape(ex, holes);
            ex = off(p) ? null : p;
            holes = [];
          } else if (ex) holes.push(p);
        }
        if (ex) shape(ex, holes);
      }
    },
    // a line of the given width (m) as quads, half a width longer at each end (covers the joints)
    quads = (l: ArrayLike<number>, w: number) => {
      const hw = (w * gm) / 2;
      for (let q = 2; q < l.length; q += 2) {
        const au = U(l[q - 2]),
          av = V(l[q - 1]),
          bu = U(l[q]),
          bv = V(l[q + 1]),
          len = Math.hypot(bu - au, bv - av) || 1,
          du = ((bu - au) / len) * hw,
          dv = ((bv - av) / len) * hw,
          p = [
            au - du + dv,
            av - dv - du,
            bu + du + dv,
            bv + dv - du,
            bu + du - dv,
            bv + dv + du,
            au - du - dv,
            av - dv + du
          ];
        if (off(p)) continue;
        cells(p.slice(0, 6));
        cells([p[0], p[1], p[4], p[5], p[6], p[7]]);
      }
    },
    line = (fs: Feat[], how: (f: Feat) => [string, number] | undefined) => {
      for (const f of fs) {
        const h = f.type === 2 && how(f);
        if (!h) continue;
        tint(h[0]);
        for (const g of f.g) quads(g, h[1]);
      }
    },
    sub = (f: Feat) => String(f.p.subtype),
    cls = (f: Feat) => String(f.p.class);
  const end = () => grp.push(pos.length / 3);
  fill(base, f => (f.layer === 'land_cover' ? COVER[sub(f)] : undefined));
  end();
  fill(base, f => (f.layer === 'land_use' ? USE[sub(f)] : undefined));
  end();
  fill(base, f => (f.layer === 'water' ? SEA[f.p.subtype === 'ocean' ? 1 : 2] : undefined));
  line(base, f => (f.layer === 'water' ? [SEA[2], f.p.subtype === 'river' ? 40 : 12] : undefined));
  end();
  fill(infra, f => (f.p.subtype === 'airport' && /apron|helipad/.test(cls(f)) ? APRON : undefined));
  end();
  line(infra, f => (/taxi/.test(cls(f)) ? [APRON, 23] : f.p.class === 'runway' ? [RUNWAY, 60] : undefined));
  end();
  // OurAirports runways: dark strip, dashed white centreline (dashes as long as the runway is wide)
  for (const w of j.rw) {
    tint(RUNWAY);
    quads(w.slice(0, 4), w[4]);
  }
  end();
  for (const w of j.rw) {
    tint('#e8e8e8');
    const n = Math.floor((Math.hypot(w[2] - w[0], w[3] - w[1]) * N * SEG) / (w[4] * gm) / 2);
    for (let q = 0; q < n; q++) {
      const a = (q * 2 + 0.5) / (n * 2),
        b = (q * 2 + 1.5) / (n * 2);
      quads(
        [w[0] + (w[2] - w[0]) * a, w[1] + (w[3] - w[1]) * a, w[0] + (w[2] - w[0]) * b, w[1] + (w[3] - w[1]) * b],
        w[4] / 10
      );
    }
  }
  end();
  return {
    pos: new Float32Array(pos),
    nrm: Int8Array.from(nrm, Math.round),
    col: Uint8Array.from(col, Math.round),
    grp
  };
}

/** An Overture tile's features, from its bytes. */
export function parse(r: ArrayBuffer, z: number, tx: number, ty: number) {
  const out: Feat[] = [],
    vt = new VectorTile(new PbfReader(new Uint8Array(r)));
  for (const [name, l] of Object.entries(vt.layers)) {
    const k = 1 / (l.extent * 2 ** z);
    for (let i = 0; i < l.length; i++) {
      const ft = l.feature(i);
      out.push({
        layer: name,
        p: ft.properties,
        type: ft.type,
        g: ft.loadGeometry().map(ring => {
          const o = new Float64Array(ring.length * 2);
          ring.forEach((q, j) => {
            o[j * 2] = (tx * l.extent + q.x) * k;
            o[j * 2 + 1] = (ty * l.extent + q.y) * k;
          });
          return o;
        })
      });
    }
  }
  return out;
}
/** A tile read for the 3D map (site.ts), off the main thread: its features with only the properties the map uses (the
    names in every language and the rest stay here, decoding them cost the main thread most of its time). */
export type Read = {id: number; read: string; bytes: ArrayBuffer};
export type ReadOut = {id: number; feats?: Feat[]; err?: string};
const KEEP = ['class', 'subclass', 'subtype', 'height', 'num_floors', 'is_underground'];
/** A road's one-way rule from its Overture access restrictions: 1 = only along its line, -1 = only against it, 0 = both
    ways (a heading denied to everyone, at all times, whatever the vehicle). */
function oneway(ar: unknown) {
  if (typeof ar !== 'string') return 0;
  try {
    for (const r of JSON.parse(ar) as {access_type?: string; when?: Record<string, unknown>}[]) {
      const w = r.when;
      if (r.access_type === 'denied' && w && Object.keys(w).length === 1)
        if (w.heading === 'backward') return 1;
        else if (w.heading === 'forward') return -1;
    }
  } catch {
    // not JSON: no rule
  }
  return 0;
}
/** A road's bridges and tunnels: its Overture level rules (or else its bridge and tunnel flags) as "from,to,level;…",
    fractions of its length, level 1 = a bridge, -1 = a tunnel. cut: the tile holds only a piece of the road (the fractions
    are of all of it: see wholeRoad() in site.ts). */
function levels(f: Feat, z: number, x: number, y: number) {
  const N = 2 ** z,
    e = 1e-9,
    cut =
      f.g.length !== 1 ||
      f.g.some(l => l.some((v, i) => (i & 1 ? v * N - y : v * N - x) < -e || (i & 1 ? v * N - y : v * N - x) > 1 + e)),
    out: string[] = [];
  try {
    const lr =
        typeof f.p.level_rules === 'string'
          ? (JSON.parse(f.p.level_rules) as {value?: number; between?: number[]}[])
          : [],
      fl =
        typeof f.p.road_flags === 'string'
          ? (JSON.parse(f.p.road_flags) as {values?: string[]; between?: number[]}[])
          : [],
      rules = lr.length
        ? lr.map(r => [r.value || 0, r.between] as const)
        : fl.map(
            r => [r.values?.includes('is_bridge') ? 1 : r.values?.includes('is_tunnel') ? -1 : 0, r.between] as const
          );
    for (const [v, b] of rules) if (v) out.push(`${b ? b[0] : 0},${b ? b[1] : 1},${v}`);
  } catch {
    // not JSON: none
  }
  return {lv: out.join(';'), cut};
}
function read(j: Read): ReadOut {
  const [, z, x, y] = j.read.split('/').map(Number),
    feats = parse(j.bytes, z, x, y);
  for (const f of feats) {
    const p: Feat['p'] = {};
    for (const k of KEEP) if (k in f.p) p[k] = f.p[k];
    const w = oneway(f.p.access_restrictions);
    if (w) p.oneway = w;
    if (f.layer === 'segment') {
      const {lv, cut} = levels(f, z, x, y);
      if (lv) {
        p.lv = lv;
        p.id = f.p.id;
        if (cut) p.cut = 1;
      }
    }
    f.p = p;
  }
  return {id: j.id, feats};
}

/** In a painter, the tiles read so far (neighbouring chunks share their parent tiles). */
const parsed = new Map<string, Feat[]>();
function feats(j: Job, keys: string[]) {
  return keys.flatMap(k => {
    let f = parsed.get(k);
    if (!f) {
      const [, z, x, y] = k.split('/').map(Number),
        b = j.tiles[k];
      f = b ? parse(b, z, x, y) : [];
      if (parsed.size > 200) parsed.clear(); // ponytail: crude bound, an LRU if it ever matters
      if (b) parsed.set(k, f);
    }
    return f;
  });
}

/** The ground of a chunk: a cell per elevation sample, then Overture's land cover and use, water, roads and the
    airport layout, then OurAirports runways on top. */
export function paint(j: Job): Painted {
  setSeed(j.seed);
  const base = feats(j, j.base),
    roads = feats(j, j.roads),
    infra = feats(j, j.infra).filter(f => f.layer === 'infrastructure');
  const cells = new OffscreenCanvas(SEG + 1, SEG + 1),
    g = cells.getContext('2d')!;
  for (let r = 0; r <= SEG; r++)
    for (let col = 0; col <= SEG; col++) {
      const e = j.h[r * (SEG + 1) + col];
      // only what the data says: sea and its depth from the relief, land a plain colour until Overture's cover
      // and use are drawn over it (no made-up woods or fields)
      g.fillStyle = e <= 0 ? SEA[e < -25 ? 0 : e < -6 ? 1 : 2] : LAND;
      g.fillRect(col, r, 1, 1);
    }
  const cv = new OffscreenCanvas(TEXC, TEXC),
    t = cv.getContext('2d', {willReadFrequently: true})!,
    N = 2 ** j.z,
    P = (gx: number, gy: number): [number, number] => [(gx * N - j.tx) * TEXC, (gy * N - j.ty) * TEXC],
    path = (o: OffscreenCanvasRenderingContext2D, rings: Float64Array[]) => {
      o.beginPath();
      for (const ring of rings) {
        o.moveTo(...P(ring[0], ring[1]));
        for (let i = 2; i < ring.length; i += 2) o.lineTo(...P(ring[i], ring[i + 1]));
      }
    },
    fill = (fs: Feat[], col: (f: Feat) => string | undefined) =>
      fs.forEach(f => {
        const k = f.type === 3 && col(f);
        if (!k) return;
        t.fillStyle = k;
        path(t, f.g);
        t.fill('evenodd');
      }),
    line = (fs: Feat[], col: (f: Feat) => [string, number] | undefined) =>
      fs.forEach(f => {
        const k = f.type === 2 && col(f);
        if (!k) return;
        t.strokeStyle = k[0];
        t.lineWidth = Math.max(k[1] * j.pxM, 1);
        path(t, f.g);
        t.stroke();
      }),
    sub = (f: Feat) => String(f.p.subtype),
    cls = (f: Feat) => String(f.p.class);
  // cells drawn half a cell out, so that each vertex sits in the middle of its cell
  const cw = TEXC / SEG;
  t.imageSmoothingEnabled = false;
  t.drawImage(cells, -cw / 2, -cw / 2, TEXC + cw, TEXC + cw);
  t.lineCap = t.lineJoin = 'round';
  fill(base, f => (f.layer === 'land_cover' ? COVER[sub(f)] : f.layer === 'land_use' ? USE[sub(f)] : undefined));
  fill(base, f => (f.layer === 'water' ? SEA[f.p.subtype === 'ocean' ? 1 : 2] : undefined));
  line(base, f => (f.layer === 'water' ? [SEA[2], f.p.subtype === 'river' ? 40 : 12] : undefined));
  // (a draped chunk shows its roads as ribbons: its texture without them, under the draped shapes)
  const show = j.vec ? t.getImageData(0, 0, TEXC, TEXC).data : undefined;
  line(roads, f => (f.p.subtype === 'road' && roadW(f.p) ? [ROAD, roadW(f.p)] : undefined));
  if (j.z === FZ) speckle(j, t);
  // the airport: aprons, taxiways, runways (Overture, from OpenStreetMap)
  fill(infra, f => (f.p.subtype === 'airport' && /apron|helipad/.test(cls(f)) ? APRON : undefined));
  line(infra, f => (/taxi/.test(cls(f)) ? [APRON, 23] : f.p.class === 'runway' ? [RUNWAY, 60] : undefined));
  // OurAirports runways: dark strip, dashed white centreline
  t.lineCap = 'butt';
  for (const w of j.rw) {
    const [x1, y1] = P(w[0], w[1]),
      [x2, y2] = P(w[2], w[3]),
      wd = Math.max(2, w[4] * j.pxM);
    t.setLineDash([]);
    t.beginPath();
    t.moveTo(x1, y1);
    t.lineTo(x2, y2);
    t.strokeStyle = RUNWAY;
    t.lineWidth = wd;
    t.stroke();
    t.strokeStyle = '#e8e8e8';
    t.lineWidth = Math.max(1, wd / 10);
    t.setLineDash([Math.max(3, wd), Math.max(3, wd)]);
    t.stroke();
  }
  const px = t.getImageData(0, 0, TEXC, TEXC).data,
    rgb = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) rgb[k] += px[i + k];
  const out: Painted = {id: j.id, px, rgb: rgb.map(v => v / (TEXC * TEXC * 255))};
  if (j.vec) Object.assign(out, {show}, drape(j, base, infra));
  if (!j.blds) return out;
  // the masks: real buildings with a margin, and residential land use (not the land cover's urban, which takes in car
  // parks and industry)
  const mask = (fs: Feat[], margin: boolean) => {
    const o = new OffscreenCanvas(TEXC, TEXC).getContext('2d', {willReadFrequently: true})!;
    o.fillStyle = o.strokeStyle = '#fff';
    o.lineWidth = 10 * j.pxM;
    o.lineJoin = 'round';
    for (const f of fs) {
      path(o, f.g);
      o.fill(margin ? 'nonzero' : 'evenodd'); // (buildings: courtyards too)
      if (margin) o.stroke();
    }
    const d = o.getImageData(0, 0, TEXC, TEXC).data,
      m = new Uint8Array(TEXC * TEXC);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4] > 127 ? 1 : 0;
    return m;
  };
  out.occ = mask(
    feats(j, j.blds).filter(f => f.type === 3),
    true
  );
  out.res = mask(
    base.filter(f => f.type === 3 && f.layer === 'land_use' && f.p.subtype === 'residential'),
    false
  );
  // where filler blocks and trees keep off: roads and rails 12 m each side of them, the trip's route 20 m
  const o = new OffscreenCanvas(TEXC, TEXC).getContext('2d', {willReadFrequently: true})!;
  o.strokeStyle = '#fff';
  o.lineCap = o.lineJoin = 'round';
  for (const f of roads)
    if (f.type === 2) {
      o.lineWidth = ((roadW(f.p) || 8) + 24) * j.pxM;
      path(o, f.g);
      o.stroke();
    }
  o.lineWidth = 50 * j.pxM;
  for (const l of j.route || []) {
    path(o, [Float64Array.from(l)]);
    o.stroke();
  }
  const cd = o.getImageData(0, 0, TEXC, TEXC).data;
  out.clr = new Uint8Array(TEXC * TEXC);
  for (let i = 0; i < out.clr.length; i++) out.clr[i] = cd[i * 4 + 3] > 0 ? 1 : 0;
  // where the facilities cannot stand: water, roads, the airport, real buildings
  const no = LOT_NO.map(cs => cs.map(k => new Color(k).getHex()));
  out.free = new Uint8Array(TEXC * TEXC);
  for (let i = 0; i < TEXC * TEXC; i++) {
    const k = (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2];
    out.free[i] = out.occ[i] ? 4 : no.findIndex(cs => cs.includes(k)) + 1;
  }
  return out;
}

/** A far tile seen like the chunks from afar (a pixel ≈ a block): built-up ground speckled with roofs and walls, forest
    with crowns of the trees' tints. */
function speckle(j: Job, t: OffscreenCanvasRenderingContext2D) {
  const im = t.getImageData(0, 0, TEXC, TEXC),
    d = im.data,
    ur = new Color(URBAN).getHex(),
    fo = new Color(FOREST).getHex(),
    cc = new Color();
  for (let y = 0; y < TEXC; y++)
    for (let x = 0; x < TEXC; x++) {
      const i = (y * TEXC + x) * 4,
        k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2],
        X = j.tx * TEXC + x,
        Y = j.ty * TEXC + y,
        h = hash(X, Y),
        h2 = hash(Y, X);
      if (k === ur && h < 0.55)
        cc.setHex(h < 0.4 ? ROOF[Math.floor(h2 * ROOF.length)] : WALL[Math.floor(h2 * WALL.length)]);
      else if (k === fo) cc.setHSL(0.25 + h * 0.07, 0.35 + h * 0.15, 0.13 + h2 * 0.07);
      else continue;
      d[i] = cc.r * 255;
      d[i + 1] = cc.g * 255;
      d[i + 2] = cc.b * 255;
    }
  t.putImageData(im, 0, 0);
}

/** A tile of the flat route map (routemap.ts, the trucks to and from the airports): Overture's ground and roads on a
    square of px pixels (Web Mercator), from the tiles' bytes. Off the main thread: a z9 base tile holds ~20,000 shapes. */
export type Flat = {
  id: number;
  flat: number;
  z: number;
  tx: number;
  ty: number;
  base: ArrayBuffer | null;
  roads: ArrayBuffer | null;
};
export type FlatOut = {id: number; px: Uint8ClampedArray; err?: string};
const BIG = ['motorway', 'trunk'],
  MID = ['primary', 'secondary'];
function flat(j: Flat): FlatOut {
  const W = j.flat,
    x = new OffscreenCanvas(W, W).getContext('2d')!,
    n = 2 ** j.z,
    base = j.base ? parse(j.base, j.z, j.tx, j.ty) : [],
    roads = j.roads ? parse(j.roads, j.z, j.tx, j.ty) : [],
    path = (q: Feat) => {
      for (const g of q.g)
        for (let i = 0; i < g.length; i += 2) {
          const px = (g[i] * n - j.tx) * W,
            py = (g[i + 1] * n - j.ty) * W;
          if (i) x.lineTo(px, py);
          else x.moveTo(px, py);
        }
    },
    fill = (col: (q: Feat) => string | undefined) =>
      base.forEach(q => {
        const k = q.type === 3 && col(q);
        if (!k) return;
        x.fillStyle = k;
        x.beginPath();
        path(q);
        x.fill('evenodd');
      }),
    sub = (q: Feat) => String(q.p.subtype);
  x.fillStyle = LAND;
  x.fillRect(0, 0, W, W);
  fill(q => (q.layer === 'land_cover' ? COVER[sub(q)] : q.layer === 'land_use' ? USE[sub(q)] : undefined));
  fill(q => (q.layer === 'water' ? SEA[q.p.subtype === 'ocean' ? 1 : 2] : undefined));
  x.strokeStyle = SEA[2];
  x.beginPath();
  base.forEach(q => q.type === 2 && q.layer === 'water' && path(q));
  x.stroke();
  // roads light over the ground: the big ones wide, the rest (no class below z14) thin
  const ways: [string, number, Feat[]][] = [
    ['rgba(222, 218, 206, 0.45)', 1, []],
    ['#d6d2c6', 1, []],
    ['#f2e6c4', 2, []]
  ];
  for (const q of roads)
    if (q.type === 2 && q.p.subtype !== 'rail')
      ways[BIG.includes(String(q.p.class)) ? 2 : MID.includes(String(q.p.class)) ? 1 : 0][2].push(q);
  for (const [col, w, fs] of ways) {
    x.strokeStyle = col;
    x.lineWidth = w;
    x.beginPath();
    fs.forEach(path);
    x.stroke();
  }
  return {id: j.id, px: x.getImageData(0, 0, W, W).data};
}

// in a worker: paint what site.ts sends
if (typeof document === 'undefined')
  self.onmessage = (e: MessageEvent<Job | Read | Flat>) => {
    try {
      if ('flat' in e.data) {
        const r = flat(e.data);
        return postMessage(r, {transfer: [r.px.buffer]});
      }
      if ('read' in e.data) {
        const r = read(e.data);
        return postMessage(r, {transfer: r.feats!.flatMap(f => f.g.map(g => g.buffer))});
      }
      const r = paint(e.data);
      postMessage(r, {
        transfer: [
          r.px.buffer,
          ...[r.free, r.occ, r.res, r.clr, r.pos, r.nrm, r.col, r.show].filter(a => a).map(a => a!.buffer)
        ] as Transferable[]
      });
    } catch (err) {
      postMessage({id: e.data.id, err: String(err)});
    }
  };
