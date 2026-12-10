/// <reference types="node" />
/* Downloads and prepares the real world data (web/public/).

   npm run data -- fetch            elevation + OSM + OurAirports + Blue Marble (only what is missing) and builds web/public/
   npm run data -- fetch --force    downloads everything again
   npm run data -- terrain          rebuilds terrain.js and ground/ from data/raw/
   npm run data -- airports         rebuilds airports.js from data/raw/airports.csv and runways.csv
   npm run data -- cities           rebuilds cities.js (cities + road km via OSRM, resumable cache in data/raw/routes.json) */
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp, {type Sharp} from 'sharp';

const ROOT = fileURLToPath(new URL('..', import.meta.url)),
  WEB = join(ROOT, 'web/public'), // game data, served as is
  RAW = join(ROOT, 'data/raw'),
  UA = {'User-Agent': 'pocket-endurance/0.1 (prototype)'},
  SEBRING_BBOX = [-81.38, 27.43, -81.31, 27.49]; // west, south, east, north

const rad = (d: number) => (d * Math.PI) / 180,
  rd = (x: number, n = 0) => +x.toFixed(n), // rounds the exact binary value, like Python
  sleep = (ms: number) => new Promise(r => setTimeout(r, ms)),
  kb = (f: string) => Math.round(statSync(f).size / 1024),
  write = (f: string, name: string, data: unknown) => writeFileSync(f, `window.${name}=${JSON.stringify(data)};`),
  json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const tile = (lon: number, lat: number, z: number) => [
  Math.floor(((lon + 180) / 360) * 2 ** z),
  Math.floor(((1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2) * 2 ** z)
];

// Elevation tiles (zoom 14) covering the whole bbox: the entire scene, not just the circuit
const Z = 14,
  [X0, Y0] = tile(SEBRING_BBOX[0], SEBRING_BBOX[3], Z),
  [X1, Y1] = tile(SEBRING_BBOX[2], SEBRING_BBOX[1], Z),
  TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/',
  OSM_URLS = ['https://overpass-api.de/api/map?bbox=', 'https://overpass.kumi.systems/api/map?bbox='], // Overpass is often overloaded: main server and mirror
  AIRPORTS_URL = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv',
  RUNWAYS_URL = AIRPORTS_URL.replace('airports.csv', 'runways.csv'),
  KEY_AIRPORTS = ['KMCO', 'KSEF'], // air arrival (Orlando) and circuit
  NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/',
  CITIES_URL = NE + 'ne_10m_populated_places.geojson', // city names
  OSRM = 'https://router.project-osrm.org/table/v1/driving/', // demo server: max. 1 request/s
  BORDER_FILES = ['ne_50m_coastline.geojson', 'ne_50m_admin_0_boundary_lines_land.geojson'],
  DETAIL = [16, 8, 1350], // detail tiles: columns × rows of 22.5°, pixels per side
  BM = 'world.topo.bathy.200412.3x5400x2700.jpg', // NASA Blue Marble Next Generation, December, with topography and bathymetry
  BM_HI = 'world.topo.bathy.200412.3x21600x10800.jpg', // ≈ 1.9 km/pixel: detail tiles when zooming in
  EARTH_URLS = [
    'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/december/' + BM,
    'https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73909/' + BM
  ];
const TERRAIN_TILES: [number, number][] = [];
for (let x = X0; x <= X1; x++) for (let y = Y0; y <= Y1; y++) TERRAIN_TILES.push([x, y]);

/** Downloads trying each URL up to 3 times. Writes to .part and renames: never leaves half files.
    Returns true if the file ends up on disk. */
async function download(urls: string | string[], dest: string, force = false, check?: (p: string) => boolean) {
  const rel = relative(ROOT, dest);
  if (existsSync(dest) && !force) {
    console.log(`  ${rel}  (already there)`);
    return true;
  }
  mkdirSync(dirname(dest), {recursive: true});
  const part = dest + '.part';
  for (const url of [urls].flat())
    for (let k = 0; k < 3; k++)
      try {
        const r = await fetch(url, {headers: UA, signal: AbortSignal.timeout(300_000)});
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        writeFileSync(part, Buffer.from(await r.arrayBuffer()));
        if (check && !check(part)) throw new Error('incomplete or error response');
        renameSync(part, dest);
        console.log(`  ${rel}  (${kb(dest)} KB)`);
        return true;
      } catch (e) {
        // network, Overpass HTTP 429/504, truncated response...
        console.log(`  ${rel}: ${new URL(url).host} failed (${(e as Error).message}), attempt ${k + 1}/3`);
        await sleep(5000 * (k + 1));
      }
  rmSync(part, {force: true});
  console.log(`  ${rel}: NOT DOWNLOADED`);
  return false;
}

async function fetchAll(force: boolean) {
  let ok = true;
  console.log(`Elevation: AWS Terrain Tiles (${TERRAIN_TILES.length} tiles)`);
  for (const [x, y] of TERRAIN_TILES)
    ok = (await download(`${TERRAIN_URL}${Z}/${x}/${y}.png`, join(RAW, `terrain/${Z}_${x}_${y}.png`), force)) && ok;
  console.log('Roads, runways, buildings and water: OpenStreetMap');
  const osm = await download(
    OSM_URLS.map(u => u + SEBRING_BBOX.join(',')),
    join(RAW, 'osm/sebring.osm'),
    force,
    p => readFileSync(p).subarray(-64).includes('</osm>')
  );
  console.log('Airports: OurAirports');
  ok = (await download(AIRPORTS_URL, join(RAW, 'airports.csv'), force)) && osm && ok;
  ok = (await download(RUNWAYS_URL, join(RAW, 'runways.csv'), force)) && ok;
  console.log('Earth imagery: NASA Blue Marble');
  ok = (await download(EARTH_URLS, join(RAW, 'earth/bluemarble.jpg'), force)) && ok;
  const hi = EARTH_URLS.map(u => u.replace(BM, BM_HI));
  ok = (await download(hi, join(RAW, 'earth/bluemarble_21600.jpg'), force)) && ok;
  console.log('Coastlines and borders: Natural Earth 1:50m');
  for (const name of BORDER_FILES) ok = (await download(NE + name, join(RAW, name), force)) && ok;
  console.log('Cities: Natural Earth');
  ok = (await download(CITIES_URL, join(RAW, 'places.geojson'), force)) && ok;
  if (!ok) throw new Error('Downloads missing. Run `npm run data -- fetch` again: it only fetches what is missing.');
  console.log('Building web/public/:');
  await buildTerrain();
  buildAirports();
  await buildEarth();
  await buildCities();
  console.log('Done.');
}

/** CSV with a header row and quoted fields -> one object per row. */
function csv(file: string) {
  const s = readFileSync(file, 'utf8'),
    rows: string[][] = [];
  let row: string[] = [],
    f = '',
    q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch !== '"') f += ch;
      else if (s[i + 1] === '"') f += s[i++];
      else q = false;
    } else if (ch === '"') q = true;
    else if (ch === ',') (row.push(f), (f = ''));
    else if (ch === '\n') (row.push(f), rows.push(row), (row = []), (f = ''));
    else if (ch !== '\r') f += ch;
  }
  if (f || row.length) (row.push(f), rows.push(row));
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])) as Record<string, string>);
}

/** web/public/airports.js: ap = [lat, lon, ICAO code, tier]. The tier decides from which zoom it shows on the map:
    0 = large, 1 = medium with scheduled flights, 2 = other medium and small ones with scheduled flights.
    rw = {ICAO: [[lat1, lon1, lat2, lon2, width m], …]}: open runways of the large airports (the team bases' airports,
    drawn on the base site map). rs = {ICAO: [[lat1, lon1, lat2, lon2], …]}: the other airports' runways, only for the
    white runway marks on the globe. */
function buildAirports() {
  const ap: [number, number, string, number][] = [],
    key: Record<string, {lat: number; lon: number; name: string; iata: string}> = {},
    big = new Map<string, {code: string; lat: number; lon: number}>(), // OurAirports ident -> large airport
    rest = new Map<string, {code: string; lat: number; lon: number}>(), // the other airports on the globe
    rw: Record<string, number[][]> = {},
    rs: Record<string, number[][]> = {};
  for (const r of csv(join(RAW, 'airports.csv'))) {
    const lat = parseFloat(r.latitude_deg),
      lon = parseFloat(r.longitude_deg);
    if (isNaN(lat) || isNaN(lon)) continue;
    const sched = r.scheduled_service === 'yes',
      t = r.type,
      tier =
        t === 'large_airport'
          ? 0
          : t === 'medium_airport' && sched
            ? 1
            : t === 'medium_airport' || (t === 'small_airport' && sched)
              ? 2
              : null,
      isKey = KEY_AIRPORTS.includes(r.ident);
    const code = r.icao_code || r.gps_code || r.ident;
    if (tier !== null || isKey) ap.push([rd(lat, 3), rd(lon, 3), code, tier ?? 0]);
    if (isKey) key[r.ident] = {lat, lon, name: r.name, iata: r.iata_code};
    if (t === 'large_airport' && r.icao_code) big.set(r.ident, {code: r.icao_code, lat, lon});
    else if (tier !== null || isKey) rest.set(r.ident, {code, lat, lon});
  }
  for (const r of csv(join(RAW, 'runways.csv'))) {
    const a = big.get(r.airport_ident) || rest.get(r.airport_ident),
      len = +r.length_ft * 0.3048;
    if (!a || r.closed === '1' || !len) continue;
    let e = [r.le_latitude_deg, r.le_longitude_deg, r.he_latitude_deg, r.he_longitude_deg].map(parseFloat);
    if (e.some(isNaN)) {
      // no threshold positions: centred on the airport point, along its heading (or the "09" in its name)
      const hd = parseFloat(r.le_heading_degT) || parseInt(r.le_ident) * 10;
      if (!hd) continue;
      const dy = (Math.cos(rad(hd)) * len) / 2 / 110574,
        dx = (Math.sin(rad(hd)) * len) / 2 / (111320 * Math.cos(rad(a.lat)));
      e = [a.lat - dy, a.lon - dx, a.lat + dy, a.lon + dx];
    }
    if (big.has(r.airport_ident))
      (rw[a.code] ||= []).push([...e.map(v => rd(v, 5)), Math.round(+r.width_ft * 0.3048) || 45]);
    else (rs[a.code] ||= []).push(e.map(v => rd(v, 3))); // ≈ 100 m: enough for the mark
  }
  ap.sort((a, b) => a[3] - b[3]); // important ones first: they win the label spots
  const out = join(WEB, 'airports.js');
  write(out, 'AIRPORTS', {ap, key, rw, rs});
  console.log(
    `${ap.length} airports (${ap.filter(a => a[3] === 0).length} large, ${Object.keys(rw).length} with runways) -> ${out}`
  );
}

// ---------- images: raw RGB pixels ----------
type Img = {w: number; h: number; c: number; d: Uint8Array};
const img = (w: number, h: number, c = 3): Img => ({w, h, c, d: new Uint8Array(w * h * c)});
async function load(s: Sharp, c = 3): Promise<Img> {
  const {data, info} = await (c === 1 ? s.extractChannel(0) : s.removeAlpha())
    .raw()
    .toBuffer({resolveWithObject: true});
  return {w: info.width, h: info.height, c, d: new Uint8Array(data.buffer, data.byteOffset, data.length)};
}
const read = (f: string) => load(sharp(f, {limitInputPixels: false})),
  toSharp = (m: Img) => sharp(m.d, {raw: {width: m.w, height: m.h, channels: m.c as 1 | 3}, limitInputPixels: false});
function crop(m: Img, x: number, y: number, w: number, h: number) {
  const o = img(w, h, m.c);
  for (let j = 0; j < h; j++)
    o.d.set(m.d.subarray(((y + j) * m.w + x) * m.c, ((y + j) * m.w + x + w) * m.c), j * w * m.c);
  return o;
}
function paste(dst: Img, src: Img, x: number, y: number) {
  for (let j = 0; j < src.h; j++)
    dst.d.set(src.d.subarray(j * src.w * src.c, (j + 1) * src.w * src.c), ((y + j) * dst.w + x) * dst.c);
}
/** Box downscale: each output pixel is the mean of the input pixels it covers. */
function box(m: Img, w: number, h: number) {
  const o = img(w, h, m.c);
  for (let j = 0; j < h; j++) {
    const y0 = Math.floor((j * m.h) / h),
      y1 = Math.floor(((j + 1) * m.h) / h);
    for (let i = 0; i < w; i++) {
      const x0 = Math.floor((i * m.w) / w),
        x1 = Math.floor(((i + 1) * m.w) / w),
        n = (x1 - x0) * (y1 - y0);
      for (let k = 0; k < m.c; k++) {
        let s = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += m.d[(y * m.w + x) * m.c + k];
        o.d[(j * w + i) * m.c + k] = Math.round(s / n);
      }
    }
  }
  return o;
}
function stats(m: Img) {
  const mean = [0, 0, 0],
    sd = [0, 0, 0],
    n = m.w * m.h;
  for (let p = 0; p < m.d.length; p += 3) for (let k = 0; k < 3; k++) mean[k] += m.d[p + k];
  for (let k = 0; k < 3; k++) mean[k] /= n;
  for (let p = 0; p < m.d.length; p += 3) for (let k = 0; k < 3; k++) sd[k] += (m.d[p + k] - mean[k]) ** 2;
  return {mean, sd: sd.map(v => Math.sqrt(v / n))};
}
const jpeg = (m: Img, f: string, quality: number, chromaSubsampling = '4:2:0') =>
  toSharp(m).jpeg({quality, chromaSubsampling}).toFile(f);

/** Per-channel gain that takes the mean colour of m to that of the Blue Marble tile around Sebring (±r°). */
async function globeGain(m: Img, r = 0.25) {
  const px = DETAIL[2],
    ra = Math.floor((90 - LAT0) / 22.5),
    co = Math.floor((LON0 + 180) / 22.5),
    k = px / 22.5,
    x = (LON0 + 180 - co * 22.5) * k,
    y = (90 - LAT0 - ra * 22.5) * k,
    s = Math.round(2 * r * k),
    bm = await read(join(WEB, `earth/${ra}_${co}.jpg`)),
    b = stats(crop(bm, Math.round(x - r * k), Math.round(y - r * k), s, s)).mean;
  return stats(m).mean.map((a, i) => b[i] / Math.max(a, 1));
}

/** web/public/earth.jpg (Blue Marble at 4096×2048, the game draws it with sharp pixels), the detail tiles
    earth/<row>_<column>.jpg and world.js (coastlines and borders as lines, sharp at any zoom). */
async function buildEarth() {
  let out = join(WEB, 'earth.jpg');
  await sharp(join(RAW, 'earth/bluemarble.jpg')).resize(4096, 2048).jpeg({quality: 86}).toFile(out);
  console.log(`Earth -> ${out} (${kb(out)} KB)`);
  const [cols, rows, px] = DETAIL,
    hi = join(RAW, 'earth/bluemarble_21600.jpg'),
    {width = 0, height = 0} = await sharp(hi, {limitInputPixels: false}).metadata(),
    tw = width / cols,
    th = height / rows;
  mkdirSync(join(WEB, 'earth'), {recursive: true});
  for (let r = 0; r < rows; r++) {
    // one strip per row: the 21600 px image is decoded 8 times, not 128
    const strip = await load(sharp(hi, {limitInputPixels: false}).extract({left: 0, top: r * th, width, height: th}));
    for (let c = 0; c < cols; c++)
      await toSharp(crop(strip, c * tw, 0, tw, th))
        .resize(px, px)
        .jpeg({quality: 82})
        .toFile(join(WEB, `earth/${r}_${c}.jpg`));
  }
  console.log(`Detail tiles -> web/public/earth/ (${cols * rows})`);
  const lines: number[][][] = [];
  for (const name of BORDER_FILES)
    for (const f of json(join(RAW, name)).features) {
      const g = f.geometry;
      for (const ln of g.type === 'LineString' ? [g.coordinates] : g.coordinates)
        lines.push(ln.map(([x, y]: number[]) => [rd(x, 2), rd(y, 2)]));
    }
  out = join(WEB, 'world.js');
  write(out, 'WORLD', {borders: lines});
  console.log(`Coastlines and borders -> ${out} (${kb(out)} KB)`);
}

// ---------- cities for the team base ----------
type LL = [number, number];
function gcKm(a: LL, b: LL) {
  const x =
    Math.sin(rad(b[0] - a[0]) / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

/** Road km matrix (OSRM) from srcs to dsts, points (lat, lon). null = no route (ocean). */
async function osrmKm(srcs: LL[], dsts: LL[]): Promise<(number | null)[][]> {
  const n = srcs.length,
    idx = (a: number, b: number) => Array.from({length: b - a}, (_, i) => a + i).join(';'),
    url =
      OSRM +
      [...srcs, ...dsts].map(([la, lo]) => `${lo.toFixed(5)},${la.toFixed(5)}`).join(';') +
      `?sources=${idx(0, n)}&destinations=${idx(n, n + dsts.length)}&annotations=distance`;
  for (let k = 0; k < 5; k++) {
    await sleep(1100); // demo server usage policy
    try {
      const d = await (await fetch(url, {headers: UA, signal: AbortSignal.timeout(60_000)})).json();
      if (d.code !== 'Ok') throw new Error(d.code);
      const m: (number | null)[][] = d.distances.map((row: (number | null)[]) =>
        row.map(x => (x === null ? null : Math.round(x / 1000)))
      );
      // The demo server sometimes snaps points elsewhere when the batch mixes
      // regions (gives 0 km). Snapping over 5 km = suspicious: those rows are retried one by one.
      const far = (w: {distance: number}[]) => new Set(w.flatMap((v, i) => (v.distance > 5000 ? [i] : []))),
        badS = far(d.sources),
        badD = far(d.destinations);
      if ((badS.size || badD.size) && n + dsts.length > 2) {
        const out = [];
        for (const [i, s] of srcs.entries())
          if (badD.size || badS.has(i)) {
            const row = [];
            for (const t of dsts) row.push((await osrmKm([s], [t]))[0][0]);
            out.push(row);
          } else out.push(m[i]);
        return out;
      }
      return m.map((row, i) => row.map((x, j) => (badS.has(i) || badD.has(j) ? null : x)));
    } catch (e) {
      console.log(`  OSRM failed (${(e as Error).message}), attempt ${k + 1}/5`);
      await sleep(5000 * (k + 1));
    }
  }
  throw new Error('OSRM is not responding. Run `npm run data -- cities` again: it resumes where it stopped.');
}

/** web/public/cities.js: c = [name, country, lat, lon, road km to Sebring (0 = no road),
    departure airport (ICAO), road km to it, capital: 2 country, 1 state or province, 0 none]; mco = km Orlando → Sebring.
    Routes come from OSRM (OpenStreetMap) and are cached in data/raw/routes.json so they are not repeated. */
async function buildCities() {
  type City = [string, string, number, number, number, number];
  const seen = new Map<string, City>();
  for (const {properties: p} of json(join(RAW, 'places.geojson')).features) {
    // country as ISO (the game names it with Intl.DisplayNames)
    const c: City = [
      p.NAME.trim(),
      /^\p{L}+$/u.test(p.ISO_A2) ? p.ISO_A2 : p.ADM0NAME,
      rd(p.LATITUDE, 3),
      rd(p.LONGITUDE, 3),
      p.POP_MAX,
      /^Admin-0 capital/.test(p.FEATURECLA) ? 2 : /capital/.test(p.FEATURECLA) ? 1 : 0
    ];
    seen.set(JSON.stringify(c), c);
  }
  const cities = [...seen.values()].sort((a, b) => b[4] - a[4]),
    big = csv(join(RAW, 'airports.csv'))
      .filter(r => r.type === 'large_airport' && r.icao_code)
      .map(r => [+r.latitude_deg, +r.longitude_deg, r.icao_code] as const),
    cacheP = join(RAW, 'routes.json'),
    cache: Record<string, number | null> = existsSync(cacheP) ? json(cacheP) : {},
    save = () => writeFileSync(cacheP, JSON.stringify(cache)),
    py = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v)), // cache keys written by the Python version
    key = (c: City) => `seb ${py(c[2])},${py(c[3])}`,
    seb: LL = [27.455, -81.348],
    mco: LL = [28.429, -81.309];
  if (!('mco' in cache)) cache.mco = (await osrmKm([mco], [seb]))[0][0];
  // 1) road to Sebring: only the Americas (the rest has no overland route)
  const todo = cities.filter(c => c[3] < -30 && !(key(c) in cache)).sort((a, b) => a[3] - b[3]);
  for (let i = 0; i < todo.length; i += 90) {
    const part = todo.slice(i, i + 90);
    console.log(`  road to Sebring ${i + part.length}/${todo.length}`);
    (
      await osrmKm(
        part.map(c => [c[2], c[3]]),
        [seb]
      )
    ).forEach((row, j) => (cache[key(part[j])] = row[0]));
    save();
  }
  save();
  // 2) nearest large airport: straight line ×1.3 (typical road detour; short leg, OSRM not worth it)
  const rows = cities.map(c => {
    let best = big[0],
      km = Infinity;
    for (const a of big) {
      const d = gcKm([c[2], c[3]], [a[0], a[1]]);
      if (d < km) ((best = a), (km = d));
    }
    return [c[0], c[1], c[2], c[3], cache[key(c)] || 0, best[2], Math.round(km * 1.3), c[5]];
  });
  const out = join(WEB, 'cities.js');
  write(out, 'CITIES', {c: rows, mco: cache.mco});
  console.log(
    `${rows.length} cities (${rows.filter(r => r[4]).length} with a road to Sebring) -> ${out} (${kb(out)} KB)`
  );
}

// ---------- real terrain around the circuit ----------
const CIRCUIT_REL = '7003292', // OSM relation type=circuit "Sebring International Raceway"
  LAT0 = 27.455,
  LON0 = -81.35,
  MX = 111320 * Math.cos(rad(LAT0)), // metres per degree (local equirectangular)
  MY = 110574,
  HALF = 1000, // the mesh covers the scene [-HALF, HALF]² with GRID×GRID vertices
  GRID = 161,
  ORTHO = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export', // USGS/USDA NAIP, public domain
  GRASS = [
    [84, 140, 50],
    [98, 150, 56],
    [118, 156, 64],
    [142, 160, 82]
  ], // grass, from bright green to dry
  FOREST = [46, 92, 38],
  SAND = [196, 180, 128],
  WATER = [52, 98, 124],
  ASPHALT = [72, 75, 80],
  RUNWAY = [56, 58, 62],
  CONCRETE = [150, 150, 144],
  DIRT = [160, 138, 96],
  ROAD_W: Record<string, number> = {
    primary: 11,
    secondary: 9,
    tertiary: 8,
    tertiary_link: 6,
    unclassified: 6,
    residential: 6,
    service: 4,
    raceway: 12,
    track: 3
  }, // width in metres if OSM doesn't say
  BUILD_COLS = ['#ddd8cc', '#cfd2d6', '#bdb5a6', '#e6e2da', '#a84a3c'],
  EXT = 3072, // tiled ground: [-EXT, EXT]², 5-level pyramid of 512 px (leaf ≈ 0.75 units/px)
  TILE = 512,
  LEVELS = 5;

// complex numbers as [re, im]: x = east, im = south (same as the scene)
type C = [number, number];
const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]],
  sub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]],
  mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  div = (a: C, b: C): C => {
    const d = b[0] ** 2 + b[1] ** 2;
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
  },
  conj = (a: C): C => [a[0], -a[1]],
  abs = (a: C) => Math.hypot(a[0], a[1]),
  dist = (a: C, b: C) => Math.hypot(a[0] - b[0], a[1] - b[1]),
  mean = (p: C[]): C => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length],
  nearest = (p: C, l: C[]) => Math.min(...l.map(q => dist(p, q)));

/** Evenly spaced points of the TRACK path in web/src/track.ts (absolute M, L, Q, Z only). */
function trackSvgPoints(n = 400) {
  const m = readFileSync(join(ROOT, 'web/src/track.ts'), 'utf8').match(/const TRACK =\s*'([^']+)'/);
  if (!m) throw new Error('const TRACK not found in web/src/track.ts');
  const tok = m[1].match(/[MLQZ]|-?[\d.]+/g)!,
    pts: C[] = [];
  let cur: C = [0, 0];
  for (let i = 0; i < tok.length;) {
    const c = tok[i];
    if (c === 'M' || c === 'L') {
      cur = [+tok[i + 1], +tok[i + 2]];
      pts.push(cur);
      i += 3;
    } else if (c === 'Q') {
      const ctl: C = [+tok[i + 1], +tok[i + 2]],
        end: C = [+tok[i + 3], +tok[i + 4]];
      for (let k = 1; k <= 16; k++) {
        const t = k / 16,
          a = (1 - t) ** 2,
          b = 2 * (1 - t) * t,
          d = t * t;
        pts.push([a * cur[0] + b * ctl[0] + d * end[0], a * cur[1] + b * ctl[1] + d * end[1]]);
      }
      cur = end;
      i += 5;
    } else if (c === 'Z') i++;
    else throw new Error(`unsupported SVG command: ${c}`);
  }
  return resample(pts, n).map(p => sub(p, [425, 345])); // same coordinates as PTS in the game
}

/** n evenly spaced points along a closed ring. */
function resample(pts: C[], n: number) {
  const ring = [...pts, pts[0]],
    seg = pts.map((p, i) => dist(p, ring[i + 1])),
    total = seg.reduce((a, b) => a + b, 0),
    out: C[] = [];
  let k = 0,
    acc = 0;
  for (let j = 0; j < n; j++) {
    const s = (j * total) / n;
    while (acc + seg[k] < s) acc += seg[k++];
    const t = seg[k] ? (s - acc) / seg[k] : 0;
    out.push(add(ring[k], [(ring[k + 1][0] - ring[k][0]) * t, (ring[k + 1][1] - ring[k][1]) * t]));
  }
  return out;
}

/** Finds c, t, mirror such that b ≈ c·a + t (complex: rotation + scale), trying start and direction. */
function fitSimilarity(a: C[], b: C[]) {
  const n = a.length;
  let best = {err: Infinity, c: [0, 0] as C, t: [0, 0] as C, mirror: false};
  for (const mirror of [false, true]) {
    const aa = mirror ? a.map(conj) : a,
      ma = mean(aa),
      ac = aa.map(p => sub(p, ma)),
      na = ac.reduce((s, p) => s + abs(p) ** 2, 0);
    for (const bb of [b, [...b].reverse()])
      for (let sh = 0; sh < n; sh++) {
        const bs = [...bb.slice(sh), ...bb.slice(0, sh)],
          mb = mean(bs);
        let c: C = [0, 0];
        for (let i = 0; i < n; i++) c = add(c, mul(conj(ac[i]), sub(bs[i], mb)));
        c = [c[0] / na, c[1] / na];
        let err = 0;
        for (let i = 0; i < n; i++) err += dist(add(mul(c, ac[i]), mb), bs[i]) ** 2;
        if (err < best.err) best = {err, c, t: sub(mb, mul(c, ma)), mirror};
      }
  }
  return {...best, rms: Math.sqrt(best.err / n)};
}

/** OpenStreetMap XML (one element per line, as Overpass writes it). */
type Way = {id: string; nds: string[]; tags: Record<string, string>; members: string[]};
function parseOsm(file: string) {
  const ent: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"},
    attrs = (s: string) =>
      Object.fromEntries(
        [...s.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [
          m[1],
          m[2].replace(/&(\w+|#\d+);/g, (_, e) => (e[0] === '#' ? String.fromCharCode(+e.slice(1)) : ent[e]))
        ])
      ),
    nodes = new Map<string, {lat: number; lon: number}>(),
    ways = new Map<string, Way>(),
    rels = new Map<string, Way>();
  let cur: Way | null = null;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*<(\/?)(\w+)\s*(.*?)\/?>\s*$/);
    if (!m) continue;
    const [, close, tag, rest] = m,
      a = attrs(rest);
    if (close) cur = tag === 'way' || tag === 'relation' ? null : cur;
    else if (tag === 'node') nodes.set(a.id, {lat: +a.lat, lon: +a.lon});
    else if (tag === 'way' || tag === 'relation') {
      cur = {id: a.id, nds: [], tags: {}, members: []};
      (tag === 'way' ? ways : rels).set(a.id, cur);
      if (rest.endsWith('/')) cur = null;
    } else if (cur && tag === 'nd') cur.nds.push(a.ref);
    else if (cur && tag === 'member') cur.members.push(a.ref);
    else if (cur && tag === 'tag') cur.tags[a.k ?? ''] = a.v ?? '';
  }
  return {nodes, ways, rels};
}

async function buildTerrain() {
  const osm = parseOsm(join(RAW, 'osm/sebring.osm')),
    nodes = new Map<string, C>(),
    ways = [...osm.ways.values()];
  for (const [id, {lat, lon}] of osm.nodes) nodes.set(id, [(lon - LON0) * MX, -(lat - LAT0) * MY]); // metres
  const wayPts = (w: Way) => w.nds.filter(r => nodes.has(r)).map(r => nodes.get(r)!);

  // 1) real circuit chaining the relation's ways
  let loop: C[] = [];
  for (const ref of osm.rels.get(CIRCUIT_REL)!.members) {
    let p = wayPts(osm.ways.get(ref)!);
    if (loop.length && dist(p[p.length - 1], loop[loop.length - 1]) < dist(p[0], loop[loop.length - 1]))
      p = p.reverse();
    loop = loop.concat(loop.length ? p.slice(1) : p);
  }
  const a = trackSvgPoints(),
    {c, t, mirror, rms} = fitSimilarity(a, resample(loop, a.length)),
    scale = abs(c),
    length = loop.slice(1).reduce((s, q, i) => s + dist(q, loop[i]), 0);
  console.log(
    `OSM circuit ${length.toFixed(0)} m · scale ${scale.toFixed(3)} m/unit · rotation ` +
      `${((Math.atan2(c[1], c[0]) * 180) / Math.PI).toFixed(1)}° · mirror ${mirror} · mean error ${rms.toFixed(0)} m`
  );
  const toScene = (m: C) => {
      const s = div(sub(m, t), c);
      return mirror ? conj(s) : s;
    },
    toMetres = (s: C) => add(mul(c, mirror ? conj(s) : s), t),
    lonLat = (m: C) => [LON0 + m[0] / MX, LAT0 - m[1] / MY];

  // 2) Terrarium elevation: mosaic of the downloaded tiles
  const xs = X1 - X0 + 1,
    mosaic = img(256 * xs, 256 * (Y1 - Y0 + 1));
  for (const [x, y] of TERRAIN_TILES)
    paste(mosaic, await read(join(RAW, `terrain/${Z}_${x}_${y}.png`)), 256 * (x - X0), 256 * (y - Y0));
  const elev = (m: C) => {
    const [lon, lat] = lonLat(m),
      fx = Math.min(Math.max(((lon + 180) / 360) * 2 ** Z - X0, 0) * 256, mosaic.w - 1.001), // outside the mosaic: edge
      fy = Math.min(
        Math.max(((1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2) * 2 ** Z - Y0, 0) * 256,
        mosaic.h - 1.001
      ),
      x0 = Math.floor(fx),
      y0 = Math.floor(fy),
      u = fx - x0,
      v = fy - y0,
      h = (x: number, y: number) => {
        const p = (y * mosaic.w + x) * 3;
        return mosaic.d[p] * 256 + mosaic.d[p + 1] + mosaic.d[p + 2] / 256 - 32768;
      };
    return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
  };
  const base = a.map(p => elev(toMetres(p))).sort((p, q) => p - q)[a.length >> 1],
    trackDense = a.filter((_, i) => i % 2 === 0),
    hs: number[] = [];
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const s: C = [-HALF + (2 * HALF * i) / (GRID - 1), -HALF + (2 * HALF * j) / (GRID - 1)],
        d = nearest(s, trackDense),
        edge = Math.min(HALF - Math.abs(s[0]), HALF - Math.abs(s[1])),
        k = Math.min(Math.max((d - 30) / 60, 0), 1) * Math.min(edge / 150, 1); // flat next to the track and at the edge
      hs.push(rd((elev(toMetres(s)) - base) * k, 1));
    }

  // 3) real layout in scene coordinates, with the start and direction of the game's TRACK
  let ls = resample(loop.map(toScene), 3600);
  const closest = (p: C) => ls.reduce((b, q, k) => (dist(q, p) < dist(ls[b], p) ? k : b), 0),
    k0 = closest(a[0]);
  ls = [...ls.slice(k0), ...ls.slice(0, k0)];
  if (closest(a[Math.floor(a.length / 20)]) > ls.length / 2) ls = [ls[0], ...ls.slice(1).reverse()];
  const real = resample(ls, 900),
    pit = ways.find(w => Object.values(w.tags).includes('Pit Lane'))!,
    flat = (pts: C[]) => pts.flatMap(p => [rd(p[0], 1), rd(p[1], 1)]);

  // 4) aerial photo (USGS NAIP) warped to the scene. Never shown: it only says where there is forest, dry grass or sand
  async function ortho(name: string, half: number, pxOut: number, mPerPx: number) {
    const corners = [-half, half].flatMap(x => [-half, half].map(y => lonLat(toMetres([x, y])))),
      lo0 = Math.min(...corners.map(p => p[0])),
      lo1 = Math.max(...corners.map(p => p[0])),
      la0 = Math.min(...corners.map(p => p[1])),
      la1 = Math.max(...corners.map(p => p[1])),
      w = Math.round(((lo1 - lo0) * MX) / mPerPx),
      h = Math.round(((la1 - la0) * MY) / mPerPx),
      n = Math.ceil(Math.max(w, h) / 2048), // the server gives at most ~2048 px per request: n×n tiles
      tw = Math.ceil(w / n),
      th = Math.ceil(h / n),
      url = (b: number[], w: number, h: number) =>
        `${ORTHO}?bbox=${b.join(',')}&bboxSR=4326&imageSR=4326&size=${w},${h}&format=jpg&f=image`,
      photo = img(tw * n, th * n),
      ref = join(RAW, `ortho/${name}_ref.jpg`); // whole photo at lower resolution: each tile is matched to it
    // (the server stretches the colour on each request)
    if (n > 1 && !(await download(url([lo0, la0, lo1, la1], Math.floor(w / n), Math.floor(h / n)), ref)))
      throw new Error('No aerial photo: run it again');
    const R = n > 1 ? await read(ref) : null;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const src = join(RAW, `ortho/${name}_${mPerPx.toFixed(2)}_${i}_${j}.jpg`),
          b = [lo0 + ((lo1 - lo0) * i) / n, la1 - ((la1 - la0) * (j + 1)) / n, lo0 + ((lo1 - lo0) * (i + 1)) / n];
        if (!(await download(url([...b, la1 - ((la1 - la0) * j) / n], tw, th), src)))
          throw new Error('No aerial photo: run it again');
        const tl = await load(sharp(src).resize(tw, th, {fit: 'fill'}));
        if (R) {
          const x0 = Math.floor((R.w * i) / n),
            y0 = Math.floor((R.h * j) / n),
            A = stats(tl),
            B = stats(crop(R, x0, y0, Math.floor((R.w * (i + 1)) / n) - x0, Math.floor((R.h * (j + 1)) / n) - y0));
          for (let p = 0; p < tl.d.length; p++) {
            const k = p % 3;
            tl.d[p] = Math.max(0, Math.min(255, ((tl.d[p] - A.mean[k]) * B.sd[k]) / A.sd[k] + B.mean[k]));
          }
        }
        paste(photo, tl, i * tw, j * th);
      }
    // output pixel -> photo pixel (affine: three points are enough), sampled bilinearly
    const f = (u: number, v: number) => {
        const [lon, lat] = lonLat(toMetres([-half + (2 * half * u) / pxOut, -half + (2 * half * v) / pxOut]));
        return [((lon - lo0) / (lo1 - lo0)) * photo.w, ((la1 - lat) / (la1 - la0)) * photo.h];
      },
      o = f(0, 0),
      ex = f(1, 0),
      ey = f(0, 1),
      out = img(pxOut, pxOut);
    for (let y = 0; y < pxOut; y++)
      for (let x = 0; x < pxOut; x++) {
        const X = o[0] + (ex[0] - o[0]) * (x + 0.5) + (ey[0] - o[0]) * (y + 0.5) - 0.5,
          Y = o[1] + (ex[1] - o[1]) * (x + 0.5) + (ey[1] - o[1]) * (y + 0.5) - 0.5,
          x0 = Math.floor(X),
          y0 = Math.floor(Y);
        if (x0 < 0 || y0 < 0 || x0 + 1 >= photo.w || y0 + 1 >= photo.h) continue;
        const u = X - x0,
          v = Y - y0,
          p = (y0 * photo.w + x0) * 3,
          q = p + photo.w * 3;
        for (let k = 0; k < 3; k++)
          out.d[(y * pxOut + x) * 3 + k] =
            (photo.d[p + k] * (1 - u) + photo.d[p + 3 + k] * u) * (1 - v) +
            (photo.d[q + k] * (1 - u) + photo.d[q + 3 + k] * u) * v;
      }
    return out;
  }

  const isWood = (r: number, g: number, b: number) => g >= r && g > b + 6 && r + g + b < 260; // tree crowns: dark green

  // 5) ground painted with our own palette (Pocket Pilots look), no photo: classes + OSM
  async function natural(ph: Img, px: number, gain = [1, 1, 1]) {
    // grass, sand and forest painted with the palette, classes taken from the photo
    const tint = (c: number[], g = gain) => c.map((v, k) => Math.min(255, Math.round(v * g[k]))),
      m = px / 4, // classes are taken at 1/4 and smoothed when upscaled: soft patches, pixelated edges
      small = box(ph, m, m),
      dry = img(m, m, 1),
      wood = img(m, m, 1),
      sand = img(m, m, 1);
    for (let p = 0; p < m * m; p++) {
      const [r, g, b] = small.d.subarray(p * 3, p * 3 + 3);
      wood.d[p] = 255 * +isWood(r, g, b);
      sand.d[p] = 255 * +(r > g + 6 && r + g + b > 450);
      dry.d[p] = Math.max(0, Math.min(255, Math.trunc(((r + g + b) / 3 - 95) * 3.5)));
    }
    const up = (im: Img) =>
        load(
          toSharp(im)
            .resize(px, px, {kernel: 'linear'})
            .blur((px / m) * 0.9),
          1
        ),
      [D, S, W] = await Promise.all([up(dry), up(sand), up(wood)]),
      grass = GRASS.map(c => tint(c)), // 4 grass tones, from bright green to dry grass
      sandC = tint(SAND, Array(3).fill(gain.reduce((s, v) => s + v) / 3)),
      forest = tint(FOREST),
      out = img(px, px);
    for (let p = 0; p < px * px; p++)
      out.d.set(W.d[p] > 100 ? forest : S.d[p] > 120 ? sandC : grass[Math.min(3, D.d[p] >> 6)], p * 3);
    return out;
  }

  async function paint(half: number, px: number, ph: Img, gain: number[]) {
    // real colours: grass and forest are tinted with the gain that matches them to the surrounding Blue Marble (the globe);
    // sand is only darkened, so it doesn't turn pink
    let im = await natural(ph, px, gain);
    const k = px / (2 * half), // pixels per scene unit
      km = k / scale, // pixels per metre
      P = (pts: C[]) =>
        pts
          .map(toScene)
          .map(q => `${((q[0] + half) * k).toFixed(1)},${((q[1] + half) * k).toFixed(1)}`)
          .join(' '),
      rgb = (c: number[]) => `rgb(${c})`,
      svg = (body: string) =>
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" shape-rendering="crispEdges" fill="none" stroke-linejoin="round">${body}</svg>`
        ),
      draw = async (body: string) => (im = await load(toSharp(im).composite([{input: svg(body), top: 0, left: 0}]))),
      lines: [number, number[], number, C[], boolean][] = [],
      polys: [number, number[], C[]][] = [];
    for (const w of ways) {
      const tg = w.tags,
        pts = wayPts(w);
      if (pts.length < 2) continue;
      const closed = pts.length > 3 && pts[0] === pts[pts.length - 1],
        wm = /^\d+(\.\d*)?$/.test(tg.width ?? '') ? +tg.width : null;
      if (closed && (tg.natural === 'water' || tg.landuse === 'reservoir' || tg.landuse === 'basin'))
        polys.push([0, WATER, pts]);
      else if (closed && (tg.aeroway === 'apron' || 'area:highway' in tg)) polys.push([1, CONCRETE, pts]);
      else if (closed && tg.amenity === 'parking') polys.push([1, ASPHALT, pts]);
      else if ((tg.aeroway === 'runway' || tg.aeroway === 'taxiway') && !closed) {
        const rw = tg.aeroway === 'runway';
        lines.push([rw ? 3 : 2, rw ? RUNWAY : ASPHALT, wm ?? (rw ? 45 : 18), pts, rw]);
      } else if (
        tg.highway === 'raceway' &&
        pts.every(
          q =>
            nearest(
              toScene(q),
              real.filter((_, i) => i % 4 === 0)
            ) < 9
        )
      )
        continue; // the main track is already drawn by the game in 3D
      else if (tg.highway in ROAD_W)
        lines.push([2, tg.highway === 'track' ? DIRT : ASPHALT, wm ?? ROAD_W[tg.highway], pts, false]);
    }
    polys.sort((p, q) => p[0] - q[0]);
    lines.sort((p, q) => p[0] - q[0]);
    await draw(
      polys.map(([, col, pts]) => `<polygon points="${P(pts)}" fill="${rgb(col)}"/>`).join('') +
        lines
          .map(
            ([, col, wd, pts]) =>
              `<polyline points="${P(pts)}" stroke="${rgb(col)}" stroke-width="${Math.max(1, Math.round(wd * km))}"/>`
          )
          .join('')
    );
    // fine per-pixel grain: the ground reads as pixels in the game (no big patches: they made dark and pale blotches)
    for (let p = 0; p < px * px; p++) {
      const n = Math.round(5 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()));
      for (let k = 0; k < 3; k++) im.d[p * 3 + k] = Math.max(0, Math.min(255, im.d[p * 3 + k] + n));
    }
    const dash = 30 * km; // dashed white runway centreline
    await draw(
      lines
        .filter(l => l[4])
        .map(
          ([, , , pts]) =>
            `<polyline points="${P(pts)}" stroke="rgb(232,232,228)" stroke-width="${Math.max(1, Math.round(1.2 * km))}" stroke-dasharray="${dash} ${dash}"/>`
        )
        .join('')
    );
    return im;
  }

  // a single ground painted at leaf resolution, cut into a pyramid: web/public/ground/<level>_<column>_<row>.jpg
  // (level 0 = everything in one tile; the game loads only those near the camera, more detail the closer)
  const full = TILE * 2 ** (LEVELS - 1),
    ph = await ortho('sebring_all', EXT, full, (scale * 2 * EXT) / full),
    gain = await globeGain(await natural(ph, 1024));
  console.log('Ground tone matched to the Blue Marble: R/G/B gain ' + gain.map(g => g.toFixed(2)).join(' / '));
  const ground = await paint(EXT, full, ph, gain),
    dir = join(WEB, 'ground');
  rmSync(dir, {recursive: true, force: true});
  mkdirSync(dir);
  for (let lv = 0; lv < LEVELS; lv++) {
    const n = 2 ** lv,
      im = n * TILE === full ? ground : box(ground, n * TILE, n * TILE);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        await jpeg(crop(im, i * TILE, j * TILE, TILE, TILE), join(dir, `${lv}_${i}_${j}.jpg`), 85, '4:4:4');
  }

  // 6) extruded OSM buildings, colours from a short palette (light grey hangars)
  const inside = (pts: C[]) => pts.map(toScene).some(s => Math.abs(s[0]) < EXT && Math.abs(s[1]) < EXT),
    real3 = real.filter((_, i) => i % 3 === 0),
    nearTrack = (pts: C[]) => pts.some(p => nearest(toScene(p), real3) < 10),
    num = (s = '') => (/^\d+(\.\d*)?$/.test(s) ? +s : null),
    buildings: [number, string, number[]][] = [];
  for (const w of ways) {
    const tg = w.tags,
      pts = wayPts(w);
    if (!('building' in tg || tg.aeroway === 'hangar') || pts.length < 4 || !inside(pts)) continue;
    if (pts[0] !== pts[pts.length - 1] || nearTrack(pts)) continue;
    const hm =
        num(tg.height?.split(/\s+/)[0]) ??
        (/^\d+$/.test(tg['building:levels'] ?? '') ? 3.2 * +tg['building:levels'] : tg.aeroway === 'hangar' ? 9 : 5),
      col = tg.aeroway === 'hangar' ? '#c4c9d0' : BUILD_COLS[+w.id % BUILD_COLS.length];
    buildings.push([rd(hm / scale, 1), col, flat(pts.map(toScene))]);
  }

  // 7) trees where the photo is dark green (crowns), on an 8-unit grid over the whole ground
  const step = 8,
    m = (2 * EXT) / step,
    small = box(ph, m, m),
    real6 = real.filter((_, i) => i % 6 === 0),
    trees: number[] = [];
  for (let j = 0; j < m; j++)
    for (let i = 0; i < m; i++) {
      const x = -EXT + (i + 0.5) * step,
        y = -EXT + (j + 0.5) * step,
        p = (j * m + i) * 3;
      if (
        isWood(small.d[p], small.d[p + 1], small.d[p + 2]) &&
        (Math.max(Math.abs(x), Math.abs(y)) > HALF + 50 || nearest([x, y], real6) > 16)
      )
        trees.push(Math.round(x), Math.round(y));
    }

  const out = join(WEB, 'terrain.js'),
    geo = (s: C) => {
      const [lon, lat] = lonLat(toMetres(s));
      return [lat, lon];
    },
    g0 = geo([0, 0]), // scene -> lat/lon (affine): origin and degrees per unit in x and z
    gx = geo([1, 0]),
    gz = geo([0, 1]);
  write(out, 'TERRAIN', {
    scale: rd(scale, 4),
    half: HALF,
    far: EXT,
    tile: [LEVELS, TILE],
    grid: GRID,
    h: hs,
    loop: flat(real),
    tint: gain.map(g => rd(g, 3)),
    geo: [...g0, gx[0] - g0[0], gx[1] - g0[1], gz[0] - g0[0], gz[1] - g0[1]].map(v => rd(v, 9)),
    pit: flat(wayPts(pit).map(toScene)),
    buildings,
    trees
  });
  console.log(
    `${buildings.length} buildings, ${trees.length / 2} trees, elevation ` +
      `${Math.min(...hs).toFixed(1)}/${Math.max(...hs).toFixed(1)} m -> ${out} (${kb(out)} KB)`
  );
}

const [cmd, flag] = process.argv.slice(2),
  run = {
    fetch: () => fetchAll(flag === '--force'),
    terrain: buildTerrain,
    airports: async () => buildAirports(),
    cities: buildCities,
    earth: buildEarth
  }[cmd ?? ''];
if (!run) throw new Error('usage: npm run data -- fetch [--force] | terrain | airports | cities | earth');
await run();
