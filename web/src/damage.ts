import * as THREE from 'three';
import {lit} from './lamps';
import {COMES_OFF, HANGS} from './rules';

/* Damage you can see on a race car: bodywork pushed in, scratches, and parts that hang or are gone. A car carries its
   blows as plain data (saved with the race) and its looks are worked out from them, always the same. Only a damaged car
   gets meshes of its own; the others share the model's. Lengths in model metres: front −x, left +z, floor y 0. */

/** One blow: where on the car (x, z), how hard 0..1, and kind: 0 = a hit, 1 = a scrape along that whole side, 2 = a touch with another car. */
export type Blow = number[];
type Part = {pivot: number[]; axis: number[]; box: number[][]};
type Parts = Record<string, Part>;
type Hanging = {name: string; group: THREE.Group; axis: THREE.Vector3; far: THREE.Vector3; angle: number};
export type Hurt = {key: string; gone: Set<string>; hang: Hanging[]};

// how much each part takes (HANGS in rules.ts is the bumper's) before it hangs (half as much again and it comes off), and how far it swings, radians
const HOLD: Record<string, [number, number]> = {
    mirror: [0.3, 1.3],
    bumper: [0.5, 0.17],
    nose: [0.5, 0.07],
    tail: [0.5, 0.07],
    wing: [0.75, 0.3],
    fender: [0.65, 0.3],
    hood: [0.85, 0.35],
    cover: [1.1, 0.25],
    door: [0.5, 0.5],
    pod: [0.5, 0.2]
  },
  MESHES = ['body', 'dark', 'glass', 'light', 'taillight'],
  kindOf = (part: string) => HOLD[part.split('_')[0]] ?? [9, 0],
  clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x)),
  dice = (x: number, y: number, z: number) =>
    Math.abs(Math.sin(Math.round(x * 50) * 12.99 + Math.round(y * 50) * 78.23 + Math.round(z * 50) * 37.7) * 43758.5) %
    1;

/** What the blows leave of each part: how much of what it can take, 1 = it hangs, 1.5 = it is off. */
export function wear(parts: Parts, blows: Blow[]) {
  return Object.fromEntries(
    Object.entries(parts).map(([name, {box}]) => {
      const [lo, hi] = box,
        hold = kindOf(name)[0];
      let soft = 0;
      const sum = blows.reduce((s, [x, z, hard, kind]) => {
        if (kind === 1) return s + (name === (z > 0 ? 'mirror_l' : 'mirror_r') ? hard * 0.55 : 0);
        const far = Math.hypot(x - clamp(x, lo[0], hi[0]), z - clamp(z, lo[2], hi[2]));
        const got = hard * Math.max(0, 1 - far / 0.6);
        if (kind === 2) soft += got * 0.3;
        return kind === 2 ? s : s + got;
      }, 0);
      // touches between cars cost no time: on their own they never tear anything off
      return [name, sum / hold + Math.min(0.4, soft / hold) * (sum ? 0 : 1)];
    })
  );
}

const MOST = 16; // blows a car's paint can show
/** The same paint with dark streaks only where each blow landed, worked out pixel by pixel: a big triangle or a whole
    part does not get dirty because one end of it was hit. */
function scratch(mat: THREE.MeshLambertMaterial, blows: Blow[], width: number) {
  const m = mat.clone();
  m.color = mat.color; // the very same: a new livery paints it too
  const list = Array.from({length: MOST}, (_, i) => new THREE.Vector4(...(blows[i] ?? [0, 0, 0, -1])));
  m.onBeforeCompile = sh => {
    lit(sh);
    sh.uniforms.blows = {value: list};
    sh.uniforms.side = {value: width};
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 was;\nvarying vec3 vWas;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWas = was;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vWas;\nuniform vec4 blows[${MOST}];\nuniform float side;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float scar = 0.0;
        for (int i = 0; i < ${MOST}; i++) {
          vec4 b = blows[i]; // x, z, how hard, kind
          if (b.w < 0.0) continue;
          if (b.w == 1.0) {
            // along the side: only the strip that sticks out, which is what touches the wall
            if (vWas.z * b.y > 0.0)
              scar = max(scar, smoothstep(side - 0.1, side - 0.02, abs(vWas.z)) * step(vWas.y, 0.75) * (0.25 + b.z * 0.4));
          } else {
            float far = length(vec3(vWas.x - b.x, (vWas.y - 0.45) * 0.8, vWas.z - b.y));
            scar = max(scar, (1.0 - smoothstep(0.1, 0.28 + 0.27 * b.z, far)) * (0.45 + 0.35 * b.z));
          }
        }
        float streak = fract(sin(dot(floor(vec2(vWas.y * 60.0, (vWas.x + vWas.z * 0.6) * 5.0)), vec2(12.99, 78.23))) * 43758.5);
        if (streak < scar) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12), 0.6);`
      );
  };
  return m;
}

const KNOCK = 0.2; // m, about the deepest a dent from traffic gets
/** The mesh of a car as its blows leave it: its points pushed in. `was` keeps where they were, for the scratches. */
function batter(
  src: THREE.BufferGeometry,
  blows: Blow[],
  whole: number[][] = [] // runs of points of the parts with no damage, when the engine says which
) {
  const g = src.clone(),
    at = g.attributes.position as THREE.BufferAttribute,
    nor = g.attributes.normal as THREE.BufferAttribute,
    [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < at.count; i += 3) {
    if (whole.some(([from, count]) => i >= from && i < from + count)) continue;
    let moved = false;
    for (let j = i; j < i + 3; j++) {
      const [x, y, z] = [at.getX(j), at.getY(j), at.getZ(j)];
      const crash = [0, 0, 0],
        knock = [0, 0, 0];
      for (const [bx, bz, hard, kind] of blows) {
        if (kind === 1 || y > 1) continue;
        const far = Math.hypot(x - bx, z - bz),
          wide = kind ? 0.6 : 0.7 + 0.5 * hard,
          near = Math.max(0, 1 - far / wide);
        if (!near) continue;
        // a knock in traffic leaves a dent, deeper with each one in the same place, up to a limit; the same for points in the same place: no cracks
        const deep = kind ? KNOCK * (0.35 + 1.1 * Math.min(0.6, hard)) : Math.max(hard, 0.45) * 0.3,
          k = near * deep * (0.7 + 0.6 * dice(x, y, z)),
          way = [
            Math.abs(bx) > 1.2 ? -Math.sign(bx) * k : 0,
            -k * 0.25,
            Math.abs(bz) > 0.3 ? -Math.sign(bz) * k * 0.8 : 0
          ];
        // crashes add up; of the knocks only the deepest shows, or a long race would eat the car away
        way.forEach((w, q) => {
          if (!kind) crash[q] += w;
          else if (Math.abs(w) > Math.abs(knock[q])) knock[q] = w;
        });
        moved = true;
      }
      const [dx, dy, dz] = crash.map((w, q) => (Math.abs(w) > Math.abs(knock[q]) ? w : knock[q]));
      at.setXYZ(j, x + dx, Math.max(0.04, y + dy), z + dz);
    }
    if (!moved) continue;
    [a, b, c].forEach((p, k) => p.fromBufferAttribute(at, i + k));
    b.sub(a);
    b.cross(c.sub(a)).normalize();
    for (let j = i; j < i + 3; j++) nor.setXYZ(j, b.x, b.y, b.z);
  }
  const was = (src.attributes.position as THREE.BufferAttribute).clone();
  // nor do they show the marks of the crash that bent the one next to them
  if (blows.some(b => !b[3]))
    for (const [from, count] of whole) for (let i = from; i < from + count; i++) was.setX(i, 99);
  g.setAttribute('was', was);
  return g;
}
/** Some runs of points of a mesh, [from, count] each, as a mesh of their own around a point. */
function take(g: THREE.BufferGeometry, runs: number[][], o = [0, 0, 0]) {
  const out = new THREE.BufferGeometry(),
    n = runs.reduce((s, r) => s + r[1], 0);
  for (const [name, at] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
    const l = new Float32Array(n * at.itemSize);
    let to = 0;
    for (const [from, count] of runs) {
      l.set((at.array as Float32Array).subarray(from * at.itemSize, (from + count) * at.itemSize), to);
      to += count * at.itemSize;
    }
    out.setAttribute(name, new THREE.BufferAttribute(l, at.itemSize, at.normalized));
  }
  return out.translate(-o[0], -o[1], -o[2]);
}

/** Makes a car (its own copy `m` of `model`) look as its blows leave it. Returns the parts that have just come off. */
export function hurt(
  m: THREE.Object3D,
  model: THREE.Object3D,
  blows: Blow[],
  paint: THREE.Material,
  known?: Record<string, number> // what the engine says of each part, 0..1: over what the blows would do
) {
  const was = m.userData.hurt as Hurt | undefined,
    any = blows.length || Object.keys(known ?? {}).length,
    key = any ? JSON.stringify([blows, known ?? 0]) : '[]';
  if ((was?.key ?? '[]') === key) return [];
  const parts = (model.userData.parts ?? {}) as Parts,
    // the shell between the parts bends only next to one that is damaged, or whole parts would look loose
    dents = blows.filter(
      ([x, z]) =>
        !known ||
        Object.keys(known).some(p => {
          const [lo, hi] = parts[p]?.box ?? [];
          return lo && Math.hypot(x - clamp(x, lo[0], hi[0]), z - clamp(z, lo[2], hi[2])) < 0.7;
        })
    ),
    state = Object.fromEntries(
      Object.entries(wear(parts, blows)).map(([p, w]) => {
        const v = known?.[p] ?? 0; // it hangs from HANGS and comes off from COMES_OFF
        return [p, p === 'shell' || !known ? w : v < HANGS ? v / HANGS : 1 + (0.5 * (v - HANGS)) / (COMES_OFF - HANGS)];
      })
    ),
    gone = new Set(Object.keys(state).filter(p => state[p] >= 1.5)),
    hang: Hanging[] = Object.keys(state)
      .filter(p => state[p] >= 1 && !gone.has(p))
      .map(name => {
        const {pivot, axis, box} = parts[name],
          group = new THREE.Group();
        group.position.fromArray(pivot);
        return {
          name,
          group,
          axis: new THREE.Vector3().fromArray(axis),
          // the end that drops: the bottom of the side away from where it holds
          far: new THREE.Vector3(
            (box[0][0] + box[1][0]) / 2,
            box[0][1],
            Math.abs(pivot[2]) > 0.2 ? (pivot[2] > 0 ? box[0][2] : box[1][2]) : 0
          ).sub(new THREE.Vector3().fromArray(pivot)),
          angle: 0
        };
      }),
    off: {name: string; group: THREE.Group; high: number}[] = [...gone]
      .filter(p => !was?.gone.has(p))
      .map(name => ({name, group: new THREE.Group(), high: (parts[name].box[1][1] - parts[name].box[0][1]) / 2})),
    width = Math.max(...Object.values(parts).map(p => p.box[1][2]), 0.9) - 0.03;
  was?.hang.forEach(h => h.group.parent?.remove(h.group));
  const body = m.children.find(o => o.name === 'body')!;
  for (const name of MESHES) {
    const mesh = m.children.find(o => o.name === name) as THREE.Mesh | undefined,
      whole = model.children.find(o => o.name === name) as THREE.Mesh | undefined;
    if (!mesh || !whole) continue;
    if (mesh.geometry !== whole.geometry) mesh.geometry.dispose();
    const mat = (
      name === 'body' ? (any ? scratch(paint as THREE.MeshLambertMaterial, blows, width) : paint) : whole.material
    ) as THREE.Material;
    mesh.material = mat;
    mesh.geometry = whole.geometry;
    if (!any) continue;
    const runs = (whole.userData.parts ?? {}) as Record<string, number[]>,
      fine = known ? Object.keys(runs).filter(p => p !== 'shell' && !known[p]) : [],
      g = batter(
        whole.geometry,
        dents,
        fine.map(p => runs[p])
      ),
      piece = (group: THREE.Group, part: string, o: number[]) => {
        if (!runs[part]) return;
        const one = new THREE.Mesh(take(g, [runs[part]], o), mat);
        one.castShadow = true;
        group.add(one);
      };
    for (const h of hang) piece(h.group, h.name, parts[h.name].pivot);
    for (const l of off) {
      const {box} = parts[l.name];
      piece(
        l.group,
        l.name,
        box[0].map((x, i) => (x + box[1][i]) / 2)
      );
    }
    mesh.geometry =
      hang.length || gone.size
        ? take(
            g,
            Object.entries(runs).flatMap(([p, r]) => (gone.has(p) || hang.some(h => h.name === p) ? [] : [r]))
          )
        : g;
  }
  for (const h of hang) body.add(h.group);
  const inner = m.children.find(o => o.name === 'inner');
  if (inner) inner.visible = !!(hang.length || gone.size);
  m.userData.hurt = any ? {key, gone, hang} : undefined;
  return off.map(({name, group, high}) => {
    const {box} = parts[name];
    return {group, high, at: box[0].map((x, i) => (x + box[1][i]) / 2)};
  });
}
/** Loose parts swing with the speed (m/s) and the bumps, t = seconds. */
export function swing({hang}: Hurt, speed: number, t: number, dt: number) {
  for (const h of hang) {
    const [, wide] = kindOf(h.name),
      air = Math.min(1, speed / 50),
      up = h.name === 'hood' || h.name === 'cover' || h.name.startsWith('door'), // the air opens these, the rest just hang
      to = wide * (up ? 0.15 + 0.85 * air : 1) * (1 + air * (0.18 * Math.sin(t * 17) + 0.12 * Math.sin(t * 29)));
    h.angle += (to - h.angle) * Math.min(1, dt * 12);
    h.group.quaternion.setFromAxisAngle(h.axis, h.angle);
  }
}

/** Parts lying about: they fly off, fall and stay until they are cleared away. */
export function wreckage(scene: THREE.Scene, max = 24) {
  const live: {o: THREE.Object3D; v: THREE.Vector3; turn: THREE.Vector3; high: number}[] = [],
    drop = (i: number) => {
      const [{o}] = live.splice(i, 1);
      scene.remove(o);
      o.traverse(m => m instanceof THREE.Mesh && m.geometry.dispose());
    };
  return {
    live,
    clear() {
      while (live.length) drop(0);
    },
    /** `o` already stands where it breaks off; v = its speed, units/s; high = half its height, units. */
    add(o: THREE.Object3D, v: THREE.Vector3, high: number) {
      if (live.length >= max) drop(0);
      const r = () => Math.random() - 0.5;
      scene.add(o);
      live.push({
        o,
        v: v.add(new THREE.Vector3(r() * 3, 1.5 + Math.random() * 2, r() * 3)),
        turn: new THREE.Vector3(r() * 5, r() * 5, r() * 5),
        high
      });
    },
    move(dt: number, floor: number) {
      for (const l of live) {
        const {o, v, turn, high} = l;
        if (v.lengthSq() < 1e-4 && o.position.y <= floor + high + 0.01) continue;
        v.y -= 6 * dt;
        o.position.addScaledVector(v, dt);
        o.rotation.set(o.rotation.x + turn.x * dt, o.rotation.y + turn.y * dt, o.rotation.z + turn.z * dt);
        if (o.position.y > floor + high) continue;
        // on the ground it slides, stops and lies flat
        o.position.y = floor + high;
        v.y = v.y < -1.5 ? -v.y * 0.3 : 0;
        const slow = Math.exp(-dt * 3);
        v.x *= slow;
        v.z *= slow;
        turn.multiplyScalar(slow);
        for (const k of ['x', 'z'] as const) {
          const flat = Math.round(o.rotation[k] / Math.PI) * Math.PI;
          o.rotation[k] += (flat - o.rotation[k]) * Math.min(1, dt * 8);
        }
        if (Math.hypot(v.x, v.z) < 0.15 && !v.y) v.set(0, 0, 0);
      }
    }
  };
}

/** What cars leave on the walls they scrape: thin strips of rubber and paint. */
export function smears(max = 400) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.09, 0.03), new THREE.MeshLambertMaterial(), max),
    o = new THREE.Object3D();
  mesh.name = 'smears';
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.setColorAt(0, new THREE.Color());
  let next = 0;
  return {
    mesh,
    /** A strip `long` units long at (x, y, z), along heading h. */
    add(x: number, y: number, z: number, h: number, long: number, c: THREE.Color) {
      o.position.set(x, y, z);
      o.rotation.y = -h;
      o.scale.set(long, 1, 1);
      o.updateMatrix();
      mesh.setMatrixAt(next, o.matrix);
      mesh.setColorAt(next, c);
      next = (next + 1) % max;
      mesh.count = Math.max(mesh.count, next || max);
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true;
    }
  };
}
