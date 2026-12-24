/// <reference types="node" />
/* Splits the four wheels out of the race car models, so the game can roll and steer them.

   npm run wheels            every model in web/public/models/vehicles/race/ that still has them in one piece

   In a model as it comes, the tyres are loose pieces of the "dark" mesh and the rims of the "rim" mesh. Each wheel
   becomes one mesh (tyre + rim, their colours per vertex: one draw call), node wheel_fl/fr/rl/rr with its origin on the
   axle. Brakes, arches and the rest stay where they were. Front = −x, the driver's right = −z, metres. */
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

type V3 = [number, number, number];
type Tri = {p: V3[]; n: V3[]}; // three corners: positions and normals
type Piece = {tris: Tri[]; lo: V3; hi: V3};
const DIR = fileURLToPath(new URL('../web/public/models/vehicles/race/', import.meta.url)),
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
  return {json, tris};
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
  out.scenes = [{nodes: out.nodes.map((_: any, i: number) => i)}];
  out.buffers = [{byteLength: size}];

  const count = (j: any): number =>
    j.meshes.reduce((s: number, m: any) => s + j.accessors[m.primitives[0].attributes.POSITION].count / 3, 0);
  if (count(out) !== count(json)) throw new Error(`${file}: ${count(json)} triangles in, ${count(out)} out`);

  const text = Buffer.from(JSON.stringify(out)),
    head = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]),
    u32 = (...v: number[]) => Buffer.from(new Uint32Array(v).buffer);
  writeFileSync(
    DIR + file,
    Buffer.concat([
      u32(0x46546c67, 2, 28 + head.length + size, head.length, 0x4e4f534a),
      head,
      u32(size, 0x004e4942),
      ...chunks
    ])
  );
  const sizes = wheels.map(w => `${w.name.slice(6)} ${w.r.toFixed(2)} m (${w.tyre.length} + ${w.rims.length})`);
  console.log(`${file}: ${sizes.join(', ')}; ${rest(rim).length} rim triangles left; ${count(out)} triangles`);
}

for (const f of readdirSync(DIR).filter(f => f.endsWith('.glb')))
  if (read(DIR + f).json.nodes.some((n: any) => n.name === 'wheel_fl')) console.log(`${f}: wheels already split`);
  else split(f);
