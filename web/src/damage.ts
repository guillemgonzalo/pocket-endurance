import * as THREE from 'three';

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

const scratched = new Map<THREE.Material, THREE.Material>();
/** The same paint with scratches where the bodywork has them: pixelated streaks along the car. */
function scratch(mat: THREE.MeshLambertMaterial) {
  let m = scratched.get(mat) as THREE.MeshLambertMaterial | undefined;
  if (m) return m;
  m = mat.clone();
  m.color = mat.color; // the very same: a new livery paints it too
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float scar;\nvarying float vScar;\nvarying vec3 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvScar = scar;\nvAt = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vScar;\nvarying vec3 vAt;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float streak = fract(sin(dot(floor(vec2(vAt.y * 60.0, (vAt.x + vAt.z * 0.6) * 2.5)), vec2(12.99, 78.23))) * 43758.5);
        if (streak < vScar) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12), 0.6);`
      );
  };
  scratched.set(mat, m);
  return m;
}

/** The mesh of a car as its blows leave it: its points pushed in, and how scratched each one is. */
function batter(src: THREE.BufferGeometry, blows: Blow[], width: number) {
  const g = src.clone(),
    at = g.attributes.position as THREE.BufferAttribute,
    nor = g.attributes.normal as THREE.BufferAttribute,
    scar = new Float32Array(at.count),
    [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < at.count; i += 3) {
    let moved = false;
    for (let j = i; j < i + 3; j++) {
      const [x, y, z] = [at.getX(j), at.getY(j), at.getZ(j)];
      let [dx, dy, dz] = [0, 0, 0];
      for (const [bx, bz, hard, kind] of blows) {
        if (kind === 1) {
          if (z * bz > 0 && Math.abs(z) > width - 0.16 && y < 0.8)
            scar[j] = Math.max(scar[j], Math.min(0.45, 0.15 + hard * 0.3));
          continue;
        }
        const far = Math.hypot(x - bx, z - bz),
          wide = (kind ? 0.5 : 0.7) + 0.5 * hard,
          near = Math.max(0, 1 - far / wide);
        if (!near) continue;
        scar[j] = Math.max(scar[j], Math.min(0.4, near * (0.2 + hard * 0.4)));
        if (y > 1 || (kind && hard < 0.25)) continue;
        const k = near * hard * (kind ? 0.12 : 0.3) * (0.7 + 0.6 * dice(x, y, z)); // the same for points in the same place: no cracks
        if (Math.abs(bx) > 1.2) dx -= Math.sign(bx) * k;
        if (Math.abs(bz) > 0.3) dz -= Math.sign(bz) * k * 0.8;
        dy -= k * 0.25;
        moved = true;
      }
      at.setXYZ(j, x + dx, Math.max(0.04, y + dy), z + dz);
    }
    if (!moved) continue;
    [a, b, c].forEach((p, k) => p.fromBufferAttribute(at, i + k));
    b.sub(a);
    b.cross(c.sub(a)).normalize();
    for (let j = i; j < i + 3; j++) nor.setXYZ(j, b.x, b.y, b.z);
  }
  g.setAttribute('scar', new THREE.BufferAttribute(scar, 1));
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
  // the scratches keep to the place they had on the car only roughly: nobody can tell on a part that is loose
  return out.translate(-o[0], -o[1], -o[2]);
}

/** Makes a car (its own copy `m` of `model`) look as its blows leave it. Returns the parts that have just come off. */
export function hurt(m: THREE.Object3D, model: THREE.Object3D, blows: Blow[], paint: THREE.Material) {
  const was = m.userData.hurt as Hurt | undefined,
    key = JSON.stringify(blows);
  if ((was?.key ?? '[]') === key) return [];
  const parts = (model.userData.parts ?? {}) as Parts,
    state = wear(parts, blows),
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
      name === 'body' ? (blows.length ? scratch(paint as THREE.MeshLambertMaterial) : paint) : whole.material
    ) as THREE.Material;
    mesh.material = mat;
    mesh.geometry = whole.geometry;
    if (!blows.length) continue;
    const g = batter(whole.geometry, blows, width),
      runs = (whole.userData.parts ?? {}) as Record<string, number[]>,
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
  m.userData.hurt = blows.length ? {key, gone, hang} : undefined;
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
