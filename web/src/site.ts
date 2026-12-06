/* Base site: a 3D map of the base city and its airport, the second part of the Base step. Built in the browser for
   any city: AWS Terrain Tiles elevation, and from the Overture Maps tiles (the open map Pocket Pilots credits): land
   and sea, land cover, land use, rivers and lakes, the airport layout, roads and every building with its footprint
   and height. Ground painted with its own palette (it does not try to match the globe). Lit by the city's real
   local time: at night, window, street and runway lights. Camera: an orbit like the circuit's AERIAL. */
import * as THREE from 'three';
import {PMTiles} from 'pmtiles';
import {VectorTile} from '@mapbox/vector-tile';
import {PbfReader} from 'pbf';
import {$, KM, esc, km0} from './data';
import {G, duskF, nightF, save} from './save';
import {renderer, sky} from './track';
import {skyDay, skyDusk, skyK, skyNight, viewOffset} from './main';

const M = 10, // metres per scene unit
  RELIEF = 1.5,
  RAD = Math.PI / 180,
  TER = (z: number, x: number, y: number) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  OVERTURE = 'https://tiles.overturemaps.org/2026-11-18.0/', // PMTiles, one file per theme, read by HTTP range
  N = 257, // elevation grid and mesh vertices per side
  TEX = 4096,
  SKY = 0x8fc3e8,
  GRASS = ['#5f9a3c', '#6aa443', '#7aa94a', '#8fae58'],
  FOREST = '#3f7535',
  DRY = '#a8a66e',
  ROCK = '#8c8478',
  SNOW = '#eef1f4',
  SEA = ['#2f6f96', '#3b80a6', '#4f95b4'],
  URBAN = '#7c7e80', // built-up land between the buildings
  CROP = '#a5ad5c',
  BARE = '#b9ab86',
  WET = '#5b8a5e',
  ROAD = '#4a4c50',
  BUILD = [0x9c9ea2, 0x8e9196, 0xaaa79f, 0x8a8d94, 0xa39d93, 0x8f959e],
  GLOW = [0xffd27a, 0xffb347, 0xfff2d0, 0xffe0a0, 0xbfd8ff],
  RUNWAY = '#3a3c40',
  APRON = '#9a9a94',
  // Overture land cover and land use → ground colour
  COVER: Record<string, string> = {
    forest: FOREST,
    mangrove: FOREST,
    shrub: '#7d9a4a',
    grass: GRASS[1],
    moss: '#7f9a6a',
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
  ROADW: Record<string, number> = {motorway: 30, trunk: 26, primary: 20, secondary: 15, tertiary: 11}; // metres

export const siteView = () => G.phase === 'paddock' && G.step === 'base' && G.site && !!save.base;

const scene = new THREE.Scene(),
  cam = new THREE.PerspectiveCamera(50, 1, 5, 40000),
  sun = new THREE.DirectionalLight(0xffffff, 0.85),
  hemi = new THREE.HemisphereLight(0xcfe6ff, 0x3a5a2a, 0.6),
  fog = new THREE.Fog(SKY, 3000, 9000),
  dome = new THREE.Mesh(sky.geometry, (sky.material as THREE.MeshBasicMaterial).clone()), // the circuit's sky
  glowMat = new THREE.PointsMaterial({size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true}),
  // buildings: light baked into the vertex colours (a sun from the south-west), dimmed as a whole at night
  buildMat = new THREE.MeshBasicMaterial({vertexColors: true}),
  skyC = new THREE.Color();
dome.renderOrder = -1;
scene.add(sun, sun.target, hemi, dome);
scene.fog = fog;

let built = '',
  ready = false,
  H = 800, // half side of the map, units
  ctr = {lat: 0, lon: 0},
  ap = {code: '', lat: 0, lon: 0, km: 0};
const O = {x: 0, z: 0, d: 1000, yaw: Math.PI / 2, pitch: 0.45}; // orbit: centre, distance, angles
export const siteReady = () => ready && built === `${save.base!.lat},${save.base!.lon}`;
const Y = new Float32Array(N * N); // ground height of each vertex, units
/** Ground height under a point of the map (nearest vertex). */
const yAt = (x: number, z: number) => {
  const k = (N - 1) / (2 * H);
  return Y[clamp(Math.round((z + H) * k), 0, N - 1) * N + clamp(Math.round((x + H) * k), 0, N - 1)];
};

const toXZ = (lat: number, lon: number) => [
  ((lon - ctr.lon) * 111320 * Math.cos(ctr.lat * RAD)) / M,
  (-(lat - ctr.lat) * 110574) / M
];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const px = (lat: number, lon: number, z: number) => [
  ((lon + 180) / 360) * 2 ** z * 256,
  ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * 2 ** z * 256
];
/** Map edges in degrees. */
const edges = () => {
  const cos = Math.cos(ctr.lat * RAD);
  return {
    n: ctr.lat + (H * M) / 110574,
    s: ctr.lat - (H * M) / 110574,
    w: ctr.lon - (H * M) / (111320 * cos),
    e: ctr.lon + (H * M) / (111320 * cos)
  };
};
const tileCount = (z: number) => {
  const B = edges(),
    a = px(B.n, B.w, z),
    b = px(B.s, B.e, z);
  return (Math.floor(b[0] / 256) - Math.floor(a[0] / 256) + 1) * (Math.floor(b[1] / 256) - Math.floor(a[1] / 256) + 1);
};
/** The web-mercator tiles under the map at zoom z, read into an N×N grid of RGBA (row 0 = north). The colours are
    not managed: in Terrarium tiles the RGB values are the height. Missing tiles read as 0. */
async function mosaic(z: number, url: (z: number, x: number, y: number) => string) {
  const B = edges(),
    a = px(B.n, B.w, z),
    b = px(B.s, B.e, z),
    tx0 = Math.floor(a[0] / 256),
    ty0 = Math.floor(a[1] / 256),
    nx = Math.floor(b[0] / 256) - tx0 + 1,
    ny = Math.floor(b[1] / 256) - ty0 + 1,
    cv = document.createElement('canvas');
  cv.width = nx * 256;
  cv.height = ny * 256;
  const g = cv.getContext('2d', {willReadFrequently: true})!;
  await Promise.all(
    Array.from({length: nx * ny}, (_, i) =>
      fetch(url(z, tx0 + (i % nx), ty0 + Math.floor(i / nx)))
        .then(r => (r.ok ? r.blob() : Promise.reject()))
        .then(bl => createImageBitmap(bl, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'}))
        .then(
          img => g.drawImage(img, (i % nx) * 256, Math.floor(i / nx) * 256),
          () => {} // missing tile: zeros
        )
    )
  );
  const d = g.getImageData(0, 0, cv.width, cv.height).data,
    out = new Uint8ClampedArray(N * N * 4);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const [x, y] = px(B.n + ((B.s - B.n) * r) / (N - 1), B.w + ((B.e - B.w) * c) / (N - 1), z),
        k =
          (clamp(Math.floor(y - ty0 * 256), 0, cv.height - 1) * cv.width +
            clamp(Math.floor(x - tx0 * 256), 0, cv.width - 1)) *
          4;
      out.set(d.subarray(k, k + 4), (r * N + c) * 4);
    }
  return out;
}

/** Elevation in metres on the N×N grid, from Terrarium tiles (≤ 16). No network: flat land. */
async function elevation() {
  let z = clamp(Math.round(Math.log2((156543 * Math.cos(ctr.lat * RAD)) / ((2 * H * M) / (N - 1)))), 5, 13);
  while (z > 5 && tileCount(z) > 16) z--;
  const d = await mosaic(z, TER),
    h = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) h[i] = d[i * 4 + 3] ? d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768 : 1;
  // 5×5 median: the data has spikes and pits of hundreds of metres (Tokyo Bay)
  const m = new Float32Array(N * N),
    w: number[] = [];
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      w.length = 0;
      for (let i = -2; i <= 2; i++)
        for (let j = -2; j <= 2; j++) w.push(h[clamp(r + i, 0, N - 1) * N + clamp(c + j, 0, N - 1)]);
      m[r * N + c] = w.sort((a, b) => a - b)[12];
    }
  return m;
}

/** A feature from the Overture tiles, its rings (polygons) or lines as flat [x, z, x, z…] in scene units. */
type Feat = {layer: string; p: Record<string, string | number | boolean>; type: number; g: Float32Array[]};
const files: Record<string, PMTiles> = {};
/** Overture features of a theme over a box of the map (scene units; default the whole map) at zoom z. Tiles that
    fail are left out. */
async function overture(theme: string, z: number, b = {x0: -H, z0: -H, x1: H, z1: H}): Promise<Feat[]> {
  const f = (files[theme] ||= new PMTiles(OVERTURE + theme + '.pmtiles')),
    cos = Math.cos(ctr.lat * RAD),
    ll = (x: number, zz: number) => [ctr.lat - (zz * M) / 110574, ctr.lon + (x * M) / (111320 * cos)],
    [n, w] = ll(b.x0, b.z0),
    [s, e] = ll(b.x1, b.z1),
    a = px(n, w, z).map(v => Math.floor(v / 256)),
    c = px(s, e, z).map(v => Math.floor(v / 256)),
    jobs: Promise<Feat[]>[] = [];
  for (let ty = a[1]; ty <= c[1]; ty++)
    for (let tx = a[0]; tx <= c[0]; tx++)
      jobs.push(
        f.getZxy(z, tx, ty).then(
          r => {
            if (!r) return [];
            const out: Feat[] = [],
              vt = new VectorTile(new PbfReader(new Uint8Array(r.data)));
            for (const [name, l] of Object.entries(vt.layers)) {
              const k = 1 / (l.extent * 2 ** z);
              for (let i = 0; i < l.length; i++) {
                const ft = l.feature(i);
                out.push({
                  layer: name,
                  p: ft.properties,
                  type: ft.type,
                  g: ft.loadGeometry().map(ring => {
                    const o = new Float32Array(ring.length * 2);
                    ring.forEach((q, j) => {
                      const gx = (tx * l.extent + q.x) * k,
                        gy = (ty * l.extent + q.y) * k,
                        [x, zz] = toXZ(Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) / RAD, gx * 360 - 180);
                      o[j * 2] = x;
                      o[j * 2 + 1] = zz;
                    });
                    return o;
                  })
                });
              }
            }
            return out;
          },
          () => []
        )
      );
  return (await Promise.all(jobs)).flat();
}

/** Cheap repeatable noise in 0-1 for a cell (and a coarser patch noise from it). */
let seed = 0; // per city, so each map has its own fields and woods
const hash = (x: number, y: number) => {
  const s = Math.sin((x + seed) * 127.1 + (y + seed * 0.7) * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const patch = (x: number, y: number, k: number) => {
  const fx = x / k,
    fy = y / k,
    ix = Math.floor(fx),
    iy = Math.floor(fy),
    u = fx - ix,
    v = fy - iy,
    l = (a: number, b: number, t: number) => a + (b - a) * t * t * (3 - 2 * t);
  return l(l(hash(ix, iy), hash(ix + 1, iy), u), l(hash(ix, iy + 1), hash(ix + 1, iy + 1), u), v);
};

/** The ground: one canvas, a cell per elevation sample, then the city and the runways on top at full size. */
function paint(h: Float32Array, base: Feat[], roads: Feat[], infra: Feat[]) {
  const cells = document.createElement('canvas');
  cells.width = cells.height = N;
  const g = cells.getContext('2d')!;
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const e = h[r * N + c],
        n = hash(c, r),
        p = patch(c, r, 9);
      let col: string;
      if (e <= 0) col = SEA[e < -25 ? 0 : e < -6 ? 1 : 2];
      else {
        col =
          e > 3000
            ? SNOW
            : e > 1800
              ? ROCK
              : p > 0.68
                ? FOREST
                : p < 0.18
                  ? DRY
                  : GRASS[Math.floor((p * 0.7 + n * 0.3) * GRASS.length)];
      }
      g.fillStyle = col;
      g.fillRect(c, r, 1, 1);
    }
  const cv = document.createElement('canvas');
  cv.width = cv.height = TEX;
  const t = cv.getContext('2d')!,
    s = TEX / (2 * H),
    P = (lat: number, lon: number) => toXZ(lat, lon).map(v => (v + H) * s);
  t.imageSmoothingEnabled = false;
  t.drawImage(cells, 0, 0, TEX, TEX);
  t.setTransform(s, 0, 0, s, H * s, H * s); // scene units → canvas pixels
  const fill = (fs: Feat[], col: (f: Feat) => string | undefined) =>
      fs.forEach(f => {
        const c = f.type === 3 && col(f);
        if (!c) return;
        t.fillStyle = c;
        t.beginPath();
        for (const ring of f.g) {
          t.moveTo(ring[0], ring[1]);
          for (let i = 2; i < ring.length; i += 2) t.lineTo(ring[i], ring[i + 1]);
        }
        t.fill('evenodd');
      }),
    line = (fs: Feat[], col: (f: Feat) => [string, number] | undefined) =>
      fs.forEach(f => {
        const c = f.type === 2 && col(f);
        if (!c) return;
        t.strokeStyle = c[0];
        t.lineWidth = Math.max(c[1] / M, 1 / s); // at least a pixel
        t.beginPath();
        for (const l of f.g) {
          t.moveTo(l[0], l[1]);
          for (let i = 2; i < l.length; i += 2) t.lineTo(l[i], l[i + 1]);
        }
        t.stroke();
      }),
    sub = (f: Feat) => String(f.p.subtype),
    cls = (f: Feat) => String(f.p.class);
  t.lineCap = t.lineJoin = 'round';
  fill(base, f => (f.layer === 'land_cover' ? COVER[sub(f)] : f.layer === 'land_use' ? USE[sub(f)] : undefined));
  fill(base, f => (f.layer === 'water' ? SEA[f.p.subtype === 'ocean' ? 1 : 2] : undefined));
  line(base, f => (f.layer === 'water' ? [SEA[2], f.p.subtype === 'river' ? 40 : 12] : undefined));
  line(roads, f => (f.p.subtype === 'road' || !f.p.subtype ? [ROAD, ROADW[cls(f)] || 7] : undefined));
  // the airport: aprons, taxiways, runways (Overture, from OpenStreetMap)
  fill(infra, f => (f.p.subtype === 'airport' && /apron|helipad/.test(cls(f)) ? APRON : undefined));
  line(infra, f => (/taxi/.test(cls(f)) ? [APRON, 23] : f.p.class === 'runway' ? [RUNWAY, 60] : undefined));
  t.setTransform(1, 0, 0, 1, 0, 0);
  // OurAirports runways on top: dark strip, dashed white centreline
  for (const w of AIRPORTS.rw[ap.code] || []) {
    const [x1, y1] = P(w[0], w[1]),
      [x2, y2] = P(w[2], w[3]),
      wd = Math.max(2, (w[4] / M) * s);
    t.lineCap = 'butt';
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
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 4;
  return tex;
}

/** The airport's runways in scene units: [x1, z1, x2, z2, width]. */
const runways = () => (AIRPORTS.rw[ap.code] || []).map(w => [...toXZ(w[0], w[1]), ...toXZ(w[2], w[3]), w[4] / M]);

/** Every building, extruded from its Overture footprint to its height (or a few floors when it has none), in one
    mesh; and the lights seen at night: a window or a doorway lamp per building, streetlights along the main roads,
    edge lights along the runways. */
function city(blds: Feat[], roads: Feat[]) {
  const pos: number[] = [],
    col: number[] = [],
    idx: number[] = [],
    pts: number[] = [],
    pcol: number[] = [],
    c = new THREE.Color(),
    glow = (x: number, y: number, z: number, hex: number) => {
      pts.push(x, y, z);
      c.set(hex);
      pcol.push(c.r, c.g, c.b);
    },
    seen = new Set<unknown>(),
    sx = -0.8,
    sz = 0.6; // towards the sun, for the walls' shade
  for (const f of blds) {
    if (f.type !== 3 || f.p.is_underground || (f.p.id && seen.has(f.p.id))) continue;
    seen.add(f.p.id); // a building cut by two tiles: keep one piece
    const r = f.g[0],
      n = r.length / 2 - 1; // the ring repeats its first point
    if (n < 3 || Math.abs(r[0]) > H || Math.abs(r[1]) > H) continue;
    const hv = hash(r[0], r[1]),
      ht = ((Number(f.p.height) || Number(f.p.num_floors) * 3.2 || 5 + 9 * hv) / M) * RELIEF,
      y0 = yAt(r[0], r[1]) - 0.3,
      y1 = y0 + 0.3 + ht;
    c.set(BUILD[Math.floor(hv * 97) % BUILD.length]);
    const shade = (k: number) => col.push(c.r * k, c.g * k, c.b * k);
    // walls
    for (let i = 0; i < n; i++) {
      const ax = r[i * 2],
        az = r[i * 2 + 1],
        bx = r[i * 2 + 2],
        bz = r[i * 2 + 3],
        len = Math.hypot(bx - ax, bz - az) || 1,
        k = 0.62 + 0.25 * Math.abs(((bz - az) * sx - (bx - ax) * sz) / len),
        v = pos.length / 3;
      pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
      for (let j = 0; j < 4; j++) shade(k);
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    // roof
    const roof = pos.length / 3,
      ring: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) {
      pos.push(r[i * 2], y1, r[i * 2 + 1]);
      shade(1.05);
      ring.push(new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
    }
    for (const tri of THREE.ShapeUtils.triangulateShape(ring, []))
      idx.push(roof + tri[0], roof + tri[1], roof + tri[2]);
    if (hv < 0.6) {
      const i = Math.floor(hash(r[1], r[0]) * n);
      glow(r[i * 2], y0 + 0.3 + ht * hash(r[2], r[3]) * 0.8, r[i * 2 + 1], GLOW[Math.floor(hv * 50) % GLOW.length]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  scene.add(new THREE.Mesh(g, buildMat));
  // streetlights every 80 m along the main roads, sodium orange
  for (const f of roads) {
    if (f.type !== 2 || !(String(f.p.class) in ROADW)) continue;
    for (const l of f.g)
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2],
          az = l[i - 1],
          steps = Math.floor(Math.hypot(l[i] - ax, l[i + 1] - az) / 8);
        for (let k = 0; k < steps; k++) {
          const x = ax + ((l[i] - ax) * k) / steps,
            z = az + ((l[i + 1] - az) * k) / steps;
          if (Math.abs(x) < H && Math.abs(z) < H) glow(x, yAt(x, z) + 0.5, z, GLOW[1]);
        }
      }
  }
  // runway edge lights every 60 m, white along the sides, green and red at the ends
  for (const [x1, z1, x2, z2, wd] of runways()) {
    const len = Math.hypot(x2 - x1, z2 - z1),
      nx = ((z2 - z1) / len) * (wd / 2 + 1),
      nz = (-(x2 - x1) / len) * (wd / 2 + 1),
      steps = Math.max(2, Math.round(len / 6));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        x = x1 + (x2 - x1) * t,
        z = z1 + (z2 - z1) * t,
        hex = k === 0 ? 0x5cff7a : k === steps ? 0xff4a4a : 0xfff6e0;
      glow(x + nx, yAt(x, z) + 0.3, z + nz, hex);
      glow(x - nx, yAt(x, z) + 0.3, z - nz, hex);
    }
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  pg.setAttribute('color', new THREE.Float32BufferAttribute(pcol, 3));
  scene.add(new THREE.Points(pg, glowMat));
}

async function build() {
  const b = save.base!,
    key = `${b.lat},${b.lon}`,
    a = AIRPORTS.ap.find(x => x[2] === b.ap);
  built = key;
  ready = false;
  seed = Math.round(b.lat * 37 + b.lon * 101) % 997;
  scene.children
    .filter(o => o !== dome && (o instanceof THREE.Mesh || o instanceof THREE.Points))
    .forEach(o => {
      scene.remove(o);
      (o as THREE.Mesh).geometry.dispose();
    });
  ap = {code: b.ap, lat: a ? a[0] : b.lat, lon: a ? a[1] : b.lon, km: b.apKm};
  const d = a ? KM(b, {lat: a[0], lon: a[1]}) : 99; // straight line, km
  // city and airport together when close (the airport's runways fit), otherwise the city and an arrow to the airport
  ctr = d < 30 ? {lat: (b.lat + a![0]) / 2, lon: (b.lon + a![1]) / 2} : {lat: b.lat, lon: b.lon};
  H = (Math.max(10, d < 30 ? d / 2 + 8 : 12) * 1000) / M;
  const [ax, az] = toXZ(ap.lat, ap.lon),
    near = {x0: ax - 400, z0: az - 400, x1: ax + 400, z1: az + 400}, // the airport's layout, ±4 km
    [h, base, roads, infra, blds] = await Promise.all([
      elevation().catch(() => new Float32Array(N * N).fill(1)),
      overture('base', 12),
      overture('transportation', 11),
      d < 30 ? overture('base', 13, near).then(fs => fs.filter(f => f.layer === 'infrastructure')) : [],
      overture('buildings', 13)
    ]);
  if (built !== key) return; // another city was picked meanwhile
  // sea where Overture has ocean, land elsewhere (reclaimed land such as Haneda's runways is at ≤ 0 m in the
  // elevation data); without Overture, sea where the elevation is ≤ 0 m
  const ocean = base.filter(f => f.layer === 'water' && f.p.subtype === 'ocean' && f.type === 3);
  if (base.length) {
    const mk = document.createElement('canvas');
    mk.width = mk.height = N;
    const g = mk.getContext('2d', {willReadFrequently: true})!,
      k = (N - 1) / (2 * H);
    g.setTransform(k, 0, 0, k, H * k + 0.5, H * k + 0.5);
    g.fillStyle = '#fff';
    g.beginPath();
    for (const f of ocean)
      for (const ring of f.g) {
        g.moveTo(ring[0], ring[1]);
        for (let i = 2; i < ring.length; i += 2) g.lineTo(ring[i], ring[i + 1]);
      }
    g.fill('evenodd');
    const m = g.getImageData(0, 0, N, N).data;
    for (let i = 0; i < N * N; i++) h[i] = m[i * 4] > 127 ? Math.min(h[i], 0) : Math.max(h[i], 1);
  }
  const geo = new THREE.PlaneGeometry(2 * H, 2 * H, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  // heights from the lowest land (inland cities: Denver is at 1,600 m), sea level when there is sea
  let low = Infinity;
  for (const e of h) low = Math.min(low, Math.max(0, e));
  for (let i = 0; i < N * N; i++) Y[i] = ((Math.max(0, h[i]) - low) / M) * RELIEF;
  for (let i = 0; i < N * N; i++) pos.setY(i, Y[i]);
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({map: paint(h, base, roads, infra)})));
  city(blds, roads);
  // beyond the edge: flat sea or land, so the map doesn't end in the sky
  const edge = [0, N - 1].flatMap(r => Array.from({length: N}, (_, c) => h[r * N + c])),
    out = new THREE.Mesh(
      new THREE.PlaneGeometry(40 * H, 40 * H).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({color: edge.filter(e => e <= 0).length > edge.length / 2 ? SEA[1] : GRASS[1]})
    );
  out.position.y = -0.5;
  scene.add(out);
  // city and airport in the frame, in the width the side panel leaves
  const vw = $('side').getBoundingClientRect().left || innerWidth,
    span = d < 30 ? (d * 1000) / M : H,
    fit = (span * 1.4) / (2 * Math.tan((cam.fov * RAD) / 2) * Math.min(1, vw / innerHeight));
  Object.assign(O, {x: 0, z: 0, d: clamp(fit, 300, H * 2.5), yaw: Math.PI / 2, pitch: 0.45});
  ready = true;
}

/* left drag = orbit, right drag (or Shift) = pan, wheel or pinch = distance */
export function siteDrag(dx: number, dy: number, pan: boolean) {
  if (pan) {
    const s = (O.d * 2 * Math.tan((cam.fov * RAD) / 2)) / innerHeight,
      fx = -Math.cos(O.yaw),
      fz = -Math.sin(O.yaw),
      k = 1 / Math.max(0.3, Math.sin(O.pitch));
    O.x = clamp(O.x + fz * dx * s + fx * dy * s * k, -H, H);
    O.z = clamp(O.z - fx * dx * s + fz * dy * s * k, -H, H);
  } else {
    O.yaw += dx * 0.008;
    O.pitch = clamp(O.pitch + dy * 0.006, 0.2, 1.5);
  }
}
export const siteZoom = (f: number) => (O.d = clamp(O.d / f, 60, H * 2.5));

const tmp = new THREE.Vector3();
function tags() {
  const b = save.base!,
    tag = (x: number, z: number, cls: string, text: string) => {
      tmp.set(x, yAt(x, z), z).project(cam);
      if (tmp.z > 1) return '';
      return `<div class="gtag ${cls}" style="left:${((tmp.x + 1) / 2) * innerWidth}px;top:${((1 - tmp.y) / 2) * innerHeight}px">${text}</div>`;
    };
  let [ax, az] = toXZ(ap.lat, ap.lon);
  const inside = Math.max(Math.abs(ax), Math.abs(az)) < H,
    f = inside ? 1 : (0.95 * H) / Math.max(Math.abs(ax), Math.abs(az)); // off the map: at the edge, towards it
  ax *= f;
  az *= f;
  const [bx, bz] = toXZ(b.lat, b.lon);
  return (
    tag(bx, bz, 'w', esc(b.n.toUpperCase())) +
    tag(ax, az, '', inside ? esc(ap.code) : `${esc(ap.code)} · ${km0(ap.km)} →`)
  );
}

export function frameSite() {
  const b = save.base!;
  if (`${b.lat},${b.lon}` !== built) build();
  // the city's own time of day (solar time from its longitude)
  const hr = (((Date.now() / 3.6e6 + b.lon / 15) % 24) + 24) % 24,
    night = clamp(nightF(hr), 0, 1),
    dusk = clamp(duskF(hr), 0, 1);
  skyC.copy(skyDay).lerp(skyDusk, dusk).lerp(skyNight, night);
  fog.color.copy(skyC);
  dome.material.color.copy(skyC).multiply(skyK);
  sun.intensity = 0.85 - night * 0.75;
  sun.color.set(dusk > 0.2 && night < 0.8 ? 0xffc08a : 0xffffff);
  hemi.intensity = 0.6 - night * 0.42;
  buildMat.color.setScalar(1 - night * 0.8 - dusk * 0.15);
  glowMat.opacity = clamp(night * 1.2 + dusk * 0.3, 0, 1);
  glowMat.visible = glowMat.opacity > 0.02;
  cam.aspect = innerWidth / innerHeight;
  const p = O.pitch,
    gy = yAt(O.x, O.z);
  cam.position.set(
    O.x + Math.cos(O.yaw) * Math.cos(p) * O.d,
    gy + Math.sin(p) * O.d,
    O.z + Math.sin(O.yaw) * Math.cos(p) * O.d
  );
  cam.lookAt(O.x, gy, O.z);
  cam.far = H * 6 + O.d * 2;
  // the map's edge fades into the haze
  fog.near = O.d * 0.6;
  fog.far = H * 0.85 + O.d * Math.cos(p);
  dome.position.copy(cam.position);
  dome.scale.setScalar((cam.far * 0.9) / 4500); // the dome's radius
  viewOffset(cam); // centred in the space the side panel leaves
  cam.updateProjectionMatrix();
  sun.target.position.set(O.x, 0, O.z);
  sun.position.set(O.x - 450, 750, O.z + 300);
  renderer.setClearColor(skyC);
  renderer.render(scene, cam);
  $('tags').innerHTML = ready ? tags() : '';
}
