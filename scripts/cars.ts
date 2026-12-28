/// <reference types="node" />
/* Gets the race car models ready for the game.

   npm run cars              every model in web/public/models/vehicles/race/ that is not done yet
   npm run cars -- DIR       the same for another folder
   npm run cars -- DIR FULL.glb   needed for the cars in FULL (all but gt3_2): their body comes from the full model (recut()), their
                             wheels from the model in DIR as it was before clean() (git 2428968)

   1. split(): the tyres are loose pieces of the "dark" mesh and the rims of the "rim" mesh. Each wheel becomes one mesh
      (tyre + rim, their colours per vertex: one draw call), node wheel_fl/fr/rl/rr with its origin on the axle.
   2. clean(): headlights get round lamps (HEADS); tail lights are drawn where they were broken (TAILS, strips());
      FIXES mends what is wrong in one car only; core() is a dark block inside the body, so that no hole shows the
      other side; what no one can see from outside goes; and the far_* meshes are the same car in few triangles, for
      cars far away. The dark lining just under the bodywork comes through it as black patches: the game draws it BACK
      metres further away (track.ts), and so does this when it looks at what can be seen.
      It also builds new wheels where the old ones were (wheel(): the simplified models had lost their spokes), with a
      brake disc behind the spokes; the calipers don't turn, they are the "brakes" mesh.
   3. divide(): the parts that can come off (CUTS). In body, glass, dark, light and taillight the triangles go by part:
      the node's extras.parts = {part: [first vertex, how many]}. The scene's extras.parts = {part: {pivot, axis, box}}.
      inner(): what is seen where a part is missing, hidden by the game while the car is whole.
   Front = −x, the driver's right = −z, metres. */
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

type V3 = [number, number, number];
type Tri = {p: V3[]; n: V3[]}; // three corners: positions and normals
type Plane = [number, number, number, number, number]; // a, b, na, nb, at: na·v[a] + nb·v[b] ≥ at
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
  const save = (extras?: any) => {
    out.scenes = [{nodes: out.nodes.map((_: any, i: number) => i), extras}];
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
  POKE = 0.09, // m: dark bits that vanish when pushed this far in are lining that comes through
  CELL = 0.15; // m: detail of the far version

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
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

// Lamps and tail lights measured on each car (driver's left, mirrored to the right; metres: z out from the middle, y up).
// HEADS: round lamps [z, y, radius] on the headlight's glass. TAILS: convex shapes [[z, y], ...] on the tail, red, or
// dark for the housing under them; cars not in it keep the ones they came with.
const HEADS: Record<string, [number, number, number][]> = {
    gt3: [
      [0.555, 0.535, 0.03],
      [0.665, 0.545, 0.04],
      [0.79, 0.555, 0.04],
      [0.75, 0.385, 0.033]
    ],
    gt3_2: [
      [0.67, 0.667, 0.033],
      [0.755, 0.667, 0.033],
      [0.67, 0.58, 0.033],
      [0.755, 0.58, 0.033]
    ],
    gt3_3: [
      [0.603, 0.57, 0.031],
      [0.692, 0.578, 0.031],
      [0.78, 0.588, 0.028],
      [0.425, 0.538, 0.031]
    ],
    gt3_4: [
      [0.665, 0.555, 0.046],
      [0.785, 0.61, 0.046]
    ],
    gt3_5: [
      [0.6, 0.527, 0.022],
      [0.75, 0.54, 0.038],
      [0.84, 0.555, 0.034],
      [0.165, 0.4, 0.045],
      [0.628, 0.265, 0.04]
    ],
    gtp: [
      [0.905, 0.58, 0.036],
      [0.91, 0.48, 0.036],
      [0.905, 0.36, 0.036]
    ],
    gtp_2: [
      [0.905, 0.5, 0.038],
      [0.87, 0.385, 0.042],
      [0.81, 0.27, 0.042]
    ],
    gtp_3: [
      [0.81, 0.54, 0.028],
      [0.74, 0.46, 0.028],
      [0.72, 0.31, 0.032]
    ],
    gtp_4: [
      [0.88, 0.56, 0.044],
      [0.775, 0.52, 0.044],
      [0.72, 0.44, 0.024]
    ],
    gtp_5: [
      [0.48, 0.325, 0.034],
      [0.59, 0.328, 0.034],
      [0.7, 0.332, 0.034],
      [0.805, 0.335, 0.034]
    ],
    lmp2: [
      [0.665, 0.555, 0.045],
      [0.79, 0.555, 0.045]
    ]
  },
  bar = (z0: number, z1: number, y0: number, y1: number): [number, number][] => [
    [z0, y0],
    [z1, y0],
    [z1, y1],
    [z0, y1]
  ],
  TAILS: Record<string, {dark?: [number, number][][]; red: [number, number][][]; wide?: boolean; snug?: boolean}> = {
    // as on the full model: a thin strip all the way across, a hook under each end of it, and the rain light
    gt3_2: {
      dark: [
        [
          [0, 0.652],
          [0.45, 0.65],
          [0.715, 0.64],
          [0.715, 0.683],
          [0.42, 0.7],
          [0, 0.704]
        ],
        [
          [0.44, 0.604],
          [0.775, 0.604],
          [0.796, 0.676],
          [0.7, 0.684],
          [0.44, 0.652]
        ],
        bar(0, 0.062, 0.4, 0.48)
      ],
      red: [
        [
          [0, 0.665],
          [0.7, 0.655],
          [0.7, 0.676],
          [0.42, 0.69],
          [0, 0.694]
        ],
        bar(0.46, 0.725, 0.612, 0.636),
        [
          [0.725, 0.612],
          [0.768, 0.612],
          [0.785, 0.668],
          [0.725, 0.673]
        ],
        bar(0, 0.05, 0.412, 0.468)
      ],
      snug: true
    },
    gt3: {red: [bar(0, 0.11, 0.738, 0.762)]},
    gt3_5: {
      red: [
        // a bar over two rings
        [
          [0.5, 0.747],
          [0.81, 0.738],
          [0.815, 0.755],
          [0.5, 0.774]
        ],
        bar(0.57, 0.655, 0.703, 0.73),
        bar(0.7, 0.785, 0.703, 0.728)
      ],
      wide: true
    },
    lmp2: {red: [bar(0.695, 0.8, 0.13, 0.21)]},
    gt3_3: {red: [bar(0, 0.049, 0.498, 0.557)]},
    // a short bar by the middle, a lying Y along the struts, and the rain light
    gtp_3: {
      red: [
        bar(0.04, 0.2, 0.46, 0.49),
        bar(0.37, 0.65, 0.462, 0.482),
        [
          [0.65, 0.462],
          [0.65, 0.49],
          [0.94, 0.706],
          [0.94, 0.684]
        ],
        [
          [0.65, 0.482],
          [0.65, 0.454],
          [0.9, 0.299],
          [0.9, 0.321]
        ],
        bar(0, 0.05, 0.325, 0.405)
      ]
    }
  };

// What is wrong in one car only. move: triangles wholly inside a box [x0, x1, y0, y1, z0, z1] (z on both sides) go from
// one mesh to another, or away. plates: a side view [[x, y], ...] made `t` metres thick each way around z, on both sides:
// for the far version, whose wing would float where the supports are too thin for it.
// tail: a tail that came too broken, measured on the full model: how far back it is (x) at each height y and distance z
// from the middle; the last z meets the sides as they are. Whatever was there goes.
// paint: what lies inside a convex shape [[z, y], ...] beyond x (behind it, or ahead if negative) changes mesh, cut to shape.
type Box = [number, number, number, number, number, number];
type Plate = {to: string; z: number; t: number; shape: [number, number][]};
type Tail = {y: number[]; z: number[]; x: number[][]};
const EVERY: Box = [-9, 9, -9, 9, 0, 9],
  FIXES: Record<
    string,
    {
      move?: [string, string, Box][];
      paint?: [string, string, number, [number, number][]][];
      plates?: Plate[];
      tail?: Tail;
    }
  > = {
    gt3_2: {
      move: [['taillight', '', EVERY]],
      tail: {
        y: [0.705, 0.6, 0.56, 0.5, 0.48, 0.462, 0.41, 0.36],
        z: [0, 0.25, 0.45, 0.6, 0.7, 0.78, 0.84, 0.9],
        x: [
          [2.089, 2.072, 2.019, 1.911, 1.781, 1.658, 1.559, 1.44],
          [2.179, 2.165, 2.123, 2.042, 1.936, 1.819, 1.718, 1.595],
          [2.213, 2.201, 2.162, 2.093, 1.998, 1.882, 1.773, 1.625],
          [2.212, 2.201, 2.165, 2.111, 2.047, 1.946, 1.822, 1.655],
          [2.203, 2.192, 2.158, 2.112, 2.062, 1.985, 1.882, 1.665],
          [2.176, 2.165, 2.126, 2.062, 2.012, 1.977, 1.886, 1.69],
          [2.18, 2.174, 2.135, 2.067, 1.984, 1.909, 1.892, 1.735],
          [2.19, 2.185, 2.143, 2.075, 1.984, 1.903, 1.882, 1.73]
        ]
      }
    },
    gt3: {move: [['glass', '', [1.7, 2.4, 0.42, 0.87, -1, 1]]]}, // rubber pads and a badge
    gt3_4: {
      move: [['dark', '', [-2.4, -2.1, 0.25, 0.55, -0.13, 0.13]]], // the star on the grille
      plates: [
        {
          to: 'dark',
          z: 0.39,
          t: 0.012,
          shape: [
            [1.9, 0.85],
            [2.02, 0.85],
            [2.12, 1.1],
            [2, 1.1]
          ]
        }
      ]
    },
    gtp_2: {
      // inside the grille
      paint: [
        [
          'body',
          'glass',
          -1.2,
          [
            [0.04, 0.26],
            [0.1, 0.195],
            [0.57, 0.22],
            [0.66, 0.42],
            [0.53, 0.445],
            [0.12, 0.39],
            [0.035, 0.32]
          ]
        ]
      ]
    },
    gtp_3: {
      move: [
        ['glass', '', [-2.4, -1.5, 0.35, 0.8, 0, 0.07]], // a badge on the nose
        ['body', 'glass', [0.5, 1.8, 0.85, 1.2, 0, 0.03]] // stickers on the fin
      ]
    },
    gt3_3: {
      move: [['body', 'glass', [0.73, 0.834, 0.517, 0.686, 0.887, 0.9285]]], // inside the intakes ahead of the rear wheels
      paint: [
        // the sun strip over the windscreen
        [
          'body',
          'glass',
          -0.105,
          [
            [0, 1.04],
            [0.64, 1.04],
            [0.655, 1.065],
            [0.6, 1.128],
            [0.55, 1.159],
            [0.5, 1.168],
            [0.4, 1.177],
            [0.3, 1.184],
            [0.2, 1.188],
            [0, 1.191]
          ]
        ],
        // the panel between the tail lights
        [
          'body',
          'glass',
          1.7,
          [
            [0, 0.62],
            [0.28, 0.62],
            [0.45, 0.655],
            [0.435, 0.745],
            [0, 0.745]
          ]
        ],
        // three leaning bars, all else that was red is their dark housing
        [
          'glass',
          'taillight',
          1.7,
          [
            [0.492, 0.6625],
            [0.543, 0.6625],
            [0.5215, 0.795],
            [0.4715, 0.795]
          ]
        ],
        [
          'glass',
          'taillight',
          1.7,
          [
            [0.58, 0.6635],
            [0.631, 0.6635],
            [0.6095, 0.7925],
            [0.5595, 0.7925]
          ]
        ],
        [
          'glass',
          'taillight',
          1.7,
          [
            [0.667, 0.6645],
            [0.717, 0.6645],
            [0.697, 0.784],
            [0.6485, 0.784]
          ]
        ]
      ]
    },
    lmp2: {
      move: [['glass', 'body', [-0.4, 1.3, 0, 0.45, 0.9, 9]]], // patches of livery on the sill
      plates: [
        {
          to: 'glass',
          z: 0.825,
          t: 0.115,
          shape: [
            [2.1, 0.06],
            [2.2, 0.06],
            [2.2, 0.23],
            [2.1, 0.23]
          ]
        }
      ], // behind the tail lights
      paint: [
        // the cover of the headlight
        [
          'body',
          'glass',
          -1.5,
          [
            [0.63, 0.43],
            [0.66, 0.402],
            [0.8, 0.405],
            [0.83, 0.44],
            [0.885, 0.6],
            [0.85, 0.628],
            [0.6, 0.628],
            [0.565, 0.61]
          ]
        ]
      ]
    }
  };

function plate({z, t, shape}: Plate): Tri[] {
  return (z ? [z, -z] : [0]).flatMap(c => {
    const at = (i: number, k: number): V3 => [...shape[i % shape.length], c + k * t] as V3;
    return shape.flatMap((_, i) => [
      flat([at(i, -1), at(i + 1, -1), at(i + 1, 1)]),
      flat([at(i, -1), at(i + 1, 1), at(i, 1)]),
      ...(i > 1 ? [-1, 1].map(k => flat([at(0, k), at(i - 1, k), at(i, k)])) : [])
    ]);
  });
}

/** A triangle cut by planes [axis a, axis b, na, nb, d] (inside: na·v[a] + nb·v[b] ≥ d): what falls inside all, and the rest. */
function carve(t: Tri, planes: Plane[]): {inside: Tri[]; rest: Tri[]} {
  const rest: Tri[] = [],
    fan = (p: V3[]) => p.slice(2).map((v, i): Tri => ({p: [p[0], p[i + 1], v], n: t.n}));
  let p = t.p;
  for (const [a, b, na, nb, at] of planes) {
    const far = (v: V3) => na * v[a] + nb * v[b] - at,
      part = (k: number) =>
        p.flatMap((v, i) => {
          const w = p[(i + 1) % p.length],
            d = k * far(v),
            e = k * far(w),
            mid = v.map((c, j) => c + ((w[j] - c) * d) / (d - e)) as V3;
          return [...(d >= 0 ? [v] : []), ...(d * e < 0 ? [mid] : [])];
        }),
      inside = part(1);
    if (inside.length < 3) return {inside: [], rest: [t]};
    rest.push(...fan(part(-1)));
    p = inside;
  }
  return {inside: fan(p), rest};
}

/** What is left of a triangle outside a box (behind x0, between the heights, up to z1 on both sides). */
const cutOut = (t: Tri, [x0, , y0, y1, , z1]: Box) =>
  carve(t, [
    [0, 0, 1, 0, x0],
    [1, 1, 1, 0, y0],
    [1, 1, -1, 0, -y1],
    [2, 2, 1, 0, -z1],
    [2, 2, -1, 0, -z1]
  ]).rest;

/** The part of the triangles beyond x (dir 1: behind it, −1: ahead) and inside a convex shape [[z, y], ...] on side s, and the rest. */
function stencil(l: Tri[], dir: number, x: number, shape: [number, number][], s: number) {
  const turn = Math.sign(
      shape.reduce((k, [z, y], i) => k + z * shape[(i + 1) % shape.length][1] - shape[(i + 1) % shape.length][0] * y, 0)
    ),
    planes = shape.map(([z, y], i): [number, number, number, number, number] => {
      const [z1, y1] = shape[(i + 1) % shape.length],
        [nz, ny] = [-(y1 - y) * turn, (z1 - z) * turn];
      return [2, 1, nz * s, ny, nz * z + ny * y];
    }),
    cut = l.map(t => carve(t, [[0, 0, dir, 0, dir * x], ...planes]));
  return {inside: cut.flatMap(c => c.inside), rest: cut.flatMap(c => c.rest)};
}

const H = 0.04; // m between the lines of scan()
/** First and last car along every line parallel to an axis: line i, j of the next two axes under i * 1000 + j. */
function scan(l: Tri[], a: number) {
  const m = new Map<number, [number, number]>(),
    [b, c] = [(a + 1) % 3, (a + 2) % 3];
  for (const {p} of l) {
    const [A, B, C] = p,
      d = (B[b] - A[b]) * (C[c] - A[c]) - (B[c] - A[c]) * (C[b] - A[b]);
    if (Math.abs(d) < 1e-9) continue;
    const [b0, b1] = range(p.map(v => v[b])),
      [c0, c1] = range(p.map(v => v[c]));
    for (let i = Math.ceil(b0 / H); i <= b1 / H; i++)
      for (let j = Math.ceil(c0 / H); j <= c1 / H; j++) {
        const u = ((i * H - A[b]) * (C[c] - A[c]) - (j * H - A[c]) * (C[b] - A[b])) / d,
          v = ((B[b] - A[b]) * (j * H - A[c]) - (B[c] - A[c]) * (i * H - A[b])) / d;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const x = A[a] + u * (B[a] - A[a]) + v * (C[a] - A[a]),
          k = i * 1000 + j,
          e = m.get(k);
        if (!e) m.set(k, [x, x]);
        else m.set(k, [Math.min(e[0], x), Math.max(e[1], x)]);
      }
  }
  return m;
}

/** A dark block of cubes inside the car: a cube is inside when there is car ahead, behind, on both sides and above it
 *  (for most of 9 lines each way, so that a hole doesn't matter), and so are all the cubes around it. */
function core(l: Tri[], wheels: {at: V3; r: number}[]): Tri[] {
  const D = 0.08,
    ends = [0, 1, 2].map(a => scan(l, a)),
    {lo, hi} = box(l),
    key = (v: V3) => v.join(),
    ids = [0, 1, 2].map(a => {
      const from = Math.floor(lo[a] / D);
      return Array.from({length: Math.ceil(hi[a] / D) - from + 1}, (_, i) => from + i);
    }),
    inside = new Set<string>();
  for (const x of ids[0])
    for (const y of ids[1])
      for (const z of ids[2]) {
        const g: V3 = [x, y, z],
          o = g.map(q => q * D);
        if (
          o[1] < 0.1 ||
          wheels.some(w => Math.hypot(o[0] - w.at[0], o[1] - w.at[1]) < w.r * 1.15 + H && Math.abs(o[2]) > 0.5)
        )
          continue;
        const hits = (a: number, s: number) => {
          let n = 0;
          for (const i of [-2, 0, 2])
            for (const j of [-2, 0, 2]) {
              const e = ends[a].get((g[(a + 1) % 3] * 2 + i) * 1000 + g[(a + 2) % 3] * 2 + j);
              if (e && (s > 0 ? e[1] > o[a] : e[0] < o[a])) n++;
            }
          return n > 4;
        };
        // a recess: the outside of the car lies just behind the cube
        const proud = [0, 1, 2].some(a =>
          (a === 1 ? [1] : [1, -1]).some(s => {
            const e = ends[a].get(g[(a + 1) % 3] * 2000 + g[(a + 2) % 3] * 2),
              gap = e ? s * (o[a] - e[s > 0 ? 1 : 0]) : 0;
            return gap > 0 && gap < 0.2;
          })
        );
        if (proud) continue;
        if (hits(0, 1) && hits(0, -1) && hits(2, 1) && hits(2, -1) && hits(1, 1)) inside.add(key(g));
      }
  const near = [-1, 0, 1],
    solid = new Set(
      [...inside].filter(k => {
        const [x, y, z] = k.split(',').map(Number);
        return near.every(i =>
          near.every(j => near.every(h => (y + j) * D < 0.1 || inside.has(key([x + i, y + j, z + h]))))
        );
      })
    );
  return [...solid].flatMap(k => {
    const g = k.split(',').map(Number) as V3;
    return [0, 1, 2].flatMap(a =>
      [1, -1].flatMap(s => {
        const next = [...g] as V3;
        next[a] += s;
        if (solid.has(key(next))) return [];
        const at = (i: number, j: number) => {
            const v = g.map(q => q * D) as V3;
            v[a] += s * H;
            v[(a + 1) % 3] += i * s * H;
            v[(a + 2) % 3] += j * H;
            return v;
          },
          q = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
        return [flat([q[0], q[1], q[2]]), flat([q[0], q[2], q[3]])];
      })
    );
  });
}

/** The x of the outermost triangle at that height and side: the foremost (dir −1) or the rearmost one (1). */
function edgeX(l: Tri[], dir: number, y: number, z: number): number | undefined {
  let x: number | undefined;
  for (const {p} of l) {
    const [a, b, c] = p,
      d = (b[2] - a[2]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[2] - a[2]),
      u = ((z - a[2]) * (c[1] - a[1]) - (y - a[1]) * (c[2] - a[2])) / d,
      v = ((b[2] - a[2]) * (y - a[1]) - (b[1] - a[1]) * (z - a[2])) / d;
    if (!(u >= 0 && v >= 0 && u + v <= 1)) continue;
    const at = a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]);
    if (x === undefined || at * dir > x * dir) x = at;
  }
  return x;
}

/** A round lamp lying on the glass `l` around that spot: [what shines, its rim down to the glass]. */
function lamp(l: Tri[], z: number, y: number, r: number): [Tri[], Tri[]] {
  let q: V3[] = [];
  for (const k of [0, 0.5, 1])
    for (let i = 0; i < (k ? 12 : 1); i++) {
      const a = (i * Math.PI) / 6,
        [Y, Z] = [y + k * r * Math.sin(a), z + k * r * Math.cos(a)],
        x = edgeX(l, -1, Y, Z);
      if (x !== undefined) q.push([x, Y, Z]);
    }
  if (q.length < 6) throw new Error(`no glass under the lamp at ${z}, ${y}`);
  // the plane x = f + g·dy + h·dz through them, twice: the second time without what lies deeper than the rest
  let f = 0,
    g = 0,
    h = 0;
  const off = (v: V3) => v[0] - f - g * (v[1] - y) - h * (v[2] - z);
  for (let turn = 0; turn < 3; turn++) {
    if (turn) {
      const near = q.filter(v => off(v) < 0.012);
      if (near.length > 5) q = near;
    }
    const rows = q.map((v): V3 => [1, v[1] - y, v[2] - z]),
      sum = (fn: (row: V3, i: number) => number) => rows.reduce((s, row, i) => s + fn(row, i), 0),
      m = [0, 1, 2].map(i => [0, 1, 2].map(j => sum(row => row[i] * row[j]) + (i && i === j ? 1e-5 : 0)) as V3),
      b = [0, 1, 2].map(i => sum((row, k) => row[i] * q[k][0])) as V3,
      det = dot(m[0], cross(m[1], m[2]));
    [f, g, h] = [cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])]
      .reduce((s, v, i) => s.map((x, a) => x + v[a] * b[i]) as V3, [0, 0, 0] as V3)
      .map(x => x / det);
  }
  const n = norm([-1, g, h]),
    up = Math.min(0.025, Math.max(0, ...q.map(v => -off(v)))) * -n[0] + 0.005,
    c: V3 = [f + n[0] * up, y + n[1] * up, z + n[2] * up],
    a = norm(cross([0, 1, 0], n)),
    b = cross(n, a),
    rim = (i: number, deep: number) =>
      c.map(
        (x, j) => x + r * (a[j] * Math.cos((i * Math.PI) / 6) + b[j] * Math.sin((i * Math.PI) / 6)) - n[j] * deep
      ) as V3,
    lit: Tri[] = [],
    side: Tri[] = [];
  for (let i = 0; i < 12; i++) {
    lit.push(flat([c, rim(i, 0), rim(i + 1, 0)]));
    side.push(
      flat([rim(i, 0), rim(i, up + 0.01), rim(i + 1, 0)]),
      flat([rim(i + 1, 0), rim(i, up + 0.01), rim(i + 1, up + 0.01)])
    );
  }
  return [lit, side];
}

/** A convex shape laid on the tail of the car, `up` metres off it, in slices so that it follows the curve; `snug`: its slope too. */
function patch(l: Tri[], shape: [number, number][], s: number, up: number, wide = false, snug = false): Tri[] {
  const [z0, z1] = range(shape.map(v => v[0])),
    N = Math.ceil((z1 - z0) / 0.05),
    cuts = [...Array.from({length: N + 1}, (_, i) => z0 + ((z1 - z0) * i) / N), ...shape.map(v => v[0])]
      .sort((a, b) => a - b)
      .filter((z, i, all) => !i || z - all[i - 1] > 1e-4);
  // at each cut: the lowest and highest point of the shape, and the rearmost thing between them
  const cols = cuts.map(z => {
    const [y0, y1] = range(
        shape.flatMap((a, i) => {
          const b = shape[(i + 1) % shape.length],
            k = (z - a[0]) / (b[0] - a[0]);
          return Math.abs(b[0] - a[0]) < 1e-9
            ? Math.abs(z - a[0]) < 1e-4
              ? [a[1], b[1]]
              : []
            : k >= -1e-6 && k <= 1 + 1e-6
              ? [a[1] + (b[1] - a[1]) * k]
              : [];
        })
      ),
      at = (y: number) => (edgeX(l, 1, y, s * z) ?? -9) + up;
    if (snug) return {y0, y1, z: s * z, x0: at(y0), x1: at(y1)};
    const x = (wide ? [-0.06, -0.03, 0, 0.03, 0.06] : [-0.012, 0, 0.012]).flatMap(dz =>
      [0, 0.25, 0.5, 0.75, 1].map(k => edgeX(l, 1, y0 + (y1 - y0) * k, s * (z + dz)) ?? -9)
    );
    return {y0, y1, z: s * z, x0: Math.max(...x) + up, x1: Math.max(...x) + up};
  });
  return cols.slice(1).flatMap((b, i) => {
    const a = cols[i],
      p = (c: typeof a, top: boolean): V3 => [top ? c.x1 : c.x0, top ? c.y1 : c.y0, c.z];
    return [flat([p(a, false), p(b, false), p(b, true)]), flat([p(a, false), p(b, true), p(a, true)])];
  });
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

/** Four red lights up each rear corner on a dark plate, 1 cm behind whatever is there. */
function strips(l: Tri[]): [Tri[], Tri[]] {
  const {hi} = box(l),
    Z = hi[2] - 0.095,
    ys = [0.3, 0.4, 0.5, 0.6],
    x =
      Math.max(...[-1, 1].flatMap(s => ys.flatMap(y => [0, 0.04, 0.08].map(h => edgeX(l, 1, y + h, s * Z) ?? -9)))) +
      0.01,
    plate = (s: number, dx: number, y0: number, y1: number, w: number) => {
      const at = (y: number, k: number): V3 => [x + dx, y, s * Z + k * w];
      return [flat([at(y0, -1), at(y0, 1), at(y1, 1)]), flat([at(y0, -1), at(y1, 1), at(y1, -1)])];
    };
  return [
    [-1, 1].flatMap(s => ys.flatMap(y => plate(s, 0.004, y, y + 0.08, 0.025))),
    [-1, 1].flatMap(s => plate(s, 0, 0.285, 0.695, 0.035))
  ];
}

/** Red lines along the edge of the blades up each rear corner, all in one plane: a pair of lying Ys. */
function blades(): Tri[] {
  const lines = [
    [0.9, 0.64, 0.785, 0.502],
    [0.68, 0.494, 0.865, 0.488],
    [0.975, 0.622, 0.81, 0.435],
    [0.63, 0.435, 0.815, 0.435],
    [0.86, 0.49, 0.975, 0.42],
    [0.81, 0.435, 0.975, 0.339]
  ];
  return [-1, 1].flatMap(s =>
    lines.flatMap(([z0, y0, z1, y1]) => {
      const k = 0.011 / Math.hypot(z1 - z0, y1 - y0),
        [dz, dy] = [(y1 - y0) * k, (z0 - z1) * k],
        at = (z: number, y: number, w: number): V3 => [2.395, y + w * dy, s * (z + w * dz)],
        q = [at(z0, y0, -1), at(z0, y0, 1), at(z1, y1, 1), at(z1, y1, -1)];
      if (s > 0) q.reverse();
      return [flat([q[0], q[1], q[2]]), flat([q[0], q[2], q[3]])];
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

// Cars whose bodywork is cut down here from their full model (npm run cars -- DIR FULL.glb), because the simplified one
// they came as was too crumpled. s, at: full model to game, [-s·z, s·y, s·x] + at, or turned `turn` quarters more.
// meshes, mats: which of its meshes or materials are what; the rest is not there. "lamp" is the cover of a light: glass
// at the front, red at the back. goal: triangles, near and far. small: loose bits up to that size (m) are left out.
// shut: small holes in the body to close: what lies inside each box goes and the body around it meets in the middle.
// black: boxes where the paint is bare carbon: splitter, sills, wing.
// fill: every hole in the body up to that size (m) is closed: pins, sockets, slots.
// side: whose side is kept (1 = the driver's left), the other one is its mirror image.
type Part = Tri & {m: string};
const GAP = 0.015; // m: panels closer than this are joined
type Full = {
  s: number;
  at: V3;
  turn?: number;
  side: number;
  meshes?: Record<string, number[]>;
  mats?: Record<string, number[]>;
  goal: [number, number];
  small: number;
  shut?: Box[];
  fill?: number;
  black?: Box[];
};
const FULL: Record<string, Full | undefined> = {
  gt3_3: {
    s: 0.76961,
    at: [0.08352, 0.00439, 0.00029],
    side: -1, // no roof hatch nor aerial on that one
    meshes: {
      body: [2, 50, 72],
      glass: [0, 1, 8, 16, 17, 18, 19, 34, 35, 36, 46, 48, 49, 51, 52, 53, 54, 73, 74],
      dark: [9, 14, 32, 33, 37, 38, 39, 40, 42, 44, 45, 47]
    },
    goal: [13000, 2600],
    small: 0.09,
    shut: [[2, 2.4, 0.497, 0.578, 0.33, 0.54]] // a tow eye's slot and a round socket in the rear bumper
  },
  gt3: {
    s: 100,
    at: [0, -0.00548, 0],
    side: 1,
    meshes: {glass: [21]}, // the wing's supports
    mats: {body: [4], glass: [6, 7, 10, 18, 19], dark: [8, 9], lamp: [16]},
    goal: [12850, 2600],
    small: 0.09,
    shut: [[-1.815, -1.25, 0.6, 0.95, 0.795, 0.98]], // the louvres over the front wheels
    fill: 0.16
  },
  gt3_4: {
    s: 1.02251,
    at: [0.05411, -0.00223, 0],
    turn: 1,
    side: 1,
    mats: {body: [25], glass: [8, 30], dark: [7, 16, 17], lamp: [24]},
    goal: [14500, 2600],
    small: 0.09,
    fill: 0.16,
    black: [
      [-9, -1.9, 0, 0.135, 0, 9],
      [-1.1, 1.05, 0, 0.27, 0, 9],
      [1.85, 9, 0, 0.36, 0, 9],
      [1.6, 9, 0.98, 9, 0, 9]
    ]
  },
  gt3_5: {
    s: 99.34272,
    at: [0, 0.0038, 0],
    side: 1,
    mats: {body: [37], glass: [35, 44, 46, 47], dark: [30, 42, 45, 51, 58]},
    goal: [8300, 2600],
    small: 0.09,
    fill: 0.16,
    black: [
      [-9, -1.45, 0, 0.21, 0, 9],
      [-1.1, 1.1, 0, 0.18, 0, 9],
      [1.7, 9, 0, 0.43, 0, 9],
      [1.5, 9, 0.95, 9, 0, 0.88],
      [1.6, 2.3, 0.87, 0.95, 0.3, 0.46]
    ]
  },
  gtp: {
    s: 100,
    at: [0, 0.0185, 0],
    side: 1,
    mats: {body: [37], glass: [31, 33], dark: [34, 36, 38], lamp: [40]},
    goal: [15000, 2600],
    small: 0.09,
    fill: 0.16,
    black: [
      [-9, -1.9, 0, 0.15, 0, 9],
      [-1, 1, 0, 0.13, 0, 9]
    ]
  },
  gtp_2: {
    s: 0.9932,
    at: [0.04102, 0.0713, 0],
    side: 1,
    mats: {body: [24], glass: [23, 26, 39, 41]},
    goal: [11800, 2600],
    small: 0.09,
    fill: 0.16
  },
  gtp_3: {
    s: 98.29937,
    at: [0.00351, 0.00103, 0],
    side: 1,
    mats: {body: [12], glass: [1, 2, 11], dark: [0, 3, 5]},
    goal: [12500, 2600],
    small: 0.09,
    fill: 0.16
  },
  gtp_4: {
    s: 97.69388,
    at: [0.00591, 0.00078, 0.00003],
    side: 1,
    mats: {body: [37], glass: [38, 51, 53], dark: [0, 3, 4, 5], taillight: [58]},
    goal: [10200, 2400],
    small: 0.09,
    fill: 0.16
  },
  gtp_5: {
    s: 98.3877,
    at: [0.00494, 0.00225, 0],
    side: 1,
    mats: {body: [16, 17], glass: [2, 7], dark: [1, 3, 4, 9], lamp: [19], taillight: [20]},
    goal: [14500, 2600],
    small: 0.09,
    fill: 0.16
  },
  lmp2: {
    s: 1,
    at: [0, 0.35495, 0],
    turn: 2,
    side: 1,
    mats: {
      body: [0, 1, 5, 6, 19, 20, 59],
      glass: [2, 3, 4, 7, 8, 9, 10, 14, 15, 18, 21, 24, 25, 27, 32, 56, 60, 61, 63, 64, 81, 82, 83]
    },
    goal: [9350, 2500],
    small: 0.09,
    fill: 0.16
  }
};

/** The triangles of a full model that FULL asks for, where the game wants them. */
function readFull(file: string, {s, at, turn = 0, side, meshes = {}, mats = {}}: Full): Part[] {
  const b = readFileSync(file),
    n = b.readUInt32LE(12),
    json = JSON.parse(b.toString('utf8', 20, 20 + n)),
    bin = b.subarray(28 + n),
    out: Part[] = [];
  const numbers = (acc: number, size: number) => {
    const a = json.accessors[acc],
      v = json.bufferViews[a.bufferView],
      bytes = a.componentType === 5123 ? 2 : 4,
      from = (v.byteOffset || 0) + (a.byteOffset || 0);
    return (i: number, k = 0) => {
      const o = from + i * (v.byteStride || bytes * size) + k * bytes;
      return a.componentType === 5126 ? bin.readFloatLE(o) : bytes === 2 ? bin.readUInt16LE(o) : bin.readUInt32LE(o);
    };
  };
  const walk = (i: number, up: (v: V3, w: number) => V3) => {
    const node = json.nodes[i],
      m: number[] = node.matrix || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      put = (v: V3, w: number): V3 =>
        up([0, 1, 2].map(a => m[a] * v[0] + m[4 + a] * v[1] + m[8 + a] * v[2] + m[12 + a] * w) as V3, w),
      of = (table: Record<string, number[]>, i: number) => Object.keys(table).find(k => table[k].includes(i));
    if (node.rotation || node.translation || node.scale) throw new Error(`${file}: expected matrices`);
    if (node.mesh !== undefined)
      for (const {attributes, indices, material} of json.meshes[node.mesh].primitives) {
        const name = of(meshes, node.mesh) ?? of(mats, material);
        if (!name) continue;
        const [p, q, t] = [numbers(attributes.POSITION, 3), numbers(attributes.NORMAL, 3), numbers(indices, 1)],
          vec = (of: typeof p, i: number): V3 => [of(i, 0), of(i, 1), of(i, 2)];
        for (let j = 0; j < json.accessors[indices].count; j += 3) {
          const ids = [t(j), t(j + 1), t(j + 2)];
          const at = ids.map(i => put(vec(p, i), 1));
          out.push({
            m: name !== 'lamp' ? name : at[0][0] < 0 ? 'glass' : 'taillight',
            p: at,
            n: ids.map(i => norm(put(vec(q, i), 0)))
          });
        }
      }
    for (const c of node.children || []) walk(c, put);
  };
  for (const r of json.scenes[json.scene || 0].nodes)
    walk(r, ([x, y, z], w) => {
      for (let i = 0; i < turn; i++) [x, z] = [-z, x];
      return [-s * z + at[0] * w, s * y + at[1] * w, side * (s * x + at[2] * w)];
    });
  // the side it is drawn from is the one its shading says
  for (const t of out)
    if (dot(face(t.p), t.n[0]) + dot(face(t.p), t.n[1]) + dot(face(t.p), t.n[2]) < 0) {
      t.p.reverse();
      t.n.reverse();
    }
  return out;
}

/** The same surface in about `goal` triangles (quadric error, Garland & Heckbert): corners slide onto a neighbour, the
 *  cheapest first, so those left lie on the full model. Open edges and the line between two materials
 *  only slide along themselves; `rough` (the far version) lets them close up too. */
function reduce(l: Part[], goal: number, rough: boolean): Part[] {
  const ids = new Map<string, number>(),
    pos: V3[] = [],
    had = new Set<string>();
  let f = l
    .map(({p, m}) => ({
      m,
      v: p.map(v => {
        const k = v.map(x => Math.round(x * 5000)).join();
        let id = ids.get(k);
        if (id === undefined) ids.set(k, (id = pos.push(v) - 1));
        return id;
      })
    }))
    .filter(({v}) => {
      const k = [...v].sort().join();
      return new Set(v).size === 3 && !had.has(k) && had.add(k);
    });
  type Face = (typeof f)[0];
  const q = pos.map(() => new Float64Array(10)),
    normal = (v: number[]) => face(v.map(i => pos[i])),
    weight = (m: string) => ({body: rough ? 0.25 : 0.03, dark: 0.08, taillight: 20})[m] ?? 1,
    plane = (i: number, n: V3, at: V3, w: number) => {
      const p = [...n, -dot(n, at)];
      for (let a = 0, k = 0; a < 4; a++) for (let b = a; b < 4; b++) q[i][k++] += w * p[a] * p[b];
    },
    error = (i: number, j: number, [x, y, z]: V3) => {
      const e = [x, y, z, 1];
      let sum = 0;
      for (let a = 0, k = 0; a < 4; a++)
        for (let b = a; b < 4; b++, k++) sum += (a === b ? 1 : 2) * (q[i][k] + q[j][k]) * e[a] * e[b];
      return Math.max(0, sum);
    },
    /** Every edge, its two ends and the faces on it. */
    edges = () => {
      const m = new Map<number, {a: number; b: number; f: Face[]}>();
      for (const t of f)
        t.v.forEach((a, i) => {
          const b = t.v[(i + 1) % 3],
            k = Math.min(a, b) * pos.length + Math.max(a, b),
            e = m.get(k);
          if (e) e.f.push(t);
          else m.set(k, {a, b, f: [t]});
        });
      return [...m.values()];
    },
    rim = (e: {f: Face[]}) => e.f.length !== 2 || e.f[0].m !== e.f[1].m;
  for (const {v, m} of f) {
    const n = normal(v),
      area = Math.hypot(...n) / 2;
    for (const i of v) plane(i, norm(n), pos[i], area * weight(m) + 1e-7);
  }
  for (const e of edges())
    if (rim(e))
      for (const t of e.f) {
        const along = sub(pos[e.b], pos[e.a]),
          n = norm(cross(along, normal(t.v)));
        for (const i of [e.a, e.b]) plane(i, n, pos[e.a], 4 * weight(t.m) * dot(along, along));
      }
  let stuck = 0; // when none of the cheapest can go, all get their turn once
  while (f.length > goal) {
    const all = edges(),
      on: Face[][] = pos.map(() => []),
      rims = new Uint8Array(pos.length),
      busy = new Uint8Array(pos.length),
      gone = new Set<Face>();
    for (const t of f) for (const i of t.v) on[i].push(t);
    for (const e of all)
      if (rim(e)) {
        rims[e.a]++;
        rims[e.b]++;
      }
    const moves = all
      .flatMap(e =>
        [
          [e.a, e.b],
          [e.b, e.a]
        ].flatMap(([u, v]) =>
          !rims[u] || ((rims[u] === 2 || rough) && rim(e))
            ? [
                {
                  u,
                  v,
                  cost: error(u, v, pos[v])
                }
              ]
            : []
        )
      )
      .sort((a, b) => a.cost - b.cost);
    let left = f.length;
    for (const {u, v} of moves.slice(0, stuck ? moves.length : Math.ceil(moves.length / 4))) {
      if (left <= goal) break;
      if (busy[u] || busy[v]) continue;
      const ring = new Set(on[u].flatMap(t => t.v)),
        both = on[u].filter(t => t.v.includes(v)),
        stay = on[u].filter(t => !t.v.includes(v));
      // the two ends may share no other neighbour than the far corners of the faces between them, and nothing may fold
      const shared = new Set(on[v].flatMap(t => t.v).filter(i => ring.has(i) && i !== u && i !== v));
      if (!rough && shared.size > both.length) continue;
      if (
        stay.some(t => {
          const a = normal(t.v),
            b = normal(t.v.map(i => (i === u ? v : i)));
          return dot(a, b) <= 0.5 * Math.hypot(...a) * Math.hypot(...b);
        })
      )
        continue;
      for (const t of stay) {
        t.v = t.v.map(i => (i === u ? v : i));
        on[v].push(t);
      }
      for (const t of both) gone.add(t);
      q[u].forEach((x, k) => (q[v][k] += x));
      left -= both.length;
      for (const i of ring) busy[i] = 1;
    }
    if (left === f.length) stuck++;
    if (stuck > 1) break;
    f = f.filter(t => !gone.has(t));
  }
  return f.map(({v, m}) => ({m, ...flat(v.map(i => pos[i]))}));
}

/** The driver's left half of a car in half as many triangles, and its mirror image. */
function halved(l: Part[], goal: number, rough = false): Part[] {
  const flip = (q: V3[]) => q.map(([x, y, z]): V3 => [x, y, -z]).reverse();
  return reduce(
    l.flatMap(t => carve(t, [[2, 2, 1, 0, 0]]).inside.map((c): Part => ({...c, m: t.m}))),
    goal / 2,
    rough
  ).flatMap(t => [t, {m: t.m, p: flip(t.p), n: flip(t.n)}]);
}

/** Strips over the gaps between panels: too thin to draw, they came out as rows of black dots. Every open edge of the
 *  body with another one less than GAP away is joined to it. */
function caulk(l: Tri[]): Tri[] {
  const key = (v: V3) => v.map(x => Math.round(x * 5000)).join(),
    open = new Map<string, {a: V3; b: V3; n: V3}>();
  for (const {p} of l)
    for (const i of [0, 1, 2]) {
      const [a, b] = [p[i], p[(i + 1) % 3]],
        back = key(b) + ' ' + key(a);
      if (!open.delete(back)) open.set(key(a) + ' ' + key(b), {a, b, n: norm(face(p))});
    }
  const rims = [...open.values()];
  return rims.flatMap(e => {
    const other = rims.filter(o => ![o.a, o.b].some(v => [key(e.a), key(e.b)].includes(key(v)))),
      // the nearest spot on another edge
      over = (v: V3) => {
        let best = GAP,
          at: V3 | undefined;
        for (const {a, b} of other) {
          const ab = sub(b, a),
            k = Math.max(0, Math.min(1, dot(sub(v, a), ab) / (dot(ab, ab) || 1))),
            q = a.map((x, i) => x + ab[i] * k) as V3,
            d = Math.hypot(...sub(q, v));
          if (d < best && d > 1e-5) [best, at] = [d, q];
        }
        return at;
      },
      [a, b] = [over(e.a), over(e.b)];
    return [...(a ? [flat([e.b, e.a, a])] : []), ...(b ? [flat([e.b, a || e.a, b])] : [])].map(t => ({
      p: dot(t.n[0], e.n) < 0 ? [...t.p].reverse() : t.p,
      n: [e.n, e.n, e.n]
    }));
  });
}

/** Lids for the holes in a surface up to that size. */
function lids(l: Tri[], size: number): Tri[] {
  const key = (v: V3) => v.map(x => Math.round(x * 5000)).join(),
    open = new Map<string, [V3, V3]>();
  for (const {p} of l)
    for (const i of [0, 1, 2]) {
      const [a, b] = [p[i], p[(i + 1) % 3]];
      if (key(a) !== key(b) && !open.delete(key(a) + ' ' + key(b))) open.set(key(b) + ' ' + key(a), [b, a]);
    }
  const next = new Map([...open.values()].map(([a, b]) => [key(a), [a, b]])),
    out: Tri[] = [];
  for (const start of [...next.keys()]) {
    const ring: V3[] = [];
    let at = start;
    while (next.has(at)) {
      const [a, b] = next.get(at)!;
      next.delete(at);
      ring.push(a);
      at = key(b);
    }
    if (ring.length < 3 || at !== start) continue;
    const {lo, hi} = box([{p: ring, n: []}]),
      mid = [0, 1, 2].map(a => ring.reduce((k, v) => k + v[a], 0) / ring.length) as V3;
    if (Math.hypot(...sub(hi, lo)) < size) out.push(...ring.map((v, i) => flat([v, ring[(i + 1) % ring.length], mid])));
  }
  return out;
}

/** The body of a model again, from its full model; its wheels stay. */
function recut(file: string, from: string, full: Full) {
  const car = file.replace('.glb', ''),
    {json, tris} = read(DIR + file),
    set: Record<string, Tri[]> = {body: [], glass: [], dark: [], light: [], taillight: []};
  for (const t of readFull(from, full)) set[t.m].push(t);
  for (const n of Object.keys(set))
    set[n] = pieces(set[n])
      .filter(({lo, hi}) => Math.hypot(...sub(hi, lo)) > full.small)
      .flatMap(q => q.tris);
  const within = (t: Tri, [x0, x1, y0, y1, z0, z1]: Box) =>
      t.p.every(([x, y, z]) => x > x0 && x < x1 && y > y0 && y < y1 && z > z0 && z < z1),
    side = (t: Tri, i: number, back = false) => {
      const q = [t.p[i], t.p[(i + 1) % 3]].map(v => v.map(c => c.toFixed(4)).join());
      return (back ? q.reverse() : q).join();
    };
  for (const box of full.shut || []) {
    const inner = new Set(set.body.filter(t => within(t, box)).flatMap(t => [0, 1, 2].map(i => side(t, i, true))));
    for (const m of Object.keys(set)) set[m] = set[m].filter(t => !within(t, box));
    const edge = set.body.flatMap(t =>
        [0, 1, 2].filter(i => inner.has(side(t, i))).map((i): [V3, V3] => [t.p[(i + 1) % 3], t.p[i]])
      ),
      hub = [0, 1, 2].map(a => edge.reduce((k, e) => k + e[0][a], 0) / edge.length) as V3;
    set.body.push(...edge.map(([a, b]) => flat([a, b, hub])));
  }
  if (full.fill) set.body.push(...lids(set.body, full.fill));
  for (const [x0, x1, y0, y1, z0, z1] of full.black || []) {
    const cut = set.body.map(t =>
      carve(t, [
        [0, 1, 1, 0, x0],
        [0, 1, -1, 0, -x1],
        [1, 2, 1, 0, y0],
        [1, 2, -1, 0, -y1],
        [1, 2, 0, 1, z0],
        [1, 2, 0, -1, -z1]
      ])
    );
    set.body = cut.flatMap(c => c.rest);
    set.glass.push(...cut.flatMap(c => c.inside));
  }
  for (const [a, b, box] of FIXES[car]?.move || []) {
    set[b]?.push(...set[a].filter(t => within(t, box)));
    set[a] = set[a].filter(t => !within(t, box));
  }
  for (const [a, b, x, shape] of FIXES[car]?.paint || []) {
    const {inside, rest} = stencil(set[a], Math.sign(x), x, shape, 1);
    set[a] = rest;
    set[b].push(...inside);
  }
  const l = Object.keys(set).flatMap(m => set[m].map((t): Part => ({m, p: t.p, n: t.n}))),
    wheels = json.meshes.filter((m: any) => m.name.startsWith('wheel_')),
    at = (m: any): V3 => json.nodes.find((n: any) => n.name === m.name).translation;
  // only what can be seen, and what touches it: nothing inside
  const block = core(
      l,
      wheels.map((m: any) => ({at: at(m), r: at(m)[1]}))
    ),
    {seen} = look([...l, ...block], t => (l[t]?.m === 'dark' ? BACK : 0)),
    key = (v: V3) => v.map(x => Math.round(x * 5000)).join(),
    near = new Set(l.flatMap((t, i) => (seen[i] ? t.p.map(key) : [])));
  const less = halved(
    l.filter(t => t.p.some(v => near.has(key(v)))),
    full.goal[0]
  );
  const strips = caulk(less.filter(t => t.m === 'body'));
  const {add, save} = writer(json, DIR + file);
  for (const m of Object.keys(set))
    add(
      m,
      json.materials.findIndex((x: any) => x.name === m),
      [...less.filter(t => t.m === m), ...(m === 'body' ? strips : [])]
    );
  for (const m of wheels) {
    const o = at(m);
    add(
      m.name,
      m.primitives[0].material,
      tris(m).map(t => ({...t, p: t.p.map(v => v.map((x, a) => x + o[a]) as V3)})),
      o
    );
  }
  save();
  console.log(`${file}: ${l.length} triangles in the full model, ${less.length} left`);
}

function clean(file: string) {
  const {json, tris, vec} = read(DIR + file),
    mat = (name: string) => json.materials.findIndex((m: any) => m.name === name),
    colour = (name: string): V3 => json.materials[mat(name)].pbrMetallicRoughness.baseColorFactor.slice(0, 3),
    at = (m: any): V3 => json.nodes.find((n: any) => n.name === m.name).translation,
    set: Record<string, Tri[]> = {};
  for (const m of json.meshes) set[m.name] = tris(m);
  for (const n of ['light', 'taillight', 'dark']) set[n] ||= [];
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
  const see = (l: {n: string; t: Tri}[], back = BACK) =>
    look(
      l.map(x => x.t),
      t => (l[t].n === 'dark' ? back : 0)
    );
  /** The triangles of those meshes that can be seen, with their outward normals. */
  const skin = (of: string[]) => {
    const l = all(),
      {seen, out} = see(l);
    return l.flatMap(({n, t}, i) => (of.includes(n) && seen[i] > 3 ? [{n, t, p: t.p, out: out[i]}] : []));
  };

  const car = file.replace('.glb', ''),
    fix = FIXES[car] || {},
    full = FULL[car];

  // headlights: the glass over them if they have one, else the light itself
  const front = skin(['glass', 'light']).filter(s => s.n === 'light' || Math.max(...s.p.map(v => v[0])) < -1.5),
    outs = new Map(front.map(s => [s.t, s.out]));
  const glass = groups(front.map(s => s.t)).flat();
  set.glass = [...set.glass.filter(t => !outs.has(t)), ...glass];
  set.light = [];
  for (const [z, y, r] of HEADS[car])
    for (const s of [1, -1]) {
      const [lit, side] = lamp(glass, s * z, y, r);
      set.light.push(...lit);
      set.glass.push(...side);
    }

  // tail lights: the dark glass over them goes, and the ones in the tables are drawn new
  if (!full) set.glass = set.glass.filter(t => Math.min(...t.p.map(v => v[0])) < 1.95);
  set.taillight = (set.taillight || []).filter(t => Math.max(...t.p.map(v => v[0])) > 1.7); // red specks on a flank
  for (const [from, to, [x0, x1, y0, y1, z0, z1]] of (!full && fix.move) || []) {
    const hit = (t: Tri) =>
        t.p.every(([x, y, z]) => x > x0 && x < x1 && y > y0 && y < y1 && Math.abs(z) >= z0 && Math.abs(z) < z1),
      l = set[from].filter(hit);
    if (!l.length) throw new Error(`${file}: nothing to mend in ${from}`);
    set[from] = set[from].filter(t => !hit(t));
    if (to) set[to].push(...l);
  }
  if (fix.tail) {
    const {y, z, x} = fix.tail,
      hole: Box = [1.4, 9, Math.min(...y), Math.max(...y), 0, Math.max(...z)];
    for (const n of ['body', 'glass', 'dark']) set[n] = set[n].flatMap(t => cutOut(t, hole));
    for (const s of [1, -1])
      for (let i = 1; i < y.length; i++)
        for (let j = 1; j < z.length; j++) {
          const v = (a: number, b: number): V3 => [x[a][b], y[a], s * z[b]],
            q = [v(i, j - 1), v(i - 1, j - 1), v(i - 1, j), v(i, j)];
          if (s < 0) q.reverse();
          set.body.push(flat([q[0], q[1], q[2]]), flat([q[0], q[2], q[3]]));
        }
  }
  if (car === 'gtp_2') set.taillight = blades();
  if (car === 'gtp') {
    const [red, plate] = strips(all().map(x => x.t));
    set.taillight.push(...red);
    set.dark.push(...plate);
  }
  const tail = TAILS[car];
  if (tail) {
    const draw = (to: string, shapes: [number, number][][]) => {
      const l = all().map(x => x.t);
      for (const s of [1, -1]) for (const p of shapes) set[to].push(...patch(l, p, s, 0.008, tail.wide, tail.snug));
    };
    draw('glass', tail.dark || []);
    draw('taillight', tail.red); // over the dark ones
  }

  // the dark lining comes through the bodywork in small shards: dark bits with something else right behind them go
  const lay = all(),
    near = see(lay).seen,
    deep = see(lay, POKE).seen,
    shards = new Set(
      pieces(lay.filter((x, i) => x.n === 'dark' && near[i] > 1 && deep[i] < near[i] * 0.25).map(x => x.t))
        .filter(({lo, hi}) => Math.hypot(...sub(hi, lo)) < 0.3)
        .flatMap(q => q.tris)
    );
  set.dark = set.dark.filter(t => !shards.has(t));

  set.dark.push(
    ...core(
      all().map(x => x.t),
      sizes
    )
  );

  // what no one can see from outside goes
  const l = all(),
    {seen} = see(l);
  for (const n of names) set[n] = l.filter((x, i) => x.n === n && seen[i] > 1).map(x => x.t);

  const {out, add, save} = writer(json, DIR + file);
  for (const n of names) add(n, mat(n), set[n]);
  const brakes: [Tri, V3][] = [];
  for (const {name, at: o, r, w} of sizes) {
    const {turn, caliper} = wheel(r, w, Math.sign(o[2]), o[0] < 0, SPOKES[car]),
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
  if (full) {
    const l = Object.keys(far).flatMap(m =>
      pieces(set[m] || [])
        .filter(({lo, hi}) => m !== 'light' && Math.hypot(...sub(hi, lo)) > ({taillight: 0, dark: 0.7}[m] ?? 0.25))
        .flatMap(q => q.tris.map((t): Part => ({m, ...t})))
    );
    for (const m of Object.keys(far)) far[m] = [];
    for (const t of halved(l, full.goal[1], true)) far[t.m].push(t);
    for (const p of fix.plates || []) far[p.to].push(...plate(p));
    // the lamps whole, and further out: the glass under them is not where it was
    far.light = set.light.map(t => ({...t, p: t.p.map(([x, y, z]): V3 => [x - 0.015, y, z])}));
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
    `${file}: ${shards.size} dark shards off, ${before} -> ${count()} triangles without ` +
      `wheels, far ${light}; body ${size} m`
  );
}

// The parts that come off, cut from the finished car. A region: a convex shape seen from the side [x, y, x, y, ...] and
// how far from the middle it goes, `from` to `to` in |z| (`to` may lean: at x −2 and at x −1). The first region wins; the
// rest is the shell. `bumper`, `rear`: top of the bumpers. `hood`: its rear edge, half width at x −2 and −1. `door`: its
// outline, from the bottom of the front edge. `mirror`: x0, x1, y0, from the middle. `wing`: the line under it.
// `screen`: foot of the windscreen. `cover`: where the engine cover starts.
type Region = [part: string, shape: number[], from: number, to?: number | number[]];
type Cut = {mirror?: number[]; wing: number[]} & (
  {bumper: number; hood: number[]; door: number[]; rear: number} | {screen: number; cover: number}
);
const CUTS: Record<string, Cut> = {
  gt3: {
    bumper: 0.645,
    hood: [-1, 0.62, 0.72],
    door: [-0.85, 0.2, 0.4, 0.2, 0.57, 0.6, 0.5, 0.86, -0.75, 0.8],
    rear: 0.655,
    mirror: [-0.7, -0.3, 0.84, 0.8],
    wing: [1.8, 1, 3, 0.97]
  },
  gt3_2: {
    bumper: 0.485,
    hood: [-1, 0.5, 0.66],
    door: [-0.75, 0.2, 0.18, 0.21, 0.42, 0.4, 0.55, 0.65, 0.45, 0.8, -0.6, 0.78],
    rear: 0.59,
    mirror: [-0.56, -0.25, 0.71, 0.8],
    wing: [1.6, 0.86, 3, 0.84]
  },
  gt3_3: {
    bumper: 0.645,
    hood: [-0.87, 0.74, 0.74],
    door: [-0.68, 0.24, 0.47, 0.25, 0.6, 0.45, 0.66, 0.7, 0.61, 0.86, -0.6, 0.85],
    rear: 0.625,
    mirror: [-0.55, -0.22, 0.8, 0.82],
    wing: [1.3, 1.1, 1.9, 0.97, 3, 0.9]
  },
  gt3_4: {
    bumper: 0.655,
    hood: [-0.62, 0.58, 0.76],
    door: [-0.4, 0.3, 0.6, 0.4, 0.8, 0.5, 0.88, 0.7, 0.88, 0.89, -0.2, 0.86, -0.37, 0.78],
    rear: 0.645,
    mirror: [-0.2, 0.1, 0.87, 0.8],
    wing: [1.8, 1, 2, 0.9, 3, 0.9]
  },
  gt3_5: {
    bumper: 0.47,
    hood: [-1.2, 0.58, 0.76],
    door: [-0.73, 0.2, 0.35, 0.24, 0.52, 0.6, 0.42, 0.78, -0.6, 0.76],
    rear: 0.68,
    mirror: [-0.66, -0.42, 0.65, 1],
    wing: [1.8, 0.85, 3, 0.83]
  },
  gtp: {screen: -1.42, cover: 0.08, mirror: [-1.12, -0.82, 0.78, 0.83], wing: [2.1, 0.76, 3, 0.7]},
  gtp_2: {screen: -1.26, cover: 0.1, mirror: [-1.05, -0.74, 0.715, 0.74], wing: [2.05, 0.74, 3, 0.7]},
  gtp_3: {screen: -1.4, cover: 0.12, mirror: [-0.85, -0.64, 0.68, 0.7], wing: [2, 0.78, 3, 0.74]},
  gtp_4: {screen: -1.42, cover: 0.3, wing: [2.1, 0.74, 3, 0.7]}, // no mirrors: it has cameras
  gtp_5: {screen: -1.36, cover: 0.1, mirror: [-1.05, -0.75, 0.62, 0.81], wing: [2.08, 0.76, 3, 0.74]},
  lmp2: {screen: -1.45, cover: 0.33, mirror: [-1, -0.65, 0.76, 0.68], wing: [1.71, 0.72, 3, 0.68]}
};
// where each part still holds when it hangs, as a place in its box (x, y, z from 0 to 1; z from the middle outwards for left
// and right parts), and what it swings about: a positive angle opens it or lets it drop. Right-hand parts turn the other way
const HOLD: Record<string, number[]> = {
  bumper_f: [1, 0.5, 1, -1, 0, 0],
  nose: [1, 0.5, 1, -1, 0, 0],
  hood: [1, 1, 0.5, 0, 0, -1],
  cover: [0, 1, 0.5, 0, 0, 1],
  fender_f: [0.5, 1, 0, -1, 0, 0],
  pod_: [0.5, 1, 0, -1, 0, 0],
  door_: [0, 0.5, 1, 0, -1, 0],
  bumper_r: [0.2, 0.5, 1, -1, 0, 0],
  tail: [0, 0.5, 1, -1, 0, 0],
  wing: [0.2, 0, 0.8, -1, 0, 0],
  mirror_: [0.5, 0, 0, 1, 0, 0]
};

function regions(car: string, front: number, rear: number): Region[] {
  const c = CUTS[car],
    m = c.mirror,
    rect = (x0: number, x1: number, y0 = -1, y1 = 3) => [x0, y0, x1, y0, x1, y1, x0, y1],
    mirror: Region[] = m ? [['mirror_', rect(m[0], m[1], m[2]), m[3]]] : [],
    wing: Region = ['wing', [...c.wing, 3, 3, c.wing[0], 3], 0];
  if ('door' in c) {
    const [edge, half, wide] = c.hood;
    return [
      ...mirror,
      wing,
      ['hood', rect(-3, edge, c.bumper), 0, [half, wide]],
      ['bumper_f', rect(-3, front - 0.27, -1, c.bumper), 0],
      ['bumper_f', rect(-3, front, -1, 0.4), 0],
      ['door_', c.door, 0.6],
      ['fender_f', rect(-3, edge, 0.22), 0.5],
      ['fender_f', rect(edge, Math.max(c.door[0], c.door.at(-2)!), 0.22, c.door.at(-1)! + 0.02), wide],
      ['bumper_r', rect(rear + 0.3, 3, -1, c.rear), 0],
      // what is left inside goes with the nearest part, not to float when that part is gone
      ['bumper_f', rect(-3, front), 0],
      ['hood', rect(front, edge, 0.3), 0, half],
      ['bumper_r', rect(rear - 0.15, 3, -1, 0.3), 0]
    ];
  }
  const mid = car === 'lmp2' ? 0.48 : 0.53, // half width of the cockpit
    end = rear + 0.1;
  return [
    ...mirror,
    ['cover', rect(end, c.wing[0], 0.66), 0, 0.07], // the fin
    wing,
    ['nose', rect(-3, c.screen), 0],
    ['nose', [-3, -1, front - 0.5, -1, front + 0.55, 0.9, -3, 0.9], mid],
    ['pod_', rect(-3, rear - 0.42, car === 'lmp2' ? 0.07 : 0.13), mid],
    ['cover', rect(c.cover, end, 0.4), 0, mid],
    ['tail', rect(end, 3), 0],
    ['tail', rect(rear - 0.42, 3), mid]
  ];
}

/** Pieces of one triangle as few triangles again, if together they make a convex shape. */
function join(l: Tri[]): Tri[] {
  const n = face(l[0].p),
    a = [0, 1, 2].reduce((a, b) => (Math.abs(n[b]) > Math.abs(n[a]) ? b : a)),
    [b, c] = [(a + 1) % 3, (a + 2) % 3],
    turn = (p: V3, q: V3, r: V3) => (q[b] - p[b]) * (r[c] - p[c]) - (q[c] - p[c]) * (r[b] - p[b]),
    half = (v: V3[]) =>
      v.reduce((h: V3[], p) => {
        while (h.length > 1 && turn(h.at(-2)!, h.at(-1)!, p) < 1e-7) h.pop();
        return [...h, p];
      }, []),
    v = l.flatMap(t => t.p).sort((p, q) => p[b] - q[b] || p[c] - q[c]),
    hull = [...half(v).slice(0, -1), ...half(v.reverse()).slice(0, -1)],
    fan = hull
      .slice(2)
      .map((r, i): Tri => ({p: n[a] > 0 ? [hull[0], hull[i + 1], r] : [hull[0], r, hull[i + 1]], n: l[0].n})),
    area = (l: Tri[]) => l.reduce((k, {p}) => k + Math.abs(turn(p[0], p[1], p[2])), 0);
  return fan.length < l.length && Math.abs(area(fan) - area(l)) < 1e-6 ? fan : l;
}

/** Cuts a car into parts: inside each mesh the triangles of a part lie together (extras.parts), nothing moves. */
function divide(file: string) {
  const car = file.replace('.glb', ''),
    {json, tris, vec} = read(DIR + file),
    wheels = json.nodes.filter((n: any) => n.name.startsWith('wheel_')).map((n: any) => n.translation as V3),
    [front, rear] = range(wheels.map((w: V3) => w[0])),
    list = regions(car, front, rear).flatMap(([part, shape, from, to]) => {
      const n = shape.length,
        side = shape.flatMap((x, i): Plane[] => {
          if (i % 2) return []; // corners go anticlockwise: inside is to the left of each edge
          const [y, X, Y] = [shape[i + 1], shape[(i + 2) % n], shape[(i + 3) % n]],
            k = 1 / Math.hypot(X - x, Y - y);
          return [[0, 1, -(Y - y) * k, (X - x) * k, (-(Y - y) * x + (X - x) * y) * k]];
        }),
        within = (s: number): Plane[] => {
          if (to === undefined) return [];
          const [a, b] = [to].flat().concat(to);
          return [[2, 0, -s, b - a, -a - 2 * (b - a)]]; // |z| < a + (x + 2)(b − a)
        };
      return from
        ? [1, -1].map(s => ({
            part: /nose|tail/.test(part) ? part : `${part}${s > 0 ? 'l' : 'r'}`,
            planes: [...side, [2, 2, s, 0, from] as Plane, ...within(s)]
          }))
        : [{part, planes: [...side, ...within(1), ...within(-1)]}];
    }),
    parts = [...new Set(list.map(r => r.part)), 'shell'],
    off = (v: V3, [a, b, na, nb, at]: Plane) => na * v[a] + nb * v[b] - at,
    sets: Record<string, Record<string, Tri[]>> = {};
  for (const m of json.meshes.filter((m: any) => /^(body|glass|dark|light|taillight)$/.test(m.name))) {
    const set: Record<string, Tri[]> = (sets[m.name] = Object.fromEntries(parts.map(p => [p, []])));
    for (const q of pieces(tris(m))) {
      const size = Math.hypot(...sub(q.hi, q.lo)),
        middle = (t: Tri) => [0, 1, 2].map(a => (t.p[0][a] + t.p[1][a] + t.p[2][a]) / 3) as V3,
        area = new Map<string, number>();
      let all = 0;
      if (size < 1)
        for (const t of q.tris) {
          const part = list.find(r => r.planes.every(p => off(middle(t), p) > 0))?.part || 'shell',
            k = Math.hypot(...face(t.p));
          area.set(part, (area.get(part) || 0) + k);
          all += k;
        }
      const [main, k] = [...area].sort((a, b) => b[1] - a[1])[0] || ['', 0];
      // the block of cubes inside is the shell's, but for loose bits at the ends; a loose piece goes whole to the part it is mostly in
      if (
        m.name === 'dark' &&
        !(size < 0.6 && /nose|tail|bumper/.test(main)) &&
        q.tris.every(t => t.p.every(v => v.every(x => Math.abs(x / H - Math.round(x / H)) < 1e-3)))
      )
        set.shell.push(...q.tris);
      else if (k > all * (size < 0.3 || m.name === 'dark' ? 0 : 0.8)) set[main].push(...q.tris);
      else {
        for (const t of q.tris) {
          const by = new Map<string, Tri[]>(),
            give = (part: string, l: Tri[]) => l.length && by.set(part, [...(by.get(part) || []), ...l]);
          let left = [t];
          for (const {part, planes} of list)
            left = left.flatMap(t => {
              const c = middle(t),
                // m: a triangle this little over a cut is not cut
                snap =
                  m.name === 'dark' || (m.name === 'glass' && c[1] < 0.2)
                    ? 0.12
                    : m.name === 'body' && 'door' in CUTS[car]
                      ? 0.02
                      : 0.05,
                cuts: Plane[] = [];
              for (const p of planes) {
                const [lo, hi] = range(t.p.map(v => off(v, p)));
                if (hi <= snap && off(c, p) <= 0) return [t];
                if (lo < -snap && hi > snap) cuts.push(p);
              }
              const {inside, rest} = carve(t, cuts);
              give(part, inside);
              return rest;
            });
          give('shell', left);
          for (const [part, l] of by) set[part].push(...(by.size > 1 ? join(l) : [t]));
        }
      }
    }
  }

  const {out, add, save} = writer(json, DIR + file);
  let before = 0,
    after = 0;
  for (const n of json.nodes) {
    const m = json.meshes[n.mesh],
      {material, attributes: at} = m.primitives[0],
      set = sets[n.name],
      l = set ? parts.flatMap(p => set[p]) : tris(m),
      colours =
        at.COLOR_0 !== undefined ? l.flatMap((_, t) => [0, 1, 2].map(k => vec(at.COLOR_0, 3 * t + k))) : undefined;
    add(n.name, material, l, undefined, colours);
    const node = out.nodes.at(-1);
    if (n.translation) node.translation = n.translation;
    if (!set) continue;
    before += tris(m).length;
    after += l.length;
    let first = 0;
    node.extras = {parts: {}};
    for (const p of parts.filter(p => set[p].length)) {
      node.extras.parts[p] = [first, set[p].length * 3];
      first += set[p].length * 3;
    }
  }
  const of = (p: string) => Object.values(sets).flatMap(s => s[p]),
    round = (v: V3) => v.map(x => Math.round(x * 1000) / 1000),
    lining = inner(parts.filter(p => !/wing|mirror/.test(p)).flatMap(of), wheels);
  add(
    'inner',
    json.materials.findIndex((x: any) => x.name === 'dark'),
    lining
  );
  const info = Object.fromEntries(
    parts
      .filter(p => p !== 'shell' && of(p).length)
      .map(p => {
        const {lo, hi} = box(of(p)),
          skin = p !== 'wing' && sets.body[p].length ? sets.body[p] : of(p), // held by its painted panel, not by what hangs inside
          b = box(skin),
          right = /_f?r$/.test(p) && p !== 'bumper_r',
          hold = HOLD[p] || HOLD[p.slice(0, -1)],
          axis = hold.slice(3),
          want = [0, 1, 2].map(a => {
            const k = a === 2 && right ? 1 - hold[a] : hold[a];
            return b.lo[a] + k * (b.hi[a] - b.lo[a]);
          }) as V3,
          near = (v: V3) => Math.hypot(...sub(v, want)),
          pivot = skin.flatMap(t => t.p).reduce((a, b) => (near(b) < near(a) ? b : a));
        return [p, {pivot: round(pivot), axis: right ? axis.map(x => 0 - x) : axis, box: [round(lo), round(hi)]}];
      })
  );
  out.asset = {...json.asset, extras: {...json.asset.extras, parts: true}};
  save({parts: info});
  console.log(`${file}: ${Object.keys(info).length} parts, ${before} -> ${after} triangles, ${lining.length} inside`);
}

/** What is seen where a part has come off: a dark hull a little inside the car, narrow between the wheels, and a beam at each end. */
function inner(l: Tri[], wheels: V3[]): Tri[] {
  const wide = scan(l, 2),
    high = new Map([...scan(l, 1)].filter(([, e]) => e[1] > 0.3)), // not where a hole shows the floor
    {lo, hi} = box(l),
    N = 13,
    M = 4,
    [x0, x1] = [lo[0] + 0.4, hi[0] - 0.45],
    near = (at: number, by: number) => {
      const [a, b] = [Math.floor((at - by) / H), Math.ceil((at + by) / H)];
      return Array.from({length: b - a + 1}, (_, i) => a + i);
    },
    rings = Array.from({length: N + 1}, (_, i) => {
      const x = x0 + ((x1 - x0) * i) / N,
        cols = near(0, 0.3).flatMap(z => near(x, 0.12).flatMap(k => high.get(z * 1000 + k) || [])),
        up = cols.length ? Math.min(...cols.filter((_, k) => k % 2)) - 0.07 : 0.3,
        low = Math.min(up - 0.05, Math.max(0.12, ...cols.filter((_, k) => !(k % 2)).filter(y => y < 0.3)) + 0.04),
        side = Array.from({length: M + 1}, (_, j): V3 => {
          const y = low + ((up - low) * j) / M,
            ends = near(x, 0.12).flatMap(k => near(y, 0.06).map(h => wide.get(k * 1000 + h) || [-0.4, 0.4])),
            tyre = wheels.some(w => Math.hypot(w[0] - x, w[1] - y) < w[1] + 0.26) ? (x < 0 ? 0.42 : 0.52) : 9,
            most = Math.min(tyre, ...ends.map(e => Math.min(-e[0], e[1]) - 0.06)),
            covered = (z: number) =>
              [z, -z].every(z =>
                near(z, 0.06).every(h => near(x, 0.3).every(k => (high.get(h * 1000 + k)?.[1] ?? 9) > y + 0.08))
              );
          let z = 0.04;
          while (z + H <= most && covered(z + H)) z += H; // nowhere above the bodywork
          return [x, y, z];
        });
      // in steps: a slope from a wide row to a narrow one would come out where the pods meet the cabin
      const steps = side.flatMap((v, i): V3[] => (i < M ? [v, [x, v[1], Math.min(v[2], side[i + 1][2])]] : [v]));
      return [...steps, ...steps.map(([x, y, z]): V3 => [x, y, -z]).reverse()];
    }),
    quad = (a: V3, b: V3, c: V3, d: V3) => [flat([a, b, c]), flat([a, c, d])],
    n = rings[0].length,
    cap = (r: V3[]) => r.slice(2).map((v, i) => flat([r[0], r[i + 1], v])),
    bar = (c: V3, r: V3) => {
      const v = (i: number): V3 => [
        c[0] + (i & 1 ? r[0] : -r[0]),
        c[1] + (i & 2 ? r[1] : -r[1]),
        c[2] + (i & 4 ? r[2] : -r[2])
      ];
      return [
        [0, 4, 6, 2],
        [1, 3, 7, 5],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 2, 3, 1],
        [4, 5, 7, 6]
      ].flatMap(([a, b, c, d]) => quad(v(a), v(b), v(c), v(d)));
    };
  return [
    ...rings
      .slice(1)
      .flatMap((b, i) => b.flatMap((_, j) => quad(rings[i][j], b[j], b[(j + 1) % n], rings[i][(j + 1) % n]))),
    ...cap(rings[0]).map(t => flat([t.p[0], t.p[2], t.p[1]])),
    ...cap(rings[N]),
    // crash structure: two rails and a beam
    ...[x0 - 0.14, x1 + 0.14].flatMap(x => {
      const s = Math.sign(x);
      return [
        bar([x, 0.33, 0], [0.03, 0.05, 0.5]),
        ...[1, -1].flatMap(k => [bar([x - s * 0.09, 0.33, k * 0.3], [0.1, 0.03, 0.03])])
      ].flat();
    })
  ];
}

for (const f of readdirSync(DIR).filter(f => f.endsWith('.glb'))) {
  if (!read(DIR + f).json.nodes.some((n: any) => n.name === 'wheel_fl')) split(f);
  const {clean: neat, parts} = read(DIR + f).json.asset.extras || {};
  if (neat) {
    if (parts) console.log(`${f}: done already`);
    else divide(f);
    continue;
  }
  const full = FULL[f.replace('.glb', '')];
  if (full) {
    if (!process.argv[3]) throw new Error(`${f}: needs its full model, npm run cars -- DIR FULL.glb`);
    recut(f, process.argv[3], full);
  }
  clean(f);
  divide(f);
}
