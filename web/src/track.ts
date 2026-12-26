import {stopNow} from './race';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {$, CHASSIS, CLASSES, LIVERIES, chassisOf} from './data';
import {G, R} from './save';
import {FORM, makeCars, type Car} from './sim';
/* ================= 3D: circuit ================= */
export const TRACK =
  'M335 497L545 500Q610 498 628 465Q640 440 636 400L632 285Q630 215 618 205Q600 198 585 195Q560 175 530 172Q505 175 490 200Q450 290 380 320Q330 335 250 336L90 338Q62 340 58 325Q56 305 70 290L90 245Q110 205 140 192Q200 165 250 148Q270 135 345 65Q380 30 400 18Q412 15 425 35Q445 60 470 62Q500 75 540 70Q580 55 610 42L680 40Q692 45 690 70L688 280Q688 310 700 330L790 450Q805 475 790 500L770 600Q760 630 730 632L210 632Q140 632 112 600Q95 575 108 530Q120 505 170 500Z';
export const N = 900,
  PTS: {x: number; z: number; sx: number; sy: number}[] = [], // 3D (x, z) and 2D map (sx, sy) point
  NOR: {x: number; z: number; hx: number; hz: number}[] = []; // normal and heading
{
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', TRACK);
  svg.appendChild(path);
  document.body.appendChild(svg);
  const L = path.getTotalLength();
  for (let i = 0; i < N; i++) {
    const p = path.getPointAtLength((i / N) * L);
    PTS.push({x: TERRAIN.loop[2 * i], z: TERRAIN.loop[2 * i + 1], sx: p.x, sy: p.y});
  } // 3D: real OSM layout, 2D: map
  for (let i = 0; i < N; i++) {
    const a = PTS[(i - 1 + N) % N],
      b = PTS[(i + 1) % N],
      dx = b.x - a.x,
      dz = b.z - a.z,
      l = Math.hypot(dx, dz) || 1;
    NOR.push({x: -dz / l, z: dx / l, hx: dx / l, hz: dz / l});
  }
  svg.remove();
}
/* Lap profile: cars brake for the corners and run flat out down the straights. ARC[k] = share of a lap's time to
   reach point k (ARC[N] = 1), so the sim's lap share maps to a place on track with the same lap time. LINE[k] =
   racing line, the lateral offset (units, + = NOR side) that takes the inside of each corner. */
export const ARC: number[] = [0],
  LINE: number[] = [];
{
  const M = 1.607, // metres a unit
    ang = (i: number) => Math.atan2(NOR[(i + N) % N].hz, NOR[(i + N) % N].hx),
    seg = PTS.map((p, i) => Math.hypot(PTS[(i + 1) % N].x - p.x, PTS[(i + 1) % N].z - p.z)),
    raw = PTS.map((_, i) => {
      let d = ang(i + 3) - ang(i - 3);
      d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
      return d / (6 * seg[i]); // signed curvature a unit, + = turning towards NOR
    }),
    avg = (a: number[], w: number) =>
      a.map((_, i) => {
        let t = 0;
        for (let k = -w; k <= w; k++) t += a[(i + k + N) % N];
        return t / (2 * w + 1);
      }),
    kap = avg(raw, 3),
    v = kap.map(k => Math.min(80, Math.sqrt(22 / Math.max(1e-6, Math.abs(k) / M)))); // m/s: 22 m/s² of grip, 290 km/h tops
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < N; i++) {
      // twice round: accelerating at 7 m/s² out of a corner, braking at 20 m/s² into the next
      const a = (i - 1 + N) % N,
        b = (N - 1 - i + 1) % N,
        c = N - 1 - i;
      v[i] = Math.min(v[i], Math.sqrt(v[a] ** 2 + 2 * 7 * seg[a] * M));
      v[c] = Math.min(v[c], Math.sqrt(v[b] ** 2 + 2 * 20 * seg[c] * M));
    }
  let t = 0;
  for (let i = 0; i < N; i++) ARC.push((t += (seg[i] * 2) / (v[i] + v[(i + 1) % N])));
  for (let i = 0; i <= N; i++) ARC[i] /= t;
  LINE.push(...avg(kap, 10).map(k => Math.max(-3, Math.min(3, k * 160))));
}
/** Float point index for a share of the lap's time. */
function arcAt(f: number) {
  let lo = 0,
    hi = N;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ARC[m] <= f) lo = m;
    else hi = m;
  }
  return lo + (f - ARC[lo]) / (ARC[hi] - ARC[lo]);
}
type XZ = {x: number; z: number};
/** A fixed TV camera: tower at (x, y, z) looking at (tx, tz) on track point i. */
type TV = XZ & {i: number; y: number; tx: number; tz: number; yaw: number; pitch: number};
export function trackPoint2D(c: Car) {
  if (c.pit > 0) return [362 + ((c.num * 23) % 170), 525];
  const d = R && R.t < 0 ? c.dist - 1 + Math.max(0, 1 + R.t / FORM) : c.dist, // formation lap as in 3D
    i = Math.floor(arcAt(((d % 1) + 1) % 1)) % N;
  return [PTS[i].sx, PTS[i].sy];
}

// like Pocket Pilots: rendered at low resolution WITH antialias and scaled up in blocks: big pixels, no jagged edges
export const renderer = (() => {
  try {
    return new THREE.WebGLRenderer({canvas: $('gl'), antialias: true});
  } catch (e) {
    // the browser's GPU process is down (or WebGL is off): say so and retry until it is back
    $('loadT').textContent = 'NO 3D GRAPHICS · RETRYING… (RESTART THE BROWSER IF IT LASTS)';
    setTimeout(() => location.reload(), 10000);
    throw e;
  }
})();
// GPU lost mid-game (driver reset, browser GPU process crash): reload, the game saves on pagehide
$('gl').addEventListener('webglcontextlost', () => setTimeout(() => location.reload(), 1000));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap; // hard pixelated shadows
const PIX = 0.42;
export const track = new THREE.Scene(),
  globe = new THREE.Scene();
export const cam = new THREE.PerspectiveCamera(55, 1, 1, 6000),
  gcam = new THREE.PerspectiveCamera(40, 1, 1, 5000);
export function resize() {
  renderer.setPixelRatio(PIX * Math.min(2, devicePixelRatio || 1));
  renderer.setSize(innerWidth, innerHeight, false);
  cam.aspect = gcam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
  gcam.updateProjectionMatrix();
}
addEventListener('resize', resize);
export const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.position.set(-300, 500, 200);
track.add(sun, sun.target);
export const SUN_DIR = new THREE.Vector3(-0.45, 0.75, 0.3).normalize();
/** Graphics options (Options menu), this browser's: shadows on or off (off by default: they cost about a third of the
    frame rate), the frame-rate counter. */
export const GFX: {shadows: boolean; fps: boolean} = {
  shadows: false,
  fps: false,
  ...JSON.parse(localStorage.getItem('pe-gfx') || '{}')
};
export function setGfx(k: keyof typeof GFX, on: boolean) {
  GFX[k] = on;
  sun.castShadow = GFX.shadows;
  localStorage.setItem('pe-gfx', JSON.stringify(GFX));
}
sun.castShadow = GFX.shadows;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0003;
export const sky = (() => {
  // sky dome: gradient + blurred clouds, follows the camera
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(4500, 24, 12),
    new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
      map: canvasTex(512, 256, (g, w, h) => {
        const gr = g.createLinearGradient(0, 0, 0, h / 2);
        gr.addColorStop(0, '#3f86d6');
        gr.addColorStop(1, '#8fc3e8');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h / 2);
        g.fillStyle = '#8fc3e8';
        g.fillRect(0, h / 2, w, h / 2);
        let s = 11;
        const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
        g.filter = 'blur(3px)';
        for (let k = 0; k < 40; k++) {
          const x = r() * w,
            y = h * (0.3 + r() * 0.17),
            rx = 8 + r() * 26;
          g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.35})`;
          for (const ox of [-w, 0, w]) {
            g.beginPath();
            g.ellipse(x + ox, y, rx, rx * 0.35, 0, 0, 7);
            g.fill();
          }
        }
      })
    })
  );
  m.renderOrder = -1;
  track.add(m);
  return m;
})();
export const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x3a5a2a, 0.65);
track.add(hemi);
export const fog = new THREE.Fog(0x8fc3e8, 350, 1500);
track.fog = fog;
function canvasTex(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  rep?: number
) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = THREE.NearestFilter;
  if (rep) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, rep);
  }
  return t;
}
export const tmpV0 = new THREE.Vector3(),
  tmpS = new THREE.Vector3();
let seed = 7;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const photo = (f: string) => {
  const t = new THREE.TextureLoader().load(f);
  t.magFilter = THREE.NearestFilter;
  t.anisotropy = 4;
  return t;
};
const TINT = new THREE.Color(...TERRAIN.tint),
  TREE_C = new THREE.Color(0x2f5a22).multiply(TINT); // Blue Marble tone (real colours)
const GROUND_K = 0xb9b9b9; // sun + sky light brightens: this way the ground shows its texture colour (same as on the globe)
/* real terrain: AWS Terrain Tiles elevation + OpenStreetMap, already in scene coordinates (web/public/terrain.js, `uv run pe-data terrain`) */
export const TER = window.TERRAIN,
  RELIEF = 2; // RELIEF: vertical exaggeration, Sebring is almost flat (−5/+2 m)
for (let j = 0, G = TER.grid; j < G; j++)
  for (let i = 0; i < G; i++) {
    // the elevation eases down to the far ground (y −1) in the last 10% of the edge
    const e = Math.min(i, j, G - 1 - i, G - 1 - j) / (G * 0.05),
      t = Math.min(1, e);
    TER.h[j * G + i] = TER.h[j * G + i] * t - (TER.scale / RELIEF) * (1 - t);
  }
export function groundY(x: number, z: number) {
  const G1 = TER.grid - 1,
    fx = Math.min(Math.max(((x + TER.half) / (2 * TER.half)) * G1, 0), G1 - 1e-3),
    fz = Math.min(Math.max(((z + TER.half) / (2 * TER.half)) * G1, 0), G1 - 1e-3);
  const i = Math.floor(fx),
    j = Math.floor(fz),
    u = fx - i,
    v = fz - j,
    h = (a: number, b: number) => TER.h[b * TER.grid + a];
  return (
    (((h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v) * RELIEF) /
    TER.scale
  );
}
/* tiled ground (web/public/ground/<level>_<col>_<row>.jpg, `pe-data terrain`): a single painted ground as a pyramid.
   Near the camera the more detailed tiles load; while they arrive the level above shows (no holes or seams) */
export const GROUND = (() => {
  const [LV, TP] = TER.tile,
    E = TER.far,
    S = 32,
    N = S + 3,
    SPLIT = 1.5,
    nodes = new Map<string, Tile>(),
    grp = new THREE.Group(),
    cl = (v: number) => Math.min(S, Math.max(0, v));
  track.add(grp);
  function geoFor(x0: number, z0: number, sz: number) {
    // S×S mesh over the elevation + a 4-unit skirt downwards (hides cracks between levels)
    const pos = [],
      uv = [],
      idx = [];
    for (let jj = 0; jj < N; jj++)
      for (let ii = 0; ii < N; ii++) {
        const a = cl(ii - 1) / S,
          b = cl(jj - 1) / S,
          x = x0 + a * sz,
          z = z0 + b * sz,
          rim = ii % (N - 1) === 0 || jj % (N - 1) === 0;
        pos.push(x, groundY(x, z) - (rim ? 4 : 0), z);
        uv.push(a, 1 - b);
        if (ii < N - 1 && jj < N - 1) {
          const p = jj * N + ii;
          idx.push(p, p + N, p + 1, p + 1, p + N, p + N + 1);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nm = g.attributes.normal;
    for (let k = 0; k < nm.count; k++) {
      const ii = k % N,
        jj = (k / N) | 0;
      if (ii < 2 || jj < 2 || ii > N - 3 || jj > N - 3) nm.setXYZ(k, 0, 1, 0);
    }
    return g;
  }
  /** A ground tile of the quadtree: level l, column i, row j; used = last tick it was selected. */
  type Tile = XZ & {
    k: string;
    l: number;
    sz: number;
    i: number;
    j: number;
    ready: boolean;
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> | null;
    used: number;
  };
  function node(l: number, i: number, j: number) {
    const k = l + '_' + i + '_' + j;
    let n = nodes.get(k);
    if (!n) {
      const sz = (2 * E) / 2 ** l;
      n = <Tile>{k, l, sz, x: -E + (i + 0.5) * sz, z: -E + (j + 0.5) * sz, i, j, ready: false, mesh: null, used: 0};
      nodes.set(k, n);
    }
    return n;
  }
  function load(n: Tile) {
    if (n.mesh) return;
    const t = new THREE.TextureLoader().load(
      'ground/' + n.k + '.jpg',
      () => (n.ready = true),
      undefined,
      () => (n.ready = true)
    ); // failed: blank tile, never stuck loading
    t.magFilter = THREE.NearestFilter;
    t.anisotropy = 4;
    n.mesh = new THREE.Mesh(
      geoFor(n.x - n.sz / 2, n.z - n.sz / 2, n.sz),
      new THREE.MeshLambertMaterial({map: t, color: GROUND_K})
    );
    n.mesh.receiveShadow = true;
    n.mesh.visible = false;
    grp.add(n.mesh);
  }
  let tick = 0,
    sharp = false; // false: a tile wants more detail and its children are still loading
  function sel(n: Tile, p: THREE.Vector3) {
    // more detail if the camera is closer than SPLIT × the tile side (≈ 1.5 px per tile pixel)
    load(n);
    n.used = tick;
    const d = Math.hypot(Math.max(0, Math.abs(p.x - n.x) - n.sz / 2), p.y, Math.max(0, Math.abs(p.z - n.z) - n.sz / 2));
    if (n.l < LV - 1 && d < n.sz * SPLIT) {
      const ch = [0, 1, 2, 3].map(q => node(n.l + 1, 2 * n.i + (q & 1), 2 * n.j + (q >> 1)));
      for (const c of ch) {
        load(c);
        c.used = tick;
      }
      if (ch.every(c => c.ready)) return ch.forEach(c => sel(c, p));
      sharp = false;
    }
    if (n.ready) n.mesh!.visible = true;
    else sharp = false;
  }
  return {
    /** The ground under the camera has all its detail (as of the last update). */
    ready: () => sharp,
    update(p: THREE.Vector3) {
      tick++;
      for (const n of nodes.values()) if (n.mesh) n.mesh.visible = false;
      sharp = true;
      sel(node(0, 0, 0), p);
      if (tick % 300 === 0)
        for (const n of [...nodes.values()])
          if (n.l > 1 && n.mesh && tick - n.used > 600) {
            // frees the ones unseen for ~10 s
            grp.remove(n.mesh);
            n.mesh.geometry.dispose();
            n.mesh.material.map?.dispose();
            n.mesh.material.dispose();
            nodes.delete(n.k);
          }
    }
  };
})();
{
  // extruded OSM buildings
  for (const [h, col, r] of TER.buildings) {
    const s = new THREE.Shape();
    s.moveTo(r[0], -r[1]);
    for (let k = 2; k < r.length; k += 2) s.lineTo(r[k], -r[k + 1]);
    const m = new THREE.Mesh(
      new THREE.ExtrudeGeometry(s, {depth: h, bevelEnabled: false}),
      new THREE.MeshLambertMaterial({color: col})
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = groundY(r[0], r[1]);
    m.castShadow = m.receiveShadow = true;
    track.add(m);
  }
}
function ribbon(a: number, b: number, y: number, colorFn: (i: number) => string | null) {
  // closed strip along the track, between lateral distances a and b
  const pos: number[] = [],
    col: number[] = [],
    cc = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N,
      p = PTS[i],
      q = PTS[j],
      np = NOR[i],
      nq = NOR[j];
    const v = [
      [p.x + np.x * a, p.z + np.z * a],
      [p.x + np.x * b, p.z + np.z * b],
      [q.x + nq.x * a, q.z + nq.z * a],
      [q.x + nq.x * b, q.z + nq.z * b]
    ];
    for (const k of [0, 2, 1, 1, 2, 3]) pos.push(v[k][0], y, v[k][1]);
    const c = colorFn(i);
    if (!c) {
      pos.length -= 18;
      continue;
    }
    cc.set(c);
    for (let k = 0; k < 6; k++) col.push(cc.r, cc.g, cc.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide}));
  m.receiveShadow = true;
  return m;
}
const ROAD_Y = 0.25; // height of the asphalt
const CURVE = PTS.map((_, i) => {
  const a = NOR[(i - 3 + N) % N],
    b = NOR[(i + 3) % N];
  return Math.abs(a.x * b.z - a.z * b.x);
}); // local turn
const kerb = (i: number) => (CURVE[i] > 0.06 ? ((i >> 1) % 2 ? '#d8352f' : '#f2f2f2') : null); // red/white kerbs only in corners
track.add(
  ribbon(-5, 5, ROAD_Y, () => '#3c3f45'),
  ribbon(4.5, 4.9, 0.3, () => '#e8e8e8'),
  ribbon(-4.9, -4.5, 0.3, () => '#e8e8e8'),
  ribbon(5, 6.6, 0.28, kerb),
  ribbon(-6.6, -5, 0.28, kerb)
); // asphalt at its real width (~16 m)
{
  // finish line
  const sf = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 2.5),
    new THREE.MeshLambertMaterial({
      map: canvasTex(16, 4, g => {
        for (let x = 0; x < 16; x++)
          for (let y = 0; y < 4; y++) {
            g.fillStyle = (x + y) % 2 ? '#fff' : '#111';
            g.fillRect(x, y, 1, 1);
          }
      })
    })
  );
  sf.rotation.x = -Math.PI / 2;
  sf.rotation.z = Math.atan2(-NOR[0].z, NOR[0].x);
  sf.position.set(PTS[0].x, 0.4, PTS[0].z);
  track.add(sf); // the width (local x axis) crosses the track along the normal
}
const PITL: XZ[] = [];
for (let k = 0; k < TER.pit.length; k += 2) PITL.push({x: TER.pit[k], z: TER.pit[k + 1]}); // real pit lane (OSM)
function pitPoint(t: number) {
  // t 0..1 along the pit lane
  let len = 0;
  const seg = PITL.slice(1).map((q, k) => {
    const l = Math.hypot(q.x - PITL[k].x, q.z - PITL[k].z);
    len += l;
    return l;
  });
  let d = t * len,
    k = 0;
  while (k < seg.length - 1 && d > seg[k]) d -= seg[k++];
  const a = PITL[k],
    b = PITL[k + 1],
    u = d / seg[k];
  return {x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, h: Math.atan2(b.z - a.z, b.x - a.x)};
}
// fixed TV cameras, placed like a broadcast: platforms outside the 6 tightest corners (≈ 55 m from the track),
// finish line from the grandstand side (opposite the pits) and pit entry/exit from the wall, between pit lane and track; 8 units (≈ 13 m) high
export const TVS = (() => {
  let cx = 0,
    cz = 0;
  for (const p of PTS) {
    cx += p.x / N;
    cz += p.z / N;
  }
  const cam = (tx: number, tz: number, dx: number, dz: number, d: number, i: number): TV => {
    // tower d units from point (tx, tz) in direction (dx, dz), looking at the point
    const l = Math.hypot(dx, dz) || 1,
      x = tx + (dx / l) * d,
      z = tz + (dz / l) * d,
      y = groundY(x, z) + 8;
    return {i, x, y, z, tx, tz, yaw: Math.atan2(tz - z, tx - x), pitch: Math.atan2(groundY(tx, tz) + 1 - y, d)};
  };
  const side = (p: XZ, nx: number, nz: number) => ((p.x - cx) * nx + (p.z - cz) * nz > 0 ? [nx, nz] : [-nx, -nz]); // normal pointing out of the circuit
  const inPoly = (x: number, z: number, q: number[]) => {
    let o = false;
    for (let a = 0, b = q.length - 2; a < q.length; b = a, a += 2)
      if (q[a + 1] > z !== q[b + 1] > z && x < ((q[b] - q[a]) * (z - q[a + 1])) / (q[b + 1] - q[a + 1]) + q[a]) o = !o;
    return o;
  };
  const clear = (c: TV) => {
    // no building blocks the line of sight (samples every ~3 units)
    const n = Math.ceil(Math.hypot(c.tx - c.x, c.tz - c.z) / 3);
    for (let s = 1; s < n; s++) {
      const t = s / n,
        x = c.x + (c.tx - c.x) * t,
        z = c.z + (c.tz - c.z) * t,
        y = c.y + (groundY(c.tx, c.tz) + 1 - c.y) * t;
      if (TER.buildings.some(([bh, , q]: [number, unknown, number[]]) => bh + 14 > y && inPoly(x, z, q))) return false;
    }
    return true;
  };
  const best = (tx: number, tz: number, dx: number, dz: number, d: number, i: number) => {
    // preferred distance and alternatives
    const cs = [d, d * 0.75, d * 1.4, d * 0.5].map(e => cam(tx, tz, dx, dz, e, i));
    return cs.find(clear) || cs[0]; // always on its side; if something blocks, closer or further
  };
  const w = 15,
    k = PTS.map((_, i) => {
      const a = PTS[(i - w + N) % N],
        b = PTS[i],
        c = PTS[(i + w) % N];
      return (
        (Math.abs(Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x) + 3 * Math.PI) % (2 * Math.PI)) -
        Math.PI
      );
    });
  const pm = PITL[PITL.length >> 1],
    ps = (pm.x - PTS[0].x) * NOR[0].x + (pm.z - PTS[0].z) * NOR[0].z > 0 ? -1 : 1; // side opposite the pits
  const out = [best(PTS[0].x, PTS[0].z, NOR[0].x * ps, NOR[0].z * ps, 30, 0)]; // finish line, from the grandstand
  for (const i of k.map((_, i) => i).sort((a, b) => Math.abs(k[b]) - Math.abs(k[a]))) {
    if (out.length === 7) break;
    if (out.some(o => Math.min(Math.abs(o.i - i), N - Math.abs(o.i - i)) < 60)) continue;
    const a = PTS[(i - w + N) % N],
      b = PTS[i],
      c = PTS[(i + w) % N];
    out.push(best(b.x, b.z, b.x - (a.x + c.x) / 2, b.z - (a.z + c.z) / 2, 35, i)); // outside the apex
  }
  out.sort((a, b) => a.i - b.i);
  const m = PITL.length - 1,
    pit = (p: XZ, f: XZ, i: number) => {
      // on the wall, ≈ 70 m down the pit lane, looking back at cars coming in/out
      const l = Math.hypot(f.x - p.x, f.z - p.z) || 1,
        ux = (f.x - p.x) / l,
        uz = (f.z - p.z) / l,
        c = {x: p.x + ux * 45, z: p.z + uz * 45};
      const t = PTS.reduce((a, b) => (Math.hypot(b.x - c.x, b.z - c.z) < Math.hypot(a.x - c.x, a.z - c.z) ? b : a)),
        wx = t.x - c.x,
        wz = t.z - c.z,
        wl = Math.hypot(wx, wz) || 1;
      const x = c.x + (wx / wl) * Math.min(8, wl * 0.5),
        z = c.z + (wz / wl) * Math.min(8, wl * 0.5); // from the pit lane towards the track: the wall
      return best(p.x, p.z, x - p.x, z - p.z, Math.hypot(x - p.x, z - p.z), i);
    };
  return [...out, pit(PITL[0], PITL[Math.min(m, 3)], N), pit(PITL[m], PITL[Math.max(0, m - 3)], N + 1)]; // pit entry and exit at the end
})();
{
  // low-poly trees (faceted crown) where the ground is forest
  const segD = (x: number, z: number, c: TV) => {
    // plan distance from the tree to a TV camera's line of sight (those trees are skipped)
    const vx = c.tx - c.x,
      vz = c.tz - c.z,
      u = Math.min(1, Math.max(0, ((x - c.x) * vx + (z - c.z) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(x - c.x - vx * u, z - c.z - vz * u);
  };
  const T = TER.trees,
    n = T.length / 2,
    crown = new THREE.IcosahedronGeometry(4.2, 0),
    trunk = new THREE.CylinderGeometry(0.6, 0.8, 4, 5);
  const tm = new THREE.InstancedMesh(crown, new THREE.MeshPhongMaterial({flatShading: true, shininess: 0}), n);
  const km = new THREE.InstancedMesh(trunk, new THREE.MeshLambertMaterial({color: 0x5a3f26}), n),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    cc = new THREE.Color();
  for (let k = 0; k < n; k++) {
    const x = T[2 * k] + (rnd() - 0.5) * 5,
      z = T[2 * k + 1] + (rnd() - 0.5) * 5,
      s = (0.8 + rnd() * 0.9) * +!TVS.some(c => segD(x, z, c) < 9),
      y = Math.max(Math.abs(x), Math.abs(z)) > TER.half ? -1 : groundY(x, z); // outside the elevation, the far ground is at −1
    q.setFromEuler(e.set(0, rnd() * 6.3, 0));
    m4.compose(tmpV0.set(x, y + 4 * s + 2.6 * s, z), q, tmpS.set(s * 1.1, s * 0.95, s * 1.1));
    tm.setMatrixAt(k, m4);
    tm.setColorAt(k, cc.setHSL(0.27 + rnd() * 0.06, 0.45 + rnd() * 0.15, 0.2 + rnd() * 0.08).multiply(TINT));
    m4.makeScale(s, s, s).setPosition(x, y + 2 * s, z);
    km.setMatrixAt(k, m4);
  }
  tm.castShadow = km.castShadow = true;
  track.add(tm, km);
}
/* cars */
export const CAR_S = 0.29; // real scale: 10×5 units ×0.29 ×1.607 m ≈ 4.7 × 2.3 m (a GT)
const carGeo = new THREE.BoxGeometry(10, 3, 5),
  cabGeo = new THREE.BoxGeometry(4.5, 2.2, 4),
  cabMat = new THREE.MeshLambertMaterial({color: 0x15181d});
export const classMat: Record<string, THREE.MeshLambertMaterial> = {};
for (const [k, c] of Object.entries(CLASSES))
  classMat[k] = new THREE.MeshLambertMaterial({color: c.col, emissive: 0x000000});
export const playerMat = new THREE.MeshLambertMaterial({color: LIVERIES[0].c});
export let carObjs: {g: THREE.Group; c: any; w?: Wheels; lod?: THREE.LOD}[] = [],
  preview: any[] = [];
export function paintPlayer() {
  playerMat.color.set(LIVERIES[G.livery].c);
}
// glTF models in metres (front towards −x, wheels on y 0), same files as the garage: real size, so a GTP is longer
// than an LMP2; "body" takes the class or livery material, unlit lights stay, the rest goes flat Lambert.
// Each class has a few chassis (CHASSIS in rules.ts), one model each; AI cars get them in turn, yours is your pick.
// The box stays as a fallback while a model loads
const M_UNIT = 1.607; // metres per scene unit (the track fit onto OSM)
export const MODEL: Record<string, THREE.Object3D> = {}; // by file, sized for the track (the garage resets that)
export const FAR: typeof MODEL = {}, // the same cars in few triangles (the far_* meshes), drawn from FAR_D units away
  FAR_D = 70;
/** The dark lining lies a few mm under the bodywork and came through it as black patches: its depth counts as 3 cm
 *  further from the camera (BACK in scripts/cars.ts), so the body in front of it always wins. */
const lining = (sh: THREE.Shader) => {
  sh.vertexShader = sh.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    vec4 back = projectionMatrix * vec4(mvPosition.xy, mvPosition.z - 0.03 * length(modelViewMatrix[0].xyz), 1.0);
    gl_Position.z = back.z / back.w * gl_Position.w;`
  );
};
for (const file of new Set(Object.values(CHASSIS).flatMap(l => l.map(h => h.file))))
  new GLTFLoader().load(`models/vehicles/race/${file}.glb`, gl => {
    const m = gl.scene;
    m.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const t = o.material as THREE.MeshStandardMaterial;
      if (t.name === 'body') o.userData.body = true;
      else if (!(t instanceof THREE.MeshBasicMaterial))
        o.material = new THREE.MeshLambertMaterial({color: t.color, side: t.side, vertexColors: t.vertexColors});
      if (/^(far_)?dark$/.test(o.name)) (o.material as THREE.Material).onBeforeCompile = lining;
      o.castShadow = true;
    });
    const far = new THREE.Group();
    far.add(...m.children.filter(o => o.name.startsWith('far_')));
    for (const o of [m, far]) {
      o.scale.setScalar(1 / (CAR_S * M_UNIT)); // the car group is scaled by CAR_S
      o.rotation.y = Math.PI; // the group drives towards +x
    }
    MODEL[file] = m;
    FAR[file] = far;
    buildCars();
  });
// the wheels of a model (nodes wheel_fl/fr/rl/rr, split by scripts/cars.ts) and how the car last moved
type Wheels = {m: THREE.Object3D; x: number; z: number; h: number; steer: number};
/** Rolls a model's wheels over some metres of road and points the front ones `steer` radians to the driver's right. */
export function rollWheels(m: THREE.Object3D, metres: number, steer = 0) {
  for (const w of m.children) {
    if (!w.name.startsWith('wheel_')) continue;
    w.rotation.order = 'YXZ'; // roll on the axle first, then steer
    w.rotation.z = (w.rotation.z + metres / w.position.y) % (2 * Math.PI); // the axle's height = the radius
    if (w.name.startsWith('wheel_f')) w.rotation.y = -steer;
  }
}
const WHEELBASE = 2.8, // m
  LOCK = 0.45; // the most the front wheels turn, rad
/** Wheels of a car on the circuit: they roll what it moved since the last frame and steer into the bend it takes. */
function turnWheels(g: THREE.Group, w: Wheels, dt: number) {
  const ds = Math.hypot(g.position.x - w.x, g.position.z - w.z) * M_UNIT,
    h = -g.rotation.y,
    dh = Math.atan2(Math.sin(h - w.h), Math.cos(h - w.h));
  if (ds > 30)
    w.steer = 0; // a jump (a skip, the page back in view), not driving
  else {
    if (ds > 0.01) {
      const want = Math.max(-LOCK, Math.min(LOCK, Math.atan((WHEELBASE * dh) / ds)));
      w.steer += (want - w.steer) * Math.min(1, dt * 6);
    }
    rollWheels(w.m, (ds * CAR_S) / g.scale.x, w.steer); // AERIAL draws the cars bigger: bigger wheels, fewer turns
  }
  Object.assign(w, {x: g.position.x, z: g.position.z, h});
}
export function buildCars() {
  carObjs.forEach(o => track.remove(o.g));
  carObjs = [];
  const list = R ? R.cars : makeCars();
  preview = list;
  for (const c of list) {
    let w: Wheels | undefined, lod: THREE.LOD | undefined;
    const g = new THREE.Group(),
      mat = c.me ? playerMat : classMat[c.cls],
      model = MODEL[chassisOf(c).file];
    if (model) {
      const m = model.clone();
      lod = new THREE.LOD();
      lod.addLevel(m, 0);
      lod.addLevel(FAR[chassisOf(c).file].clone(), FAR_D);
      lod.traverse(o => o.userData.body && ((o as THREE.Mesh).material = mat));
      g.add(lod);
      w = {m, x: 1e9, z: 0, h: 0, steer: 0};
    } else {
      const b = new THREE.Mesh(carGeo, mat),
        cab = new THREE.Mesh(cabGeo, cabMat);
      b.position.y = 2;
      cab.position.set(-0.8, 4.6, 0);
      b.castShadow = cab.castShadow = true;
      g.add(b, cab);
    }
    track.add(g);
    carObjs.push({g, c, w, lod});
  }
  paintPlayer();
}
let PSIDE = 0, // which side of the pit lane the garages are on: away from the track
  PLINE = 0, // the start line along the pit lane (0..1): pit stops begin there, on the sim's lap count
  PEXIT = 0, // the track point by the pit lane's exit
  POUT = 0; // which side of the track the pit lane is on (NOR sign)
const LANE_V = 10, // pit lane speed, units/s (≈ 58 km/h)
  ROOM = 3.8, // the farthest a car's centre goes from the track's middle (asphalt ±5)
  SIDE = 2.1, // lateral gap to pass a car
  NEAR = 3; // points ahead (≈ 20 m) a car looks for one in its way
function pitSetup() {
  if (PSIDE) return;
  const m = pitPoint(0.5),
    near = (x: number, z: number) =>
      PTS.reduce((b, q, k) => (Math.hypot(q.x - x, q.z - z) < Math.hypot(PTS[b].x - x, PTS[b].z - z) ? k : b), 0),
    t = PTS[near(m.x, m.z)];
  PSIDE = (t.x - m.x) * -Math.sin(m.h) + (t.z - m.z) * Math.cos(m.h) > 0 ? -1 : 1;
  let b = 1e9;
  for (let u = 0; u <= 1; u += 0.002) {
    const p = pitPoint(u),
      d = Math.hypot(p.x - PTS[0].x, p.z - PTS[0].z);
    if (d < b) [b, PLINE] = [d, u];
  }
  const e = pitPoint(1);
  PEXIT = near(e.x, e.z);
  POUT = (e.x - PTS[PEXIT].x) * NOR[PEXIT].x + (e.z - PTS[PEXIT].z) * NOR[PEXIT].z > 0 ? 1 : -1;
}
function boxPoint(i: number, out = 1) {
  // the team's garage: slots past the start line, so a stop never drives backwards; parked 4 units to the side
  pitSetup();
  const a = PLINE + 0.06,
    p = pitPoint(a + ((0.95 - a) * (i + 0.5)) / carObjs.length);
  return {x: p.x - Math.sin(p.h) * 4 * PSIDE * out, z: p.z + Math.cos(p.h) * 4 * PSIDE * out, h: p.h};
}
const lerpP = (a: {x: number; z: number; h: number}, b: {x: number; z: number; h: number}, u: number) => {
  let dh = b.h - a.h;
  dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI;
  return {x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, h: a.h + dh * u};
};
/** A spot on track: float point index a, lateral offset lat (+ = NOR side). */
function onTrack(a: number, lat: number) {
  const i0 = Math.floor(a) % N,
    i1 = (i0 + 1) % N,
    t = a - Math.floor(a),
    n0 = NOR[i0],
    n1 = NOR[i1],
    nx = n0.x + (n1.x - n0.x) * t,
    nz = n0.z + (n1.z - n0.z) * t;
  return {
    x: PTS[i0].x + (PTS[i1].x - PTS[i0].x) * t + nx * lat,
    z: PTS[i0].z + (PTS[i1].z - PTS[i0].z) * t + nz * lat,
    h: Math.atan2(n0.hz + (n1.hz - n0.hz) * t, n0.hx + (n1.hx - n0.hx) * t)
  };
}
// what the eye keeps between frames: lateral place, pit stop length, the catch-up after a stop
const VIS = new Map<Car, {lat: number; a: number; pit0: number; back: number}>();
(window as any).VIS = VIS;
/** Car i in a stop of t seconds: its box along the pit lane (0..1), seconds to get there and from there to the exit. */
function lane(i: number, t: number) {
  pitSetup();
  let len = 0;
  for (let k = 1; k < PITL.length; k++) len += Math.hypot(PITL[k].x - PITL[k - 1].x, PITL[k].z - PITL[k - 1].z);
  const tb = PLINE + 0.06 + ((0.95 - PLINE - 0.06) * (i + 0.5)) / carObjs.length,
    k = Math.max(1, ((1 - PLINE) * len) / LANE_V / (t * 0.7)); // a short stop drives faster
  return {tb, tIn: ((tb - PLINE) * len) / LANE_V / k, tOut: ((1 - tb) * len) / LANE_V / k};
}
/** How far the stop of a car is, as it is seen in 3D. */
export function pitNow(c: Car) {
  const i = carObjs.findIndex(o => o.c === c);
  if (i < 0 || !c.stop) return null;
  const {tIn, tOut} = lane(i, c.stop.t);
  return stopNow(c, tIn, tOut);
}
/** In the pit lane: in from the start line, stop in the garage, out to the exit; then on track by the exit. */
function inPit(c: Car, i: number, v: {lat: number; pit0: number; back: number}) {
  if (!v.pit0) v.pit0 = c.stop?.t ?? c.pit; // the whole stop, also when the page opens in the middle of it
  const box = boxPoint(i, 0),
    {tb, tIn, tOut} = lane(i, v.pit0),
    e = v.pit0 - c.pit;
  v.back = ARC[PEXIT]; // back on track by the exit, then the gap to the sim closes over the next 40 % of the lap
  v.lat = POUT * ROOM;
  if (e < tIn) {
    const p = pitPoint(PLINE + (tb - PLINE) * (e / tIn));
    return lerpP(onTrack(0, POUT * ROOM), p, Math.min(1, e / 2)); // turning off the track into the lane
  }
  if (c.pit < tOut) {
    const p = pitPoint(1 - (1 - tb) * (c.pit / tOut));
    return lerpP(onTrack(PEXIT, POUT * ROOM), p, Math.min(1, c.pit / 1.5)); // and back onto it
  }
  return lerpP(box, boxPoint(i), Math.min(1, (e - tIn) / 2, (c.pit - tOut) / 2)); // into the garage and out
}
/** Puts every car on track, in the pit lane or in its garage, wheels turning; returns the player's spot. */
export function placeCars(dt: number) {
  const me = putCars(dt);
  const zoom = Math.tan((55 * Math.PI) / 360) / Math.tan((cam.fov * Math.PI) / 360); // the TV camera's zoom
  for (const {g, w, lod} of carObjs) {
    if (w) turnWheels(g, w, dt);
    if (lod) lod.levels[1].distance = (FAR_D * zoom * g.scale.x) / CAR_S; // by its size on screen
  }
  return me;
}
function putCars(dt: number) {
  let me: {x: number; z: number; h: number} | null = null;
  const run: {c: Car; g: THREE.Group; v: {lat: number; a: number; pit0: number; back: number}; i: number}[] = [];
  carObjs.forEach(({g, c}, i) => {
    let v = VIS.get(c);
    if (!v) VIS.set(c, (v = {lat: LINE[0], a: 0, pit0: 0, back: 0}));
    let w;
    if (!R || R.done || c.dnf)
      w = boxPoint(i); // before the start, after the flag or retired: in its garage
    else if (c.pit > 0) w = inPit(c, i, v);
    else {
      v.pit0 = 0;
      run.push({c, g, v, i});
      return;
    }
    g.position.set(w.x, g.position.y * (1 - Math.min(1, dt * 3)), w.z); // the pit lane is on the ground, y 0
    g.rotation.y = -w.h;
    if (c.me) me = w;
  });
  if (!R) return me;
  const form = R.t < 0;
  for (const r of run) {
    const c = r.c,
      v = r.v;
    let f = form ? c.dist - 1 + Math.max(0, 1 + R.t / FORM) : c.dist; // formation lap: a lap behind the grid slot
    f = ((f % 1) + 1) % 1;
    if (v.back && !form) {
      if (f < 0.4)
        f += v.back * (1 - f / 0.4); // out of the pits ahead of the sim's line count: let it catch up
      else v.back = 0;
    }
    v.a = arcAt(f);
  }
  run.sort((p, q) => p.v.a - q.v.a);
  for (const r of run) {
    const {c, v} = r,
      i0 = Math.floor(v.a) % N;
    let want = form ? (r.i % 2 ? 2.2 : -2.2) : LINE[i0] + (((c.num * 7) % 5) - 2) * 0.25; // grid two by two, else the line
    if (!form) {
      // cars just ahead or alongside: take the clear lateral spot nearest the line (and where it already is)
      const by = run.filter(o => o !== r && (o.v.a - v.a + N + 1) % N < NEAR + 1).map(o => o.v.lat),
        clear = (x: number) => Math.abs(x) <= ROOM && by.every(l => Math.abs(x - l) >= SIDE - 0.1),
        spots = [want, ...by.flatMap(l => [l - SIDE, l + SIDE])].filter(clear);
      if (spots.length)
        want = spots.reduce((b, x) =>
          Math.abs(x - want) + Math.abs(x - v.lat) < Math.abs(b - want) + Math.abs(b - v.lat) ? x : b
        );
    }
    want = Math.max(-ROOM, Math.min(ROOM, want));
    const lat0 = v.lat;
    v.lat += (want - v.lat) * Math.min(1, dt * 3);
    const w = onTrack(v.a, v.lat),
      ahead = onTrack(v.a + 0.5, v.lat);
    w.h = Math.atan2(ahead.z - w.z, ahead.x - w.x) + Math.atan2(v.lat - lat0, 25 * dt + 1e-6); // yaw into a lane change (≈ 25 units/s ahead)
    r.g.position.set(w.x, ROAD_Y, w.z); // tyres on the asphalt
    r.g.rotation.y = -w.h;
    if (c.me) me = w;
  }
  return me;
}
