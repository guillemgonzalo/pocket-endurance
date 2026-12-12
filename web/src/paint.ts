/* The city map's ground, painted off the main thread: each chunk's (and far tile's) texture from its relief and
   Overture features, and the masks its trees, filler blocks and facilities are read from. Run in a pool of web
   workers by site.ts (painting and reading back 512 px canvases was most of a chunk's build). Also the map's
   numbers and palette, shared by both. */
import {Color} from 'three';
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
    service: 6
  },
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
};
/** The painted ground (RGBA, top row first), its mean colour (0-1) and, for a chunk: per pixel, what stops the
    facilities there (LOT_NO index + 1, 4 = a building, 0 = free), real buildings with a margin and residential land. */
export type Painted = {
  id: number;
  px: Uint8ClampedArray;
  rgb: number[];
  free?: Uint8Array;
  occ?: Uint8Array;
  res?: Uint8Array;
  err?: string;
};

/** Cheap repeatable noise in 0-1 (tree jitter, size and tint). */
export let seed = 0; // per city
export const setSeed = (s: number) => (seed = s);
export const hash = (x: number, y: number) => {
  const s = Math.sin((x + seed) * 127.1 + (y + seed * 0.7) * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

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
const KEEP = ['class', 'subtype', 'height', 'num_floors', 'is_underground'];
function read(j: Read): ReadOut {
  const [, z, x, y] = j.read.split('/').map(Number),
    feats = parse(j.bytes, z, x, y);
  for (const f of feats) {
    const p: Feat['p'] = {};
    for (const k of KEEP) if (k in f.p) p[k] = f.p[k];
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
  line(roads, f => (f.p.subtype === 'road' && ROADW[cls(f)] ? [ROAD, ROADW[cls(f)]] : undefined));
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
        transfer: [r.px.buffer, ...[r.free, r.occ, r.res].filter(a => a).map(a => a!.buffer)] as Transferable[]
      });
    } catch (err) {
      postMessage({id: e.data.id, err: String(err)});
    }
  };
