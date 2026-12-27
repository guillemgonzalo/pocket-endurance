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

const LASTS = 180; // s a mark stays on the asphalt
/** Dirt the wheels leave on the asphalt when they come back: strips that fade as the traffic cleans them. */
export function dirt(max = 400) {
  const geo = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(max * 18), 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(max * 24), 4))
      .setAttribute(
        'normal',
        new THREE.Float32BufferAttribute(
          new Float32Array(max * 18).map((_, i) => +(i % 3 === 1)),
          3
        )
      ),
    mesh = new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({vertexColors: true, transparent: true, side: THREE.DoubleSide})
    ),
    marks: {a: number; t: number}[] = [];
  let next = 0,
    wait = 0;
  mesh.frustumCulled = false;
  return {
    mesh,
    /** A strip w units wide between two points of a wheel; a = how much dirt, 0..1. */
    add(x0: number, z0: number, x1: number, z1: number, y: number, w: number, c: THREE.Color, a: number) {
      const at = geo.attributes.position as THREE.BufferAttribute,
        col = geo.attributes.color as THREE.BufferAttribute,
        l = Math.hypot(x1 - x0, z1 - z0) || 1,
        [nx, nz] = [((z1 - z0) / l) * (w / 2), (-(x1 - x0) / l) * (w / 2)],
        q = [
          [x0 + nx, z0 + nz],
          [x0 - nx, z0 - nz],
          [x1 - nx, z1 - nz],
          [x1 + nx, z1 + nz]
        ];
      [0, 1, 2, 0, 2, 3].forEach((j, i) => {
        at.setXYZ(next * 6 + i, q[j][0], y, q[j][1]);
        col.setXYZW(next * 6 + i, c.r, c.g, c.b, a);
      });
      marks[next] = {a, t: 0};
      next = (next + 1) % max;
      at.needsUpdate = col.needsUpdate = true;
    },
    move(dt: number) {
      if (!marks.length || (wait += dt) < 1) return; // they fade slowly: once a second is enough
      const col = geo.attributes.color as THREE.BufferAttribute;
      marks.forEach((m, i) => {
        m.t += wait;
        for (let j = 0; j < 6; j++) col.setW(i * 6 + j, m.a * Math.max(0, 1 - m.t / LASTS));
      });
      wait = 0;
      col.needsUpdate = true;
    }
  };
}
