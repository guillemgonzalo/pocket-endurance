import {BufferGeometryUtils} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {localAt, rainAt, scuff, stopNow, tankOf, yellowAt} from './race';
import {LOCAL_ZONE, PIT_IN, SC_LAP} from './rules';
import * as THREE from 'three';
import {lit} from './lamps';
import {twoShadows} from './shadows';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {$, CHASSIS, CLASSES, LIVERIES, chassisOf} from './data';
import {G, R} from './save';
import {FORM, makeCars, type Car} from './sim';
import LINE_DATA from './line.json';
import {MASS, bodyY, ride, still, type Ride, type Shape} from './springs';
import {bits, mud, smoke, strips} from './dust';
import {hurt, smears, swing, wreckage, type Blow, type Hurt} from './damage';
import {sparks} from './sparks';
import {CLEAR, dice, drive, kerbRoom, put, wrap, type Body, type Driver, type Way} from './drive';
/* ================= 3D: circuit ================= */
export const TRACK =
  'M335 497L545 500Q610 498 628 465Q640 440 636 400L632 285Q630 215 618 205Q600 198 585 195Q560 175 530 172Q505 175 490 200Q450 290 380 320Q330 335 250 336L90 338Q62 340 58 325Q56 305 70 290L90 245Q110 205 140 192Q200 165 250 148Q270 135 345 65Q380 30 400 18Q412 15 425 35Q445 60 470 62Q500 75 540 70Q580 55 610 42L680 40Q692 45 690 70L688 280Q688 310 700 330L790 450Q805 475 790 500L770 600Q760 630 730 632L210 632Q140 632 112 600Q95 575 108 530Q120 505 170 500Z';
export const N: number = TERRAIN.loop.length / 2, // points round the lap, ≈ 2.2 m apart
  EDGE = Array.from({length: N}, (_, i): [number, number] => [TERRAIN.edge[2 * i], TERRAIN.edge[2 * i + 1]]), // asphalt's left (−) and right (+) edge from each point, units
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
  } // 3D: layout measured on the aerial photo, 2D: map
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
const RIDE = kerbRoom((TERRAIN as any).kerbs, (TERRAIN as any).verge.room, N);
/** A lateral place kept on the track at point i: a car's half width and a bit inside the asphalt, or out over the kerbs. */
const within = (i: number, lat: number, kerbs: boolean) =>
  Math.max(EDGE[i][0] + 0.85 - (kerbs ? RIDE[0][i] : 0), Math.min(EDGE[i][1] - 0.85 + (kerbs ? RIDE[1][i] : 0), lat));
/* Racing lines and speeds of each kind of car, test-driven by scripts/line.ts: lat = lateral place at each point (units,
   + = NOR side), arc[k] = share of a lap's time to reach point k (arc[N] = 1), so the sim's lap share maps to a place on
   track with the same lap time. */
type Line = {lat: number[]; arc: number[]} & Way;
const STEP = PTS.reduce((l, p, i) => l + Math.hypot(PTS[(i + 1) % N].x - p.x, PTS[(i + 1) % N].z - p.z), 0) / N, // units between points
  // tyre grip and downforce (scripts/line.ts tunes them)
  FEEL = {GTP: [1.4, 0.0021, 400, 0.0007], LMP2: [1.35, 0.002, 370, 0.0007], GT3: [1.32, 0.0009, 262, 0.0006]};
const LINES = Object.fromEntries(
  Object.entries(LINE_DATA).map(([k, {lat, v}]) => {
    const arc = [0],
      seg: number[] = [],
      dir: number[] = [];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N,
        q = (i + 4) % N,
        p = (i - 4 + N) % N,
        d = Math.hypot(
          PTS[j].x + NOR[j].x * lat[j] - PTS[i].x - NOR[i].x * lat[i],
          PTS[j].z + NOR[j].z * lat[j] - PTS[i].z - NOR[i].z * lat[i]
        );
      arc.push(arc[i] + d / (v[i] + v[j]));
      seg.push(d);
      dir.push(
        Math.atan2(
          PTS[q].z + NOR[q].z * lat[q] - PTS[p].z - NOR[p].z * lat[p],
          PTS[q].x + NOR[q].x * lat[q] - PTS[p].x - NOR[p].x * lat[p]
        )
      );
    }
    const [mu, down, power, drag] = FEEL[k as keyof typeof FEEL],
      way: Way = {
        lat,
        k: dir.map(
          (_, i) => wrap(dir[(i + 1) % N] - dir[(i - 1 + N) % N], 2 * Math.PI) / (seg[i] + seg[(i - 1 + N) % N])
        ),
        v: seg.map((d, i) => (d * arc[N]) / (arc[i + 1] - arc[i])),
        mu,
        down,
        power,
        drag,
        time: 2 * arc[N] * 1.607
      };
    return [k, {...way, arc: arc.map(t => t / arc[N])}];
  })
) as Record<keyof typeof LINE_DATA, Line>;
/** The racing line of a car of this class. */
export const lineOf = (cls: string) => (cls === 'GTP' || cls === 'LMP2' ? LINES[cls] : LINES.GT3);
/** Value of a list at a float track point. */
const mix = (l: number[], a: number) => {
  const i = Math.floor(a),
    p = l[((i % N) + N) % N];
  return p + (l[(((i + 1) % N) + N) % N] - p) * (a - i);
};
/** Share of the lap's time at a float track point, and the point at a share. */
const fAt = ({arc}: Line, a: number) => arc[Math.floor(a)] + (arc[Math.floor(a) + 1] - arc[Math.floor(a)]) * (a % 1);
export function arcAt({arc}: Line, f: number) {
  let lo = 0,
    hi = N;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (arc[m] <= f) lo = m;
    else hi = m;
  }
  return lo + (f - arc[lo]) / (arc[hi] - arc[lo]);
}
type XZ = {x: number; z: number};
/** A fixed TV camera: tower at (x, y, z) looking at (tx, tz) on track point i. */
type TV = XZ & {i: number; y: number; tx: number; tz: number; yaw: number; pitch: number};
/** The stretch of the plan under a local yellow, as points of an SVG line. */
export const zone2D = (at: number) =>
  Array.from({length: 8}, (_, i) => {
    const f = at - LOCAL_ZONE[0] + ((LOCAL_ZONE[0] + LOCAL_ZONE[1]) * i) / 7,
      p = PTS[Math.floor(arcAt(lineOf('GTD'), ((f % 1) + 1) % 1)) % N];
    return `${p.sx},${p.sy}`;
  }).join(' ');
export function trackPoint2D(c: Car) {
  const v = R?.done ? VIS.get(c) : undefined; // after the flag it is wherever it is drawn
  if (v ? v.lane : c.pit > 0) return [362 + ((c.num * 23) % 170), 525];
  if (v) return [PTS[Math.floor(v.a) % N].sx, PTS[Math.floor(v.a) % N].sy];
  const d = R && R.t < 0 ? c.dist - 1 + Math.max(0, 1 + R.t / FORM) : c.dist, // formation lap as in 3D
    i = Math.floor(arcAt(lineOf(c.cls), ((d % 1) + 1) % 1)) % N;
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
/** Aims the sun's shadows (shadows.ts). */
export const shade = twoShadows(track, sun, 1300);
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
export function canvasTex(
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
  RELIEF = 1; // vertical exaggeration: none, the real relief (Sebring is almost flat, −5/+2 m)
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
  function geoFor(x0: number, z0: number, sz: number, l: number) {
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
        // the wide cells of the far levels cut corners: a bit lower, or they would come up through the road
        pos.push(x, groundY(x, z) - (rim ? 4 : 0) - (l < LV - 1 ? (0.0027 * sz) / S : 0), z);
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
      geoFor(n.x - n.sz / 2, n.z - n.sz / 2, n.sz, n.l),
      new THREE.MeshLambertMaterial({map: t, color: GROUND_K})
    );
    n.mesh.receiveShadow = true;
    n.mesh.renderOrder = -9; // the road goes on top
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
  // extruded buildings in one mesh; the ones with a bottom are open roofs on posts
  const parts: THREE.BufferGeometry[] = [],
    c = new THREE.Color(),
    add = (g: THREE.BufferGeometry, x: number, y: number, z: number) => {
      const n = g.attributes.position.count;
      g.translate(x, y, z);
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array(n).fill([c.r, c.g, c.b]).flat(), 3));
      parts.push(g.index ? g.toNonIndexed() : g);
    };
  for (const [h, col, r, from] of TER.buildings as [number, string, number[], number][]) {
    const s = new THREE.Shape(),
      y = groundY(r[0], r[1]);
    s.moveTo(r[0], -r[1]);
    for (let k = 2; k < r.length; k += 2) s.lineTo(r[k], -r[k + 1]);
    c.set(col);
    add(new THREE.ExtrudeGeometry(s, {depth: h - from, bevelEnabled: false}).rotateX(-Math.PI / 2), 0, y + from, 0);
    if (!from) continue;
    const n = r.length / 2 - 1,
      side = (k: number) => Math.hypot(r[2 * k + 2] - r[2 * k], r[2 * k + 3] - r[2 * k + 1]);
    if (n === 4 && Math.min(...Array.from({length: n}, (_, k) => side(k))) < 1) continue; // a flag or a lamp
    const mx = r.slice(2).reduce((t, v, k) => t + (k % 2 ? 0 : v), 0) / n,
      mz = r.slice(2).reduce((t, v, k) => t + (k % 2 ? v : 0), 0) / n;
    c.set('#c9ccce');
    for (let k = 0; k < n; k++) {
      if (side(k) < 1) continue; // posts only at real corners
      const [x, z] = [r[2 * k], r[2 * k + 1]],
        l = Math.hypot(mx - x, mz - z) || 1;
      add(new THREE.BoxGeometry(0.16, from, 0.16), x + ((mx - x) / l) * 0.4, y + from / 2, z + ((mz - z) / l) * 0.4);
    }
  }
  const m = new THREE.Mesh(
    BufferGeometryUtils.mergeBufferGeometries(parts),
    new THREE.MeshLambertMaterial({vertexColors: true})
  );
  m.castShadow = m.receiveShadow = true;
  track.add(m);
}
type Lat = (i: number) => number;
function ribbon(
  a: Lat,
  b: Lat,
  y: number | [Lat, Lat],
  colorFn: (i: number) => string | null,
  pts: XZ[] = PTS,
  nor: XZ[] = NOR
) {
  // closed strip along the track, between lateral distances a and b at each point; or an open one along other points.
  // y = its height, or the height of each side
  const pos: number[] = [],
    col: number[] = [],
    cc = new THREE.Color();
  for (let i = 0; i < (pts === PTS ? N : pts.length - 1); i++) {
    const j = (i + 1) % pts.length,
      p = pts[i],
      q = pts[j],
      np = nor[i],
      nq = nor[j];
    const v = [
      [p.x + np.x * a(i), p.z + np.z * a(i)],
      [p.x + np.x * b(i), p.z + np.z * b(i)],
      [q.x + nq.x * a(j), q.z + nq.z * a(j)],
      [q.x + nq.x * b(j), q.z + nq.z * b(j)]
    ];
    const h = typeof y === 'number' ? [y, y, y, y] : [y[0](i), y[1](i), y[0](j), y[1](j)];
    for (const k of [0, 2, 1, 1, 2, 3]) pos.push(v[k][0], h[k], v[k][1]);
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
/** Paint on the asphalt: level with it, drawn right after it and before whatever stands on it, so it never covers a
    wheel. */
export function paint(m: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>) {
  Object.assign(m.material, {depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8});
  m.renderOrder = -2;
  return m;
}
const ROADS: THREE.MeshLambertMaterial[] = [], // what the rain darkens: the track and the pit lane, not the kerbs
  SOAK = 300, // s of rain until the asphalt is as dark as it gets
  DRY = 1500, // s to dry again
  POOL = 900, // the same for the puddles: they take longer to fill, and go while the asphalt is still damp
  DRAIN = 1200,
  WATER = {pos: [] as number[], alpha: [] as number[]}, // where puddles can form, and how easily (0..1)
  water = {pool: {value: 0}, drops: {value: 0}, clock: {value: 0}};
/** How wet the asphalt looks t seconds into the race, 0..1. Only looks: the race engine goes by rainAt(). */
const wetness = (rain: number[][], t: number, soak = SOAK, dry = DRY) =>
  Math.max(0, ...rain.map(([a, b]) => Math.min(1, (Math.min(t, b) - a) / soak) - Math.max(0, t - b) / dry));
const RUBBER: THREE.MeshLambertMaterial[] = [],
  GREEN = 0.3; // how dark the line is at the start, from practice, and after the rain: 1 = the most
/** Rubber on the racing line t seconds into the race: it builds up lap after lap and the rain washes it off. */
function rubbered(rain: number[][], t: number, build = 3 * 3600, wash = 1500) {
  let a = GREEN,
    from = 0;
  const up = (s: number) => Math.min(1, a + Math.max(0, s - from) / build);
  for (const [s, e] of rain) {
    if (t < s) break;
    a = Math.max(GREEN, up(s) - (Math.min(t, e) - s) / wash);
    from = e;
  }
  return up(t);
}
/** Asphalt, concrete and kerbs, what paint goes on: almost level with the ground, so they are drawn right after it, in
    this order, without fighting it for depth. */
function base(order: number, m: ReturnType<typeof ribbon>) {
  if (order < -5) ROADS.push(m.material);
  Object.assign(m.material, {depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4});
  m.renderOrder = order;
  return m;
}
export const ROAD_Y = 0.02; // height of the asphalt over the ground, ≈ 3 cm
// blue and white kerbs where the photo shows them: KERB[side][point]
const KERB = [new Set<number>(), new Set<number>()];
// a kerb climbs away from the asphalt to its crest, drops to the grass, and dies into the ground at both ends
const CREST = 0.75, // units from the asphalt
  KERB_W = 1,
  KERB_H = 0.045, // ≈ 7 cm
  SIZE = [new Float32Array(N), new Float32Array(N)]; // 0..1 of that shape at each point, by side
for (const [d, from, to] of TER.kerbs as [number, number, number][]) {
  const s = d < 0 ? 0 : 1,
    long = (to - from + N) % N;
  for (let k = 0; k <= long; k++) {
    const i = (from + k) % N;
    if (k < long) KERB[s].add(i);
    SIZE[s][i] = Math.max(SIZE[s][i], Math.min(1, k / 3, (long - k) / 3));
  }
}
/** Height of the kerb over the asphalt at a float track point and lateral place; 0 = no kerb there. */
export function kerbY(a: number, lat: number) {
  const i = Math.floor(a + N) % N,
    j = (i + 1) % N,
    t = a - Math.floor(a),
    s = lat < (EDGE[i][0] + EDGE[i][1]) / 2 ? 0 : 1,
    size = SIZE[s][i] * (1 - t) + SIZE[s][j] * t,
    out = (lat - EDGE[i][s] * (1 - t) - EDGE[j][s] * t) * (s ? 1 : -1);
  if (!size || out <= 0 || out >= KERB_W * size) return 0;
  const x = out / size;
  return KERB_H * size * (x < CREST ? x / CREST : (KERB_W - x) / (KERB_W - CREST));
}
// what each quarter of the width is made of: old asphalt, concrete or fresh asphalt
const CONCRETE = '#6b6962',
  FRESH = '#2b2d31',
  ROAD = [0, 1, 2, 3].map(() => Array<string>(N).fill('#3c3f45'));
for (const [k, a, b, from, to] of TER.surface as number[][])
  for (let i = from; i !== to; i = (i + 1) % N) for (let q = a; q < b; q++) ROAD[q][i] = k ? FRESH : CONCRETE;
const kerb =
    (s: number, blue = '#2f5f9e', white = '#f2f2f2') =>
    (i: number) =>
      KERB[s].has(i) ? ((i >> 1) % 2 ? blue : white) : null,
  edge =
    (s: number, d = 0) =>
    (i: number) =>
      EDGE[i][s] + d;
const PITL: XZ[] = [];
for (let k = 0; k < TER.pit.length; k += 2) PITL.push({x: TER.pit[k], z: TER.pit[k + 1]}); // real pit lane (OSM), way in and way out included
/** Is it on the track's asphalt? */
const onRoad = (x: number, z: number) => {
  let k = 0,
    d = 1e9;
  PTS.forEach((p, i) => {
    const e = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (e < d) [k, d] = [i, e];
  });
  const lat = (x - PTS[k].x) * NOR[k].x + (z - PTS[k].z) * NOR[k].z;
  return lat > EDGE[k][0] && lat < EDGE[k][1];
};
// where the pit lane meets the track, the track's edge line is dashed: cars cross it there
const MOUTH = [0, 1].map(s =>
    PTS.map((p, i) => {
      const x = p.x + NOR[i].x * EDGE[i][s],
        z = p.z + NOR[i].z * EDGE[i][s];
      return PITL.some(q => Math.hypot(q.x - x, q.z - z) < 3.7 / TER.scale);
    })
  ),
  limit = (s: number) => (i: number) => (MOUTH[s][i] && (i >> 1) % 2 ? null : '#f4f4f4');
track.add(
  ...ROAD.map((c, q) => {
    const at = (f: number) => (i: number) => EDGE[i][0] + (EDGE[i][1] - EDGE[i][0]) * f;
    return base(
      -6,
      ribbon(at(q / 4), at((q + 1) / 4), ROAD_Y, i => c[i])
    ); // the road at its real width, 9 to 23 m
  }),
  paint(ribbon(edge(0, 0.1), edge(0, 0.35), ROAD_Y, limit(0))),
  paint(ribbon(edge(1, -0.35), edge(1, -0.1), ROAD_Y, limit(1))),
  ...[0, 1].flatMap(s => {
    const at = (d: number) => (i: number) => EDGE[i][s] + (s ? d : -d) * SIZE[s][i],
      top = (i: number) => ROAD_Y + KERB_H * SIZE[s][i];
    return [
      {a: at(0), b: at(CREST), ya: () => ROAD_Y, yb: top, col: kerb(s)},
      {a: at(CREST), b: at(KERB_W), ya: top, yb: () => 0, col: kerb(s, '#234672', '#a9a9a6')} // the side in the shade
    ].map(({a, b, ya, yb, col}) => {
      const m = base(-5, s ? ribbon(b, a, [yb, ya], col) : ribbon(a, b, [ya, yb], col));
      m.material.side = THREE.FrontSide; // its far side stays hidden behind the crest
      return m;
    });
  })
);
{
  // rubber: a darker band where the racing lines of all the classes go; the cars leave their own marks on top, see skid()
  const pos: number[] = [],
    alpha: number[] = [],
    all = Object.values(LINES),
    /** A strip over the points from..to; each column across it is [lateral place, how dark 0..1]. */
    strip = (from: number, to: number, cols: (i: number) => number[][], out = {pos, alpha}) => {
      const row = (i: number) =>
        cols(i).map(([lat, a]) => {
          const j = i % N,
            d = Math.max(EDGE[j][0], Math.min(EDGE[j][1], lat));
          return [PTS[j].x + NOR[j].x * d, PTS[j].z + NOR[j].z * d, a];
        });
      let p = row(from);
      for (let i = from; i < to; i++) {
        const q = row(i + 1);
        for (let k = 0; k + 1 < p.length; k++)
          for (const [x, z, a] of [p[k], q[k], p[k + 1], p[k + 1], q[k], q[k + 1]]) {
            out.pos.push(x, ROAD_Y, z);
            out.alpha.push(1, 1, 1, a);
          }
        p = q;
      }
    };
  strip(0, N, i => {
    const at = all.map(l => l.lat[i % N]),
      [a, b] = [Math.min(...at) - 1.5, Math.max(...at) + 1.5];
    return Array.from({length: 9}, (_, k) => {
      const lat = a + ((b - a) * k) / 8;
      return [lat, k % 8 ? 0.5 * Math.max(...at.map(x => Math.exp(-(((lat - x) / 0.8) ** 2)))) : 0];
    });
  });
  // the cars clear the water off their line
  const drier = (i: number) =>
    Array.from({length: 9}, (_, k) => {
      const [l, r] = EDGE[i % N],
        lat = l + ((r - l) * k) / 8;
      return [lat, 1 - Math.max(...all.map(w => Math.exp(-(((lat - w.lat[i % N]) / 1.3) ** 2))))];
    });
  strip(0, N, drier, WATER);
  const g = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(alpha, 4))
      .setAttribute(
        'normal',
        new THREE.Float32BufferAttribute(
          new Float32Array(pos.length).map((_, i) => +(i % 3 === 1)),
          3
        )
      ),
    m = new THREE.Mesh(
      g,
      new THREE.MeshLambertMaterial({color: 0x0c0d0f, vertexColors: true, transparent: true, side: THREE.DoubleSide})
    );
  RUBBER.push(m.material);
  m.name = 'rubber';
  m.receiveShadow = true;
  track.add(paint(m));
  m.renderOrder = -4; // under the paint and the dirt
}
{
  // the pit lane: concrete, 13 m between its walls and narrow on the way in and out, then the slab to the garages
  const nor = PITL.map((_, i) => {
      const a = PITL[Math.max(0, i - 1)],
        b = PITL[Math.min(PITL.length - 1, i + 1)],
        l = Math.hypot(b.x - a.x, b.z - a.z);
      return {x: -(b.z - a.z) / l, z: (b.x - a.x) / l};
    }),
    M = 1 / TER.scale,
    [from, to] = TER.garages.map((g: number) => g * (PITL.length - 1)),
    // 0 outside the walls, 1 between them, over ~30 m
    wide = (i: number) => Math.max(0, Math.min(1, (i - from) / 6, (to - i) / 6)),
    inner = () => -3.7 * M,
    outer = (d: number) => (i: number) => (3.7 + 5.6 * wide(i) + d) * M,
    between = (c: string) => (i: number) => (wide(i) > 0 ? c : null),
    strip = (a: Lat, b: Lat, y: number, c: (i: number) => string | null) => ribbon(a, b, y, c, PITL, nor),
    // the lane's limits from the track to the track, dashed while still on the track's asphalt
    bound = (at: Lat) => {
      const road = PITL.map((p, i) => onRoad(p.x + nor[i].x * at(i), p.z + nor[i].z * at(i)));
      return paint(
        strip(
          i => at(i) - 0.15 * M,
          i => at(i) + 0.15 * M,
          ROAD_Y,
          i => (road[i] && i % 2 ? null : '#f4f4f4')
        )
      );
    };
  const lane = strip(inner, outer(0), ROAD_Y, () => CONCRETE),
    at = lane.geometry.attributes.position;
  for (let i = 0; i < at.count; i++) {
    WATER.pos.push(at.getX(i), at.getY(i), at.getZ(i));
    WATER.alpha.push(1, 1, 1, 0.7);
  }
  track.add(
    base(-7, lane),
    base(-8, strip(outer(0), outer(7.6), ROAD_Y, between('#807d75'))),
    bound(() => -3.4 * M),
    bound(outer(-0.4)),
    paint(
      strip(
        () => 3.4 * M,
        () => 3.7 * M,
        ROAD_Y,
        between('#f4f4f4')
      )
    ) // the driving lane | the stalls
  );
}
// puddles: patches of noise over the asphalt, in blocks like the rest of the ground, that spread as the water rises; they
// show the sky, more so from low down, and the drops break them up while it rains
const puddles = new THREE.Mesh(
  new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(WATER.pos, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(WATER.alpha, 4)),
  new THREE.MeshBasicMaterial({vertexColors: true, transparent: true, side: THREE.DoubleSide})
);
puddles.name = 'puddles';
puddles.material.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, water);
  sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vAt;\nvoid main() {\n  vAt = position;');
  sh.fragmentShader = sh.fragmentShader
    .replace(
      'void main() {',
      `varying vec3 vAt;
      uniform float pool, drops, clock;
      float dot2(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
      float lump(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(dot2(i), dot2(i + vec2(1, 0)), f.x), mix(dot2(i + vec2(0, 1)), dot2(i + 1.0), f.x), f.y);
      }
      void main() {`
    )
    .replace(
      '#include <color_fragment>',
      `vec2 at = floor(vAt.xz * 5.0) / 5.0;
      float deep = lump(at * 0.32) * 0.7 + lump(at * 0.9 + 40.0) * 0.3 - mix(1.0, 0.61, pool) - (1.0 - vColor.a) * 0.32;
      if (deep < 0.0) discard;
      float low = 1.0 - abs(normalize(cameraPosition - vAt).y);
      diffuseColor.a = mix(0.3, 0.85, low * low) * min(1.0, 0.6 + deep * 8.0);
      diffuseColor.rgb *= 1.0 + drops * 0.35 * step(0.93, dot2(at * 5.0 + floor(clock * 8.0) * 7.0));`
    );
};
track.add(paint(puddles as any));
puddles.renderOrder = -3; // over the rubber, under the dirt
{
  // finish line
  const sf = new THREE.Mesh(
    new THREE.PlaneGeometry(EDGE[0][1] - EDGE[0][0], 1.5),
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
  sf.position.set(PTS[0].x, ROAD_Y, PTS[0].z);
  track.add(paint(sf)); // the width (local x axis) crosses the track along the normal
}
// TV cameras on towers, placed like a broadcast: platforms outside the 6 tightest corners (≈ 55 m from the track),
// finish line from the grandstand side (opposite the pits) and pit entry/exit from the wall, between pit lane and track; more along the lap until some tower sees every bit of it
// from TV_REACH units or less; 8 units (≈ 13 m) high
export const TV_REACH = 140,
  LOOK = 10; // track points between two places the cameras are planned for
const inPoly = (x: number, z: number, q: number[]) => {
    let o = false;
    for (let a = 0, b = q.length - 2; a < q.length; b = a, a += 2)
      if (q[a + 1] > z !== q[b + 1] > z && x < ((q[b] - q[a]) * (z - q[a + 1])) / (q[b + 1] - q[a + 1]) + q[a]) o = !o;
    return o;
  },
  UNIT = 1 / TER.scale, // a metre
  /** The plan of a box: centre, heading, length and width. */
  plan = (x: number, z: number, a: number, l: number, w: number) => {
    const u = [Math.cos(a) * l * 0.5, Math.sin(a) * l * 0.5],
      v = [-Math.sin(a) * w * 0.5, Math.cos(a) * w * 0.5];
    return [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1]
    ].flatMap(([s, t]) => [x + u[0] * s + v[0] * t, z + u[1] * s + v[1] * t]);
  },
  // what hides a car, with its height, plan and the circle around it: buildings, grandstands with their people, and the
  // ramps of the bridges (a deck only hides it for a moment)
  BLOCKS = [
    ...(TER.buildings as [number, unknown, number[]][]).map(([h, , q]) => ({h, q})),
    ...(TER.rows as number[]).map((l, i) => {
      const [x, z, a] = TER.stands.slice(3 * i);
      return {h: 6.5 * UNIT, q: plan(x, z, a, l, 8 * UNIT)};
    }),
    ...(TER.bridges as [number, number, number, number[]][]).flatMap(([w, from, to, r]) =>
      Array.from({length: r.length / 3 - 1}, (_, i) => i)
        .filter(i => i < from || i >= to)
        .map(i => {
          const [x, z, h, x2, z2, h2] = r.slice(3 * i, 3 * i + 6);
          return {
            h: Math.max(h, h2) + 1.3 * UNIT,
            q: plan((x + x2) / 2, (z + z2) / 2, Math.atan2(z2 - z, x2 - x), Math.hypot(x2 - x, z2 - z) + 0.5, w + 0.3)
          };
        })
    )
  ].map(({h, q}) => {
    const xs = q.filter((_, i) => i % 2 === 0),
      zs = q.filter((_, i) => i % 2),
      x = (Math.min(...xs) + Math.max(...xs)) / 2,
      z = (Math.min(...zs) + Math.max(...zs)) / 2;
    return {h, q, x, z, r: Math.max(...xs.map((a, i) => Math.hypot(a - x, zs[i] - z)))};
  });
/** Plan distance from a place to a camera's line of sight to (tx, tz). */
const segD = (x: number, z: number, c: XZ, tx: number, tz: number) => {
  const vx = tx - c.x,
    vz = tz - c.z,
    u = Math.min(1, Math.max(0, ((x - c.x) * vx + (z - c.z) * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(x - c.x - vx * u, z - c.z - vz * u);
};
/** Whether no building hides (tx, tz) from a tower; air: units to keep over the roofs. */
export function sees(c: XZ & {y: number}, tx: number, tz: number, air = 0) {
  const near = BLOCKS.filter(b => segD(b.x, b.z, c, tx, tz) < b.r),
    n = near.length && Math.ceil(Math.hypot(tx - c.x, tz - c.z) / 3), // a sample every ~3 units
    ty = groundY(tx, tz) + 1;
  for (let s = 1; s < n; s++) {
    const t = s / n,
      x = c.x + (tx - c.x) * t,
      z = c.z + (tz - c.z) * t,
      y = c.y + (ty - c.y) * t;
    if (near.some(b => b.h + (air || groundY(x, z)) > y && inPoly(x, z, b.q))) return false;
  }
  return true;
}
const inReach = (c: TV, p: XZ) => Math.hypot(p.x - c.x, p.z - c.z) < TV_REACH && sees(c, p.x, p.z);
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
  const best = (tx: number, tz: number, dx: number, dz: number, d: number, i: number) => {
    // preferred distance and alternatives
    const cs = [d, d * 0.75, d * 1.4, d * 0.5].map(e => cam(tx, tz, dx, dz, e, i));
    return cs.find(c => sees(c, tx, tz, 14)) || cs[0]; // always on its side; if something blocks, closer or further
  };
  const w = 45,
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
    if (out.some(o => Math.min(Math.abs(o.i - i), N - Math.abs(o.i - i)) < N / 15)) continue;
    const a = PTS[(i - w + N) % N],
      b = PTS[i],
      c = PTS[(i + w) % N];
    out.push(best(b.x, b.z, b.x - (a.x + c.x) / 2, b.z - (a.z + c.z) / 2, 35, i)); // outside the apex
  }
  // the rest of the lap: a tower a little ahead of each bit that none sees
  for (let i = 0; i < N; i += LOOK) {
    if (out.some(c => inReach(c, PTS[i]))) continue;
    const c = [50, 25, 0]
      .flatMap(a => [1, -1].map(s => ({j: (i + a) % N, s})))
      .map(({j, s}) => {
        const [nx, nz] = side(PTS[j], NOR[j].x, NOR[j].z);
        return best(PTS[j].x, PTS[j].z, nx * s, nz * s, 35, j);
      })
      .find(c => inReach(c, PTS[i]) && [...PTS, ...PITL].every(p => Math.hypot(p.x - c.x, p.z - c.z) > 12));
    if (c) out.push(c);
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
  const [from, to] = TER.garages.map((g: number) => Math.round(g * m)); // where the wall starts and ends
  return [...out, pit(PITL[from], PITL[from + 3], N), pit(PITL[to], PITL[to - 3], N + 1)]; // pit entry and exit at the end
})();
/** The places of the lap and of the pit lane the cameras are planned for, and which of them each tower sees. */
const VISTAS = [PTS, PITL].map(line => {
  const spots = line.filter((_, i) => i % LOOK === 0 || line === PITL);
  return {spots, seen: TVS.map(c => spots.map(p => inReach(c, p))), lap: line === PTS};
});
/** The broadcast's plan: which tower shows each place of the lap and of the pit lane. A tower keeps the car while it
 *  sees it, then the picture cuts to the one that will see it for longest. */
const SHOTS = VISTAS.flatMap(({spots, seen}) => {
  let on = -1;
  return spots.map(({x, z}, i) => {
    if (!seen[on]?.[i]) {
      const run = seen.map(s => (s.indexOf(false, i) + 1 || s.length + 1) - 1 - i),
        far = TVS.map(c => Math.hypot(c.x - x, c.z - z));
      on = Math.max(...run) ? run.indexOf(Math.max(...run)) : far.indexOf(Math.min(...far));
    }
    return {x, z, on};
  });
});
const RAD = Math.PI / 180;
/** A still picture: tower, aim, field of view (degrees). */
export type Still = {i: number; a: number; p: number; f: number};
/** Where (x, z) is in a still picture `asp` times as wide as it is tall: across and up, ±1 at its edges. */
export function inStill({i, a, p, f}: Still, x: number, z: number, asp: number) {
  const s = TVS[i],
    u = Math.tan((f * RAD) / 2),
    side = Math.atan2(z - s.z, x - s.x) - a,
    turn = side - 2 * Math.PI * Math.round(side / (2 * Math.PI)),
    d = Math.hypot(x - s.x, z - s.z),
    up = groundY(x, z) + 0.6 - s.y,
    deep = d * Math.cos(turn) * Math.cos(p) + up * Math.sin(p);
  return deep > 0.1
    ? [(d * Math.sin(turn)) / (deep * u * asp), (up * Math.cos(p) - d * Math.cos(turn) * Math.sin(p)) / (deep * u)]
    : [9, 9];
}
/** The still picture for a car at (x, z): the closest tower that holds it long enough on the way it is going, or the one
 *  that holds it for longest. Always the same ones, wherever the player left each tower. */
export function stillAt(x: number, z: number, asp: number): Still {
  const wide = (run: number) => (run > 4 ? 44 : 62), // the widest picture, degrees tall: more only for the first bit
    ENOUGH = 8, // places it goes by in about 3 s
    MOST = 14,
    EDGE = 0.86;
  const far = (p: XZ) => Math.hypot(p.x - x, p.z - z),
    near = VISTAS.map(v => v.spots.reduce((m, p, i) => (far(p) < far(v.spots[m]) ? i : m), 0)),
    l = far(VISTAS[1].spots[near[1]]) < Math.min(3, far(VISTAS[0].spots[near[0]]) / 2) ? 1 : 0, // in the pit lane
    {spots, seen, lap} = VISTAS[l];
  let best: {shot: Still; run: number; d: number} | null = null;
  TVS.forEach((s, i) => {
    const way = [{x, z}];
    let shot: Still | null = null;
    for (let k = 0; k < MOST; k++) {
      const j = lap ? (near[l] + k) % spots.length : near[l] + k;
      // a post or the end of a roof hides it only for a moment
      if (!seen[i][j] && !(k && seen[i][lap ? (j + 1) % spots.length : j + 1])) break;
      const next = [...way, spots[j]],
        a0 = Math.atan2(z - s.z, x - s.x),
        as = next.map(p => {
          const a = Math.atan2(p.z - s.z, p.x - s.x) - a0;
          return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
        }),
        ps = next.map(p => Math.atan2(groundY(p.x, p.z) + 0.6 - s.y, Math.hypot(p.x - s.x, p.z - s.z))),
        mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
      const at = {i, a: a0 + mid(as), p: mid(ps), f: 12};
      // the tightest one with all of the way in it, and some ground around the car
      while (at.f <= wide(k) && !next.every(p => inStill(at, p.x, p.z, asp).every(e => Math.abs(e) < EDGE))) at.f += 2;
      if (at.f > wide(k)) break;
      shot = at;
      way.push(spots[j]);
    }
    const run = way.length - 1,
      d = way.reduce((m, p) => m + Math.hypot(p.x - s.x, p.z - s.z), 0) / way.length;
    if (!run || !shot) return;
    const good = Math.min(run, ENOUGH),
      was = best && Math.min(best.run, ENOUGH);
    if (!best || good > was! || (good === was && d < best.d)) best = {shot, run, d};
  });
  if (best) return (best as {shot: Still}).shot;
  // none sees it (far off the track): the broadcast's tower, pointed at it
  const i = shotAt(x, z),
    s = TVS[i];
  return {
    i,
    a: Math.atan2(z - s.z, x - s.x),
    p: Math.atan2(groundY(x, z) + 0.6 - s.y, Math.hypot(x - s.x, z - s.z)),
    f: 20
  };
}
/** The tower that shows a car at (x, z). */
export const shotAt = (x: number, z: number) =>
  SHOTS.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a)).on;
/** Whether something at (x, z) would stand in a TV camera's way. */
export const inShot = (() => {
  const CELL = 4,
    key = (x: number, z: number) => Math.round(x / CELL) * 1e5 + Math.round(z / CELL),
    way = new Set<number>(); // the ground under every line of sight, 9 units to each side
  for (const s of [...SHOTS, ...TVS.map((c, on) => ({x: c.tx, z: c.tz, on}))]) {
    const c = TVS[s.on],
      n = Math.ceil(Math.hypot(s.x - c.x, s.z - c.z) / CELL);
    for (let k = 0; k <= n; k++)
      for (let u = -8; u <= 8; u += CELL)
        for (let w = -8; w <= 8; w += CELL)
          if (Math.hypot(u, w) < 9) way.add(key(c.x + ((s.x - c.x) * k) / n + u, c.z + ((s.z - c.z) * k) / n + w));
  }
  return (x: number, z: number) => way.has(key(x, z));
})();
type P = [number, number, number, number]; // x, z, bottom, top
/** A builder of plain shapes, all in two meshes: solid parts and see-through wire. */
export function solids() {
  const M = 1 / TER.scale, // one metre
    pos: number[] = [],
    col: number[] = [],
    wire: number[] = [],
    cc = new THREE.Color();
  const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) =>
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  /** A solid strip along l, from `a` to `b` units to the right of it; its colour can change along the way. */
  const strip = (l: P[], a: number, b: number, color: (i: number) => string, top?: string) => {
    const side = l.map((p, i) => {
      const u = l[Math.max(0, i - 1)],
        v = l[Math.min(l.length - 1, i + 1)],
        n = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1,
        nx = -(v[1] - u[1]) / n,
        nz = (v[0] - u[0]) / n;
      return [a, b].map(o => [p[0] + nx * o, p[1] + nz * o]);
    });
    const at = (i: number, s: number, up: number) => [side[i][s][0], l[i][2 + up], side[i][s][1]],
      paint = (c: string, n: number) => {
        cc.set(c);
        for (let k = 0; k < n; k++) col.push(cc.r, cc.g, cc.b);
      };
    for (let i = 0; i < l.length - 1; i++) {
      const j = i + 1;
      quad(pos, at(i, 0, 1), at(i, 1, 1), at(j, 1, 1), at(j, 0, 1));
      paint(top ?? color(i), 6);
      quad(pos, at(i, 0, 0), at(i, 0, 1), at(j, 0, 1), at(j, 0, 0));
      quad(pos, at(j, 1, 0), at(j, 1, 1), at(i, 1, 1), at(i, 1, 0));
      quad(pos, at(j, 0, 0), at(j, 1, 0), at(i, 1, 0), at(i, 0, 0)); // from below, seen under the bridges
      paint(color(i), 18);
    }
    const e = l.length - 1;
    quad(pos, at(0, 1, 0), at(0, 1, 1), at(0, 0, 1), at(0, 0, 0));
    quad(pos, at(e, 0, 0), at(e, 0, 1), at(e, 1, 1), at(e, 1, 0));
    paint(color(0), 12);
  };
  const line = (r: number[], h: number): P[] =>
    Array.from({length: r.length / 2}, (_, i) => {
      const y = groundY(r[2 * i], r[2 * i + 1]);
      return [r[2 * i], r[2 * i + 1], y - 0.3, y + h];
    });
  /** Wire between posts along r, from h0 to h1 over the ground. */
  const fence = (r: number[], h0: number, h1: number) => {
    const l = line(r, h1).map(([x, z, , y1]): P => [x, z, y1 - h1 + h0, y1]);
    l.forEach(([x, z, y0, y1]) =>
      strip(
        [
          [x - 0.06, z, y0, y1 + 0.1],
          [x + 0.06, z, y0, y1 + 0.1]
        ],
        -0.06,
        0.06,
        () => '#8d9296'
      )
    );
    l.slice(1).forEach((q, i) => {
      const p = l[i];
      quad(wire, [p[0], p[2], p[1]], [p[0], p[3], p[1]], [q[0], q[3], q[1]], [q[0], q[2], q[1]]);
    });
  };
  /** A box l long and w wide around (x, z), turned by h, between two heights over the ground there. */
  const block = (x: number, z: number, h: number, l: number, w: number, y0: number, y1: number, c: string) => {
    const y = groundY(x, z),
      [dx, dz] = [(Math.cos(h) * l) / 2, (Math.sin(h) * l) / 2];
    strip(
      [
        [x - dx, z - dz, y + y0, y + y1],
        [x + dx, z + dz, y + y0, y + y1]
      ],
      -w / 2,
      w / 2,
      () => c
    );
  };
  const each = (l: number[], f: (x: number, z: number, h: number, i: number) => void) => {
    for (let i = 0; i < l.length; i += 3) f(l[i], l[i + 1], l[i + 2], i / 3);
  };
  const mesh = (p: number[], m: THREE.Material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    if (p === pos) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return new THREE.Mesh(g, m);
  };
  /** Puts them on the circuit; returns the solid parts' material (m). */
  const add = (
    m: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide
    })
  ) => {
    const solid = mesh(pos, m);
    solid.castShadow = solid.receiveShadow = true;
    track.add(
      solid,
      mesh(
        wire,
        new THREE.MeshLambertMaterial({
          color: 0x9aa0a4,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.35,
          depthWrite: false
        })
      )
    );
    return m;
  };
  return {M, wire, quad, strip, line, fence, block, each, add};
}
{
  // walls, tyre stacks, fences and bridges
  const {M, quad, strip, line, fence, block, each, add} = solids();
  // 0 wall, 1 tyres, 2 fence, 3 wall with a catch fence on top
  for (const [kind, r] of TER.barriers as [number, number[]][]) {
    if (kind === 1) strip(line(r, 1.3 * M), -0.8 * M, 0.8 * M, i => (i % 4 === 3 ? '#e4e6e8' : '#2b5c97'), '#1d2026');
    else if (kind === 2) fence(r, -0.3, 2 * M);
    else strip(line(r, 1.1 * M), -0.25 * M, 0.25 * M, () => '#b9b7ae');
    if (kind === 3) fence(r, 1.1 * M, 3.6 * M);
  }
  for (const [w, from, to, r] of TER.bridges as [number, number, number, number[]][]) {
    const base = groundY(r[3 * from], r[3 * from + 1]), // the deck is level: both ends stand on the same height
      foot = w < 3,
      l: P[] = Array.from({length: r.length / 3}, (_, i) => {
        const [x, z, h] = r.slice(3 * i, 3 * i + 3),
          g = i < from || i > to ? groundY(x, z) : base;
        return [x, z, g - 0.3, g + 0.05 + h];
      }),
      deck = l.slice(from, to + 1).map(([x, z, , y]): P => [x, z, y - (foot ? 0.5 : 0.9) * M, y]),
      rail = l.map(([x, z, , y]): P => [x, z, y, y + (foot ? 1.3 : 0.9) * M]),
      c = foot ? '#a9b4c0' : '#aeaca4',
      road = foot ? '#8b9097' : '#3c3f45';
    if (from) strip(l.slice(0, from + 1), -w / 2, w / 2, () => c, road);
    strip(l.slice(to), -w / 2, w / 2, () => c, road);
    strip(deck, -w / 2, w / 2, () => c, road);
    for (const s of [-1, 1]) strip(rail, (s * w) / 2 - 0.12, (s * w) / 2 + 0.12, () => (foot ? '#2f5f9e' : '#c9c7be'));
  }
  each(TER.trucks, (x, z, h, i) => {
    const at = (d: number): [number, number, number] => [x + Math.cos(h) * d * M, z + Math.sin(h) * d * M, h];
    block(...at(-1.5), 13.5 * M, 2.6 * M, 1.1 * M, 4 * M, '#eceeee');
    block(...at(-5.5), 3 * M, 2.2 * M, 0, 1.1 * M, '#1d2026'); // wheels
    block(...at(7), 2.6 * M, 2.5 * M, 0.4 * M, 3.2 * M, ['#2f5f9e', '#a84a3c', '#e4e6e8', '#3a3d42'][i % 4]);
  });
  each(TER.planes, (x, z, h) => {
    const at = (d: number): [number, number] => [x + Math.cos(h) * d * M, z + Math.sin(h) * d * M];
    block(...at(0), h, 7.5 * M, 1.1 * M, 0.7 * M, 1.9 * M, '#eceeee');
    block(...at(1), h, 1.5 * M, 10.5 * M, 2 * M, 2.2 * M, '#eceeee');
    block(...at(-3.4), h, 0.9 * M, 3.4 * M, 1.5 * M, 1.65 * M, '#eceeee');
    block(...at(-3.4), h, 1.1 * M, 0.2 * M, 1.6 * M, 3 * M, '#2f5f9e');
    block(...at(1), h, 0.4 * M, 1.8 * M, 0, 0.7 * M, '#1d2026'); // wheels
  });
  // brake boards 300, 200 and 100 m before the corners with heavy braking, on the outside
  const STEP = Math.hypot(PTS[1].x - PTS[0].x, PTS[1].z - PTS[0].z) * TER.scale, // metres a point
    {arc} = LINES.GT3,
    pace = PTS.map((_, i) => 1 / (arc[i + 1] - arc[i]));
  for (let i = 0; i < N; i++) {
    const w = 45, // ≈ 100 m each way
      near = Array.from({length: 2 * w + 1}, (_, k) => pace[(i + k - w + N) % N]);
    if (pace[i] > Math.min(...near) || pace[(i - 1 + N) % N] === pace[i]) continue; // the slowest point of a corner
    if (pace[i] > 0.6 * pace[Math.round(i - 200 / STEP + N) % N]) continue;
    const a = NOR[(i - 9 + N) % N],
      b = NOR[(i + 9) % N],
      out = a.hx * b.hz - a.hz * b.hx > 0 ? 0 : 1; // turning towards NOR: the outside is the other edge
    for (const n of [3, 2, 1]) {
      const k = Math.round(i - (n * 100) / STEP + N) % N,
        o = NOR[k],
        spot = (e: number, d: number, back = 0): [number, number] => [
          PTS[k].x + o.x * (EDGE[k][e] + (e ? d : -d)) - o.hx * back,
          PTS[k].z + o.z * (EDGE[k][e] + (e ? d : -d)) - o.hz * back
        ],
        [x, z] = spot(out, 2.2),
        e = PITL.some(p => Math.hypot(p.x - x, p.z - z) < 8) ? 1 - out : out, // not in the pit lane
        at = (d: number, back = 0) => spot(e, d, back),
        h = Math.atan2(o.hz, o.hx);
      block(...at(2.2), h, 0.06, 1, 0.5, 1.7, '#f2f2f2');
      for (let j = 0; j < n; j++)
        block(...at(2.2 + (j - (n - 1) / 2) * 0.28, 0.05), h, 0.04, 0.14, 0.6, 1.6, '#b8323a');
      for (const d of [1.8, 2.6]) block(...at(d), h, 0.06, 0.06, 0, 0.5, '#8d9296');
    }
  }
  add();

  // palms, one by one where they stand
  const n = TER.palms.length / 2,
    leaf: number[] = [];
  for (let k = 0; k < 8; k++) {
    const at = (a: number, d: number, y: number) => [Math.cos(a) * d, y, Math.sin(a) * d],
      a = (k * Math.PI) / 4;
    quad(leaf, [0, 0, 0], at(a - 0.35, 1.1, 0.35), at(a, 2.1, -0.7), at(a + 0.35, 1.1, 0.35)); // a drooping frond
  }
  const fronds = new THREE.BufferGeometry();
  fronds.setAttribute('position', new THREE.Float32BufferAttribute(leaf, 3));
  fronds.computeVertexNormals();
  const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.13, 0.2, 5, 5),
      new THREE.MeshLambertMaterial({color: 0x7a6a55}),
      n
    ),
    crowns = new THREE.InstancedMesh(
      fronds,
      new THREE.MeshPhongMaterial({color: 0x4f6b35, flatShading: true, shininess: 0, side: THREE.DoubleSide}),
      n
    ),
    m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const x = TER.palms[2 * i],
      z = TER.palms[2 * i + 1],
      s = 0.8 + rnd() * 0.4,
      y = groundY(x, z);
    trunks.setMatrixAt(i, m4.makeScale(1, s, 1).setPosition(x, y + 2.5 * s, z));
    crowns.setMatrixAt(i, m4.makeRotationY(rnd() * 6.3).setPosition(x, y + 5 * s, z));
  }
  trunks.castShadow = crowns.castShadow = true;
  track.add(trunks, crowns);
}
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
{
  // low-poly trees (faceted crown) where the ground is forest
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
      s = (0.8 + rnd() * 0.9) * +!inShot(x, z),
      y = Math.max(Math.abs(x), Math.abs(z)) > TER.half ? -1 : groundY(x, z); // outside the elevation, the far ground is at −1
    q.setFromEuler(e.set(0, rnd() * 6.3, 0));
    m4.compose(tmpV0.set(x, y + 4 * s + 2.6 * s, z), q, tmpS.set(s * 1.1, s * 0.95, s * 1.1));
    tm.setMatrixAt(k, m4);
    tm.setColorAt(k, cc.setHSL(0.27 + rnd() * 0.06, 0.45 + rnd() * 0.15, 0.2 + rnd() * 0.08).multiply(TINT));
    m4.makeScale(s, s, s).setPosition(x, y + 2 * s, z);
    km.setMatrixAt(k, m4);
  }
  // in plots, each one drawn only when the camera (or a shadow map) sees it: all of them at once are 3 million triangles
  const PLOT = 500, // units a side
    plots = new Map<string, number[]>();
  for (let k = 0; k < n; k++) {
    tm.getMatrixAt(k, m4);
    if (!m4.elements[5]) continue; // it stood in the way of a TV camera
    const key = [12, 14].map(i => Math.floor(m4.elements[i] / PLOT)).join();
    if (!plots.has(key)) plots.set(key, []);
    plots.get(key)!.push(k);
  }
  for (const list of plots.values()) {
    const box = new THREE.Box3();
    for (const k of list) {
      tm.getMatrixAt(k, m4);
      box.expandByPoint(tmpV0.setFromMatrixPosition(m4));
    }
    const ball = box.getBoundingSphere(new THREE.Sphere());
    ball.radius += 12; // the tallest tree
    // trunks only near the circuit: farther ones are under a pixel
    for (const all of Math.hypot(ball.center.x, ball.center.z) < 1300 ? [tm, km] : [tm]) {
      const m = new THREE.InstancedMesh(all.geometry.clone(), all.material, list.length);
      m.geometry.boundingSphere = ball;
      m.frustumCulled = true; // off by default in an InstancedMesh
      list.forEach((k, i) => {
        all.getMatrixAt(k, m4);
        m.setMatrixAt(i, m4);
        if (all.instanceColor) {
          all.getColorAt(k, cc);
          m.setColorAt(i, cc);
        }
      });
      m.castShadow = true;
      track.add(m);
    }
  }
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
const YELLOW = 0xffdc6b,
  LAMPS: Record<string, number[]> = {}; // where each model's headlights are: units ahead, up and to each side
export const FAR: typeof MODEL = {}, // the same cars in few triangles (the far_* meshes), drawn from FAR_D units away
  FAR_D = 70;
/** The dark lining lies a few mm under the bodywork and came through it as black patches: its depth counts as 3 cm
 *  further from the camera (BACK in scripts/cars.ts), so the body in front of it always wins. */
const lining = (sh: THREE.Shader) => {
  lit(sh);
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
      // yellow headlights on every car (user's choice), always on. far_light carries the red ones too, in its vertices
      if (o.name === 'light') {
        (o.material as THREE.MeshBasicMaterial).color.set(YELLOW);
        const p = o.geometry.getAttribute('position'),
          mid = [0, 0, 0]; // the middle of the lamp on one side, metres ahead, up and to the side
        let n = 0;
        for (let i = 0; i < p.count; i++)
          if (p.getZ(i) > 0.45) [-p.getX(i), p.getY(i), p.getZ(i)].forEach((v, j) => ((mid[j] += v), j || n++));
        LAMPS[file] = (n ? mid.map(v => v / n) : [2.1, 0.65, 0.7]).map(v => v / M_UNIT);
      }
      o.castShadow = true;
      if (o.name === 'inner') o.visible = false; // seen only where a part has come off
    });
    const far = new THREE.Group();
    far.add(...m.children.filter(o => o.name.startsWith('far_')));
    for (const o of [m, far]) {
      o.scale.setScalar(1 / (CAR_S * M_UNIT)); // the car group is scaled by CAR_S
      o.rotation.y = Math.PI; // the group drives towards +x
    }
    SHAPE[file] = shapeOf(m);
    MODEL[file] = m;
    FAR[file] = far;
    buildCars();
  });
// the wheels of a model (nodes wheel_fl/fr/rl/rr, split by scripts/cars.ts) and how the car last moved
type Wheels = {m: THREE.Object3D; x: number; z: number; steer: number};
const SHAPE: Record<string, Shape> = {}; // by file
/** Axles and floor of a model, and each wheel's place at rest. */
function shapeOf(m: THREE.Object3D): Shape {
  const at = Object.fromEntries(m.children.map(o => [o.name, o.position])),
    low = new Map<number, number>(); // the lowest point of every 40 cm of car
  for (const o of m.children) {
    if (o.name.startsWith('wheel_')) o.userData.home = o.position.toArray();
    if (o.name !== 'body' && o.name !== 'dark') continue;
    const p = (o as THREE.Mesh).geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = Math.round(-p.getX(i) / 0.4) * 0.4;
      low.set(k, Math.min(low.get(k) ?? 9, p.getY(i)));
    }
  }
  return {
    front: -at.wheel_fl.x,
    rear: -at.wheel_rl.x,
    half: (at.wheel_fl.z + at.wheel_rl.z) / 2,
    low: [...low].filter(([, y]) => y < 0.15)
  };
}
/** Puts the bodywork where its springs have it, and each wheel on its bit of road. */
function pose(m: THREE.Object3D, file: string, r: Ride) {
  const y = bodyY(r, MASS[file], SHAPE[file], 0, 0);
  for (const o of m.children) {
    const k = WHEELS.indexOf(o.name);
    if (k >= 0) {
      // its arch comes down on it: the tyre gives, or it would stick out through the bodywork
      const [x, high, z] = o.userData.home,
        arch = bodyY(r, MASS[file], SHAPE[file], -x, z) - TYRE_W * Math.abs(r.y[2]),
        flat = Math.max(0, r.up[k] - arch);
      o.position.y = high + r.up[k] - flat / 2;
      o.matrixAutoUpdate = !flat; // squashed straight down, however far it has turned: not something .scale can do
      if (!flat) continue;
      o.updateMatrix();
      for (const i of [1, 5, 9]) o.matrix.elements[i] *= 1 - flat / 2 / high;
      o.matrixWorldNeedsUpdate = true;
    } else {
      // it turns about the top of the wheels, so the arches do not move sideways off them
      o.position.set(-ARCH_Y * r.y[1], y, ARCH_Y * r.y[2]);
      o.rotation.set(-r.y[2], 0, -r.y[1]);
    }
  }
}
const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'],
  TYRE_W = 0.18, // m, half a tyre's width
  ARCH_Y = 0.65; // m, the top of the wheels
/** Height of the road under a wheel over flat asphalt, m: kerbs and their ribs, and the bumps of what it is made of.
 *  The old concrete of the airfield is the rough part of Sebring; how rough is by eye, nobody has measured it. */
function bump(a: number, lat: number) {
  const i = Math.floor(a + N) % N,
    kerb = kerbY(a, lat) * M_UNIT,
    [l, r] = EDGE[i],
    q = ROAD[Math.max(0, Math.min(3, Math.floor(((lat - l) / (r - l)) * 4)))][i],
    soft = under(a, lat),
    rough = soft === 'g' || soft === 'd' ? 0.018 : q === CONCRETE ? 0.007 : q === FRESH ? 0.0007 : 0.002;
  return (
    kerb * (1 + 0.1 * Math.sin(a * 28)) +
    rough * (Math.sin(a * 0.53 + lat * 0.2) + 0.5 * Math.sin(a * 2.3 + lat) + 0.4 * Math.sin(a * 6.1 - lat * 2))
  );
}
const SPARKS = sparks();
track.add(SPARKS.mesh);
const MUD = mud(),
  BITS = bits(),
  SMEARS = smears(),
  CLOUDS = smoke(), // of tyres and of dry earth
  MARKS = strips(1, 3600, 0.15), // dirt: a couple of dozen wheels clean it
  SKIDS = strips(20, 3600, 0.015), // rubber left by tyres that lock, slide, scrub or spin: it sticks much longer
  BLACK = new THREE.Color(0x0c0d0f),
  SMOKE = new THREE.Color(1, 1, 1),
  SOIL = {
    g: [0x9a8c62, 0x3d3420].map(c => new THREE.Color(c)), // dry earth and grass, and mud
    d: [0xb9a377, 0x4a3d26].map(c => new THREE.Color(c))
  };
track.add(MUD.mesh, BITS.mesh, SMEARS.mesh, CLOUDS.mesh, ...MARKS.meshes.map(paint));
for (const mesh of SKIDS.meshes) {
  track.add(paint(mesh));
  mesh.name = 'skids';
  mesh.renderOrder = -4; // with the rubber of the line: under the paint, the puddles and the dirt
}
/** A car's tyres leave rubber: now and then one locks on the brakes (it stops turning, smokes and leaves a black line),
 *  more in the wet and nearly always in a mistake; braking and cornering hard scrub a bit off, and
 *  a slide draws two lines; so do the driven wheels when it leaves its stall (putCars). Only looks. `slows` and `turns` = m/s², turns to the right. */
function skid(v: Seen, c: Car, g: THREE.Group, s: Shape, slows: number, turns: number, dt: number) {
  const wet = rainAt(R!, R!.t),
    speed = v.lane ? v.du : v.v,
    slides = !v.lane && Math.abs(v.yaw) > 0.12,
    was = v.hard ?? '',
    now = v.lane
      ? ''
      : slows > (was === 'brake' ? 6 : 12)
        ? 'brake'
        : Math.abs(turns) > (was === 'turn' ? 10 : 15)
          ? 'turn'
          : '';
  v.hard = now;
  if (now && now !== was) {
    const x = Math.random(),
      one = Math.random() < 0.5 ? 0 : 1;
    if (now === 'brake' && x < (v.slip || c.hold > 0 ? 0.8 : wet ? 0.09 : 0.05))
      v.skid = {
        on: Math.random() < 0.3 ? [0, 1] : [one],
        dark: wet ? 0.25 : 0.65,
        left: 0.3 + Math.random() * 0.8,
        lock: true
      };
    else if (!wet && x < 0.1)
      v.skid = {
        on: now === 'brake' ? [0, 1] : turns > 0 ? [0, 2] : [1, 3], // in a corner, the outside ones
        dark: 0.12 + Math.random() * 0.14,
        left: 0.4 + Math.random() * 1.2
      };
  }
  if (v.skid && ((v.skid.left -= dt) < 0 || (!v.skid.burn && ((!now && !slides) || speed < 3)))) v.skid = undefined;
  const k = v.skid,
    on = slides ? [2, 3] : (k?.on ?? []);
  // the longer the tyre slides, the hotter it gets and the more it smokes
  const smokes = !!(k?.lock || k?.burn || slides);
  v.heat = Math.max(0, Math.min(1, (v.heat ?? 0) + (smokes ? 1.6 : -0.8) * dt));
  if (!on.length && !v.rub) return;
  const h = -g.rotation.y,
    [x, z] = [Math.cos(h), Math.sin(h)],
    off = v.h + v.yaw - onTrack(v.a, 0).h,
    near = g.position.distanceTo(cam.position) < 200;
  v.rub = [0, 1, 2, 3].map(i => {
    const f = (i < 2 ? s.front : s.rear) / M_UNIT,
      side = (i % 2 ? s.half : -s.half) / M_UNIT,
      p = {x: g.position.x + x * f - z * side, z: g.position.z + z * f + x * side},
      last = v.rub?.[i],
      tarmac = () =>
        v.lane ||
        !under(
          v.a + (f * Math.cos(off) - side * Math.sin(off)) / STEP,
          v.lat + f * Math.sin(off) + side * Math.cos(off)
        );
    if (!on.includes(i) || !tarmac()) return undefined;
    if (near && smokes) CLOUDS.add(p.x, ROAD_Y, p.z, x * speed, z * speed, v.heat!, SMOKE, wet, dt);
    if (!last) return p;
    const far = Math.hypot(p.x - last.x, p.z - last.z);
    if (far < (v.lane ? 0.5 : 3.5)) return last;
    if (far < 15)
      SKIDS.add(...([last.x, last.z, p.x, p.z, ROAD_Y, 0.19, BLACK, slides ? (wet ? 0.2 : 0.5) : k!.dark] as const));
    return p;
  });
  if (!v.rub.some(Boolean)) v.rub = undefined;
}
/** What a car's wheels do on loose ground: dust or mud behind them, and dirt on the asphalt until they are clean. */
function soil(v: Seen, g: THREE.Group, s: {front: number; rear: number; half: number}, dt: number) {
  const h = -g.rotation.y,
    [x, z] = [Math.cos(h), Math.sin(h)],
    wet = +rainAt(R!, R!.t),
    near = g.position.distanceTo(cam.position) < 200;
  v.feet = [s.front, s.front, s.rear, s.rear].map((f, i) => {
    const on = f / M_UNIT,
      side = (i % 2 ? s.half : -s.half) / M_UNIT,
      p = {x: g.position.x + x * on - z * side, z: g.position.z + z * on + x * side},
      off = v.h + v.yaw - onTrack(v.a, 0).h,
      u = v.lane
        ? ''
        : under(
            v.a + (on * Math.cos(off) - side * Math.sin(off)) / STEP,
            v.lat + on * Math.sin(off) + side * Math.cos(off)
          ),
      was = v.feet?.[i];
    if (u === 'g' || u === 'd') {
      if (near && v.v > 2) {
        if (!wet) CLOUDS.add(p.x, ROAD_Y, p.z, x * v.v, z * v.v, Math.min(1, 0.35 + v.v / 25), SOIL[u][0], false, dt);
        else if (Math.random() < dt * Math.min(40, v.v * 1.5)) MUD.add(p.x, ROAD_Y, p.z, x * v.v, z * v.v, SOIL[u][1]);
      }
      return {...p, dirt: 1, u};
    }
    if (!was || was.dirt < 0.05) return undefined;
    const far = Math.hypot(p.x - was.x, p.z - was.z);
    if (far < 1.5) return was;
    if (far < 15) MARKS.add(was.x, was.z, p.x, p.z, ROAD_Y, 0.2, SOIL[was.u][1], was.dirt * 0.6);
    return {...p, dirt: was.dirt * Math.exp(-far / 25), u: was.u};
  });
}
/** Every car on its springs, dt seconds later. */
function rideCars(dt: number) {
  SPARKS.move(dt, ROAD_Y); // before the new ones: the cars have moved already
  const lit = Math.min(1, (sun.intensity + hemi.intensity) / 1.65);
  MUD.move(dt, lit);
  BITS.move(dt, ROAD_Y);
  WRECK.move(dt, ROAD_Y);
  CLOUDS.move(dt, lit);
  MARKS.move(dt);
  SKIDS.move(R && rainAt(R, R.t) ? dt * 4 : dt); // the rain washes them off sooner
  for (const o of carObjs) {
    const {g, c, w} = o,
      file = chassisOf(c).file,
      v = VIS.get(c),
      s = SHAPE[file];
    if (!w || !s) continue;
    damage(g, c, w.m, v, dt);
    if (!v) {
      pose(w.m, file, still());
      continue;
    }
    const speed = (v.lane ? v.du : v.v) * M_UNIT,
      m = MASS[file],
      push = dt > 0 && v.was >= 0 ? [(speed - v.was) / dt, speed * speed * (v.k / M_UNIT)] : [0, 0],
      off = v.h + v.yaw - onTrack(v.a, 0).h,
      road = [s.front, s.front, s.rear, s.rear].map((x, i) => {
        if (v.lane) return 0;
        const side = (i % 2 ? s.half : -s.half) / M_UNIT, // to the right
          on = x / M_UNIT;
        return bump(
          v.a + (on * Math.cos(off) - side * Math.sin(off)) / STEP,
          v.lat + on * Math.sin(off) + side * Math.cos(off)
        );
      });
    v.was = speed;
    ride(v.ride, m, s, 1 - Math.min(1, c.fuel / tankOf(c)), push, speed, road, dt);
    pose(w.m, file, v.ride);
    soil(v, g, s, dt);
    if (dt > 0) skid(v, c, g, s, -push[0], push[1], dt);
    if (dt > 0) wreck(v, c, g, dt);
    // the front wheels clean what they go over (the back ones follow them)
    const h = -g.rotation.y,
      [cx, cz, rolled] = [Math.cos(h), Math.sin(h), (speed / M_UNIT) * dt];
    if (rolled > 0)
      for (const side of [-s.half / M_UNIT, s.half / M_UNIT]) {
        const [x, z] = [
          g.position.x + (cx * s.front) / M_UNIT - cz * side,
          g.position.z + (cz * s.front) / M_UNIT + cx * side
        ];
        MARKS.pass(x, z, rolled);
        SKIDS.pass(x, z, rolled);
      }
    const hit = v.ride.hit;
    if (hit && m.skid && speed > 35 && hit[1] > 0.02 && g.position.distanceTo(cam.position) < 200) {
      const h = -g.rotation.y,
        [x, z] = [Math.cos(h), Math.sin(h)],
        on = hit[0] / M_UNIT;
      SPARKS.add(
        Math.ceil(Math.min(14, hit[1] * 150)),
        g.position.x + x * on,
        ROAD_Y + 0.02,
        g.position.z + z * on,
        (x * speed) / M_UNIT,
        (z * speed) / M_UNIT
      );
    }
  }
}
/** Rolls a model's wheels, but the `stuck` ones, over some metres of road and points the front ones `steer` radians to the driver's right. */
export function rollWheels(m: THREE.Object3D, metres: number, steer = 0, stuck: number[] = [], spin = 0) {
  for (const w of m.children) {
    if (!w.name.startsWith('wheel_')) continue;
    w.rotation.order = 'YXZ'; // roll on the axle first, then steer
    if (!stuck.includes(WHEELS.indexOf(w.name)))
      w.rotation.z =
        (w.rotation.z + (metres + (w.name.startsWith('wheel_r') ? spin : 0)) / w.userData.home[1]) % (2 * Math.PI); // the axle's height at rest = the radius
    if (w.name.startsWith('wheel_f')) w.rotation.y = -steer;
  }
}
const WHEELBASE = 2.8, // m
  STEER = 5, // times the true angle (6° at most, in the hairpin), which cannot be seen at this size
  LOCK = 0.37; // the most the front wheels turn, rad: more and some tyres come out through the bodywork
/** Angle the front wheels are drawn at, rad to the right: well over the true one, to a believable lock; the small
 *  corrections of a straight fade out, and in a slide they point where the car is going, not where its nose is. */
function steerOf(v: Seen) {
  const a = v.lane && v.du < 1 ? 0 : Math.atan((WHEELBASE * v.k) / M_UNIT) - (v.lane ? 0 : v.yaw / 2);
  return LOCK * Math.tanh((STEER * a * Math.abs(a)) / (Math.abs(a) + 0.004) / LOCK);
}
/** What is broken under a car, on its wheels: a bent suspension leans one in at the top, bent steering points it outwards.
    Such a car also runs a little sideways. */
function bendWheels(m: THREE.Object3D, bent: Car['mech'] = {}) {
  const {suspension: lean, steering: toe} = bent;
  for (const w of m.children) {
    const k = WHEELS.indexOf(w.name);
    if (k < 0) continue;
    const side = k % 2 ? -1 : 1;
    w.rotation.x = lean?.wheel === k ? -side * 0.22 * lean.bad : 0;
    if (toe?.wheel === k) w.rotation.y += side * 0.3 * toe.bad;
    else if (k > 1) w.rotation.y = lean?.wheel === k ? side * 0.12 * lean.bad : 0;
  }
  const worst = toe ?? lean;
  if (m.parent) m.parent.rotation.y = worst ? (worst.wheel % 2 ? -1 : 1) * 0.045 * worst.bad : 0;
}
/** Wheels of a car on the circuit: they roll what it moved since the last frame and steer into the bend it takes. */
function turnWheels(g: THREE.Group, w: Wheels, v: Seen | undefined, dt: number) {
  const ds = Math.hypot(g.position.x - w.x, g.position.z - w.z) * M_UNIT,
    jump = ds > 30; // a skip, the page back in view: not driving
  w.steer = jump || !v ? 0 : w.steer + (steerOf(v) - w.steer) * Math.min(1, dt * 8);
  rollWheels(w.m, jump ? 0 : ds, w.steer, v?.skid?.lock ? v.skid.on : [], v?.skid?.burn ? 15 * dt : 0);
  bendWheels(w.m, w.m.userData.bent);
  Object.assign(w, {x: g.position.x, z: g.position.z});
}
const bodyOf = (c: Car) => (c.me ? playerMat : classMat[c.cls]);
export function buildCars() {
  carObjs.forEach(o => track.remove(o.g));
  carObjs = [];
  const list = R ? R.cars : makeCars();
  preview = list;
  for (const c of list) {
    let w: Wheels | undefined, lod: THREE.LOD | undefined;
    const g = new THREE.Group(),
      mat = bodyOf(c),
      model = MODEL[chassisOf(c).file];
    if (model) {
      const m = model.clone();
      lod = new THREE.LOD();
      lod.addLevel(m, 0);
      lod.addLevel(FAR[chassisOf(c).file].clone(), FAR_D);
      lod.traverse(o => o.userData.body && ((o as THREE.Mesh).material = mat));
      g.add(lod);
      w = {m, x: 1e9, z: 0, steer: 0};
    } else {
      const b = new THREE.Mesh(carGeo, mat),
        cab = new THREE.Mesh(cabGeo, cabMat);
      b.position.y = 2;
      cab.position.set(-0.8, 4.6, 0);
      b.castShadow = cab.castShadow = true;
      g.add(b, cab);
    }
    g.scale.setScalar(CAR_S);
    track.add(g);
    carObjs.push({g, c, w, lod});
  }
  paintPlayer();
}
/** From far away (AERIAL) each car is a dot of its colour, yours bigger and on top: the cars keep their real size. */
const dots = [5, 9].map((size, k) => {
  const p = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({
      size,
      sizeAttenuation: false,
      vertexColors: true,
      depthTest: false,
      transparent: true,
      fog: false
    })
  );
  p.frustumCulled = p.visible = false;
  p.renderOrder = 10 + k;
  track.add(p);
  return p;
});
export function showDots(on: boolean) {
  dots.forEach((p, k) => {
    p.visible = on;
    if (!on) return;
    const cars = carObjs.filter(o => o.g.visible && !!o.c.me === !!k),
      col = cars.map(o => (k ? playerMat : classMat[o.c.cls]).color);
    p.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        cars.flatMap(({g}) => [g.position.x, g.position.y + 1, g.position.z]),
        3
      )
    );
    p.geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(
        col.flatMap(c => [c.r, c.g, c.b]),
        3
      )
    );
  });
}
let PSIDE = 0, // which side of the pit lane the garages are on: away from the track
  PLEN = 0; // the pit lane's length, units
/** Where the pit lane leaves the track and joins it again: float track point, and lateral place. */
const ENDS = {in: {a: 0, lat: 0}, out: {a: 0, lat: 0}};
const LANE_V = 10, // pit lane speed, units/s (≈ 58 km/h)
  STALL = 4, // units from the middle of the lane to a car in its stall
  SWING = 8, // units along the lane to turn into it
  MERGE = 40; // units to steer off the track into the lane, and back
function pitSetup() {
  if (PSIDE) return;
  const m = pitPoint(0.5),
    near = (x: number, z: number) =>
      PTS.reduce((b, q, k) => (Math.hypot(q.x - x, q.z - z) < Math.hypot(PTS[b].x - x, PTS[b].z - z) ? k : b), 0),
    t = PTS[near(m.x, m.z)];
  PSIDE = (t.x - m.x) * -Math.sin(m.h) + (t.z - m.z) * Math.cos(m.h) > 0 ? -1 : 1;
  for (let k = 1; k < PITL.length; k++) PLEN += Math.hypot(PITL[k].x - PITL[k - 1].x, PITL[k].z - PITL[k - 1].z);
  for (const [k, u] of [
    ['in', 0],
    ['out', 1]
  ] as const) {
    const p = pitPoint(u),
      i = near(p.x, p.z),
      n = NOR[i],
      dx = p.x - PTS[i].x,
      dz = p.z - PTS[i].z,
      a = i + (dx * n.hx + dz * n.hz) / Math.hypot(PTS[(i + 1) % N].x - PTS[i].x, PTS[(i + 1) % N].z - PTS[i].z);
    ENDS[k] = {a, lat: dx * n.x + dz * n.z};
  }
  freeStalls();
}
const STALLS = Object.values(CLASSES).reduce((n, c) => n + c.cars, 0); // one a car
const FREE: number[] = []; // where along the pit lane (0..1) a car can stop: no wall in the way
/** Car i's garage along the pit lane (0..1): all along the pit wall, evenly over the free part.
    The whole wall is needed: closer than ~8 m a car cannot steer out past the one in front. */
const slot = (i: number) => FREE[Math.floor(((i + 0.5) / STALLS) * FREE.length)];
/** The free part: the real wall bulges into the stalls around the stairs of a footbridge. */
function freeStalls() {
  const M = 1 / TER.scale,
    walls = (TER.barriers as [number, number[]][]).flatMap(([, r]) => {
      const o: number[][] = [];
      for (let j = 0; j + 3 < r.length; j += 2)
        for (let t = 0; t < 1; t += 0.1) o.push([r[j] + (r[j + 2] - r[j]) * t, r[j + 1] + (r[j + 3] - r[j + 1]) * t]);
      return o;
    });
  for (let u = TER.garages[0] + 0.03; u < TER.garages[1]; u += 0.0001) {
    const p = pitPoint(u),
      c = Math.cos(p.h),
      s = Math.sin(p.h);
    if (
      !walls.some(([x, z]) => {
        const lat = ((z - p.z) * c - (x - p.x) * s) * PSIDE;
        return Math.abs((x - p.x) * c + (z - p.z) * s) < 8 * M && lat > 0 && lat < STALL + 2.5 * M;
      })
    )
      FREE.push(u);
  }
}
const lerpP = (a: {x: number; z: number; h: number}, b: {x: number; z: number; h: number}, u: number) => {
  let dh = b.h - a.h;
  dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI;
  return {x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, h: a.h + dh * u};
};
export const smooth = (u: number) => u * u * (3 - 2 * u);
/** A place u units along the pit lane for a car with its garage at `box`: it swings into its stall and out of it, and
    between the track and the lane over MERGE units at each end. lat = where on the track it left the track. */
function lanePoint(u: number, box: number, lat = ENDS.in.lat) {
  const step = Math.hypot(PTS[1].x - PTS[0].x, PTS[1].z - PTS[0].z), // units between track points
    at = (u: number) => {
      const p = pitPoint(Math.max(0, Math.min(1, u / PLEN))),
        l = STALL * PSIDE * smooth(Math.max(0, 1 - Math.abs(u - box) / SWING)),
        w = {x: p.x - Math.sin(p.h) * l, z: p.z + Math.cos(p.h) * l, h: p.h};
      if (u < MERGE) return lerpP(onTrack(ENDS.in.a + u / step, lat), w, smooth(Math.max(0, u / MERGE)));
      if (u > PLEN - MERGE)
        return lerpP(onTrack(ENDS.out.a - (PLEN - u) / step, ENDS.out.lat), w, smooth(Math.max(0, (PLEN - u) / MERGE)));
      return w;
    };
  const w = at(u),
    a = at(u - 2),
    b = at(u + 2);
  w.h = Math.atan2(b.z - a.z, b.x - a.x);
  return w;
}
function boxPoint(i: number) {
  pitSetup();
  return lanePoint(slot(i) * PLEN, slot(i) * PLEN);
}
/** Every car's place in the pits, in the order of the field, and which side of it the garages are on. */
export const stalls = () => Array.from({length: STALLS}, (_, i) => ({...boxPoint(i), side: PSIDE}));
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
// what the eye keeps between frames: lateral place, track point, lap time in the pits, where it left the track
type Seen = Body & {
  lap: number; // lap time when it came into the pits
  lane: boolean; // in the pit lane: u units along it at du units/s, coming from lateral place `from`
  u: number;
  du: number;
  from: number;
  by?: boolean; // being waved past the queue under yellow
  held: number; // seconds its clock had to stand still last frame: more = it has just made a mistake
  was: number; // m/s last frame, -1 = no frame yet
  ride: Ride; // on its springs
  beam?: number; // how far its headlights reach, of the most
  ready?: boolean; // standing in its stall: it may spin its wheels when it goes
  hard?: string; // braking or cornering hard, last frame
  skid?: {on: number[]; dark: number; left: number; lock?: boolean; burn?: boolean}; // the wheels leaving rubber, for `left` s more
  met?: boolean; // the contact under way has been seen
  knocked?: {t: number; hard: number}; // its last knock: race time and how hard
  hurt?: boolean; // the crash under way has already dented it
  rub1?: number; // how much it has scraped since the last scratch
  wall?: number; // and units along the wall since the last mark on it
  broke?: boolean; // its crash has already thrown its bits
  heat?: number; // of tyres that slide, 0..1: how much they smoke
  rub?: ({x: number; z: number} | undefined)[]; // where each of them left the last bit
  feet?: ({x: number; z: number; dirt: number; u: 'g' | 'd'} | undefined)[]; // its wheels while they carry dirt
  ease: number[]; // from the lane to where it was on track, (x, z, heading): fades out
};
export {MARKS}; // for tests
/** The headlights that are on: each car's nose, its heading and how far its beam reaches (less on the brakes). */
export const headlights = () =>
  carObjs.flatMap(({g, c}) => {
    const v = VIS.get(c);
    if (!R || !v || c.dnf || !g.visible) return [];
    v.beam = (v.beam ?? 1) + ((v.hard === 'brake' ? 0.75 : 1) - (v.beam ?? 1)) * 0.15;
    const h = -g.rotation.y;
    const lamp = LAMPS[chassisOf(c).file] ?? [1.3, 0.4, 0.43];
    return [{x: g.position.x + Math.cos(h) * 1.4, z: g.position.z + Math.sin(h) * 1.4, h, reach: v.beam, g, lamp}];
  });
export const VIS = new Map<Car, Seen>();
/** Units covered in the t seconds next to a point passed at speed v, changing to the lane's speed at a units/s². */
const rolled = (t: number, v: number, a: number) => {
  const s = Math.min(t, Math.abs(v - LANE_V) / a);
  return v * s + (Math.sign(LANE_V - v) * a * s * s) / 2 + LANE_V * (t - s);
};
const BRAKE = 12, // units/s² (≈ 20 m/s²) into the pit lane
  PULL = 4.4, // and on the way back to racing speed (≈ 7 m/s²)
  CREEP = 3; // stopping in the stall and leaving it
/** Car i in the pit lane, as a stop from the pit entry to the pit exit: `lap` = seconds of the lap it is on. */
function lane(i: number, lap: number, {arc}: Line) {
  pitSetup();
  const box = slot(i) * PLEN,
    speed = ({a}: {a: number}) => {
      const k = Math.floor(a);
      return Math.max(
        LANE_V,
        Math.hypot(PTS[(k + 1) % N].x - PTS[k].x, PTS[(k + 1) % N].z - PTS[k].z) / ((arc[k + 1] - arc[k]) * lap)
      );
    },
    v0 = speed(ENDS.in),
    v1 = Math.min(speed(ENDS.out), Math.sqrt(LANE_V ** 2 + 2 * PULL * (PLEN - box - 20))), // there is room for it from every stall
    stop = LANE_V / CREEP, // seconds between standing still and the lane's speed
    time = (d: number, v: number, a: number) => {
      const t = Math.abs(v - LANE_V) / a;
      return stop + t + (d - rolled(stop, 0, CREEP) - rolled(t, v, a)) / LANE_V;
    },
    tIn = time(box, v0, BRAKE), // seconds from the entry to the stall
    tOut = time(PLEN - box, v1, PULL); // and from it to the exit
  return {
    box,
    tIn,
    tOut,
    /** Units along the lane, e seconds after the entry and r before the exit. */
    at: (e: number, r: number) =>
      e < tIn
        ? e < tIn - stop
          ? rolled(e, v0, BRAKE)
          : box - rolled(tIn - e, 0, CREEP)
        : r < tOut
          ? r < tOut - stop
            ? PLEN - rolled(r, v1, PULL)
            : box + rolled(tOut - r, 0, CREEP)
          : box
  };
}
/** Seconds since the pit entry and to the pit exit, for a car between them; null = on track. The sim stops the car's
    clock at the finish line, so the way in before it and the way out after it are parts of its laps. */
function pitClock(c: Car, i: number, v: Seen) {
  pitSetup();
  const f = c.dist,
    line = lineOf(c.cls),
    [fIn, fOut] = [fAt(line, ENDS.in.a), fAt(line, ENDS.out.a)],
    out = (fOut - f) * v.lap;
  // a mistake on the lap of a stop is lost in the stall: the clock stands still for both, first the stop
  const more = c.stop && c.laps === c.out ? c.hold : 0;
  if (!(c.pit > 0) && more && f < fOut) return {e: 1e9, r: out + more, tIn: 0, tOut: 0};
  if (c.pit > 0) {
    const t = (c.stop?.t ?? c.pit) + more,
      left = c.pit + more,
      pre = (1 - fIn + f) * v.lap, // seconds from the entry to where the clock stopped
      l = lane(i, v.lap, line),
      k = Math.max(1, (l.tIn - pre + l.tOut - out) / Math.max(1, t - 3)); // a very short stop drives faster
    return {
      e: pre + (t - left) * k,
      r: out + left * k,
      tIn: (l.tIn - pre) / k,
      tOut: Math.max(0, (l.tOut - out) / k - more)
    };
  }
  if (c.in && f >= fIn) return {e: (f - fIn) * v.lap, r: 1e9, tIn: 0, tOut: 0};
  if (c.stop && c.laps === c.out && f < fOut) return {e: 1e9, r: out, tIn: 0, tOut: 0};
  return null;
}
/** How far the stop of a car is, as it is seen in 3D. */
export function pitNow(c: Car) {
  const i = carObjs.findIndex(o => o.c === c),
    v = VIS.get(c);
  if (i < 0 || !c.stop || !v || !(c.pit > 0) || R!.done) return null;
  const {tIn, tOut} = pitClock(c, i, v)!;
  return stopNow(c, tIn, tOut);
}
/** Puts every car on track, in the pit lane or in its garage, wheels turning; returns the player's spot. */
export function placeCars(dt: number) {
  const me = putCars(dt);
  const zoom = Math.tan((55 * Math.PI) / 360) / Math.tan((cam.fov * Math.PI) / 360); // the TV camera's zoom
  for (const {g, c, w, lod} of carObjs) {
    if (w) turnWheels(g, w, VIS.get(c), dt);
    if (lod) lod.levels[1].distance = FAR_D * zoom; // by its size on screen
  }
  rideCars(dt); // once the wheels have turned
  const wet = R ? wetness(R.rain, R.t) : 0;
  for (const m of RUBBER) m.opacity = R ? rubbered(R.rain, R.t) : GREEN;
  water.pool.value = R ? wetness(R.rain, R.t, POOL, DRAIN) : 0;
  water.drops.value = R && rainAt(R, R.t) ? 1 : 0;
  water.clock.value = (water.clock.value + dt) % 100;
  puddles.visible = water.pool.value > 0;
  puddles.material.color.copy((track.fog as THREE.Fog).color).multiplyScalar(0.72); // the sky's
  for (const m of ROADS) m.color.setRGB(1 - 0.48 * wet, 1 - 0.46 * wet, 1 - 0.4 * wet);
  return me;
}
/* What is past the asphalt (scripts/data.ts, `npm run data -- verge`): VERGE.room[2 × point + side] = units free of
   anything solid; VERGE.kind = three letters a point and side, the ground 2, 5 and 8 units out. */
const VERGE = TER.verge as {room: number[]; kind: string},
  GRIP: Record<string, [number, number]> = {g: [0.6, 0.78], d: [0.55, 0.75], c: [0.1, 0.15], a: [0, 0]}; // share lost, dry and wet
/** What is under a wheel: '' = the asphalt or a kerb, or the letter of the ground beside it. */
function under(a: number, lat: number) {
  const i = Math.floor(a + N) % N,
    s = lat < 0 ? 0 : 1,
    out = s ? lat - EDGE[i][1] : EDGE[i][0] - lat;
  if (out <= (KERB[s].has(i) ? KERB_W : 0)) return '';
  return VERGE.kind[(2 * i + s) * 3 + (out < 3.5 ? 0 : out < 6.5 ? 1 : 2)];
}
/** What a car on the track has under the worst of its sides, by ear. */
export function groundUnder(v: Seen) {
  const at = [v.lat - 0.5, v.lat + 0.5],
    u = at.map(lat => under(v.a, lat));
  if (u.includes('d')) return 'dirt';
  if (u.includes('g')) return 'grass';
  return at.some(lat => kerbY(v.a, lat) > 0) ? 'kerb' : 'asphalt';
}
/** A car has bodywork hanging from it. */
export const partsHang = (w?: Wheels) => !!(w?.m.userData.hurt as Hurt | undefined)?.hang.length;
/** Corners a car can run wide out of: past the tight part, with nothing solid near for the next 200 m. */
const WIDE = (() => {
  const {k} = LINES.GT3,
    out: {at: number; side: number; room: number}[] = [];
  for (let i = 60; i < N * 0.45; i++) {
    if (out.length && i - out[out.length - 1].at < 60) continue;
    const top = Array.from({length: 40}, (_, j) => k[i - j]).reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m)),
      side = -Math.sign(top); // out of a right-hander, to the left
    if (Math.abs(top) < 0.012 || Math.abs(k[i]) > Math.abs(top) * 0.6) continue;
    const room = Math.min(...Array.from({length: 90}, (_, j) => VERGE.room[2 * (i + j) + (side < 0 ? 0 : 1)]));
    if (room > 4.5) out.push({at: i, side, room});
  }
  return out;
})();
/** And those where it ends against the wall: one near enough, with some ground before it. */
const WALLS = (() => {
  const {k} = LINES.GT3,
    out: {at: number; side: number}[] = [];
  for (let i = 200; i < N * 0.45; i++) {
    if (out.length && i - out[out.length - 1].at < 60) continue;
    const top = Array.from({length: 40}, (_, j) => k[i - j]).reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m)),
      side = -Math.sign(top);
    if (Math.abs(top) < 0.012 || Math.abs(k[i]) > Math.abs(top) * 0.6) continue;
    const room = Array.from({length: 40}, (_, j) => VERGE.room[2 * (i + j) + (side < 0 ? 0 : 1)]);
    if (Math.min(...room) > 2.6 && Math.max(...room) < 11) out.push({at: i, side});
  }
  return out;
})();
const SOOT = new THREE.Color(0.35, 0.35, 0.37),
  CARBON = new THREE.Color(0x1d2026);
/** A car that has retired stands by the track until the safety car it brought out leaves; then, in its garage. */
const stranded = (c: Car) =>
  !!R &&
  !R.done &&
  (R.caut.some(([a, b]) => c.stopped >= a && c.stopped < b && R!.t < b) || !!R.local?.some(l => l.num === c.num));
/** The blows a car takes on the track, and what it looks like after them. */
function damage(g: THREE.Group, c: Car, m: THREE.Object3D, v: Seen | undefined, dt: number) {
  const now = (c.blows ??= []) as Blow[],
    s = v?.slip,
    near = g.position.distanceTo(cam.position) < 200,
    h = -g.rotation.y,
    [x, z] = [Math.cos(h), Math.sin(h)],
    round = (l: number[]) => l.map(q => Math.round(q * 100) / 100),
    // the same place takes it again, or a new one; a few are enough to wreck a car
    blow = (l: number[]) => {
      const old = now.find(o => o[3] === l[3] && Math.hypot(o[0] - l[0], o[1] - l[1]) < 0.4);
      if (old) old[2] = Math.min(l[3] === 2 ? 0.6 : 1.5, Math.round((old[2] + l[2]) * 100) / 100);
      else if (now.length < 14) now.push(round(l));
    };
  if (v && !v.lane) {
    const turned = wrap(v.h + v.yaw - onTrack(v.a, 0).h, 2 * Math.PI);
    if (s?.kind === 'crash' && s.hit && !v.hurt) {
      const end = s.side * turned, // which end goes in first
        [x, z, hard] = c.struck ?? [end > 0.08 ? -2.1 : end < -0.08 ? 2.1 : -0.6, -s.side * 0.9, c.damage || 0.6];
      blow([x, z, hard ?? c.damage, 0]);
    }
    v.hurt = !!s?.hit;
    if (v.knock) {
      const [on, side, hard] = v.knock;
      const at = [Math.max(-2.2, Math.min(2.2, -on * 0.8)), Math.max(-0.92, Math.min(0.92, -side * 0.8))];
      // two cars that lean on each other touch on every frame: the hardest moment is what counts
      const same = v.knocked && R!.t - v.knocked.t < 1 ? v.knocked.hard : 0;
      if (hard > same) {
        blow([...at, hard - same, 2]);
        if (c.me) scuff(c, at[0], at[1], hard - same);
      }
      v.knocked = {t: R!.t, hard: Math.max(hard, same)};
      if (near)
        SPARKS.add(
          Math.ceil(hard * 20),
          g.position.x + x * on * 0.5 - z * side * 0.5,
          ROAD_Y + 0.25,
          g.position.z + z * on * 0.5 + x * side * 0.5,
          x * v.v,
          z * v.v
        );
    }
    if (v.rubs && v.v > 3 && dt > 0) {
      // little by little: its looks change a few times, not on every frame
      v.rub1 = (v.rub1 ?? 0) + dt * 0.35;
      if (v.rub1 > 0.12) {
        blow([0, -v.rubs * 0.9, 0.12, 1]);
        v.rub1 = 0;
      }
      const side = v.rubs * 0.62,
        [px, pz] = [g.position.x - z * side, g.position.z + x * side];
      v.wall = (v.wall ?? 0) + v.v * dt;
      if (v.wall > 0.7) {
        const out = v.rubs * 0.05;
        SMEARS.add(
          px - z * out,
          ROAD_Y + 0.2 + Math.random() * 0.15,
          pz + x * out,
          h,
          v.wall,
          Math.random() < 0.3 ? bodyOf(c).color : CARBON
        );
        v.wall = 0;
      }
      if (near) {
        const on = (Math.random() - 0.5) * 2.4;
        SPARKS.add(
          1 + Math.floor(Math.random() * 3),
          px + x * on,
          ROAD_Y + 0.15 + Math.random() * 0.3,
          pz + z * on,
          x * v.v,
          z * v.v
        );
        if (Math.random() < dt * 14)
          CLOUDS.add(px, ROAD_Y + 0.1, pz, x * v.v * 0.5, z * v.v * 0.5, 0.15, SMOKE, true, dt);
      }
    }
  }
  // the contact the engine decided: once they touch, or later if nobody saw it
  const hit = c.touch;
  if (
    hit &&
    !hit.seen &&
    (v?.met || !v || v.was < 0 || v.lane || (c.dnf && v.slip?.stage !== 'soon') || R!.t - hit.t > 150)
  ) {
    hit.seen = true;
    blow([
      2.1 * hit.end,
      hit.num % 2 ? 0.6 : -0.6,
      c.crash || !c.damage ? 0.4 : (c.struck?.[2] ?? c.damage),
      c.crash || !c.damage ? 2 : 0
    ]);
  }
  // hit while the page was closed: nobody saw where
  if (c.crash && c.damage && !now.some(o => !o[3]) && s?.kind !== 'crash')
    blow([
      ...(c.struck?.slice(0, 2) ?? [dice(c.num, 1) < 0.7 ? -2.1 : 2.1, dice(c.num, c.laps) < 0.5 ? 0.9 : -0.9]),
      c.struck?.[2] ?? c.damage,
      0
    ]);
  // mended in its stall, not on the way there
  if (v?.lane && !v.ready && (m.userData.hurt || Object.keys(m.userData.bent ?? {}).length)) return;
  // the engine already knows of a crash that is still to be seen
  const yet =
    v &&
    !v.lane &&
    (s ? s.stage === 'soon' || (s.kind === 'crash' && s.hit == null) : c.hold > 0 || (hit && !hit.seen));
  if (!yet) m.userData.bent = c.mech;
  if (c.me && yet) return;
  const fresh = !v || v.was < 0;
  for (const {group, high, at} of hurt(m, MODEL[chassisOf(c).file], now, bodyOf(c), c.me ? c.parts : undefined)) {
    if (fresh || !near) continue;
    const o = new THREE.Group();
    o.add(group);
    m.updateWorldMatrix(true, false);
    m.localToWorld(o.position.fromArray(at));
    m.matrixWorld.decompose(new THREE.Vector3(), group.quaternion, group.scale);
    WRECK.add(o, new THREE.Vector3(x * v!.v * 0.5, 0, z * v!.v * 0.5), high / M_UNIT);
  }
  const hurts = m.userData.hurt as Hurt | undefined;
  if (!hurts || !near) return;
  const speed = v ? (v.lane ? v.du : v.v) : 0;
  swing(hurts, speed * M_UNIT, performance.now() / 1000, dt);
  for (const p of hurts.hang) {
    if (speed < 8 || !/bumper|nose|tail/.test(p.name) || Math.random() > dt * 25) continue;
    const at = p.group.localToWorld(p.far.clone());
    SPARKS.add(2, at.x, ROAD_Y + 0.05, at.z, x * speed, z * speed);
  }
}
/** What a crash and a broken engine leave behind: bits, dust and dark smoke. */
function wreck(v: Seen, c: Car, g: THREE.Group, dt: number) {
  const s = v.slip,
    h = -g.rotation.y,
    [x, z] = [Math.cos(h), Math.sin(h)],
    p = g.position;
  if (!s || p.distanceTo(cam.position) > 200) return;
  if (s.kind === 'crash' && s.hit && !v.broke) {
    const out = onTrack(v.a, 0).h,
      [ox, oz] = [-Math.sin(out) * s.side, Math.cos(out) * s.side]; // towards the wall
    BITS.add(14, p.x + ox * 0.7, ROAD_Y, p.z + oz * 0.7, x * s.hit * 0.6, z * s.hit * 0.6, bodyOf(c).color, CARBON);
    SPARKS.add(24, p.x + ox * 0.7, ROAD_Y + 0.2, p.z + oz * 0.7, x * s.hit, z * s.hit);
    for (let i = 0; i < 6; i++) CLOUDS.add(p.x + ox * 0.6, ROAD_Y, p.z + oz * 0.6, 0, 0, 1, SOIL.d[0], false, 0.1);
  }
  v.broke = s.hit != null;
  // the engine: thick while it still rolls, then less and less
  if (s.kind === 'dead') {
    const heat = v.v > 1 ? 0.9 : 0.6 * Math.exp(-s.t / 25);
    if (heat > 0.05) CLOUDS.add(p.x - x, ROAD_Y + 0.4, p.z - z, x * v.v, z * v.v, heat, SOOT, false, dt);
  }
}
/** Units free past the edge at each point and side, to the face of the wall as it is drawn plus half a tyre wall: that
 *  is what drive.ts takes off. VERGE.room goes to the middle of it, and concrete is much thinner than tyres. */
const FREE_TO = VERGE.room.map((room, j) => {
  if (room >= 12) return room;
  const [i, side] = [j >> 1, j % 2 ? 1 : -1],
    n = NOR[i],
    lat = EDGE[i][j % 2] + side * room,
    [x, z] = [PTS[i].x + n.x * lat, PTS[i].z + n.z * lat];
  let best = 1,
    thick = 0;
  for (const [kind, r] of TER.barriers as [number, number[]][])
    for (let k = 0; k + 3 < r.length; k += 2) {
      const [dx, dz] = [r[k + 2] - r[k], r[k + 3] - r[k + 1]],
        t = Math.max(0, Math.min(1, ((x - r[k]) * dx + (z - r[k + 1]) * dz) / (dx * dx + dz * dz || 1))),
        far = Math.hypot(x - r[k] - dx * t, z - r[k + 1] - dz * t);
      if (far < best) [best, thick] = [far, kind === 1 ? 0.8 : 0.25];
    }
  return room + (0.8 - thick) / M_UNIT;
});
const COURSE = {
  junk: [] as {a: number; lat: number}[],
  room: (a: number, side: number) => FREE_TO[2 * (Math.floor(a + N) % N) + (side < 0 ? 0 : 1)],
  // two wheels off cost little, all four a lot
  loose: (a: number, lat: number, h: number) => {
    const off = h - onTrack((a + N) % N, 0).h,
      [c, s] = [Math.cos(off), Math.sin(off)],
      wet = R && rainAt(R, R.t) ? 1 : 0;
    let sum = 0,
      off4 = 0;
    for (const [on, side] of FEET) {
      const u = under(a + (on * c - side * s) / STEP, lat + on * s + side * c);
      if (u) [sum, off4] = [sum + GRIP[u][wet] / 4, off4 + 1 / 4];
    }
    return sum * off4;
  },
  n: N,
  step: STEP,
  bend: (a: number) => onTrack((a + N) % N, 0).h,
  within: (a: number, lat: number, kerbs: boolean) => within(Math.floor(a + N) % N, lat, kerbs)
};
// a car's four wheels from its middle, units ahead and to the right
const FEET = [1, -1].flatMap(on => [-0.5, 0.5].map(side => [on * 0.85, side]));
const PIT_GAP = 3.5; // units between two cars in the pit lane
/** How far a car u units along the lane is into its stall, 0..1. */
const inStall = (v: Seen, box: number) => smooth(Math.max(0, 1 - Math.abs(v.u - box) / SWING));
const COOL = 165; // s of the lap after the flag, all of them alike
/** After the flag the places are settled, but the cars drive home: each one finishes its lap, does one more, calmly, and
 *  comes into the pits. A copy of the car as the engine would have it by then; those already in their stall stay. */
function homeward(c: Car, v: Seen, box: number): Car {
  const over = R!.flagMs ? Math.max(0, Date.now() - R!.flagMs) / 1000 : 1e9,
    leaves = v.lane && v.u > box + 1,
    e = {...c, pit: 0, hold: 0, stop: undefined, in: false, out: -1, wave: false} as Car;
  if (!leaves && (c.pit > 0 || (c.in && c.dist >= fAt(lineOf(c.cls), ENDS.in.a))))
    return Object.assign(e, {in: true, dist: 99});
  const laps = c.dist + Math.max(0, over - c.pit) / COOL;
  return Object.assign(e, laps < 1 ? {dist: laps} : {dist: laps - 1, in: laps - 1 >= PIT_IN});
}
/** Parts of cars lying about, until the safety car goes in. */
export const WRECK = wreckage(track);
/** The car ahead that c is about to run into: just before the place where one of them goes off, or anywhere if none does. */
function ramOf(c: Car, v: Seen) {
  const hit = c.touch,
    o = hit && !hit.seen && hit.end < 0 && R!.t - hit.t < 150 ? carObjs.find(q => q.c.num === hit.num)?.c : null,
    w = o && VIS.get(o);
  if (!hit || !w) return;
  const off = [v, w].find(q => q.slip?.stage === 'soon'),
    at = off ? off.slip!.at : dice(hit.num, hit.t) * N,
    left = wrap(at - w.a, N) * STEP;
  if (left < (off ? -60 : -500) || left > 400) return;
  if (v.knock || w.knock) v.met = w.met = true;
  else return {num: o.num, left};
}
/** The race and the flag on the last frame. */
const SWEPT = {R: null as unknown, yellow: false};
/** The point of the lap and the lateral place of a spot of the ground. */
function trackAt(x: number, z: number) {
  let [a, best] = [0, Infinity];
  for (let i = 0; i < N; i++) {
    const far = (PTS[i].x - x) ** 2 + (PTS[i].z - z) ** 2;
    if (far < best) [a, best] = [i, far];
  }
  return {a, lat: (x - PTS[a].x) * NOR[a].x + (z - PTS[a].z) * NOR[a].z};
}
function putCars(dt: number) {
  let me: {x: number; z: number; h: number} | null = null;
  const run: (Driver & {g: THREE.Group; b: Seen; c: Car})[] = [],
    pits: {c: Car; g: THREE.Group; v: Seen; box: number; to: number}[] = [],
    form = !!R && R.t < 0,
    over = !!R?.done,
    yellow = !!R && !form && !over && yellowAt(R, R.t),
    dry = !!R && !form && !over && !yellow && !rainAt(R, R.t),
    show = (c: Car, g: THREE.Group, w: {x: number; z: number; h: number}) => {
      g.position.set(w.x, ROAD_Y, w.z); // tyres on the asphalt
      g.rotation.y = -w.h;
      if (c.me) me = w;
    };
  carObjs.forEach(({g, c: car}, i) => {
    let c = car;
    let v = VIS.get(c);
    const dead = c.dnf && stranded(c) && !v?.lane;
    if (!R || (c.dnf && !dead)) {
      VIS.delete(c);
      return show(c, g, boxPoint(i)); // before the start, or retired and towed away: in its garage
    }
    const fresh = !v;
    if (!v)
      VIS.set(
        c,
        (v = {
          a: 0,
          lat: 0,
          h: 0,
          v: 0,
          k: 0,
          off: 0,
          dOff: 0,
          rate: 1 / 120,
          yaw: 0,
          dYaw: 0,
          held: 0,
          f: 0,
          was: -1,
          ride: still()
        } as any as Seen)
      );
    if (fresh) Object.assign(v, {lap: 0, lane: false, u: 0, du: 0, from: 0, ease: [0, 0, 0]});
    if (over) c = homeward(car, v, slot(i) * PLEN);
    const oops = !dead && c.hold > v.held + 1;
    if (!c.touch || c.touch.seen) v.met = false;
    v.held = c.hold;
    if (!v.lane || !v.lap) v.lap = over ? COOL : yellow ? SC_LAP : CLASSES[c.cls].base; // kept for the whole stop
    const t = form || dead ? null : pitClock(c, i, v),
      l = lane(i, v.lap, lineOf(c.cls));
    // it turns in where it really is, not where the timetable has it
    const past = wrap(v.a - ENDS.in.a, N) * STEP;
    const comes = c.in || c.pit > 0; // not one on its way out
    if (t && !v.lane && (fresh || (comes && (past >= 0 || past < -400)))) {
      const u = !fresh && past >= 0 && past < 30 ? past : l.at(t.e, t.r);
      // no place yet when the page opens in the middle of a stop
      Object.assign(v, {lane: true, u, du: u < 30 ? v.v : 0, from: fresh ? ENDS.in.lat : v.lat, ease: [0, 0, 0]});
      if (!fresh && u < 30) {
        const p = onTrack(v.a, v.lat),
          w = lanePoint(u, l.box, v.from);
        if (Math.hypot(p.x - w.x, p.z - w.z) < 15) v.ease = [p.x - w.x, p.z - w.z, wrap(v.h - w.h, 2 * Math.PI)];
      }
    }
    // held up by others on the way out, it still drives to the end of the lane
    if (v.lane && (v.u < PLEN - 0.2 ? t || PLEN - v.u < 250 : t && comes)) {
      let to = t ? l.at(t.e, t.r) : PLEN;
      // the engine held it back once it was on its way out (a contact): it drives on, standing there it would be in the
      // way of all the others, and loses the time on the track
      if (!(c.pit > 0) && v.u > l.box + 1 && to < v.u - 1) to = Math.min(PLEN, v.u + LANE_V * 0.6);
      pits.push({c: car, g, v, box: l.box, to});
      return;
    }
    let f = form ? c.dist - 1 + Math.max(0, 1 + R.t / FORM) : c.dist; // formation lap: a lap behind the grid slot
    f = ((f % 1) + 1) % 1;
    // behind the safety car they all go round alike, one after the other
    const way = lineOf(yellow || over ? 'GTD' : c.cls);
    // waved past the queue, and still so until the car itself, not only its timetable, is clear of the front of it
    const clear = R.sc == null || fresh ? 1 : wrap(fAt(way, v.a) - R.sc, 1);
    // or of those in the queue that it is ahead of by now
    const {a: here} = v,
      beside = () =>
        carObjs.some(({c: o}) => {
          const w = o !== c && !o.dnf && !o.pit && VIS.get(o),
            gap = w && !w.by && !w.lane ? wrap(w.a - here, N) * STEP : -99;
          return gap > -6 && gap < 40 && wrap(o.dist - c.dist, 1) < 0;
        });
    v.by = yellow && (c.wave || (!!v.by && (clear < 0.004 || beside())));
    const by = v.by;
    const d = {
      ...{c: car, g, b: v, way, f, a: arcAt(way, f)},
      ...{
        num: c.num,
        lap: c.laps,
        run: c.laps + c.dist,
        base: CLASSES[c.cls].base,
        bold: c.bold,
        cls: c.cls,
        file: over || (yellow && !by && !c.in && !dead),
        wave: yellow && by && !c.in && !dead,
        kerbs: dry,
        ram: ramOf(c, v),
        local: !form && !over && !!localAt(R, c),
        held: c.hold > 0 || dead,
        quick: (1.25 / MASS[chassisOf(c).file].spin) ** 2
      },
      place: form ? (i % 2 ? 2.2 : -2.2) : c.in && !dead ? ENDS.in.lat : undefined // grid two by two; over to the pit entry
    };
    if (v.lane) {
      const line = mix(d.way.lat, ENDS.out.a);
      Object.assign(v, {lane: false, a: ENDS.out.a, lat: ENDS.out.lat, off: ENDS.out.lat - line, dOff: 0, v: v.du, f});
      v.h = -g.rotation.y;
      // it leaves the lane at an angle to the racing line: it goes on that way and closes on it from there
      v.dOff = v.v * (Math.sin(v.h - onTrack(v.a, 0).h) - (mix(d.way.lat, v.a + 1) - line) / STEP);
      v.rate = 1 / v.lap;
    } else if (fresh) put(d, COURSE, form ? (R.t < -FORM ? 0 : 1 / FORM) : 1 / v.lap);
    if (fresh) v.f = f;
    if (dead && !fresh && c.crash && c.hold > 0 && R.t - c.stopped < 5 && !v.slip?.out) {
      // the crash that puts it out: into the next wall, and there it stays
      const far = ({at}: {at: number}) => ((at - v!.a) * STEP - 40 + 2 * N * STEP) % (N * STEP),
        {at, side} = WALLS.reduce((m, w) => (far(w) < far(m) ? w : m));
      v.slip = {stage: 'soon', kind: 'crash', out: true, at, side, far: 5.5, t: 0, tail: (c.struck?.[0] ?? -1) > 0};
    } else if (dead && v.slip?.kind !== 'dead' && !v.slip?.out) {
      // the next place with room off the track where nobody stands; after a while away, it is already there
      const taken = [...VIS.values()].filter(o => o.slip?.kind === 'dead').map(o => o.slip!.at),
        free = WIDE.filter(w => !taken.includes(w.at)),
        far = (w: {at: number}) => (w.at - v!.a - 30 + 2 * N) % N,
        {at, side, room} = (free.length ? free : WIDE).reduce((m, w) => (far(w) < far(m) ? w : m));
      v.slip = {stage: 'soon', kind: 'dead', at, side, far: Math.min(5.5, room - CLEAR), t: 0};
      if (fresh || R.t - c.stopped > 60) {
        Object.assign(v, {a: at + 12, v: 0, h: COURSE.bend(at + 12), yaw: 0, dYaw: 0, dOff: 0, k: 0});
        v.lat = COURSE.within(v.a, side * 99, false) + side * (0.85 + v.slip.far);
        v.off = v.lat - mix(d.way.lat, v.a);
        Object.assign(v.slip, {stage: 'off', t: 99});
      }
    }
    if (oops) {
      // a corner where nobody else is off
      const crash = c.crash && c.hold < 40,
        all = crash || (!c.touch?.off && dice(c.num, c.laps) >= 0.55 && dice(c.num, c.laps) < 0.75) ? WALLS : WIDE,
        free = all.filter(w => ![...VIS.values()].some(o => o.slip && Math.abs(o.slip.at - w.at) < 30)),
        spots = free.length ? free : all,
        near = ({at}: {at: number}) => Math.abs(at - arcAt(way, c.at)),
        ahead = ({at}: {at: number}) => ((at - v!.a) * STEP - 200 + 2 * N * STEP) % (N * STEP),
        // after a contact, the first one with time for the two to come together; else anywhere on the lap
        pick = c.touch?.off
          ? spots.reduce<(typeof spots)[number]>((m, w) => (ahead(w) < ahead(m) ? w : m), spots[0])
          : c.at
            ? // the one nearest to where the engine has the trouble, and the flags
              spots.reduce<(typeof spots)[number]>((m, w) => (near(w) < near(m) ? w : m), spots[0])
            : spots[(c.num * 7 + c.laps * 3) % spots.length],
        {at, side} = pick,
        room = 'room' in pick ? (pick as {room: number}).room : 7.5,
        stage = c.hold > 40 ? 'limp' : yellow && !crash ? 'pay' : 'soon',
        luck = dice(c.num, c.laps),
        kind = crash ? 'crash' : luck < 0.55 || c.touch?.off ? 'spin' : luck < 0.75 ? 'graze' : undefined;
      v.slip = {
        stage,
        kind,
        at,
        side,
        far: Math.min(5.5, room - CLEAR),
        t: 0,
        tail: crash && (c.struck?.[0] ?? -1) > 0
      };
    }
    run.push(d);
  });
  for (const p of pits) {
    const {c, g, v, box, to} = p,
      far = to - v.u,
      mine = inStall(v, box);
    if (Math.abs(far) > 250 || (to <= box && v.u > box + 1)) v.u = to; // a skip, or past its stall (Time ×60)
    // the timetable's speed, or a bit over the lane's to make up for a wait
    let want = Math.max(
      0,
      Math.min(far / Math.max(dt, 1e-3), Math.max(far * 1.5, v.u < 30 || v.u > PLEN - 60 ? 60 : LANE_V))
    );
    if (to < PLEN && far < LANE_V * 0.4) want = Math.min(want, Math.max(0.3, far * 4));
    // however late it is, it can still stop in its stall: past it, it would stand in the way
    if (to <= box && v.u < box) want = Math.min(want, Math.max(0.3, Math.sqrt(40 * (box - v.u))));
    for (const o of pits) {
      if (o === p) continue;
      const gap = o.v.u - v.u,
        room = PIT_GAP + o.v.du * 0.12,
        his = inStall(o.v, o.box),
        apart = Math.abs(his - mine) * STALL,
        parked = his > 0.9 && o.v.du < 1; // the way in and out of a stall clears the cars beside it
      if (gap > 0 && gap < 60 && apart < 1.4 && !parked)
        want = Math.min(
          want,
          gap < room ? o.v.du * 0.8 : Math.sqrt(o.v.du ** 2 + 30 * (gap - room)) // it can still stop behind it
        );
      // out of its stall only when nobody is coming; after a wait, into the first gap
      if (mine > 0.9 && v.u >= box - 0.3 && gap < 2 && gap > (far > 12 ? -5 : -16) && o.v.du > 3 && his < 0.4) want = 0;
    }
    // the lane ends on the track: whoever has just left it is still ahead of this one
    if (v.u > PLEN - 60)
      for (const {b} of run) {
        const gap = PLEN - v.u + wrap(b.a - ENDS.out.a, N) * STEP;
        if (gap > 0 && gap < 60 && wrap(b.a - ENDS.out.a, N) > -1 && Math.abs(b.lat - ENDS.out.lat) < 2.5)
          want = Math.min(want, Math.max(b.v * 0.8, 0) + Math.max(0, gap - PIT_GAP - b.v * 0.12) * 1.4);
      }
    v.du += Math.max(-26 * dt, Math.min(9 * dt, want - v.du));
    v.u = Math.min(PLEN, v.u + Math.max(0, v.du) * dt);
    if (v.du < 0.1 && Math.abs(v.u - box) < 0.3) v.ready = true;
    else if (v.ready && v.u > box + 0.05) {
      v.ready = false;
      if (Math.random() < 0.7 && !rainAt(R!, R!.t))
        v.skid = {on: [2, 3], dark: 0.4 + Math.random() * 0.3, left: 1 + Math.random() * 0.9, burn: true};
    }
    const w = lanePoint(v.u, box, v.from);
    v.ease = v.ease.map(x => x * Math.exp(-dt * 2));
    w.x += v.ease[0];
    w.z += v.ease[1];
    w.h += v.ease[2];
    if (v.du > 1 && dt > 0) v.k = wrap(w.h + g.rotation.y, 2 * Math.PI) / (v.du * dt); // the wheel, for when it is back on track
    show(c, g, w);
  }
  // the marshals clear the track before the safety car goes in
  if (SWEPT.R !== R || (SWEPT.yellow && !yellow)) {
    WRECK.clear();
    BITS.clear();
  }
  Object.assign(SWEPT, {R, yellow});
  const lying = WRECK.live.filter(l => !l.v.lengthSq());
  COURSE.junk = lying.map(({o}) => (o.userData.at ??= trackAt(o.position.x, o.position.z)));
  drive(run, COURSE, R ? R.t : 0, dt);
  // a car that runs over a part sends it flying
  for (const {b, num} of run)
    for (const l of lying) {
      if (!l.o.userData.at) continue; // another one has just hit it
      const {a, lat} = l.o.userData.at,
        along = wrap(a - b.a, N) * STEP;
      if (b.v < 4 || Math.abs(along) > 1.6 || Math.abs(lat - b.lat) > 0.8) continue;
      // onwards and to the side it was hit on: after a few, it is off the track
      const out = (Math.sign(lat - b.lat) || 1) * b.v * (0.15 + 0.35 * dice(num, lat)),
        [cos, sin] = [Math.cos(b.h), Math.sin(b.h)];
      l.v.set(cos * b.v * 0.6 - sin * out, 1.5 + 2 * dice(num, a), sin * b.v * 0.6 + cos * out);
      l.turn.set(4, 6, 3);
      l.o.userData.at = undefined;
    }
  for (const {b, c, g} of run) show(c, g, {...onTrack(b.a, b.lat), h: b.h + b.yaw});
  return me;
}
