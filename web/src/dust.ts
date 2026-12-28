import * as THREE from 'three';

/** Lumps of mud that the wheels throw up off a wet track: they fly and fall. */
export function mud(max = 600) {
  const geo = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(max * 3), 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(max * 4), 4)),
    mesh = new THREE.Points(
      geo,
      new THREE.PointsMaterial({size: 0.7, vertexColors: true, transparent: true, depthWrite: false})
    ),
    LIFE = 0.8,
    live: {p: number[]; v: number[]; c: THREE.Color; t: number}[] = [];
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    /** One more from a wheel moving at (vx, vz) units/s. */
    add(x: number, y: number, z: number, vx: number, vz: number, c: THREE.Color) {
      if (live.length >= max) live.shift();
      const r = () => Math.random() - 0.5;
      live.push({
        p: [x + r() * 0.4, y + 0.1, z + r() * 0.4],
        v: [vx * 0.5 + r() * 1.5, 1 + Math.random() * 2.5, vz * 0.5 + r() * 1.5],
        c,
        t: 0
      });
    },
    /** light = how lit the scene is, 0..1. */
    move(dt: number, light: number) {
      const at = geo.attributes.position as THREE.BufferAttribute,
        col = geo.attributes.color as THREE.BufferAttribute;
      for (let i = live.length - 1; i >= 0; i--) {
        const d = live[i];
        if ((d.t += dt) > LIFE) {
          live.splice(i, 1);
          continue;
        }
        d.v[1] -= 6 * dt;
        for (let j = 0; j < 3; j++) d.p[j] += d.v[j] * dt;
      }
      live.forEach(({p, c, t}, i) => {
        at.setXYZ(i, p[0], p[1], p[2]);
        col.setXYZW(i, c.r * light, c.g * light, c.b * light, 0.9 * (1 - t / LIFE));
      });
      geo.setDrawRange(0, live.length);
      mesh.visible = live.length > 0;
      at.needsUpdate = col.needsUpdate = true;
    }
  };
}

/** Tyre smoke, and dust off dry ground: a dense cloud at the wheel, which swells and breaks up, and a thin trail behind it that hangs low over the
 *  track for longer. Pixelated billows; on a wet track, a little white steam. */
export function smoke(max = 2500) {
  const geo = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(max * 3), 3))
      .setAttribute('puff', new THREE.Float32BufferAttribute(new Float32Array(max * 4), 4)) // size, alpha, seed, age 0..1
      .setAttribute('tint', new THREE.Float32BufferAttribute(new Float32Array(max * 3), 3)),
    high = new THREE.Vector4(),
    mat = new THREE.ShaderMaterial({
      uniforms: {high: {value: 1}, light: {value: 1}},
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec4 puff;
        attribute vec3 tint;
        uniform float high;
        varying vec4 p;
        varying vec3 c;
        void main() {
          p = puff;
          c = tint;
          vec4 at = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * at;
          gl_PointSize = puff.x * high * projectionMatrix[1][1] / gl_Position.w;
          // as deep as its near side: the ground does not cut it in a straight line
          at.z += puff.x * 0.6;
          vec4 near = projectionMatrix * at;
          if (near.w > 0.1) gl_Position.z = near.z / near.w * gl_Position.w;
        }`,
      fragmentShader: `
        uniform float light;
        varying vec4 p;
        varying vec3 c;
        float dice(vec2 a) { return fract(sin(dot(a, vec2(12.99, 78.23)) + p.z * 43.7) * 43758.5); }
        void main() {
          vec2 q = (floor(gl_PointCoord * 14.0) + 0.5) / 7.0 - 1.0; // big pixels
          float turn = p.z * 6.28 + p.w * (p.z - 0.5) * 3.0;
          vec2 r = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * q;
          // three lobes and a ragged edge, more of it as the puff breaks up
          float lobes = 0.78 + 0.16 * sin(atan(r.y, r.x) * 3.0 + p.z * 9.0),
            body = lobes - length(q) - dice(floor(r * 4.0)) * (0.15 + 0.55 * p.w);
          if (body < 0.0) discard;
          float lit = 0.85 - 0.15 * q.y; // paler on top
          gl_FragColor = vec4(c * lit * light, p.y * min(1.0, 0.45 + body * 1.6));
        }`
    }),
    mesh = new THREE.Points(geo, mat),
    live: {
      p: number[];
      v: number[];
      c: THREE.Color;
      from: number;
      to: number;
      a: number;
      seed: number;
      t: number;
      life: number;
    }[] = [];
  mesh.name = 'smoke';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.onBeforeRender = r => {
    mat.uniforms.high.value = r.getCurrentViewport(high).w / 2;
    mat.uniformsNeedUpdate = true;
  };
  const r = () => Math.random() - 0.5;
  return {
    mesh,
    /** A wheel that raised smoke of colour c for dt seconds up to (x, z), moving at (vx, vz) units/s;
     *  hard = how much, 0..1. */
    add(
      x: number,
      y: number,
      z: number,
      vx: number,
      vz: number,
      hard: number,
      c: THREE.Color,
      wet: boolean,
      dt: number
    ) {
      const far = Math.hypot(vx, vz) * dt,
        puff = (trail: boolean) => {
          if (live.length >= max) live.shift();
          const back = Math.random() * dt, // anywhere on the way since the last frame: no gaps at speed
            keeps = trail ? 0.02 : 0.12 + Math.random() * 0.2, // of the speed of the wheel
            big = (trail ? 1.3 : 1 + 1.7 * hard) * (wet ? 0.6 : 1) * (0.7 + Math.random() * 0.6);
          live.push({
            p: [x - vx * back + r() * 0.25, y + (trail ? 0.15 : 0.2), z - vz * back + r() * 0.25],
            v: [vx * keeps + r(), trail ? 0.08 : 0.4 + Math.random() * 0.7 * hard, vz * keeps + r()],
            c,
            from: trail ? 0.4 : 0.35,
            to: big,
            a: (trail ? 0.16 : 0.3 + 0.35 * hard) * (wet ? 0.5 : 1),
            seed: Math.random(),
            t: 0,
            life: (trail ? 3.5 + Math.random() * 2.5 : 0.9 + (0.6 + Math.random()) * hard) * (wet ? 0.4 : 1)
          });
        };
      // so many a second and so many a unit
      for (let n = (14 * dt + far * 0.9) * (0.4 + hard) * (wet ? 0.4 : 1); n > Math.random(); n--) puff(false);
      if (!wet) for (let n = 3 * dt + far * 0.7; n > Math.random(); n--) puff(true);
    },
    /** light = how lit the scene is, 0..1. */
    move(dt: number, light: number) {
      const at = geo.attributes.position as THREE.BufferAttribute,
        puff = geo.attributes.puff as THREE.BufferAttribute,
        tint = geo.attributes.tint as THREE.BufferAttribute,
        slow = Math.exp(-dt * 1.8);
      for (let i = live.length - 1; i >= 0; i--) {
        const d = live[i];
        if ((d.t += dt) > d.life) {
          live.splice(i, 1);
          continue;
        }
        d.v[0] = d.v[0] * slow + 0.35 * (1 - slow); // a light breeze takes it
        d.v[2] = d.v[2] * slow + 0.2 * (1 - slow);
        for (let j = 0; j < 3; j++) d.p[j] += d.v[j] * dt;
      }
      live.forEach(({p, c, from, to, a, seed, t, life}, i) => {
        const age = t / life;
        tint.setXYZ(i, c.r, c.g, c.b);
        at.setXYZ(i, p[0], p[1], p[2]);
        puff.setXYZW(i, from + (to - from) * Math.sqrt(age), a * Math.min(1, t * 12) * (1 - age), seed, age);
      });
      geo.setDrawRange(0, live.length);
      mat.uniforms.light.value = light;
      mesh.visible = live.length > 0;
      at.needsUpdate = puff.needsUpdate = tint.needsUpdate = true;
    }
  };
}

/** Bits of bodywork that fly off in a crash, fall and lie there for a while. */
export function bits(max = 150, lasts = 240) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.05, 0.2), new THREE.MeshLambertMaterial(), max),
    live: {p: THREE.Vector3; v: number[]; turn: number[]; c: THREE.Color; size: number; t: number}[] = [],
    o = new THREE.Object3D();
  mesh.name = 'bits';
  mesh.setColorAt(0, new THREE.Color()); // from the start: the shader is made with colours or without
  mesh.frustumCulled = false;
  mesh.count = 0;
  return {
    mesh,
    /** A car that was moving at (vx, vz) units/s breaks n bits off, some of its colour and some of carbon. */
    add(n: number, x: number, y: number, z: number, vx: number, vz: number, c: THREE.Color, dark: THREE.Color) {
      const r = () => Math.random() - 0.5;
      for (let i = 0; i < n; i++) {
        if (live.length >= max) live.shift();
        const k = 0.2 + Math.random() * 0.5;
        live.push({
          p: new THREE.Vector3(x + r(), y + 0.3, z + r()),
          v: [vx * k + r() * 7, 1.5 + Math.random() * 4, vz * k + r() * 7],
          turn: [r() * 20, r() * 20],
          c: Math.random() < 0.6 ? c : dark,
          size: 0.4 + Math.random(),
          t: 0
        });
      }
    },
    clear() {
      live.length = 0;
    },
    move(dt: number, floor: number) {
      for (let i = live.length - 1; i >= 0; i--) if ((live[i].t += dt) > lasts) live.splice(i, 1);
      live.forEach(({p, v, turn, c, size, t}, i) => {
        if (p.y > floor + 0.04 || v[1] > 0) {
          v[1] -= 6 * dt;
          p.set(p.x + v[0] * dt, p.y + v[1] * dt, p.z + v[2] * dt);
          if (p.y <= floor + 0.04) {
            p.y = floor + 0.04;
            const up = -v[1] * 0.35; // it bounces, and in the end it lies flat
            for (let j = 0; j < 3; j++) v[j] *= 0.5;
            v[1] = up > 0.6 ? up : 0;
            if (!v[1]) turn[0] = 0;
          }
        }
        const lies = !v[1] && p.y <= floor + 0.04;
        o.position.copy(p);
        o.rotation.set(lies ? 0 : turn[0] * t, turn[1], 0);
        o.scale.setScalar(size);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
        mesh.setColorAt(i, c);
      });
      mesh.count = live.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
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
