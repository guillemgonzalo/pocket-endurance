/// <reference types="node" />
/* Gets the race car models ready for the game.

   npm run cars              every model in web/public/models/vehicles/race/ that is not done yet
   npm run cars -- DIR       the same for another folder

   1. split(): the tyres are loose pieces of the "dark" mesh and the rims of the "rim" mesh. Each wheel becomes one mesh
      (tyre + rim, their colours per vertex: one draw call), node wheel_fl/fr/rl/rr with its origin on the axle.
   2. clean(): headlights get round lamps in a dark housing; cars whose tail lights can't be seen get
      strips; what no one can see from outside goes; and the far_* meshes are the same car in few triangles, for cars
      far away. The dark lining just under the bodywork comes through it as black patches: the game draws it BACK
      metres further away (track.ts), and so does this when it looks at what can be seen.
      It also builds new wheels where the old ones were (wheel(): the simplified models had lost their spokes), with a
      brake disc behind the spokes; the calipers don't turn, they are the "brakes" mesh.
   Front = −x, the driver's right = −z, metres. */
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

type V3 = [number, number, number];
type Tri = {p: V3[]; n: V3[]}; // three corners: positions and normals
type Piece = {tris: Tri[]; lo: V3; hi: V3};
const DIR = (process.argv[2] || fileURLToPath(new URL('../web/public/models/vehicles/race', import.meta.url))) + '/',
  CORNERS = [
    {name: 'wheel_fl', sx: -1, sz: 1},
    {name: 'wheel_fr', sx: -1, sz: -1},
    {name: 'wheel_rl', sx: 1, sz: 1},
    {name: 'wheel_rr', sx: 1, sz: -1}
  ];

function read(file: string) {
  const b = readFileSync(file),
    n = b.readUInt32LE(12),
    json = JSON.parse(b.toString('utf8', 20, 20 + n)),
    bin = b.subarray(28 + n);
  const vec = (acc: number, i: number): V3 => {
    const a = json.accessors[acc],
      v = json.bufferViews[a.bufferView],
      o = (v.byteOffset || 0) + (a.byteOffset || 0) + i * (v.byteStride || 12);
    return [bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)];
  };
  const tris = (mesh: any): Tri[] => {
    const {attributes: at, indices} = mesh.primitives[0];
    if (indices !== undefined || mesh.primitives.length > 1) throw new Error(`${file}: expected plain triangles`);
    return Array.from({length: json.accessors[at.POSITION].count / 3}, (_, t) => ({
      p: [0, 1, 2].map(k => vec(at.POSITION, 3 * t + k)),
      n: [0, 1, 2].map(k => vec(at.NORMAL, 3 * t + k))
    }));
  };
  return {json, tris, vec};
}

function box(tris: Tri[]): {lo: V3; hi: V3} {
  const lo: V3 = [1e9, 1e9, 1e9],
    hi: V3 = [-1e9, -1e9, -1e9];
  for (const v of tris.flatMap(t => t.p))
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], v[a]);
      hi[a] = Math.max(hi[a], v[a]);
    }
  return {lo, hi};
}

/** Loose pieces: triangles that share corners (to half a millimetre). */
function pieces(tris: Tri[]): Piece[] {
  const up = new Map<string, string>(),
    key = (v: V3) => v.map(x => Math.round(x * 2000)).join(),
    root = (k: string) => {
      let r = k;
      while (up.get(r)! !== r) r = up.get(r)!;
      up.set(k, r);
      return r;
    };
  for (const t of tris) {
    const ks = t.p.map(key);
    for (const k of ks) if (!up.has(k)) up.set(k, k);
    up.set(root(ks[0]), root(ks[1]));
    up.set(root(ks[1]), root(ks[2]));
  }
  const by = new Map<string, Tri[]>();
  for (const t of tris) {
    const r = root(key(t.p[0])),
      l = by.get(r);
    if (l) l.push(t);
    else by.set(r, [t]);
  }
  return [...by.values()].map(l => ({tris: l, ...box(l)}));
}

/** A new .glb with the materials of `json` and the meshes added to it. */
function writer(json: any, path: string) {
  const chunks: Buffer[] = [],
    out: any = {...json, accessors: [], bufferViews: [], meshes: [], nodes: []};
  let size = 0;
  const put = (v: V3[], bounds = false) => {
    const b = Buffer.from(new Float32Array(v.flat()).buffer),
      acc: any = {bufferView: out.bufferViews.length, componentType: 5126, count: v.length, type: 'VEC3'};
    if (bounds) {
      const {lo, hi} = box([{p: v, n: []}]);
      acc.min = lo.map(Math.fround);
      acc.max = hi.map(Math.fround);
    }
    out.bufferViews.push({buffer: 0, byteOffset: size, byteLength: b.length, target: 34962});
    chunks.push(b);
    size += b.length;
    return out.accessors.push(acc) - 1;
  };
  const add = (name: string, material: number, l: Tri[], at?: V3, colours?: V3[]) => {
    if (!l.length) return;
    const o = at || [0, 0, 0],
      attributes: any = {
        POSITION: put(
          l.flatMap(t => t.p.map(v => v.map((x, a) => x - o[a]) as V3)),
          true
        ),
        NORMAL: put(l.flatMap(t => t.n))
      };
    if (colours) attributes.COLOR_0 = put(colours);
    out.meshes.push({name, primitives: [{attributes, material}]});
    out.nodes.push({name, mesh: out.meshes.length - 1, ...(at && {translation: at})});
  };
  const save = () => {
    out.scenes = [{nodes: out.nodes.map((_: any, i: number) => i)}];
    out.buffers = [{byteLength: size}];
    const text = Buffer.from(JSON.stringify(out)),
      head = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]),
      u32 = (...v: number[]) => Buffer.from(new Uint32Array(v).buffer);
    writeFileSync(
      path,
      Buffer.concat([
        u32(0x46546c67, 2, 28 + head.length + size, head.length, 0x4e4f534a),
        head,
        u32(size, 0x004e4942),
        ...chunks
      ])
    );
  };
  return {out, add, save};
}

function split(file: string) {
  const {json, tris} = read(DIR + file),
    mesh = (name: string) => json.meshes.find((m: any) => m.name === name),
    mat = (name: string) => json.materials[mesh(name).primitives[0].material],
    colour = (name: string): number[] => mat(name).pbrMetallicRoughness.baseColorFactor.slice(0, 3),
    dark = pieces(tris(mesh('dark'))),
    rim = pieces(tris(mesh('rim'))),
    taken = new Set<Piece>();
  const wheels = CORNERS.map(({name, sx, sz}) => {
    // the tyre: the biggest round piece that touches the ground in this corner of the car
    const tyre = dark
      .filter(({lo, hi}) => {
        const w = hi[0] - lo[0];
        return (
          Math.min(lo[0] * sx, hi[0] * sx, lo[2] * sz, hi[2] * sz) > 0 &&
          lo[1] < 0.08 &&
          w > 0.6 &&
          w < 0.8 &&
          Math.abs(w - (hi[1] - lo[1])) < 0.06
        );
      })
      .sort((a, b) => b.tris.length - a.tris.length)[0];
    if (!tyre) throw new Error(`${file}: no tyre for ${name}`);
    const {lo, hi} = tyre,
      at = [0, 1, 2].map(a => (lo[a] + hi[a]) / 2) as V3,
      r = (hi[1] - lo[1]) / 2,
      // rim pieces inside the tyre's own cylinder turn with it
      rims = rim.filter(
        q =>
          q.lo[2] > lo[2] - 0.05 &&
          q.hi[2] < hi[2] + 0.05 &&
          q.tris.every(t => t.p.every(v => Math.hypot(v[0] - at[0], v[1] - at[1]) < r))
      );
    if (!rims.length) throw new Error(`${file}: no rim for ${name}`);
    [tyre, ...rims].forEach(q => taken.add(q));
    return {name, at, r, tyre: tyre.tris, rims: rims.flatMap(q => q.tris)};
  });
  const rest = (l: Piece[]) => l.filter(q => !taken.has(q)).flatMap(q => q.tris);

  // write it all again: the other meshes as they were, then the wheels
  const {out, add, save} = writer(json, DIR + file);
  for (const m of json.meshes)
    add(m.name, m.primitives[0].material, m.name === 'dark' ? rest(dark) : m.name === 'rim' ? rest(rim) : tris(m));
  out.materials = [
    ...json.materials,
    {
      name: 'wheel',
      pbrMetallicRoughness: {baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1},
      doubleSided: !!(mat('dark').doubleSided || mat('rim').doubleSided)
    }
  ];
  for (const {name, at, tyre, rims} of wheels) {
    const paint = (l: Tri[], c: number[]) => l.flatMap(() => [c, c, c] as V3[]);
    add(name, json.materials.length, [...tyre, ...rims], at, [
      ...paint(tyre, colour('dark')),
      ...paint(rims, colour('rim'))
    ]);
  }
  const count = (j: any): number =>
    j.meshes.reduce((s: number, m: any) => s + j.accessors[m.primitives[0].attributes.POSITION].count / 3, 0);
  if (count(out) !== count(json)) throw new Error(`${file}: ${count(json)} triangles in, ${count(out)} out`);

  save();
  const sizes = wheels.map(w => `${w.name.slice(6)} ${w.r.toFixed(2)} m (${w.tyre.length} + ${w.rims.length})`);
  console.log(`${file}: ${sizes.join(', ')}; ${rest(rim).length} rim triangles left; ${count(out)} triangles`);
}

const BACK = 0.03, // m: the dark lining counts as this much further away, in the game too (track.ts)
  CELL = 0.15; // m: detail of the far version

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  mix = (a: V3, b: V3, k: number) => a.map((x, i) => x + (b[i] - x) * k) as V3,
  cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm = (a: V3) => a.map(x => x / (Math.hypot(...a) || 1)) as V3,
  face = (p: V3[]) => cross(sub(p[1], p[0]), sub(p[2], p[0])), // normal, twice the area long
  range = (k: number[]) => [Math.min(...k), Math.max(...k)],
  flat = (p: V3[]): Tri => {
    const n = norm(face(p));
    return {p, n: [n, n, n]};
  };

/** Looks at the car from all around (depth buffers, 5 mm a pixel): pixels seen of each triangle, its outward normal. */
function look(tris: Tri[], back: (t: number) => number) {
  const seen = new Uint32Array(tris.length),
    side = new Float32Array(tris.length),
    DIRS = 90,
    PX = 0.005,
    W = 1240,
    fn = tris.map(t => norm(face(t.p)));
  for (let i = 0; i < DIRS; i++) {
    // evenly spread, from 25° under the horizon to straight above
    const y = 1 - (1.42 * (i + 0.5)) / DIRS,
      r = Math.sqrt(1 - y * y),
      a = i * 2.39996,
      d: V3 = [r * Math.cos(a), y, r * Math.sin(a)], // towards the eye
      u = norm(cross([0, 1, 0], d)),
      v = cross(d, u),
      depth = new Float32Array(W * W).fill(-1e9),
      id = new Int32Array(W * W).fill(-1);
    tris.forEach(({p}, t) => {
      const [A, B, C] = p.map(x => [dot(x, u) / PX + W / 2, dot(x, v) / PX + W / 2, dot(x, d) - back(t)]),
        area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (Math.abs(area) < 1e-6) return;
      const span = (k: number) => [
          Math.max(0, Math.ceil(Math.min(A[k], B[k], C[k]))),
          Math.min(W - 1, Math.floor(Math.max(A[k], B[k], C[k])))
        ],
        [x0, x1] = span(0),
        [y0, y1] = span(1);
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const b = ((px - A[0]) * (C[1] - A[1]) - (py - A[1]) * (C[0] - A[0])) / area,
            c = ((B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0])) / area;
          if (b < 0 || c < 0 || b + c > 1) continue;
          const z = A[2] + b * (B[2] - A[2]) + c * (C[2] - A[2]),
            o = py * W + px;
          if (z > depth[o]) {
            depth[o] = z;
            id[o] = t;
          }
        }
    });
    for (const t of id)
      if (t >= 0) {
        seen[t]++;
        side[t] += Math.sign(dot(fn[t], d));
      }
  }
  return {seen, out: fn.map((n, t) => (side[t] < 0 ? (n.map(x => -x) as V3) : n))};
}

/** Cuts a triangle by a plane: [the part with n·x <= d, the rest]. */
function clip(p: V3[], n: V3, d: number): [V3[][], V3[][]] {
  const h = p.map(v => dot(v, n) - d);
  if (h.every(x => x <= 1e-6)) return [[p], []];
  if (h.every(x => x >= -1e-6)) return [[], [p]];
  const a: V3[] = [],
    b: V3[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    (h[i] <= 0 ? a : b).push(p[i]);
    if (h[i] <= 0 !== h[j] <= 0) {
      const m = mix(p[i], p[j], h[i] / (h[i] - h[j]));
      a.push(m);
      b.push(m);
    }
  }
  const fan = (q: V3[]) => q.slice(2).map((v, i) => [q[0], q[i + 1], v]);
  return [fan(a), fan(b)];
}

/** One to three round lamps along a headlight: [what shines, the housing around them]. */
function lamps(l: Tri[], outs: V3[]): [Tri[], Tri[]] {
  const n = norm(
      l
        .map((t, i) => outs[i].map(x => x * Math.hypot(...face(t.p))) as V3)
        .reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]])
    ),
    a = norm(cross([0, 1, 0], n)),
    b = cross(n, a),
    pts = l.flatMap(t => t.p.map(v => [dot(v, a), dot(v, b)]));
  // the long axis: the turn that makes the box around it thinnest
  let turn = 0,
    thin = 1e9;
  for (let i = 0; i < 36; i++) {
    const k = (i * Math.PI) / 36,
      [lo, hi] = range(pts.map(([x, y]) => y * Math.cos(k) - x * Math.sin(k)));
    if (hi - lo < thin) [thin, turn] = [hi - lo, k];
  }
  if (thin < 0.05) return [l, []]; // a thin strip shines whole
  const [c, s] = [Math.cos(turn), Math.sin(turn)],
    U = a.map((x, i) => x * c + b[i] * s) as V3,
    V = b.map((x, i) => x * c - a[i] * s) as V3,
    [u0, u1] = range(l.flatMap(t => t.p.map(v => dot(v, U)))),
    count = Math.max(1, Math.min(3, Math.round((u1 - u0) / thin))),
    lit: V3[][] = [];
  let rest = l.map(t => t.p);
  for (let i = 0; i < count; i++) {
    const u = u0 + ((u1 - u0) * (i + 0.5)) / count,
      // how high the headlight starts and ends there
      at = rest.flatMap(p =>
        p.flatMap((v, j) => {
          const q = p[(j + 1) % 3],
            [f, g] = [dot(v, U) - u, dot(q, U) - u];
          return f <= 0 !== g <= 0 ? [dot(mix(v, q, f / (f - g)), V)] : [];
        })
      ),
      [lo, hi] = range(at);
    if (!(hi - lo > 0.03)) continue;
    const m = (lo + hi) / 2,
      r = Math.min((hi - lo) * 0.37, ((u1 - u0) / count) * 0.42),
      around: V3[][] = [];
    let inside = rest;
    for (let k = 0; k < 10; k++) {
      const [x, y] = [Math.cos((k * Math.PI) / 5), Math.sin((k * Math.PI) / 5)],
        cuts = inside.map(p => clip(p, U.map((q, j) => q * x + V[j] * y) as V3, u * x + m * y + r));
      inside = cuts.flatMap(q => q[0]);
      around.push(...cuts.flatMap(q => q[1]));
    }
    lit.push(...inside);
    rest = around;
  }
  return lit.length ? [lit.map(flat), rest.map(flat)] : [l, []];
}

/** Pieces that touch or nearly do (boxes less than 2 cm apart), as one. */
function groups(l: Tri[]): Tri[][] {
  const g = pieces(l);
  for (let i = 0; i < g.length; i++)
    for (let j = i + 1; j < g.length; j++)
      if ([0, 1, 2].every(a => g[i].lo[a] < g[j].hi[a] + 0.02 && g[j].lo[a] < g[i].hi[a] + 0.02)) {
        const tris = [...g[i].tris, ...g[j].tris];
        g[i] = {tris, ...box(tris)};
        g.splice(j, 1);
        j = i;
      }
  return g.map(q => q.tris);
}

/** A red strip up each rear corner, 1 cm behind whatever is there. */
function strips(l: Tri[]): Tri[] {
  const {hi} = box(l),
    /** The rearmost point of the car at that height and side. */
    rear = (y: number, z: number) => {
      let x = -9;
      for (const {p} of l) {
        const [a, b, c] = p,
          d = (b[2] - a[2]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[2] - a[2]),
          u = ((z - a[2]) * (c[1] - a[1]) - (y - a[1]) * (c[2] - a[2])) / d,
          v = ((b[2] - a[2]) * (y - a[1]) - (b[1] - a[1]) * (z - a[2])) / d;
        if (u >= 0 && v >= 0 && u + v <= 1) x = Math.max(x, a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]));
      }
      return x + 0.01;
    };
  return [-1, 1].flatMap(s =>
    [0.4, 0.5, 0.6].flatMap(y => {
      const z = s * (hi[2] - 0.12),
        x = Math.max(...[0, 0.04, 0.08].map(h => rear(y + h, z)));
      if (x < hi[0] - 0.6) return [];
      const at = (a: number, b: number): V3 => [x, y + a * 0.08, z + s * b * 0.05];
      return [flat([at(0, 0), at(0, 1), at(1, 1)]), flat([at(0, 0), at(1, 1), at(1, 0)])];
    })
  );
}

// spokes of each car, counted on the real one: how many, and whether they fork towards the rim
const SPOKES: Record<string, [number, boolean]> = {
  gt3: [10, false],
  gt3_2: [6, true],
  gt3_3: [5, true],
  gt3_4: [6, true],
  gt3_5: [7, false],
  gtp: [10, false],
  gtp_2: [10, false],
  gtp_3: [7, true],
  gtp_4: [10, false],
  gtp_5: [5, true],
  lmp2: [7, true]
};
const TYRE: V3 = [0.08, 0.09, 0.11], // linear colours, like the materials
  WELL: V3 = [0.03, 0.03, 0.04],
  DISC: V3 = [0.2, 0.2, 0.21],
  ALLOY: V3 = [0.6, 0.63, 0.67],
  CALIPER: V3 = [0.75, 0.05, 0.03];

/** One wheel around its axle: `r` its radius, `w` half its width, `s` the side it looks to (+1 = the driver's left).
 *  Returns what turns and the caliper, which doesn't: behind the front axle, ahead of the rear one. */
function wheel(r: number, w: number, s: number, front: boolean, [n, fork]: [number, boolean]) {
  const SEG = 20,
    turn: [Tri, V3][] = [],
    caliper: [Tri, V3][] = [],
    // a corner by angle, radius (1 = the tyre) and depth (1 = the outer face, -1 = the inner one)
    at = (a: number, q: number, z: number): V3 => [r * q * Math.cos(a), r * q * Math.sin(a), s * w * z],
    face = (to: [Tri, V3][], c: V3, dir: V3, ...p: V3[]) => {
      for (let i = 2; i < p.length; i++) {
        const t = flat([p[0], p[i - 1], p[i]]);
        to.push([t.n[0].reduce((d, x, a) => d + x * dir[a], 0) < 0 ? flat([p[0], p[i], p[i - 1]]) : t, c]);
      }
    },
    // a band all around, from one radius and depth to another; `out` = where it looks: away from the axle and outwards
    band = (c: V3, q0: number, z0: number, q1: number, z1: number, out: [number, number]) => {
      for (let i = 0; i < SEG; i++) {
        const a = (i * 2 * Math.PI) / SEG,
          b = ((i + 1) * 2 * Math.PI) / SEG,
          m = (a + b) / 2,
          p = [at(a, q0, z0), at(b, q0, z0), at(b, q1, z1), at(a, q1, z1)];
        face(turn, c, [out[0] * Math.cos(m), out[0] * Math.sin(m), out[1] * s], ...(q1 ? p : p.slice(0, 3)));
      }
    };
  band(TYRE, 1, -0.8, 1, 0.8, [1, 0]); // tread, shoulders, walls
  band(TYRE, 1, 0.8, 0.94, 1, [1, 1]);
  band(TYRE, 1, -0.8, 0.94, -1, [1, -1]);
  band(TYRE, 0.94, 1, 0.71, 0.96, [0, 1]);
  band(TYRE, 0.94, -1, 0, -1, [0, -1]);
  band(ALLOY, 0.71, 0.96, 0.65, 0.9, [0, 1]); // rim
  band(WELL, 0.65, 0.9, 0.65, 0.1, [-1, 0]);
  band(WELL, 0.65, 0.1, 0, 0.1, [0, 1]);
  band(DISC, 0.52, 0.25, 0.2, 0.25, [0, 1]);
  band(ALLOY, 0.13, 0.82, 0, 0.82, [0, 1]); // hub
  band(ALLOY, 0.13, 0.82, 0.13, 0.3, [1, 0]);
  // a spoke from one spot to another (angle, radius, depth): its front and both flanks
  const spoke = (a0: number, q0: number, z0: number, a1: number, q1: number, z1: number) => {
    const A = at(a0, q0, z0),
      B = at(a1, q1, z1),
      l = Math.hypot(B[0] - A[0], B[1] - A[1]),
      side: V3 = [-(B[1] - A[1]) / l, (B[0] - A[0]) / l, 0],
      edge = (v: V3, k: number, deep: number): V3 => [
        v[0] + side[0] * k * 0.034 * r,
        v[1] + side[1] * k * 0.034 * r,
        v[2] - s * w * deep
      ];
    face(turn, ALLOY, [0, 0, s], edge(A, 1, 0), edge(A, -1, 0), edge(B, -1, 0), edge(B, 1, 0));
    for (const k of [1, -1])
      face(
        turn,
        ALLOY,
        [side[0] * k, side[1] * k, 0],
        edge(A, k, 0),
        edge(B, k, 0),
        edge(B, k, 0.15),
        edge(A, k, 0.15)
      );
  };
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n,
      b = Math.PI / n / 2;
    if (!fork) spoke(a, 0.1, 0.82, a, 0.67, 0.92);
    else {
      spoke(a, 0.1, 0.82, a, 0.32, 0.86);
      for (const k of [b, -b]) spoke(a, 0.31, 0.86, a + k, 0.67, 0.92);
    }
  }
  const mid = front ? 0 : Math.PI, // front = −x
    A = 0.45,
    c = [-A, 0, A].map(x => mid + x);
  for (const [a, b] of [c.slice(0, 2), c.slice(1)]) {
    const m = (a + b) / 2,
      up: V3 = [Math.cos(m), Math.sin(m), 0];
    face(caliper, CALIPER, [0, 0, s], at(a, 0.34, 0.6), at(b, 0.34, 0.6), at(b, 0.58, 0.6), at(a, 0.58, 0.6));
    face(caliper, CALIPER, up, at(a, 0.58, 0.6), at(b, 0.58, 0.6), at(b, 0.58, 0.2), at(a, 0.58, 0.2));
    face(caliper, CALIPER, [-up[0], -up[1], 0], at(a, 0.34, 0.6), at(b, 0.34, 0.6), at(b, 0.34, 0.2), at(a, 0.34, 0.2));
  }
  for (const [a, k] of [
    [c[0], 1],
    [c[2], -1]
  ])
    face(
      caliper,
      CALIPER,
      [Math.sin(a) * k, -Math.cos(a) * k, 0],
      at(a, 0.34, 0.6),
      at(a, 0.58, 0.6),
      at(a, 0.58, 0.2),
      at(a, 0.34, 0.2)
    );
  return {turn, caliper};
}

function clean(file: string) {
  const {json, tris, vec} = read(DIR + file),
    mat = (name: string) => json.materials.findIndex((m: any) => m.name === name),
    colour = (name: string): V3 => json.materials[mat(name)].pbrMetallicRoughness.baseColorFactor.slice(0, 3),
    at = (m: any): V3 => json.nodes.find((n: any) => n.name === m.name).translation,
    set: Record<string, Tri[]> = {};
  for (const m of json.meshes) set[m.name] = tris(m);
  const wheels = json.meshes.filter((m: any) => m.name.startsWith('wheel_')),
    sizes = wheels.map((m: any) => {
      const [x, y, z] = at(m);
      return {name: m.name as string, at: [x, y, z] as V3, r: y, w: box(tris(m)).hi[2]};
    }),
    names = ['body', 'glass', 'light', 'taillight', 'dark', 'rim'].filter(n => set[n]),
    all = () => names.flatMap(n => set[n].map(t => ({n, t}))),
    count = () => names.reduce((s, n) => s + set[n].length, 0),
    before = count();
  // what is left of the old hubs and brakes inside the wheels goes
  for (const n of names)
    set[n] = set[n].filter(
      t =>
        !sizes.some(({at: [x, y, z], r, w}: (typeof sizes)[0]) =>
          t.p.every(v => Math.hypot(v[0] - x, v[1] - y) < 0.9 * r && Math.abs(v[2] - z) < w)
        )
    );
  const see = (l: {n: string; t: Tri}[]) =>
    look(
      l.map(x => x.t),
      t => (l[t].n === 'dark' ? BACK : 0)
    );
  /** The triangles of those meshes that can be seen, with their outward normals. */
  const skin = (of: string[]) => {
    const l = all(),
      {seen, out} = see(l);
    return l.flatMap(({n, t}, i) => (of.includes(n) && seen[i] > 3 ? [{n, t, p: t.p, out: out[i]}] : []));
  };

  // headlights: the glass over them if they have one, else the light itself
  const front = skin(['glass', 'light']).filter(s => s.n === 'light' || Math.max(...s.p.map(v => v[0])) < -1.5),
    outs = new Map(front.map(s => [s.t, s.out]));
  set.light = [];
  set.glass = set.glass.filter(t => !outs.has(t));
  let heads = 0;
  for (const g of groups(front.map(s => s.t))) {
    const [lit, rest] = lamps(
      g,
      g.map(t => outs.get(t)!)
    );
    if (rest.length) heads++;
    set.light.push(...lit);
    set.glass.push(...rest);
  }

  // tail lights hidden behind dark glass, or none to speak of: a strip up each corner of the tail
  set.glass = set.glass.filter(t => Math.min(...t.p.map(v => v[0])) < 1.95);
  if (/^gtp(_3)?\.glb$/.test(file)) set.taillight = [...(set.taillight || []), ...strips(all().map(x => x.t))];

  if (set.taillight) set.taillight = set.taillight.filter(t => Math.max(...t.p.map(v => v[0])) > 1.7); // red specks on a flank

  // what no one can see from outside goes
  const l = all(),
    {seen} = see(l);
  for (const n of names) set[n] = l.filter((x, i) => x.n === n && seen[i] > 1).map(x => x.t);

  const {out, add, save} = writer(json, DIR + file);
  for (const n of names) add(n, mat(n), set[n]);
  const brakes: [Tri, V3][] = [];
  for (const {name, at: o, r, w} of sizes) {
    const {turn, caliper} = wheel(r, w, Math.sign(o[2]), o[0] < 0, SPOKES[file.replace('.glb', '')] || [10, false]),
      place = (t: Tri): Tri => ({...t, p: t.p.map(v => v.map((x, a) => x + o[a]) as V3)});
    add(
      name,
      mat('wheel'),
      turn.map(x => place(x[0])),
      o,
      turn.flatMap(x => [x[1], x[1], x[1]])
    );
    brakes.push(...caliper.map(([t, c]): [Tri, V3] => [place(t), c]));
  }
  add(
    'brakes',
    mat('wheel'),
    brakes.map(x => x[0]),
    undefined,
    brakes.flatMap(x => [x[1], x[1], x[1]])
  );

  // the far version: all corners in the same CELL become one, and drums with five spokes for wheels
  const cell = new Map<string, V3[]>(),
    key = (v: V3) => v.map(x => Math.round(x / CELL)).join();
  for (const v of names.flatMap(n => set[n]).flatMap(t => t.p)) {
    const c = cell.get(key(v));
    if (c) c.push(v);
    else cell.set(key(v), [v]);
  }
  const mid = new Map(
      [...cell].map(([k, c]) => [k, [0, 1, 2].map(a => c.reduce((s, v) => s + v[a], 0) / c.length) as V3])
    ),
    far: Record<string, Tri[]> = {},
    had = new Set<string>();
  for (const n of ['light', 'taillight', 'glass', 'body', 'dark', 'rim']) {
    far[n] = [];
    for (const t of set[n] || []) {
      const ks = t.p.map(key),
        id = [...ks].sort().join();
      if (new Set(ks).size < 3 || had.has(id)) continue;
      had.add(id);
      far[n].push(flat(ks.map(k => mid.get(k)!)));
    }
  }
  const drum: Tri[] = [],
    hub: Tri[] = [];
  for (const m of wheels) {
    const [x, y, z] = at(m),
      s = Math.sign(z),
      {lo, hi} = box(tris(m)),
      w = Math.min(hi[2], -lo[2]),
      p = (k: number, r: number, dz: number): V3 => [
        x + r * y * Math.cos((k * Math.PI) / 5),
        y + r * y * Math.sin((k * Math.PI) / 5),
        z + s * dz
      ];
    for (let k = 0; k < 10; k++) {
      drum.push(flat([p(k, 1, w), p(k + 1, 1, w), p(k, 1, -w)]), flat([p(k + 1, 1, w), p(k + 1, 1, -w), p(k, 1, -w)]));
      drum.push(flat([p(k, 1, w), p(k + 1, 1, w), p(0, 0, w)]));
      const o = w + 0.01;
      hub.push(
        flat([p(k, 0.7, o), p(k + 1, 0.7, o), p(k, 0.6, o)]),
        flat([p(k + 1, 0.7, o), p(k + 1, 0.6, o), p(k, 0.6, o)])
      );
      if (k % 2) hub.push(flat([p(k - 0.3, 0.63, o), p(k + 0.3, 0.63, o), p(0, 0, o)]));
    }
  }
  const grey: [Tri[], V3][] = [
      [[...far.dark, ...drum], colour('dark')],
      [far.glass, colour('glass')],
      [[...far.rim, ...hub], colour('rim')]
    ],
    shine: [Tri[], V3][] = [
      [far.light, colour('light')],
      [far.taillight, colour('taillight')]
    ],
    addAll = (name: string, material: number, q: [Tri[], V3][]) =>
      add(
        name,
        material,
        q.flatMap(x => x[0]),
        undefined,
        q.flatMap(([t, c]) => t.flatMap(() => [c, c, c]))
      );
  const white = {baseColorFactor: [1, 1, 1, 1], metallicFactor: 0};
  out.materials = [
    ...json.materials,
    {...json.materials[mat('light')], name: 'far_light', pbrMetallicRoughness: white}
  ];
  add('far_body', mat('body'), far.body);
  addAll('far_dark', mat('wheel'), grey);
  addAll('far_light', json.materials.length, shine);
  out.asset = {...json.asset, extras: {...json.asset.extras, clean: true}};
  save();
  const {lo, hi} = box(set.body),
    size = [0, 2, 1].map(a => (hi[a] - lo[a]).toFixed(2)).join(' x '),
    light = far.body.length + [...grey, ...shine].reduce((s, x) => s + x[0].length, 0);
  console.log(
    `${file}: ${heads} headlights with lamps, ${before} -> ${count()} triangles without ` +
      `wheels, far ${light}; body ${size} m`
  );
}

for (const f of readdirSync(DIR).filter(f => f.endsWith('.glb'))) {
  if (!read(DIR + f).json.nodes.some((n: any) => n.name === 'wheel_fl')) split(f);
  if (read(DIR + f).json.asset.extras?.clean) console.log(`${f}: done already`);
  else clean(f);
}
