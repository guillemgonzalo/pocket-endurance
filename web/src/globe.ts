import * as THREE from 'three';
import {$, ICON, KM, SEB, esc, fmt, type Base, type LatLon} from './data';
import {G, hm, persist, save} from './save';
import {TER, cam, gcam, globe, renderer, rnd} from './track';
import {VC, viewOffset} from './main';
/* ================= 3D: world map (globe or flat) =================
   Imagery: NASA Blue Marble (web/public/earth.jpg + tiles web/public/earth/). Coastlines and borders: Natural Earth 1:50m (web/public/world.js). Airports: OurAirports (web/public/airports.js).
   Level of detail: as you zoom in, tier 1 and 2 airports and more labels appear (those that don't overlap). */
const GR = 100,
  FS = (GR * Math.PI) / 180,
  gGroup = new THREE.Group();
globe.add(gGroup); // FS: units per degree on the flat map
const MAP = Object.assign(
  {view: 'globe', ap: 'all', borders: true, names: true, route: true},
  JSON.parse(localStorage.getItem('pe-map') || '{}')
);
const mapView = {zoom: 1, panX: -40 * FS, panY: 30 * FS, open: false};
const TIER_ZOOM = [1, 2.2, 4]; // zoom from which each airport tier shows
const ll = (lat: number, lon: number, r = GR) => {
  const phi = ((90 - lat) * Math.PI) / 180,
    th = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};
const P = (lat: number, lon: number, alt = 0) =>
  MAP.view === 'globe' ? ll(lat, lon, GR * (1 + alt)) : new THREE.Vector3(lon * FS, lat * FS, alt * GR);
/* pixel-art map: each Blue Marble cell is a sharp square. Zooming out, cells group 2×2 per level (own mipmap chain, nearest filtering);
   borders are drawn one cell wide on every level, so they are as chunky as the map. MIP_BIAS: a cell is ≥ 2^MIP_BIAS render pixels */
const MIP_BIAS = 1,
  BORDER = '#46f07a',
  imgLoader = new THREE.ImageLoader();
function pixTex(img: HTMLImageElement | HTMLCanvasElement, lon0: number, lat1: number, degW: number, degH: number) {
  // img covers lon0 → lon0 + degW, lat1 → lat1 − degH
  const tex = new THREE.Texture(),
    lines = MAP.borders ? WORLD.borders : [];
  let src = img,
    w = img.width,
    h = img.height;
  for (;;) {
    const clean = document.createElement('canvas'),
      out = document.createElement('canvas');
    clean.width = out.width = w;
    clean.height = out.height = h;
    clean.getContext('2d')!.drawImage(src, 0, 0, w, h);
    src = clean; // each level from the one above, without borders (≈ 2×2 average)
    const g = out.getContext('2d')!,
      kx = w / degW,
      ky = h / degH,
      globe = MAP.view === 'globe',
      d = clean.getContext('2d')!.getImageData(0, 0, w, h),
      px = d.data;
    const nw = Array.from({length: h}, (_, y) =>
      globe ? Math.max(1, Math.round(w * Math.cos(((lat1 - (y + 0.5) / ky) * Math.PI) / 180))) : w
    ); // cells per row: on the globe a cell is as wide as it is tall, also near the poles
    for (let y = 0; y < h; y++)
      if (nw[y] < w)
        for (let b = 0; b < nw[y]; b++) {
          // merge each row into those cells (average colour)
          const a = (y * w + Math.floor((b * w) / nw[y])) * 4,
            z = (y * w + Math.floor(((b + 1) * w) / nw[y])) * 4,
            rgb = [0, 0, 0];
          for (let i = a; i < z; i += 4) {
            rgb[0] += px[i];
            rgb[1] += px[i + 1];
            rgb[2] += px[i + 2];
          }
          for (let i = a, n = (z - a) / 4; i < z; i += 4) {
            px[i] = rgb[0] / n;
            px[i + 1] = rgb[1] / n;
            px[i + 2] = rgb[2] / n;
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
    for (const full of lines) {
      // per level: no islands smaller than 8 cells, points at least 2 cells apart (no green blobs when zoomed out)
      let x0 = 1e9,
        x1 = -1e9,
        y0 = 1e9,
        y1 = -1e9;
      for (const [x, y] of full) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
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
    Object.assign(sh.uniforms, {
      pLat: {value: new THREE.Vector2(lat0, degH)},
      pCos: {value: MAP.view === 'globe' ? 1 : 0}
    });
    sh.fragmentShader =
      'uniform vec2 pLat;\nuniform float pCos;\n' +
      sh.fragmentShader.replace(
        '#include <map_fragment>',
        THREE.ShaderChunk.map_fragment.replace(
          'texture2D( map, vUv )',
          `textureLod( map, vUv, log2( max( 1e-4, max( length( vec2( dFdx( vUv.x ), dFdy( vUv.x ) ) * float( textureSize( map, 0 ).x ) * mix( 1.0, cos( radians( pLat.x + vUv.y * pLat.y ) ), pCos ) ),
        length( vec2( dFdx( vUv.y ), dFdy( vUv.y ) ) * float( textureSize( map, 0 ).y ) ) ) ) ) + ${MIP_BIAS.toFixed(1)} )`
        )
      );
  };
  return m;
}
const earthMat = pixMat(null);
export function paintEarth() {
  // whole-planet texture (background) and detail tiles, again (borders on/off)
  imgLoader.load('earth.jpg', img => {
    if (earthMat.map) earthMat.map.dispose();
    earthMat.map = pixTex(img, -180, 90, 360, 180);
    earthMat.needsUpdate = true;
  });
  [...detail.keys()].forEach(dropTile);
}
/* detail when zooming in: 22.5° tiles from the 21600 px Blue Marble (web/public/earth/<row>_<col>.jpg), only the visible ones */
const DET = 22.5,
  detail = new Map<string, any>();
function tileMesh(r: number, c: number, tex: THREE.Texture) {
  const d = (DET * Math.PI) / 180;
  const g =
    MAP.view === 'flat'
      ? new THREE.PlaneGeometry(DET * FS, DET * FS).translate(
          (-180 + (c + 0.5) * DET) * FS,
          (90 - (r + 0.5) * DET) * FS,
          0.02
        )
      : new THREE.SphereGeometry(GR * 1.0004, 24, 24, c * d, d, r * d, d); // phi = lon + 180°, theta = 90° − lat, like ll()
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
function updateDetail() {
  const want: [number, string][] = [];
  if (mapView.zoom >= 1.8) {
    const [la, lo] = centerLatLon(),
      rad = 150 / mapView.zoom + 16,
      flat = MAP.view === 'flat';
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 16; c++) {
        const tla = 90 - (r + 0.5) * DET,
          tlo = -180 + (c + 0.5) * DET;
        const dist = flat
          ? Math.max(Math.abs(tla - la), Math.abs(tlo - lo))
          : KM({lat: la, lon: lo}, {lat: tla, lon: tlo}) / 111.2;
        if (dist < rad) want.push([dist, r + '_' + c]);
      }
  }
  const keep = new Set(
    want
      .sort((x, y) => x[0] - y[0])
      .slice(0, 20)
      .map(w => w[1])
  ); // ponytail: max. 20 tiles in memory (≈ 150 MB of GPU)
  for (const k of [...detail.keys()]) if (!keep.has(k)) dropTile(k);
  for (const k of keep)
    if (!detail.has(k)) {
      detail.set(k, null);
      imgLoader.load(`earth/${k}.jpg`, img => {
        if (!detail.has(k) || detail.get(k)) return; // no longer needed
        const [r, c] = k.split('_').map(Number),
          m = tileMesh(r, c, pixTex(img, -180 + c * DET, 90 - r * DET, DET, DET));
        detail.set(k, m);
        gGroup.add(m);
      });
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
  routePts: THREE.Vector3[] = [];
export function buildMap() {
  // (re)builds the content for the view: globe or flat
  gGroup.clear();
  gGroup.quaternion.identity();
  const flat = MAP.view === 'flat',
    W = 360 * FS,
    H = 180 * FS;
  gGroup.add(
    new THREE.Mesh(flat ? new THREE.PlaneGeometry(W, H) : new THREE.SphereGeometry(GR * 0.998, 96, 64), earthMat)
  ); // on the globe: background (poles and tiles not loaded yet)
  [...detail.keys()].forEach(dropTile);
  if (!flat)
    gGroup.add(
      new THREE.Mesh(new THREE.SphereGeometry(GR * 1.06, 64, 48), glowMat),
      new THREE.Mesh(new THREE.SphereGeometry(GR * 1.001, 64, 48), hazeMat)
    );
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
  const b: LatLon & {geom?: number[][]} = save.base || SEB,
    v1 = ll(b.lat, b.lon).normalize(),
    v2 = ll(SEB.lat, SEB.lon).normalize(),
    road = roadMode();
  routeKey = (road ? 'r' : 'a') + (road && b.geom ? 'g' : '');
  routePts = [];
  if (road && save.base) roadGeom(save.base);
  if (road && b.geom)
    routePts = b.geom.concat([[SEB.lat, SEB.lon]]).map(([la, lo]: number[]) => P(la, lo, 0.0006)); // on the ground, along the road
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
  if (!recenter) return;
  const mid = v1.clone().add(v2).normalize(),
    mlat = 90 - (Math.acos(mid.y) * 180) / Math.PI,
    mlon = (((Math.atan2(mid.z, -mid.x) * 180) / Math.PI + 360) % 360) - 180;
  if (MAP.view === 'globe')
    faceGlobe(mlat - 11, mlon); // route a bit above the middle
  else {
    mapView.panX = mlon * FS;
    mapView.panY = mlat * FS;
  }
}
const roadMode = () => !!(save.base && (G.trans ? G.trans.kind : G.mode) === 'road');
export const raceOn = () => G.phase !== 'paddock' || G.entered || G.step === 'entry'; // Sebring shows up once you choose the race
const picking = () => G.phase === 'paddock' && (G.step === 'base' || G.step === 'team'); // picking the base: the map shows cities, no airports
const legNow = () => {
  const T = G.trans;
  if (!T) return '';
  let h = cargoP() * T.h;
  for (const l of T.legs) {
    if (h < l.h) return l.kind;
    h -= l.h;
  }
  return T.legs[T.legs.length - 1].kind;
};
let cityPos: THREE.Vector3[] | null = null,
  cityView = '';
const cargoP = () => (G.phase === 'trip' && G.trip ? G.trip.p : G.phase === 'arrived' ? 1 : 0);
function saveMap() {
  localStorage.setItem('pe-map', JSON.stringify(MAP));
}
/* drag to rotate (globe) or pan (flat); wheel or pinch to zoom */
export let drag: {x: number; y: number; pan: boolean} | null = null;
const touches = new Map<number, {x: number; y: number}>();
/* zoom stops when each Blue Marble cell (21600 px: 1/60°, ≈ 1.85 km) is TEXEL_PX on screen: past that there is no more detail */
export const TEXEL_PX = 64,
  AMAX = 2600,
  globeBase = () => 330 * Math.max(1, 0.95 / (innerWidth / innerHeight));
const zMax = () =>
  MAP.view === 'flat'
    ? 9
    : Math.pow(
        (globeBase() - GR) / ((innerHeight * FS) / 60 / (2 * TEXEL_PX * Math.tan((20 * Math.PI) / 180))),
        1 / 1.15
      );
const setZoom = (z: number) => {
  mapView.zoom = Math.min(zMax(), Math.max(1, z));
};
export const clampN = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
function placeGcam() {
  const flat = MAP.view === 'flat',
    base = globeBase();
  if (flat) {
    gcam.position.set(mapView.panX, mapView.panY, (2.2 * base) / mapView.zoom);
    gcam.lookAt(mapView.panX, mapView.panY, 0);
  } else {
    const d = (base - GR) / Math.pow(mapView.zoom, 1.15);
    gcam.position.set(0, 0, GR + d);
    gcam.up.set(0, 1, 0);
    gcam.lookAt(0, 0, GR);
    gcam.near = Math.min(0.5, d * 0.5);
  } // always straight down
  if (flat) gcam.near = 1;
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
  if (MAP.view === 'flat')
    return r.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), v) && [v.y / FS, v.x / FS];
  if (!r.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), GR), v)) return null;
  gGroup.worldToLocal(v).normalize();
  return [90 - (Math.acos(clampN(v.y, -1, 1)) * 180) / Math.PI, (Math.atan2(v.z, -v.x) * 180) / Math.PI];
}
function zoomBy(f: number, x: number, y: number) {
  // x, y: zoom towards that screen point (mouse pointer), it stays under the pointer
  if (G.view === 'globe') {
    const a = x != null && mapHit(x, y);
    setZoom(mapView.zoom * f);
    const b = a && mapHit(x, y);
    if (!b) return;
    if (MAP.view === 'flat') {
      mapView.panX += (a[1] - b[1]) * FS;
      mapView.panY = clampN(mapView.panY + (a[0] - b[0]) * FS, -90 * FS, 90 * FS);
      return;
    }
    const [la, lo] = centerLatLon();
    faceGlobe(la + a[0] - b[0], lo + ((a[1] - b[1] + 540) % 360) - 180);
  } else if (G.cam === 'aerial') {
    VC.ah = clampN(VC.ah / f, 60, AMAX);
  } else if (G.cam === 'tv') VC.fov = clampN(VC.fov / f, 8, 60);
  else VC.dist = clampN(VC.dist / f, 8, 400);
}
$('gl').addEventListener('pointerdown', (e: PointerEvent) => {
  touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
  drag = {x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey};
});
$('gl').addEventListener('contextmenu', (e: Event) => e.preventDefault()); // right button = pan, no browser menu
addEventListener('pointerup', e => {
  touches.delete(e.pointerId);
  drag = touches.size ? drag : null;
});
addEventListener('pointercancel', e => {
  touches.delete(e.pointerId);
  drag = null;
});
addEventListener('pointermove', e => {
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
      VC.tvYaw += (dx * 0.003 * VC.fov) / 30;
      VC.tvPitch = clampN(VC.tvPitch - (dy * 0.003 * VC.fov) / 30, -0.8, 0.6);
    } else {
      VC.yaw += dx * 0.008;
      VC.pitch = clampN(VC.pitch + dy * 0.006, 0.05, 1.45);
    }
    return;
  }
  if (MAP.view === 'globe') {
    gGroup.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), dx * 0.006 * k);
    gGroup.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), dy * 0.006 * k);
    faceGlobe(...centerLatLon());
  } else {
    const s = (gcam.position.z * 2 * Math.tan((gcam.fov * Math.PI) / 360)) / innerHeight;
    mapView.panX -= dx * s;
    mapView.panY = Math.max(-90 * FS, Math.min(90 * FS, mapView.panY + dy * s));
  }
});
[$('gl'), $('tags')].forEach(el =>
  el.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    },
    {passive: false}
  )
); // also over the city tags
function faceGlobe(lat: number, lon: number) {
  // (lat, lon) in the middle with north always up: dragging in circles never tilts the axis
  const q = new THREE.Quaternion().setFromUnitVectors(ll(0, lon).normalize(), new THREE.Vector3(0, 0, 1));
  gGroup.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (clampN(lat, -80, 80) * Math.PI) / 180).multiply(q);
}
function centerLatLon(): [number, number] {
  if (MAP.view === 'flat') return [mapView.panY / FS, mapView.panX / FS];
  const v = new THREE.Vector3(0, 0, 1).applyQuaternion(gGroup.quaternion.clone().invert());
  return [
    90 - (Math.acos(Math.max(-1, Math.min(1, v.y))) * 180) / Math.PI,
    (((Math.atan2(v.z, -v.x) * 180) / Math.PI + 360) % 360) - 180
  ];
}
/* "Map layers" panel and zoom, bottom left */
export function renderMapUI() {
  const ui = $('mapui');
  ui.hidden = G.view !== 'globe';
  if (ui.hidden) return;
  const seg = (key: string, opts: string[][]) =>
    `<div class="lrow">${opts.map(([v, t]) => `<button class="${MAP[key] === v ? 'on' : ''}" data-set="${key}" data-v="${v}" aria-pressed="${MAP[key] === v}">${t}</button>`).join('')}</div>`;
  const tog = (k: string) =>
    `<button class="${MAP[k] ? 'on' : ''}" data-tog="${k}" aria-pressed="${MAP[k]}">${({borders: 'Borders', names: 'Names', route: 'Route'} as Record<string, string>)[k]}</button>`;
  ui.innerHTML =
    (mapView.open
      ? `<div class="pn layers" role="dialog" aria-label="Map layers">
      <div class="lhd"><span>MAP LAYERS</span><button data-close aria-label="Close">✕</button></div>
      <div class="grp">VIEW</div>${seg('view', [
        ['globe', 'Globe'],
        ['flat', 'Flat']
      ])}
      <div class="grp">AIRPORTS</div>${seg('ap', [
        ['all', 'All'],
        ['big', 'Large'],
        ['none', 'None']
      ])}
      <div class="grp">SHOW</div><div class="lrow">${tog('borders')}${tog('names')}${tog('route')}</div>
    </div>`
      : '') +
    `<div class="mbar"><button class="lb ${mapView.open ? 'on' : ''}" data-open aria-label="Map layers" aria-expanded="${mapView.open}">${ICON.layers}</button>
      <button class="zb" data-zoom="1.6" aria-label="Zoom in">+</button><button class="zb" data-zoom="0.625" aria-label="Zoom out">−</button><span class="coords" id="coords"></span></div>`;
  ui.querySelectorAll('[data-set]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const k = b.dataset.set!;
        if (MAP[k] === b.dataset.v) return;
        MAP[k] = b.dataset.v;
        saveMap();
        if (k === 'view') {
          paintEarth();
          buildMap();
        }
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
    tmp = new THREE.Vector3(),
    flat = MAP.view === 'flat';
  const screen = (v: THREE.Vector3) => {
    // screen position, or null if behind the globe or off-screen
    tmp.copy(v).applyMatrix4(gGroup.matrixWorld);
    if (!flat && tmp.clone().normalize().dot(camPos.clone().sub(tmp).normalize()) < 0.12) return null;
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
    // tap a city to make it your base: the biggest first, without overlapping
    if (cityView !== MAP.view) {
      cityPos = CITIES.c.map(c => P(c[2], c[3]));
      cityView = MAP.view;
    } // on the ground: no drift when the camera tilts
    const used: number[][] = [],
      lim = mapView.zoom < 2.2 ? 300 : mapView.zoom < 4 ? 2000 : CITIES.c.length,
      mine = b ? CITIES.c.findIndex(c => c[2] === b.lat && c[3] === b.lon) : -1;
    let n = 0;
    const free = (x: number, y: number, w: number, h: number) =>
      !used.some(r => Math.abs(r[0] - x) * 2 < r[2] + w && Math.abs(r[1] - y) * 2 < r[3] + h); // boxes centred on (x, y), 4 px apart
    for (let j = -1; j < lim && n < 120; j++) {
      // your base first, with room below it for your car
      const i = j < 0 ? mine : j;
      if (i < 0 || (j >= 0 && i === mine)) continue;
      const s = screen(cityPos![i]);
      if (!s) continue;
      const c = CITIES.c[i],
        w = c[0].length * 6.7 + 29; // the tag's width: 11 px monospace + square + padding
      if (!free(s[0], s[1], w, 24)) continue;
      used.push([s[0], s[1], w, 24]);
      n++;
      if (i === mine) used.push([s[0], s[1] + 26, 120, 26]); // room below for your car
      out.push(
        `<button class="ctag${b && b.lat === c[2] && b.lon === c[3] ? ' on' : ''}" data-ci="${i}" style="left:${s[0]}px;top:${s[1]}px">${esc(c[0])}</button>`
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
      out.push(`<div class="alab${t ? ' s' : ''}" style="left:${s[0]}px;top:${s[1]}px">${APS[i][2]}</div>`);
    }
  }
  if (b && !picking()) place(P(b.lat, b.lon), 'w', 'BASE ' + esc(b.n.toUpperCase()));
  if (raceOn()) place(P(SEB.lat, SEB.lon), '', 'SEBRING 12H');
  const n = routePts.length - 1,
    i = Math.round(cargoP() * n),
    here = G.phase === 'paddock' ? b && screen(P(b.lat, b.lon)) : screen(routePts[i]); // at the base: on the ground, like its city tag
  if (here) {
    // fixed-size flat marker: plane or truck pointing to the next point
    const ahead = screen(routePts[Math.min(n, i + Math.max(1, n >> 5))]) || screen(routePts[Math.max(0, i - 1)]),
      dir = i < n && ahead ? ahead : null;
    const ang = dir ? (Math.atan2(dir[1] - here[1], dir[0] - here[0]) * 180) / Math.PI : 0;
    const y = here[1] + (G.phase === 'paddock' ? 24 : 0); // at the base: below the city name, not over it
    out.push(
      `<div class="gmark" style="left:${here[0]}px;top:${y}px"><svg viewBox="0 0 20 20" style="transform:${legNow() === 'air' ? `rotate(${ang}deg)">${ICON.plane}` : legNow() ? `rotate(${ang}deg)">${ICON.truck}` : `none">${ICON.car}`}</svg></div>`
    );
    if (G.phase === 'paddock') out.push(`<div class="alab gml" style="left:${here[0]}px;top:${y}px">YOUR CAR</div>`);
    if (G.phase === 'trip' && G.trip)
      out.push(
        `<div class="alab gml" style="left:${here[0]}px;top:${here[1]}px">CARGO ${hm(Math.max(0, G.trip.hours * 3600 * (1 - G.trip.p)))}</div>`
      );
  }
  if (G.phase !== 'trip' && G.trans && MAP.route) place(routePts[n >> 1], 'a', `${G.trans.tg} ${fmt(G.trans.cost)}`);
  $('tags').innerHTML = out.join('');
  const [la, lo] = centerLatLon(),
    c = $('coords');
  if (c)
    c.textContent = `${Math.abs(la).toFixed(3)}${la < 0 ? 'S' : 'N'} ${Math.abs(lo).toFixed(3)}${lo < 0 ? 'W' : 'E'}`;
}
export function frameGlobe(dt: number) {
  const flat = MAP.view === 'flat';
  placeGcam();
  tierPts.forEach((p, t) => {
    p.visible = !picking() && MAP.ap !== 'none' && mapView.zoom >= TIER_ZOOM[t] && !(MAP.ap === 'big' && t);
  });
  updateDetail();
  apDot.size = Math.min(5, 2.5 + mapView.zoom * 0.3);
  if (routeKey !== (roadMode() ? 'r' + (save.base?.geom ? 'g' : '') : 'a')) buildRoute(false);
  gGroup.updateMatrixWorld();
  renderer.setClearColor(0x03050a);
  $('rain').style.opacity = 0;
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
  if (G.view !== 'globe' || !MAP.route || !raceOn()) return;
  const v = new THREE.Vector3(),
    cp = gcam.position,
    flat = MAP.view === 'flat',
    k = Math.round(cargoP() * (routePts.length - 1));
  const pts = routePts.map(p => {
    v.copy(p).applyMatrix4(gGroup.matrixWorld);
    if (!flat && v.dot(cp.clone().sub(v)) < 0) return null;
    v.project(gcam);
    return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
  }); // null: behind the globe
  const run = (a: number, b: number, col: string, dash: number[]) => {
    x.beginPath();
    x.setLineDash(dash);
    x.strokeStyle = col;
    for (let i = a; i <= b; i++)
      if (pts[i])
        i > a && pts[i - 1] ? x.lineTo(...(pts[i] as [number, number])) : x.moveTo(...(pts[i] as [number, number]));
    x.stroke();
  };
  x.lineWidth = 2;
  x.lineJoin = 'round';
  run(k, pts.length - 1, '#f6b83c', [4, 3]);
  run(0, k, '#ffffff', []); // still to go: amber dashed; travelled: white
}
