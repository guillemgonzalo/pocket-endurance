import * as THREE from 'three';
import {
  $,
  CIRCUIT,
  ICON,
  KM,
  SEB,
  apFrom,
  apTo,
  cargoAt,
  esc,
  fmt,
  fromAps,
  nearTown,
  toAps,
  tripLeg,
  type Base,
  type LatLon,
  legEnds,
  road as routeOf,
  roadsOf
} from './data';
import {G, hm, intro, showroom, persist, save} from './save';
import {garageDrag, garageZoom} from './garage';
import {resetSite, siteDrag, siteHover, sitePick, siteTurn, siteView, siteZoom} from './site';
import {TER, cam, gcam, globe, renderer, rnd} from './track';
import {TV_ZOOM, VC, holdTV, tvOf, viewOffset} from './main';
import {TURN, keep, kept} from './cams';
/* ================= 3D: world map (globe) =================
   Imagery: NASA Blue Marble (web/public/earth.jpg + tiles web/public/earth/). Coastlines and borders: Natural Earth 1:50m (web/public/world.js). Airports: OurAirports (web/public/airports.js).
   Level of detail: as you zoom in, tier 1 and 2 airports and more labels appear (those that don't overlap). */
const GR = 100,
  FS = (GR * Math.PI) / 180,
  gGroup = new THREE.Group();
globe.add(gGroup); // FS: units per degree on the globe surface
const MAP = Object.assign(
  {ap: 'all', borders: true, names: true, route: true},
  JSON.parse(localStorage.getItem('pe-map') || '{}')
);
const mapView = {zoom: 1, open: false};
const TIER_ZOOM = [1, 2.2, 4]; // zoom from which each airport tier (and city kind: country capital, state capital, rest) shows
const ll = (lat: number, lon: number, r = GR) => {
  const phi = ((90 - lat) * Math.PI) / 180,
    th = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};
const P = (lat: number, lon: number, alt = 0) => ll(lat, lon, GR * (1 + alt));
/* pixel-art map: each Blue Marble cell is a sharp square. Zooming out, cells group 2×2 per level (own mipmap chain, nearest filtering);
   borders are drawn one cell wide on every level, so they are as chunky as the map. MIP_BIAS: a cell is ≥ 2^MIP_BIAS render pixels */
const MIP_BIAS = 1,
  BORDER = '#46f07a',
  imgLoader = new THREE.ImageLoader();
let borderBox: number[][] | null = null; // [lon min, lon max, lat min, lat max] of each border line
function pixTex(img: HTMLImageElement | HTMLCanvasElement, lon0: number, lat1: number, degW: number, degH: number) {
  // img covers lon0 → lon0 + degW, lat1 → lat1 − degH
  const tex = new THREE.Texture();
  borderBox ||= WORLD.borders.map(l => {
    let x0 = 1e9,
      x1 = -1e9,
      y0 = 1e9,
      y1 = -1e9;
    for (const [x, y] of l) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    return [x0, x1, y0, y1];
  });
  const lines = MAP.borders
    ? WORLD.borders
        .map((l, i) => [l, borderBox![i]] as const)
        .filter(([, b]) => b[1] >= lon0 && b[0] <= lon0 + degW && b[3] >= lat1 - degH && b[2] <= lat1) // only lines on this image
    : [];
  let src = img,
    w = img.width,
    h = img.height;
  for (;;) {
    const clean = document.createElement('canvas'),
      out = document.createElement('canvas');
    clean.width = out.width = w;
    clean.height = out.height = h;
    clean.getContext('2d', {willReadFrequently: true})!.drawImage(src, 0, 0, w, h); // CPU canvas: fast getImageData
    src = clean; // each level from the one above, without borders (≈ 2×2 average)
    const g = out.getContext('2d')!,
      kx = w / degW,
      ky = h / degH,
      d = clean.getContext('2d')!.getImageData(0, 0, w, h),
      px = d.data;
    const nw = Array.from({length: h}, (_, y) =>
      Math.max(1, Math.round(w * Math.cos(((lat1 - (y + 0.5) / ky) * Math.PI) / 180)))
    ); // cells per row: on the globe a cell is as wide as it is tall, also near the poles
    for (let y = 0; y < h; y++)
      if (nw[y] < w)
        for (let b = 0; b < nw[y]; b++) {
          // merge each row into those cells (average colour)
          const a = (y * w + Math.floor((b * w) / nw[y])) * 4,
            z = (y * w + Math.floor(((b + 1) * w) / nw[y])) * 4;
          if (z - a === 4) continue; // one pixel: nothing to merge
          let r = 0,
            gr = 0,
            bl = 0;
          for (let i = a; i < z; i += 4) {
            r += px[i];
            gr += px[i + 1];
            bl += px[i + 2];
          }
          const n = (z - a) / 4;
          r /= n;
          gr /= n;
          bl /= n;
          for (let i = a; i < z; i += 4) {
            px[i] = r;
            px[i + 1] = gr;
            px[i + 2] = bl;
          }
        }
    g.putImageData(d, 0, 0);
    g.fillStyle = BORDER;
    const cell = (x: number, y: number) => {
      if (y < 0 || y >= h) return;
      const n = nw[y],
        b = Math.floor((x * n) / w),
        x0 = Math.floor((b * w) / n);
      g.fillRect(x0, y, Math.floor(((b + 1) * w) / n) - x0, 1);
    };
    for (const [full, [x0, x1, y0, y1]] of lines) {
      // per level: no islands smaller than 8 cells, points at least 2 cells apart (no green blobs when zoomed out)
      if ((x1 - x0) * kx < 8 && (y1 - y0) * ky < 8) continue;
      const line = [full[0]];
      for (const q of full) {
        const l = line[line.length - 1];
        if (Math.abs(q[0] - l[0]) * kx >= 2 || Math.abs(q[1] - l[1]) * ky >= 2) line.push(q);
      }
      if (line[line.length - 1] !== full[full.length - 1]) line.push(full[full.length - 1]);
      for (let i = 1; i < line.length; i++) {
        const [ax, ay] = line[i - 1],
          [bx, by] = line[i];
        if (Math.abs(ax - bx) > 180) continue;
        const x0 = (ax - lon0) * kx,
          y0 = (lat1 - ay) * ky,
          x1 = (bx - lon0) * kx,
          y1 = (lat1 - by) * ky;
        if (Math.max(x0, x1) < 0 || Math.min(x0, x1) >= w || Math.max(y0, y1) < 0 || Math.min(y0, y1) >= h) continue;
        const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) || 1; // one cell per step, no antialiasing
        for (let j = 0; j <= n; j++) cell(Math.floor(x0 + ((x1 - x0) * j) / n), Math.floor(y0 + ((y1 - y0) * j) / n));
      }
    }
    tex.mipmaps.push(out);
    if (w === 1 && h === 1) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  tex.image = tex.mipmaps[0];
  tex.generateMipmaps = false;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapNearestFilter;
  tex.needsUpdate = true;
  return tex;
}
function pixMat(tex: THREE.Texture | null, lat0 = -90, degH = 180) {
  // lat0: latitude at the bottom of the texture
  const m = new THREE.MeshBasicMaterial({map: tex});
  m.onBeforeCompile = sh => {
    // detail level from the size of a cell (merged near the poles, see pixTex), not of a texel squeezed by the projection
    sh.uniforms.pLat = {value: new THREE.Vector2(lat0, degH)};
    sh.fragmentShader =
      'uniform vec2 pLat;\n' +
      sh.fragmentShader.replace(
        '#include <map_fragment>',
        THREE.ShaderChunk.map_fragment.replace(
          'texture2D( map, vUv )',
          `textureLod( map, vUv, log2( max( 1e-4, max( length( vec2( dFdx( vUv.x ), dFdy( vUv.x ) ) * float( textureSize( map, 0 ).x ) * cos( radians( pLat.x + vUv.y * pLat.y ) ) ),
        length( vec2( dFdx( vUv.y ), dFdy( vUv.y ) ) * float( textureSize( map, 0 ).y ) ) ) ) ) + ${MIP_BIAS.toFixed(1)} )`
        )
      );
  };
  return m;
}
const earthMat = pixMat(null);
let earthFailed = false;
// the globe is white until the first texture is painted; detail tiles: null while loading. A failed download doesn't block the game
export const earthReady = () => (!!earthMat.map || earthFailed) && ![...detail.values()].includes(null);
export function paintEarth() {
  // whole-planet texture (background) and detail tiles, again (borders on/off)
  imgLoader.load(
    'earth.jpg',
    img => {
      if (earthMat.map) earthMat.map.dispose();
      earthMat.map = pixTex(img, -180, 90, 360, 180);
      earthMat.needsUpdate = true;
    },
    undefined,
    () => (earthFailed = true)
  );
  [...detail.keys()].forEach(dropTile);
}
/* detail when zooming in: 22.5° tiles from the 21600 px Blue Marble (web/public/earth/<row>_<col>.jpg), only the visible ones */
const DET = 22.5,
  detail = new Map<string, any>();
function tileMesh(r: number, c: number, tex: THREE.Texture) {
  const d = (DET * Math.PI) / 180;
  const g = new THREE.SphereGeometry(GR * 1.0004, 24, 24, c * d, d, r * d, d); // phi = lon + 180°, theta = 90° − lat, like ll()
  return new THREE.Mesh(g, pixMat(tex, 90 - (r + 1) * DET, DET));
}
function dropTile(k: string) {
  const m = detail.get(k);
  detail.delete(k);
  if (m) {
    gGroup.remove(m);
    m.geometry.dispose();
    m.material.map.dispose();
    m.material.dispose();
  }
}
let tileQ: [string, HTMLImageElement][] = []; // downloaded tiles, built one per frame (pixTex takes a few tens of ms)
function updateDetail() {
  const want: [number, string][] = [];
  if (mapView.zoom >= 1.8) {
    const [la, lo] = centerLatLon(),
      rad = 150 / mapView.zoom + 16;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 16; c++) {
        const tla = 90 - (r + 0.5) * DET,
          tlo = -180 + (c + 0.5) * DET;
        const dist = KM({lat: la, lon: lo}, {lat: tla, lon: tlo}) / 111.2;
        if (dist < rad) want.push([dist, r + '_' + c]);
      }
  }
  want.sort((x, y) => x[0] - y[0]);
  const keep = new Set(want.slice(0, 20).map(w => w[1])),
    near = new Set(want.slice(0, 28).map(w => w[1]));
  // load the 20 nearest, drop past the 28 nearest: turning back and forth doesn't rebuild the same tiles.
  // ponytail: max. 28 tiles in memory (≈ 270 MB of GPU)
  for (const k of [...detail.keys()]) if (!near.has(k) || (!keep.has(k) && !detail.get(k))) dropTile(k);
  tileQ = tileQ.filter(([k]) => detail.get(k) === null);
  const q = tileQ.shift();
  if (q) {
    const [k, img] = q,
      [r, c] = k.split('_').map(Number),
      m = tileMesh(r, c, pixTex(img, -180 + c * DET, 90 - r * DET, DET, DET));
    detail.set(k, m);
    gGroup.add(m);
  }
  for (const k of keep)
    if (!detail.has(k)) {
      detail.set(k, null);
      imgLoader.load(
        `earth/${k}.jpg`,
        img => detail.get(k) === null && tileQ.push([k, img]),
        undefined,
        () => detail.get(k) === null && detail.set(k, false)
      ); // failed: not loading any more, no retry
    }
}
const glowMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  vertexShader:
    'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader:
    'varying vec3 vN; void main(){ float i = pow(clamp(-vN.z / 0.33, 0.0, 1.0), 3.0); gl_FragColor = vec4(0.35, 0.6, 1.0, 1.0) * i; }'
}); // vN.z: 0 at the outer edge, ≈ −0.33 next to the planet
const hazeMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending, // light blue haze over the planet's edge
  vertexShader:
    'varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader:
    'varying vec3 vN; varying vec3 vP; void main(){ float i = pow(1.0 - clamp(dot(vN, normalize(-vP)), 0.0, 1.0), 4.0); gl_FragColor = vec4(0.4, 0.65, 1.0, 1.0) * i * 0.9; }'
});
{
  const sp = [];
  for (let i = 0; i < 1600; i++) {
    const v = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize().multiplyScalar(2500);
    sp.push(v.x, v.y, v.z);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  globe.add(new THREE.Points(sg, new THREE.PointsMaterial({color: 0xffffff, size: 2, sizeAttenuation: false})));
}
const APS = AIRPORTS.ap,
  apDot = new THREE.PointsMaterial({color: 0xffffff, size: 3, sizeAttenuation: false});
let apPos: THREE.Vector3[] = [],
  tierPts: THREE.Points[] = [],
  routePts: THREE.Vector3[] = [],
  altPts: THREE.Vector3[][] = []; // the road routes not picked
export function buildMap() {
  gGroup.clear();
  gGroup.quaternion.identity();
  gGroup.add(
    new THREE.Mesh(new THREE.SphereGeometry(GR * 0.998, 96, 64), earthMat), // background (poles and tiles not loaded yet)
    new THREE.Mesh(new THREE.SphereGeometry(GR * 1.06, 64, 48), glowMat),
    new THREE.Mesh(new THREE.SphereGeometry(GR * 1.001, 64, 48), hazeMat)
  );
  [...detail.keys()].forEach(dropTile);
  apPos = APS.map(([la, lo]) => P(la, lo, 0.0006));
  tierPts = [0, 1, 2].map(t => {
    const g = new THREE.BufferGeometry().setFromPoints(apPos.filter((_, i) => APS[i][3] === t));
    const p = new THREE.Points(g, apDot);
    gGroup.add(p);
    return p;
  });
  buildRoute();
}
let routeKey = '',
  geomBusy = false;
function roadGeom(b: Base) {
  // real road route (OSRM, a single request per base; stored in the save)
  if (b.geom || geomBusy) return;
  geomBusy = true;
  fetch(
    `https://router.project-osrm.org/route/v1/driving/${b.lon},${b.lat};${SEB.lon},${SEB.lat}?overview=full&geometries=geojson`
  )
    .then(r => r.json())
    .then(d => {
      if (d.code === 'Ok' && save.base === b) {
        const c = d.routes[0].geometry.coordinates,
          k = Math.ceil(c.length / 400);
        b.geom = c
          .filter((_: unknown, i: number) => i % k === 0)
          .map(([lo, la]: number[]) => [+la.toFixed(3), +lo.toFixed(3)]);
        persist();
      }
    })
    .catch(() => {})
    .finally(() => {
      geomBusy = false;
      routeKey = '';
    });
}
export function buildRoute(recenter = true) {
  if (recenter) flyKey = '';
  const b: LatLon & {geom?: number[][]} = save.base || SEB,
    v1 = ll(b.lat, b.lon).normalize(),
    v2 = ll(SEB.lat, SEB.lon).normalize(),
    road = roadMode();
  routeKey = globeKey();
  routePts = [];
  altPts = [];
  if (road && save.base) roadGeom(save.base);
  const thin = (q: number[][]) => q.filter((_, i) => i % Math.ceil(q.length / 400) === 0), // ≤ 400 points
    pick = pickedRoad(), // the road route picked on the Transport step, else the one stored with the base
    pts = pick ? thin(pick.pts) : road && b.geom;
  if (road && pts)
    routePts = pts.concat([[SEB.lat, SEB.lon]]).map(([la, lo]: number[]) => P(la, lo, 0.0006)); // on the ground, along the road
  else
    for (let i = 0; i <= 64; i++) {
      // great-circle arc (plane, or road while the route arrives)
      const v = v1
          .clone()
          .lerp(v2, i / 64)
          .normalize(),
        lat = 90 - (Math.acos(v.y) * 180) / Math.PI,
        lon = (((Math.atan2(v.z, -v.x) * 180) / Math.PI + 360) % 360) - 180;
      routePts.push(P(lat, lon, 0.0015)); // flat on the ground, like the borders: no drift with the straight-down camera
    }
  if (pick) {
    const all = roadsOf(...legEnds(save.base!, 'road', 0));
    if (all && all !== 'wait')
      altPts = all.filter(q => q !== pick).map(q => thin(q.pts).map(([la, lo]) => P(la, lo, 0.0006)));
  }
  if (!recenter) return;
  if (!raceOn()) return faceGlobe(b.lat, b.lon); // picking the base: no route yet, the city in the middle
  const mid = v1.clone().add(v2).normalize(),
    mlat = 90 - (Math.acos(mid.y) * 180) / Math.PI,
    mlon = (((Math.atan2(mid.z, -mid.x) * 180) / Math.PI + 360) % 360) - 180;
  faceGlobe(mlat - 11, mlon); // route a bit above the middle
}
const pickedRoad = () => {
  const r = roadMode() && save.base ? routeOf(...legEnds(save.base, 'road', 0), G.rt[0]) : null;
  return r && r !== 'wait' ? r : null;
};
const globeKey = () => (roadMode() ? 'r' + (pickedRoad() ? 'p' + (G.rt[0] || 0) : save.base?.geom ? 'g' : '') : 'a');
const roadMode = () => !!(save.base && (G.trans ? G.trans.kind : G.mode) === 'road');
export const raceOn = () => G.phase !== 'paddock' || G.entered || G.step === 'entry'; // Sebring shows up once you choose the race
const picking = () => G.phase === 'paddock' && (G.step === 'base' || G.step === 'team'); // picking the base: the map shows cities, no airports
// at the circuit (arrived, racing, results): the globe shows only where we are (the car) and the base, no trip
const there = () => G.phase !== 'paddock' && G.phase !== 'trip';
// the leg the cargo is on as the trip goes (with its customs and delays), as the 3D map has it; before it leaves, the first
const legNow = () => {
  const T = G.trans;
  if (!T || there()) return '';
  const l = tripLeg();
  return l ? (l.road ? 'road' : 'air') : T.legs[0].kind;
};
/** The point of the route line where the cargo is: the nearest to it on its leg (the line is one arc by air, while the
    trip is truck, flight and truck), else by the trip's fraction. */
const cargoI = () => {
  const n = routePts.length - 1,
    c = G.phase === 'trip' ? cargoAt() : null;
  if (!c) return Math.round(cargoP() * n);
  const p = P(c.lat, c.lon);
  let best = 0,
    d = Infinity;
  routePts.forEach((q, i) => {
    const e = q.distanceToSquared(p);
    if (e < d) [d, best] = [e, i];
  });
  return best;
};
let cityPos: THREE.Vector3[] | null = null;
let cityOrder: number[] | null = null; // city indexes: country capitals, state capitals, the rest
const cargoP = () => (G.phase === 'trip' && G.trip ? G.trip.p : G.phase === 'arrived' ? 1 : 0);
function saveMap() {
  localStorage.setItem('pe-map', JSON.stringify(MAP));
}
/* drag to rotate the globe; wheel or pinch to zoom */
export let drag: {x: number; y: number; pan: boolean} | null = null;
const touches = new Map<number, {x: number; y: number}>();
/* zoom stops when each Blue Marble cell (21600 px: 1/60°, ≈ 1.85 km) is TEXEL_PX on screen: past that there is no more detail */
export const TEXEL_PX = 64,
  AMIN = 12, // units: some 20 m from the ground it looks at
  AMAX = 2600,
  globeBase = () => 330 * Math.max(1, 0.95 / (innerWidth / innerHeight));
const zMax = () =>
  Math.pow((globeBase() - GR) / ((innerHeight * FS) / 60 / (2 * TEXEL_PX * Math.tan((20 * Math.PI) / 180))), 1 / 1.15);
const setZoom = (z: number) => {
  mapView.zoom = Math.min(zMax(), Math.max(1, z));
};
export const clampN = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
function placeGcam() {
  const d = (globeBase() - GR) / Math.pow(mapView.zoom, 1.15);
  gcam.position.set(0, 0, GR + d);
  gcam.up.set(0, 1, 0);
  gcam.lookAt(0, 0, GR); // always straight down
  gcam.near = Math.min(0.5, d * 0.5);
  gcam.updateProjectionMatrix();
  viewOffset(gcam);
  gcam.updateMatrixWorld();
  gGroup.updateMatrixWorld();
}
function mapHit(x: number, y: number) {
  // the map point under the screen point (x, y): [lat, lon], or null off the globe
  const r = new THREE.Raycaster(),
    v = new THREE.Vector3();
  placeGcam();
  r.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), gcam);
  if (!r.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), GR), v)) return null;
  gGroup.worldToLocal(v).normalize();
  return [90 - (Math.acos(clampN(v.y, -1, 1)) * 180) / Math.PI, (Math.atan2(v.z, -v.x) * 180) / Math.PI];
}
function zoomBy(f: number, x: number, y: number) {
  // x, y: zoom towards that screen point (mouse pointer), it stays under the pointer
  if (intro()) return; // New team: the car turns by itself
  if (showroom()) return garageZoom(f);
  if (siteView()) return siteZoom(f);
  if (G.view === 'globe') {
    const a = x != null && mapHit(x, y);
    setZoom(mapView.zoom * f);
    const b = a && mapHit(x, y);
    if (!b) return;
    const [la, lo] = centerLatLon();
    faceGlobe(la + a[0] - b[0], lo + ((a[1] - b[1] + 540) % 360) - 180);
  } else if (G.cam === 'aerial') {
    VC.ah = clampN(VC.ah / f, AMIN, AMAX);
  } else if (G.cam === 'tv') {
    const t = VC.tv < 0 ? holdTV() : tvOf(); // a still picture stays as it is: the player takes its tower
    t.zoom = clampN(t.zoom / f, VC.tv ? TV_ZOOM[0] : 0.3, VC.tv ? 2 : TV_ZOOM[1]);
  } else VC.dist = clampN(VC.dist / f, 3, 400);
}
$('gl').addEventListener('pointerdown', (e: PointerEvent) => {
  if (intro()) return; // New team: the garage car turns by itself
  touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
  fly = null; // the player takes the globe
  drag = {x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey};
  down = {x: e.clientX, y: e.clientY};
});
$('gl').addEventListener('contextmenu', (e: Event) => e.preventDefault()); // right button = pan, no browser menu
let down = {x: 0, y: 0}; // where the last press started: a press that does not move is a tap
/** The card on the globe: the airport tapped (index in APS), the circuit (-1) or none. A tap waits in tapAt for
    globeTags, which knows where everything is on screen. */
let info: number | null = null,
  tapAt: [number, number] | null = null;
addEventListener('pointerup', e => {
  const tap = drag && !drag.pan && touches.size === 1 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6;
  // a tap on the city map places the team's facilities; on the globe it shows an airport's or the circuit's card
  if (tap && siteView()) sitePick(e.clientX, e.clientY);
  else if (tap && G.view === 'globe' && $('rmap').hidden && !showroom() && !picking()) tapAt = [e.clientX, e.clientY];
  touches.delete(e.pointerId);
  drag = touches.size ? drag : null;
});
// A / D turn the team's facilities on the city map (also the panel's Turn button)
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if ((k === 'a' || k === 'd') && siteView() && !(e.target instanceof HTMLInputElement)) siteTurn(k === 'a' ? -1 : 1);
});
// W A S D: the aerial camera over the ground, the way it looks, for as long as they are held (by their place on the keyboard)
const held = new Set<string>();
addEventListener('keydown', e => {
  if (/^Key[WASD]$/.test(e.code) && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as Element).closest?.('input'))
    held.add(e.code);
});
addEventListener('keyup', e => (e.key === 'Meta' ? held.clear() : held.delete(e.code))); // a Mac tells of no other key while ⌘ is down
addEventListener('blur', () => held.clear());
/** Every frame of the aerial camera: the higher it is, the faster it goes. */
export function moveAerial(dt: number) {
  const on = (k: string) => +held.has(`Key${k}`),
    [ahead, right] = [on('W') - on('S'), on('D') - on('A')],
    go = (VC.ah * 0.8 * dt) / (Math.hypot(ahead, right) || 1),
    [x, z] = [-Math.cos(VC.ayaw), -Math.sin(VC.ayaw)];
  VC.ax = clampN(VC.ax + (x * ahead - z * right) * go, -TER.far, TER.far);
  VC.az = clampN(VC.az + (z * ahead + x * right) * go, -TER.far, TER.far);
}
addEventListener('pointercancel', e => {
  touches.delete(e.pointerId);
  drag = null;
});
addEventListener('pointermove', e => {
  if (!drag && e.pointerType === 'mouse' && siteView() && e.target === $('gl')) siteHover(e.clientX, e.clientY);
  if (!drag) return;
  if (touches.has(e.pointerId) && touches.size === 2) {
    // pinch
    const [a, b] = [...touches.values()],
      d0 = Math.hypot(a.x - b.x, a.y - b.y);
    touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
    const [c, d] = [...touches.values()];
    zoomBy(Math.hypot(c.x - d.x, c.y - d.y) / (d0 || 1), (c.x + d.x) / 2, (c.y + d.y) / 2);
    return;
  }
  touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y,
    k = 1 / mapView.zoom;
  drag = {x: e.clientX, y: e.clientY, pan: drag.pan};
  if (showroom()) return garageDrag(dx, dy);
  if (siteView()) return siteDrag(dx, dy, drag.pan);
  if (G.view !== 'globe') {
    if (G.cam === 'aerial' && drag.pan) {
      // right button: moves the centre point over the ground, relative to where the camera looks
      const s = (VC.ah * 2 * Math.tan((cam.fov * Math.PI) / 360)) / innerHeight,
        fx = -Math.cos(VC.ayaw),
        fz = -Math.sin(VC.ayaw);
      VC.ax = clampN(VC.ax + fz * dx * s + (fx * dy * s) / Math.max(0.3, Math.sin(VC.apitch)), -TER.far, TER.far);
      VC.az = clampN(VC.az - fx * dx * s + (fz * dy * s) / Math.max(0.3, Math.sin(VC.apitch)), -TER.far, TER.far);
    } else if (G.cam === 'aerial') {
      VC.ayaw += dx * 0.008;
      VC.apitch = clampN(VC.apitch + dy * 0.006, 0.12, 1.5);
    } // left button: orbit
    else if (G.cam === 'tv') {
      if (!tvOf().own && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) return; // a click is not a turn
      const t = holdTV();
      t.yaw += dx * 0.003 * t.zoom;
      t.pitch = clampN(t.pitch - dy * 0.003 * t.zoom, -0.8, 0.6);
    } else {
      VC.yaw += VC.spin + dx * 0.008;
      VC.spin = 0;
      VC.own = true;
      VC.pitch = clampN(VC.pitch + dy * 0.006, 0.05, 1.45);
    }
    return;
  }
  gGroup.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), dx * 0.006 * k);
  gGroup.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), dy * 0.006 * k);
  faceGlobe(...centerLatLon());
});
[$('gl'), $('tags')].forEach(el =>
  el.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      e.preventDefault();
      fly = null;
      zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    },
    {passive: false}
  )
); // also over the city tags
export function faceGlobe(lat: number, lon: number) {
  // (lat, lon) in the middle with north always up: dragging in circles never tilts the axis
  const q = new THREE.Quaternion().setFromUnitVectors(ll(0, lon).normalize(), new THREE.Vector3(0, 0, 1));
  gGroup.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (clampN(lat, -80, 80) * Math.PI) / 180).multiply(q);
}
function centerLatLon(): [number, number] {
  const v = new THREE.Vector3(0, 0, 1).applyQuaternion(gGroup.quaternion.clone().invert());
  return [
    90 - (Math.acos(Math.max(-1, Math.min(1, v.y))) * 180) / Math.PI,
    (((Math.atan2(v.z, -v.x) * 180) / Math.PI + 360) % 360) - 180
  ];
}
/* "Map layers" panel and zoom, bottom left */
export function renderMapUI() {
  const ui = $('mapui');
  ui.hidden = G.view !== 'globe' || showroom();
  if (ui.hidden) return;
  const reset = `<button class="lb" data-reset aria-label="Reset camera" title="Reset camera">${ICON.reset}</button>`;
  if (siteView()) {
    // the 3D maps: only the way back to the first framing
    ui.innerHTML = `<div class="mbar">${reset}</div>`;
    ui.querySelector('[data-reset]').onclick = resetSite;
    return;
  }
  const seg = (key: string, opts: string[][]) =>
    `<div class="lrow">${opts.map(([v, t]) => `<button class="${MAP[key] === v ? 'on' : ''}" data-set="${key}" data-v="${v}" aria-pressed="${MAP[key] === v}">${t}</button>`).join('')}</div>`;
  const tog = (k: string) =>
    `<button class="${MAP[k] ? 'on' : ''}" data-tog="${k}" aria-pressed="${MAP[k]}">${({borders: 'Borders', names: 'Names', route: 'Route'} as Record<string, string>)[k]}</button>`;
  ui.innerHTML =
    (mapView.open
      ? `<div class="pn layers" role="dialog" aria-label="Map layers">
      <div class="lhd"><span>MAP LAYERS</span><button data-close aria-label="Close">✕</button></div>
      <div class="grp">AIRPORTS</div>${seg('ap', [
        ['all', 'All'],
        ['big', 'Large'],
        ['none', 'None']
      ])}
      <div class="grp">SHOW</div><div class="lrow">${tog('borders')}${tog('names')}${tog('route')}</div>
    </div>`
      : '') +
    `<div class="mbar"><button class="lb ${mapView.open ? 'on' : ''}" data-open aria-label="Map layers" aria-expanded="${mapView.open}">${ICON.layers}</button>
      <button class="zb" data-zoom="1.6" aria-label="Zoom in">+</button><button class="zb" data-zoom="0.625" aria-label="Zoom out">−</button>${reset}<span class="coords" id="coords"></span></div>`;
  ui.querySelectorAll('[data-set]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const k = b.dataset.set!;
        if (MAP[k] === b.dataset.v) return;
        MAP[k] = b.dataset.v;
        saveMap();
        renderMapUI();
      })
  );
  ui.querySelectorAll('[data-tog]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const k = b.dataset.tog!;
        MAP[k] = !MAP[k];
        saveMap();
        if (k === 'borders') paintEarth();
        renderMapUI();
      })
  );
  ui.querySelectorAll('[data-zoom]').forEach(
    (b: HTMLElement) => (b.onclick = () => setZoom(mapView.zoom * Number(b.dataset.zoom)))
  );
  ui.querySelector('[data-reset]').onclick = resetGlobe;
  ui.querySelector('[data-open]').onclick = () => {
    mapView.open = !mapView.open;
    renderMapUI();
  };
  const c = ui.querySelector('[data-close]');
  if (c)
    c.onclick = () => {
      mapView.open = false;
      renderMapUI();
    };
}
function globeTags() {
  const b = save.base,
    out: string[] = [],
    camPos = gcam.position,
    tmp = new THREE.Vector3();
  const screen = (v: THREE.Vector3) => {
    // screen position, or null if behind the globe or off-screen
    tmp.copy(v).applyMatrix4(gGroup.matrixWorld);
    if (tmp.clone().normalize().dot(camPos.clone().sub(tmp).normalize()) < 0.12) return null;
    const s = tmp.project(gcam),
      x = ((s.x + 1) / 2) * innerWidth,
      y = ((1 - s.y) / 2) * innerHeight;
    return x < -20 || y < -20 || x > innerWidth + 20 || y > innerHeight + 20 ? null : [x, y];
  };
  const place = (v: THREE.Vector3, cls: string, text: string) => {
    const s = screen(v);
    if (s) out.push(`<div class="gtag ${cls}" style="left:${s[0]}px;top:${s[1]}px">${text}</div>`);
  };
  if (picking()) {
    // tap a city (step Team: plain globe under the intro card) to make it your base: country capitals, then state capitals, then the rest (each from its
    // TIER_ZOOM, like airports), the biggest first, without overlapping
    cityPos ||= CITIES.c.map(c => P(c[2], c[3])); // on the ground: no drift when the camera tilts
    cityOrder ||= CITIES.c.map((_, i) => i).sort((a, b) => CITIES.c[b][7] - CITIES.c[a][7] || a - b);
    const used: number[][] = [],
      mine = b ? CITIES.c.findIndex(c => c[2] === b.lat && c[3] === b.lon) : -1;
    let n = 0;
    const free = (x: number, y: number, w: number, h: number) =>
      !used.some(r => Math.abs(r[0] - x) * 2 < r[2] + w && Math.abs(r[1] - y) * 2 < r[3] + h); // boxes centred on (x, y), 4 px apart
    for (let j = -1; G.step === 'base' && j < cityOrder.length && n < 120; j++) {
      // your base first, with room below it for your car
      const i = j < 0 ? mine : cityOrder[j];
      if (i < 0 || (j >= 0 && (i === mine || mapView.zoom < TIER_ZOOM[2 - CITIES.c[i][7]]))) continue;
      const s = screen(cityPos![i]);
      if (!s) continue;
      const c = CITIES.c[i],
        w = c[0].length * 7.9 + 21, // the tag's width: 13 px monospace + marker + gap
        cx = s[0] - 7 + w / 2; // the marker sits on the city, the name to its right
      if (!free(cx, s[1], w, 24)) continue;
      used.push([cx, s[1], w, 24]);
      n++;
      if (i === mine) used.push([s[0], s[1] + 26, 28, 26]); // room below for your car
      out.push(
        `<button class="ctag k${c[7]}${(G.cand < 0 ? i === mine : i === G.cand) ? ' on' : ''}" data-ci="${i}" style="left:${s[0]}px;top:${s[1]}px">${esc(c[0])}</button>`
      );
    }
  } else if (MAP.names && MAP.ap !== 'none') {
    // non-overlapping ICAO labels: large airports first
    const used = new Set(),
      cw = 52,
      ch = 18;
    let n = 0;
    for (let i = 0; i < APS.length && n < 180; i++) {
      const t = APS[i][3];
      if (mapView.zoom < TIER_ZOOM[t] || (MAP.ap === 'big' && t)) continue;
      const s = screen(apPos[i]);
      if (!s) continue;
      const gx = Math.floor(s[0] / cw),
        gy = Math.floor(s[1] / ch),
        k = gx + ',' + gy;
      if (APS[i][2].length > 4) continue;
      if (used.has(k) || used.has(gx - 1 + ',' + gy) || used.has(gx + 1 + ',' + gy)) continue;
      used.add(k);
      n++;
      const r = runways(i, s, screen, out);
      out.push(`<div class="alab${t ? ' s' : ''}" style="left:${s[0] + r}px;top:${s[1]}px">${APS[i][2]}</div>`);
    }
  }
  if (!picking()) infoCard(screen, out);
  if (b && !picking()) place(P(b.lat, b.lon), 'w', 'BASE ' + esc(b.n.toUpperCase()));
  if (raceOn()) place(P(SEB.lat, SEB.lon), '', 'SEBRING 12H');
  const n = routePts.length - 1,
    i = cargoI(),
    here =
      G.phase === 'paddock'
        ? b && screen(P(b.lat, b.lon))
        : there()
          ? screen(P(SEB.lat, SEB.lon))
          : screen(routePts[i]); // at the base: on the ground, like its city tag
  if (here) {
    // fixed-size flat marker: plane or truck pointing to the next point
    const ahead = screen(routePts[Math.min(n, i + Math.max(1, n >> 5))]) || screen(routePts[Math.max(0, i - 1)]),
      dir = i < n && ahead && !there() ? ahead : null;
    const ang = dir ? (Math.atan2(dir[1] - here[1], dir[0] - here[0]) * 180) / Math.PI : 0;
    const y = here[1] + (G.phase === 'trip' ? 0 : 24); // at the base or the circuit: below its name, not over it
    out.push(
      `<div class="gmark" style="left:${here[0]}px;top:${y}px"><svg viewBox="0 0 20 20" style="transform:${legNow() === 'air' ? `rotate(${ang}deg)">${ICON.plane}` : legNow() ? `rotate(${ang}deg)">${ICON.truck}` : `none">${ICON.car}`}</svg></div>`
    );
    if (G.phase === 'trip' && G.trip)
      out.push(
        `<div class="alab gml" style="left:${here[0]}px;top:${here[1]}px">CARGO ${hm(Math.max(0, G.trip.hours * 3600 * (1 - G.trip.p)))}</div>`
      );
  }
  if (G.phase === 'paddock' && G.trans && MAP.route) place(routePts[n >> 1], 'a', `${G.trans.tg} ${fmt(G.trans.cost)}`);
  $('tags').innerHTML = out.join('');
  const [la, lo] = centerLatLon(),
    c = $('coords');
  if (c)
    c.textContent = `${Math.abs(la).toFixed(3)}${la < 0 ? 'S' : 'N'} ${Math.abs(lo).toFixed(3)}${lo < 0 ? 'W' : 'E'}`;
}
/** The airport's runways as white marks at their real heading and layout, at least RWY_PX long on screen so they read
    from far away (as Pocket Pilots does). Returns how far right of the airport they reach, for its label. */
const RWY_PX = 12;
function runways(i: number, c: number[], screen: (v: THREE.Vector3) => number[] | null, out: string[]) {
  const rw = AIRPORTS.rw[APS[i][2]] || AIRPORTS.rs[APS[i][2]];
  if (!rw) return 0;
  const ends: number[][] = [];
  let long = 0;
  for (const w of rw) {
    const a = screen(P(w[0], w[1], 0.0006)),
      b = screen(P(w[2], w[3], 0.0006));
    if (!a || !b) return 0;
    ends.push([a[0] - c[0], a[1] - c[1], b[0] - c[0], b[1] - c[1]]);
    long = Math.max(long, Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const k = Math.max(1, RWY_PX / (long || 1));
  let right = 0;
  for (const e of ends) {
    const [x1, y1, x2, y2] = e.map(v => v * k);
    right = Math.max(right, x1, x2);
    out.push(
      `<i class="rwy" style="left:${c[0] + (x1 + x2) / 2}px;top:${c[1] + (y1 + y2) / 2}px;width:${Math.hypot(x2 - x1, y2 - y1)}px;transform:translate(-50%,-50%) rotate(${Math.atan2(y2 - y1, x2 - x1)}rad)"></i>`
    );
  }
  return right + 4;
}
const apShown = (t: number) => MAP.ap !== 'none' && mapView.zoom >= TIER_ZOOM[t] && !(MAP.ap === 'big' && t);
/** The tapped airport's or circuit's card next to it: what it is, the town, how far from the base and the circuit, and
    what it is to the team (its departure or arrival airport, or one it can pick in the Transport step). */
function infoCard(screen: (v: THREE.Vector3) => number[] | null, out: string[]) {
  if (tapAt) {
    // the nearest airport shown (or the circuit) within a finger of the tap; none: the card closes
    const near = (v: THREE.Vector3, r: number) => {
      const p = screen(v);
      return p ? Math.hypot(p[0] - tapAt![0], p[1] - tapAt![1]) / r : 9;
    };
    let d = raceOn() ? near(P(SEB.lat, SEB.lon), 24) : 9;
    info = d < 1 ? -1 : null;
    for (let i = 0; i < APS.length; i++)
      if (apShown(APS[i][3])) {
        const k = near(apPos[i], 14);
        if (k < 1 && k < d) [d, info] = [k, i];
      }
    tapAt = null;
  }
  if (info === null || (info < 0 && !raceOn())) return;
  const b = save.base,
    a = info < 0 ? null : APS[info],
    at: LatLon = a ? {lat: a[0], lon: a[1]} : SEB,
    s = screen(a ? apPos[info] : P(SEB.lat, SEB.lon));
  if (!s) return;
  const km = (p: LatLon) => Math.round(KM(p, at)).toLocaleString('en-US') + ' km',
    rows: string[] = [];
  if (a) {
    const t = nearTown(at),
      code = a[2];
    rows.push(`<b>${esc(code)}</b> ${['Large airport', 'Airport · scheduled flights', 'Airfield'][a[3]]}`);
    rows.push(`near ${esc(t)}`);
    if (b) {
      if (code === apFrom(b)) rows.push('<i>your departure airport</i>');
      else if (fromAps(b).includes(code)) rows.push('<i>can be your departure airport</i>');
    }
    if (code === apTo()) rows.push(`<i>your arrival airport for ${CIRCUIT.n}</i>`);
    else if (toAps().includes(code)) rows.push(`<i>can be your arrival airport for ${CIRCUIT.n}</i>`);
  } else {
    rows.push(`<b>${CIRCUIT.n.toUpperCase()}</b> 12 Hours of ${CIRCUIT.n}`);
    rows.push(`${CIRCUIT.cc} · 6.02 km · 17 turns`);
    rows.push(`cargo airport ${apTo()}`);
  }
  if (b) rows.push(`${km(b.site || b)} from your base`);
  if (a) rows.push(`${km(SEB)} from ${CIRCUIT.n}`);
  out.push(`<div class="ginfo" style="left:${s[0]}px;top:${s[1]}px">${rows.join('<br>')}</div>`);
}
/** Transport step: when the part changes the globe glides to frame its leg (start to end; Mode: the whole trip).
    A drag or the wheel stops it. flyKey = the leg framed last: coming back to it, the globe stays where it was left
    ('' = frame it again, null = back from a reload: the leg on screen counts as framed). */
let fly: {lat: number; lon: number; z: number} | null = null,
  flyKey: string | null = '';
export function keepGlobe() {
  keep('globe', fly ? [fly.lat, fly.lon, fly.z] : [...centerLatLon(), mapView.zoom]);
}
export function restoreGlobe() {
  const c = kept('globe', [[-90, 90], TURN, [1, 1e6]]);
  if (!c) return;
  faceGlobe(c[0], c[1]);
  setZoom(c[2]);
  flyKey = null;
}
/** The globe on a place, whatever the player was looking at. */
export function goTo(lat: number, lon: number) {
  fly = null;
  flyKey = '';
  faceGlobe(lat, lon);
}
/** Back to the first framing: the leg on the Transport step, else the whole globe on the route. */
function resetGlobe() {
  fly = null;
  if (G.phase === 'paddock' && G.step === 'transport') return void (flyKey = '');
  buildRoute();
  setZoom(1);
}
function legFrame(dt: number) {
  const b = save.base;
  if (G.phase !== 'paddock' || G.step !== 'transport' || !b) {
    flyKey ??= '';
    return;
  }
  const k = `${b.n}:${G.mode}:${G.leg}:${apFrom(b)}:${apTo()}`;
  flyKey ??= k;
  if (k !== flyKey) {
    flyKey = k;
    const [f, t] = G.mode && G.leg >= 0 ? legEnds(b, G.mode, G.leg) : [b.site || b, SEB],
      v1 = ll(f.lat, f.lon).normalize(),
      v2 = ll(t.lat, t.lon).normalize(),
      m = v1.clone().add(v2).normalize(),
      // the leg fills ~60 % of the screen height (fov 40°)
      d = Math.max(GR * v1.angleTo(v2), 1) / (1.2 * Math.tan((20 * Math.PI) / 180));
    fly = {
      lat: 90 - (Math.acos(m.y) * 180) / Math.PI,
      lon: (((Math.atan2(m.z, -m.x) * 180) / Math.PI + 360) % 360) - 180,
      z: clampN(Math.pow((globeBase() - GR) / d, 1 / 1.15), 1, zMax())
    };
  }
  if (!fly) return;
  const [la, lo] = centerLatLon(),
    e = 1 - Math.exp(-dt * 4),
    dl = ((fly.lon - lo + 540) % 360) - 180;
  faceGlobe(la + (fly.lat - la) * e, lo + dl * e);
  setZoom(mapView.zoom * Math.pow(fly.z / mapView.zoom, e));
  if (Math.abs(fly.lat - la) + Math.abs(dl) < 0.01 && Math.abs(Math.log(fly.z / mapView.zoom)) < 0.01) fly = null;
}
export function frameGlobe(dt: number) {
  legFrame(dt);
  placeGcam();
  tierPts.forEach((p, t) => {
    p.visible = !picking() && apShown(t);
  });
  updateDetail();
  apDot.size = Math.min(5, 2.5 + mapView.zoom * 0.3);
  if (routeKey !== globeKey()) buildRoute(false);
  gGroup.updateMatrixWorld();
  renderer.setClearColor(0x03050a);
  renderer.render(globe, gcam);
  globeTags();
  drawRoute();
}
export function drawRoute() {
  // on the low-res overlay: fat pixels like the borders, dashes the same size at any zoom
  const c = $('route'),
    x = c.getContext('2d'),
    w = renderer.domElement.width,
    h = renderer.domElement.height;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  } else x.clearRect(0, 0, w, h);
  if (G.view !== 'globe' || showroom() || siteView() || !MAP.route || !raceOn() || there()) return;
  const v = new THREE.Vector3(),
    cp = gcam.position,
    k = cargoI();
  const scr = (p: THREE.Vector3) => {
    v.copy(p).applyMatrix4(gGroup.matrixWorld);
    if (v.dot(cp.clone().sub(v)) < 0) return null; // behind the globe
    v.project(gcam);
    return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
  };
  let pts = routePts.map(scr);
  const run = (a: number, b: number, col: string, dash: number[]) => {
    x.beginPath();
    x.setLineDash(dash);
    x.strokeStyle = col;
    for (let i = a; i <= b; i++)
      if (pts[i])
        i > a && pts[i - 1] ? x.lineTo(...(pts[i] as [number, number])) : x.moveTo(...(pts[i] as [number, number]));
    x.stroke();
  };
  x.lineJoin = 'round';
  if (G.phase === 'paddock') {
    // comparing routes on the Transport step: the others thin and grey under it
    x.lineWidth = 1;
    for (const a of altPts) {
      pts = a.map(scr);
      run(0, pts.length - 1, 'rgba(200, 208, 218, 0.45)', []);
    }
    pts = routePts.map(scr);
  }
  x.lineWidth = 2;
  run(k, pts.length - 1, '#f6b83c', [4, 3]);
  run(0, k, '#ffffff', []); // still to go: amber dashed; travelled: white
}
