import * as THREE from 'three';

/** What the wheels throw up off the asphalt: puffs of dust that hang and spread, or lumps of mud that fall. */
export function dust(max = 600) {
  const geo = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(max * 3), 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(max * 4), 4)),
    mesh = new THREE.Points(
      geo,
      new THREE.PointsMaterial({size: 0.7, vertexColors: true, transparent: true, depthWrite: false})
    ),
    live: {p: number[]; v: number[]; c: THREE.Color; mud: boolean; t: number; life: number}[] = [];
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    /** One more from a wheel moving at (vx, vz) units/s. */
    add(x: number, y: number, z: number, vx: number, vz: number, c: THREE.Color, mud: boolean) {
      if (live.length >= max) live.shift();
      const k = mud ? 0.5 : 0.15 + Math.random() * 0.2,
        r = () => Math.random() - 0.5;
      live.push({
        p: [x + r() * 0.4, y + 0.1, z + r() * 0.4],
        v: [vx * k + r() * 1.5, mud ? 1 + Math.random() * 2.5 : 0.4 + Math.random() * 0.8, vz * k + r() * 1.5],
        c,
        mud,
        t: 0,
        life: mud ? 0.8 : 1.5 + Math.random() * 1.5
      });
    },
    /** light = how lit the scene is, 0..1. */
    move(dt: number, light: number) {
      const at = geo.attributes.position as THREE.BufferAttribute,
        col = geo.attributes.color as THREE.BufferAttribute;
      for (let i = live.length - 1; i >= 0; i--) {
        const d = live[i];
        if ((d.t += dt) > d.life) {
          live.splice(i, 1);
          continue;
        }
        if (d.mud) d.v[1] -= 6 * dt;
        else for (let j = 0; j < 3; j++) d.v[j] *= Math.exp(-dt * 1.5); // the air stops it
        for (let j = 0; j < 3; j++) d.p[j] += d.v[j] * dt;
      }
      live.forEach(({p, c, mud, t, life}, i) => {
        at.setXYZ(i, p[0], p[1], p[2]);
        col.setXYZW(i, c.r * light, c.g * light, c.b * light, (mud ? 0.9 : 0.4) * (1 - t / life));
      });
      geo.setDrawRange(0, live.length);
      mesh.visible = live.length > 0;
      at.needsUpdate = col.needsUpdate = true;
    }
  };
}

/** Marks of wheels on the asphalt, dirt or rubber: strips that the tyres going over them wear off (`wear` = share gone
 *  each time), and that fade anyway in `lasts` seconds. In batches: each new strip sends its whole batch to the GPU. */
export function strips(batches: number, lasts: number, wear: number) {
  const SIZE = 800, // strips in a batch
    CELL = 4, // units: marks are found by the square of ground they are in
    mat = new THREE.MeshLambertMaterial({vertexColors: true, transparent: true, side: THREE.DoubleSide}),
    up = new Float32Array(SIZE * 18).map((_, i) => +(i % 3 === 1)),
    meshes = Array.from({length: batches}, () => {
      const m = new THREE.Mesh(
        new THREE.BufferGeometry()
          .setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SIZE * 18), 3))
          .setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(SIZE * 24), 4))
          .setAttribute('normal', new THREE.Float32BufferAttribute(up, 3)),
        mat
      );
      m.frustumCulled = false;
      m.visible = false;
      return m;
    }),
    marks: {a: number; t: number; at: number[]; long: number; keys: number[]}[] = [],
    ground = new Map<number, Set<number>>(),
    key = (x: number, z: number) => Math.floor(x / CELL) * 65536 + Math.floor(z / CELL),
    drop = (i: number) => marks[i]?.keys.forEach(k => ground.get(k)?.delete(i));
  let next = 0,
    wait = 0;
  return {
    meshes,
    /** A strip w units wide between two points of a wheel; a = how dark, 0..1. */
    add(x0: number, z0: number, x1: number, z1: number, y: number, w: number, c: THREE.Color, a: number) {
      // the place of a mark already gone, or else of the oldest around
      for (let k = 0; k < 200 && marks[next]?.a; k++) next = (next + 1) % (SIZE * batches);
      const {geometry, visible} = meshes[Math.floor(next / SIZE)],
        n = (next % SIZE) * 6,
        at = geometry.attributes.position as THREE.BufferAttribute,
        col = geometry.attributes.color as THREE.BufferAttribute,
        l = Math.hypot(x1 - x0, z1 - z0) || 1,
        [nx, nz] = [((z1 - z0) / l) * (w / 2), (-(x1 - x0) / l) * (w / 2)],
        q = [
          [x0 + nx, z0 + nz],
          [x0 - nx, z0 - nz],
          [x1 - nx, z1 - nz],
          [x1 + nx, z1 + nz]
        ];
      if (!visible) meshes[Math.floor(next / SIZE)].visible = true;
      [0, 1, 2, 0, 2, 3].forEach((j, i) => {
        at.setXYZ(n + i, q[j][0], y, q[j][1]);
        col.setXYZW(n + i, c.r, c.g, c.b, a);
      });
      drop(next);
      const keys = [...new Set([0, 0.5, 1].map(k => key(x0 + (x1 - x0) * k, z0 + (z1 - z0) * k)))];
      for (const k of keys) ground.set(k, (ground.get(k) ?? new Set()).add(next));
      marks[next] = {a, t: 0, at: [x0, z0, (x1 - x0) / l, (z1 - z0) / l], long: l, keys};
      next = (next + 1) % (SIZE * batches);
      at.needsUpdate = col.needsUpdate = true;
    },
    /** A wheel rolls d units, to (x, z): it takes some of what is under it. */
    pass(x: number, z: number, d: number) {
      for (const i of ground.get(key(x, z)) ?? []) {
        const m = marks[i],
          [dx, dz] = [x - m.at[0], z - m.at[1]],
          on = dx * m.at[2] + dz * m.at[3];
        if (on > -0.5 && on < m.long + 0.5 && Math.abs(dx * m.at[3] - dz * m.at[2]) < 0.3)
          m.a *= 1 - wear * Math.min(1, d / m.long);
      }
    },
    move(dt: number) {
      if (!marks.length || (wait += dt) < 1) return; // they fade slowly: once a second is enough
      const seen = new Set<number>();
      marks.forEach((m, i) => {
        if (!m.a) return;
        m.t += wait;
        let a = m.a * Math.max(0, 1 - m.t / lasts);
        if (a < 0.02) {
          m.a = a = 0;
          drop(i);
        }
        const b = Math.floor(i / SIZE),
          col = meshes[b].geometry.attributes.color as THREE.BufferAttribute;
        for (let j = 0; j < 6; j++) col.setW((i % SIZE) * 6 + j, a);
        seen.add(b);
      });
      wait = 0;
      for (const b of seen) meshes[b].geometry.attributes.color.needsUpdate = true;
    }
  };
}
