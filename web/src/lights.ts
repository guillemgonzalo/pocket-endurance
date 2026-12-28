import * as THREE from 'three';
import {PTS, N, TER, TVS, arcAt, groundY, lineOf, track} from './track';
import {G, R} from './save';
import {yellowAt} from './race';
import {LOCAL_ZONE} from './rules';
/* ================= flag light panels round the circuit: they say what the race engine says ================= */
const COUNT = 26, // about 230 m apart
  M = 1 / TER.scale, // one metre
  GREEN = 10, // seconds the green stays on
  BLINK = 0.35; // seconds on, and off
/** Where they stand: past the wall on one side of the track, clear of everything, facing the cars that come. */
export const PANELS = (() => {
  const {edge, buildings} = TER,
    {room} = TER.verge,
    out: {i: number; x: number; z: number; h: number}[] = [],
    lane = (TER.pit ?? []) as number[];
  const spot = (i: number, side: number) => {
    const [a, b] = [PTS[(i - 2 + N) % N], PTS[(i + 2) % N]],
      h = Math.atan2(b.z - a.z, b.x - a.x),
      e = side < 0 ? 0 : 1,
      lat = edge[2 * i + e] + side * (Math.min(room[2 * i + e], 7) + 1);
    return {i, x: PTS[i].x - Math.sin(h) * lat, z: PTS[i].z + Math.cos(h) * lat, h};
  };
  const free = ({i, x, z}: {i: number; x: number; z: number}) =>
    PTS.every((p, j) => {
      const near = Math.min(Math.abs(j - i), N - Math.abs(j - i)) < 25,
        wide = Math.max(-edge[2 * j], edge[2 * j + 1]);
      return Math.hypot(p.x - x, p.z - z) > (near ? Math.min(-edge[2 * j], edge[2 * j + 1]) : wide) + 1;
    }) &&
    TVS.every(t => Math.hypot(t.x - x, t.z - z) > 12) &&
    lane.every((_, k) => k % 2 || Math.hypot(lane[k] - x, lane[k + 1] - z) > 4) &&
    (buildings as any[]).every(b => {
      const r = b[2] as number[];
      for (let k = 0; k < r.length; k += 2) if (Math.hypot(r[k] - x, r[k + 1] - z) < 2.5) return false;
      return true;
    });
  for (let k = 0; k < COUNT; k++)
    search: for (let off = 0; off < N / COUNT / 2; off += 3)
      for (const j of off ? [off, -off] : [0])
        for (const side of [1, -1]) {
          const p = spot((Math.round((k * N) / COUNT) + j + N) % N, side);
          if (!free(p)) continue;
          out.push(p);
          break search;
        }
  return out.sort((a, b) => a.i - b.i);
})();
const box = (w: number, h: number, d: number, color: number) =>
    new THREE.InstancedMesh(
      new THREE.BoxGeometry(w * M, h * M, d * M),
      new THREE.MeshLambertMaterial({color}),
      PANELS.length
    ),
  poles = box(0.15, 3.2, 0.15, 0x6b727a),
  backs = box(0.2, 1.3, 1.9, 0x15181c),
  faces = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1.7 * M, 1.1 * M),
    new THREE.MeshBasicMaterial({fog: false}),
    PANELS.length
  ),
  OFF = new THREE.Color(0x23272c),
  ON = {yellow: new THREE.Color(0xffc400), green: new THREE.Color(0x22e05a)};
faces.name = 'panels';
PANELS.forEach(({x, z, h}, i) => {
  const o = new THREE.Object3D(),
    y = groundY(x, z),
    put = (m: THREE.InstancedMesh, up: number, back: number, turn: number) => {
      o.position.set(x + Math.cos(h) * back * M, y + up * M, z + Math.sin(h) * back * M);
      o.rotation.y = turn;
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    };
  put(poles, 1.6, 0.2, -h);
  put(backs, 3.6, 0.12, -h);
  put(faces, 3.6, 0, -h - Math.PI / 2); // its front looks back along the track
  faces.setColorAt(i, OFF);
});
for (const m of [poles, backs, faces]) {
  m.frustumCulled = false; // they are all round the lap
  track.add(m);
}
/** What a panel shows now. */
function flagOf(share: (at: number) => number, i: number): keyof typeof ON | '' {
  if (!R || G.phase !== 'race' || R.done || R.t < 0) return '';
  if (yellowAt(R, R.t)) return 'yellow';
  const last = R.caut.at(-1);
  if (last && R.t >= last[1] && R.t - last[1] < GREEN) return 'green';
  let flag: keyof typeof ON | '' = '';
  for (const l of R.local ?? []) {
    if (R.t < l.from) continue;
    // laps from the panel forward to the trouble, in panels: the two before it are yellow, the first past it green
    const gap = share(l.at + LOCAL_ZONE[1]) - i;
    if (gap >= 0 && gap < 2) return 'yellow';
    if (gap < 0 && gap >= -1) flag = 'green';
  }
  return flag;
}
let shown = '';
/** Lights them for this moment; the yellow ones blink all together. */
export function flagLights(now: number) {
  const on = Math.floor(now / 1000 / BLINK) % 2 === 0,
    /** A place of the lap in panels: 3.4 = past panel 3, on the way to the 4th. */
    share = (at: number) => {
      const a = arcAt(lineOf('GTD'), ((at % 1) + 1) % 1),
        k = PANELS.findIndex(p => p.i > a),
        n = k < 0 ? PANELS.length : k;
      return n - 0.5;
    },
    flags = PANELS.map((_, i) => flagOf(share, i)),
    key = flags.join() + on;
  if (key === shown) return;
  shown = key;
  flags.forEach((f, i) => faces.setColorAt(i, f === 'green' || (f && on) ? ON[f] : OFF));
  faces.instanceColor!.needsUpdate = true;
}
