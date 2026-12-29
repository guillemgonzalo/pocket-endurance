import * as THREE from 'three';
/* ================= light of the lamps at night: a map of the circuit seen from above, that every material looks up ================= */
const HALF = 420, // units from the centre to the edge of the map: the whole circuit
  SIZE = 1024, // texels a side, ≈ 1.3 m each
  [LOW, DEEP] = [-4, 8], // units: the lowest ground the map can tell, and how much higher it goes
  CLEAR = 8; // units from a wall that its map can tell
type Lamp = {x: number; z: number; r: number; high: boolean};
const lamps: Lamp[] = [],
  map = {value: null as THREE.DataTexture | null},
  night = {value: 0};
/** A lamp over (x, z) that lights r units around. high = on a mast: it lights whatever is under some 9 m, not under 2.5. */
export const lamp = (x: number, z: number, r: number, high = false) => void lamps.push({x, z, r, high});
/** How much they light, 0 to 1. Only for the circuit: 0 in any other view. */
export function setLamps(k: number) {
  night.value = k;
  beamOn.value = 0; // until drawBeams()
}

/* headlights: two more maps with the beam of every car, drawn each frame: a fine one around what the camera sees, and one of
   the whole circuit for what is past it */
const CARS = 64,
  REACH = 42, // units a beam reaches, ≈ 70 m
  BLOCK = 4, // cars ahead of each one that can stop its light: the closest
  blocks = Array.from({length: BLOCK}, () => new THREE.InstancedBufferAttribute(new Float32Array(CARS * 3), 3)), // x, z, heading
  spots = new THREE.InstancedBufferAttribute(new Float32Array(CARS * 4), 4), // x, z, heading, length
  beamMap = () => new THREE.WebGLRenderTarget(1024, 1024, {depthBuffer: false}),
  [near, wide] = [beamMap(), beamMap()],
  beamTex = {value: near.texture},
  wideTex = {value: wide.texture},
  beamAt = {value: new THREE.Vector3()}, // the fine one's centre (x, z) and half its side, units
  drawAt = {value: new THREE.Vector3()}, // the same of the one being drawn
  beamOn = {value: 0},
  wallMap = {value: null as THREE.DataTexture | null}, // how far the closest wall is, up to CLEAR units
  beams = new THREE.InstancedBufferGeometry(),
  beamScene = new THREE.Scene(),
  beamCam = new THREE.Camera();
beams.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
beams.setIndex([0, 1, 2, 0, 2, 3]);
beams.setAttribute('spot', spots);
blocks.forEach((b, i) => beams.setAttribute('car' + i, b));
{
  const m = new THREE.Mesh(
    beams,
    new THREE.ShaderMaterial({
      uniforms: {at: drawAt, walls: wallMap},
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 spot;
        attribute vec3 ${blocks.map((_, i) => 'car' + i).join(', ')};
        varying vec3 ${blocks.map((_, i) => 'body' + i).join(', ')};
        varying vec2 side;
        uniform vec3 at;
        varying vec2 p, from, to;
        void main() {
          p = position.xy;
          vec2 d = vec2(cos(spot.z), sin(spot.z)), w = spot.xy + d * p.x * spot.w + vec2(-d.y, d.x) * p.y * spot.w * 0.24;
          from = spot.xy;
          side = vec2(-d.y, d.x) * 0.43;
          ${blocks.map((_, i) => `body${i} = car${i};`).join(' ')}
          to = w;
          gl_Position = vec4((w - at.xy) / at.z, 0.0, 1.0);
        }`,
      // the light goes on until it meets a wall: from each place it can go as far as the closest one is
      fragmentShader: `varying vec2 p, from, to, side;
        varying vec3 ${blocks.map((_, i) => 'body' + i).join(', ')};
        uniform sampler2D walls;
        // 0 when the car is between the lamp and here
        float free1(vec2 lamp, vec3 car) {
          vec2 d = vec2(cos(car.z), sin(car.z)), a = lamp - car.xy, b = to - lamp;
          a = vec2(dot(a, d), dot(a, vec2(-d.y, d.x)));
          b = vec2(dot(b, d), dot(b, vec2(-d.y, d.x)));
          b += vec2(equal(b, vec2(0.0))) * 1e-5;
          vec2 u = (-vec2(1.4, 0.55) - a) / b, v = (vec2(1.4, 0.55) - a) / b, lo = min(u, v), hi = max(u, v);
          return max(max(lo.x, lo.y), 0.0) < min(min(hi.x, hi.y), 1.0) ? 0.0 : 1.0;
        }
        float shown(vec2 lamp) {
          return ${blocks.map((_, i) => `free1(lamp, body${i})`).join(' * ')};
        }
        void main() {
          vec2 way = to - from;
          float far = length(way), gone = 0.0;
          way /= max(far, 0.001);
          for (int i = 0; i < 64; i++) {
            if (gone >= far) break;
            float free = texture2D(walls, (from + way * gone) / ${(2 * HALF).toFixed(1)} + 0.5).r * ${CLEAR.toFixed(1)};
            if (free < 0.4) discard;
            gone += free * 0.9;
          }
          float open = 0.5 * (shown(from + side) + shown(from - side));
          float wide = mix(0.12, 1.0, sqrt(p.x)), lit = 1.0 - smoothstep(0.35, 1.0, abs(p.y) / wide);
          gl_FragColor = vec4(vec3(open * lit * smoothstep(0.0, 0.03, p.x) * pow(1.0 - p.x, 1.4)), 1.0);
        }`
    })
  );
  m.frustumCulled = false;
  beamScene.add(m);
  beamScene.background = new THREE.Color(0);
}
/* the glare of the headlights for who has them in front, day and night: two points of light a car */
const glarePos = new THREE.BufferAttribute(new Float32Array(CARS * 6), 3),
  glareDir = new THREE.BufferAttribute(new Float32Array(CARS * 4), 2),
  glareSize = {value: 400},
  glareOn = {value: 1},
  glareGeo = new THREE.BufferGeometry().setAttribute('position', glarePos).setAttribute('dir', glareDir);
export const glare = new THREE.Points(
  glareGeo,
  new THREE.ShaderMaterial({
    uniforms: {high: glareSize, on: glareOn},
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec2 dir;
      uniform float high, on;
      varying float k;
      void main() {
        vec3 to = cameraPosition - position;
        k = pow(max(0.0, dot(normalize(to), vec3(dir.x, 0.0, dir.y))), 3.0) * on;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        // it shrinks with the distance down to a few pixels, so that they show from far away
        gl_PointSize = k > 0.02 ? clamp(high * projectionMatrix[1][1] * 0.5 / gl_Position.w, 3.0, high * 0.12) : 0.0;
      }`,
    fragmentShader: `varying float k;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(vec3(1.0, 0.82, 0.42) * k * (pow(1.0 - d, 2.5) + 0.6 * (1.0 - smoothstep(0.1, 0.3, d))), 1.0);
      }`
  })
);
glare.frustumCulled = false;
/** The beams of these cars (x, z of the nose, heading; reach 0..1), as strong as k, on a map of `half` units each way
    around (x, z). `bodies` are the cars that stop them. */
export function drawBeams(
  gl: THREE.WebGLRenderer,
  cars: {x: number; z: number; h: number; reach: number; g: THREE.Object3D; lamp: number[]}[],
  k: number,
  x: number,
  z: number,
  half: number,
  bodies: THREE.Object3D[] = []
) {
  cars.slice(0, CARS).forEach(({g, h, lamp: [ahead, up, side]}, i) => {
    const [c, s] = [Math.cos(h), Math.sin(h)];
    [side, -side].forEach((w, j) => {
      glarePos.setXYZ(
        2 * i + j,
        g.position.x + c * (ahead + 0.05) - s * w,
        g.position.y + up,
        g.position.z + s * (ahead + 0.05) + c * w
      );
      glareDir.setXY(2 * i + j, c, s);
    });
  });
  glarePos.needsUpdate = glareDir.needsUpdate = true;
  glareGeo.setDrawRange(0, 2 * Math.min(CARS, cars.length));
  glareSize.value = gl.getContext().drawingBufferHeight;
  glareOn.value = 0.45 + 0.55 * k; // by day they dazzle less
  beamOn.value = cars.length ? k : 0;
  if (!beamOn.value) return;
  const px = (2 * half) / near.width; // in whole texels, or the edges crawl
  beamAt.value.set(Math.round(x / px) * px, Math.round(z / px) * px, half);
  cars.slice(0, CARS).forEach((c, i) => {
    spots.setXYZW(i, c.x, c.z, c.h, c.reach * REACH);
    const [dx, dz] = [Math.cos(c.h), Math.sin(c.h)],
      ahead = bodies
        .flatMap(g => {
          const [u, v] = [g.position.x - c.x, g.position.z - c.z],
            [on, off] = [u * dx + v * dz, Math.abs(v * dx - u * dz)];
          return g !== c.g && on > -1.5 && on < REACH + 2 && off < 2 + 0.24 * on ? [{g, on}] : [];
        })
        .sort((a, b) => a.on - b.on);
    blocks.forEach((b, k) => {
      const g = ahead[k]?.g;
      if (g) b.setXYZ(i, g.position.x, g.position.z, -g.rotation.y);
      else b.setXYZ(i, 1e4, 1e4, 0);
    });
  });
  spots.needsUpdate = true;
  blocks.forEach(b => (b.needsUpdate = true));
  beams.instanceCount = Math.min(CARS, cars.length);
  for (const m of [near, wide]) {
    if (m === near) drawAt.value.copy(beamAt.value);
    else drawAt.value.set(0, 0, HALF);
    gl.setRenderTarget(m);
    gl.render(beamScene, beamCam);
  }
  gl.setRenderTarget(null);
}

/** The map of what stops the headlights: lines of points x, z. */
export function bakeWalls(lines: number[][]) {
  const n = 2 * SIZE,
    d = new Uint8Array(n * n).fill(255),
    px = (2 * HALF) / n,
    cell = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v + HALF) / px)));
  for (const l of lines)
    for (let q = 2; q < l.length; q += 2) {
      const [x, z, x1, z1] = l.slice(q - 2, q + 2),
        [dx, dz] = [x1 - x, z1 - z],
        long = dx * dx + dz * dz || 1;
      for (let j = cell(Math.min(z, z1) - CLEAR); j <= cell(Math.max(z, z1) + CLEAR); j++)
        for (let i = cell(Math.min(x, x1) - CLEAR); i <= cell(Math.max(x, x1) + CLEAR); i++) {
          const [u, v] = [(i + 0.5) * px - HALF - x, (j + 0.5) * px - HALF - z],
            t = Math.min(1, Math.max(0, (u * dx + v * dz) / long)),
            k = j * n + i,
            far = (Math.hypot(u - t * dx, v - t * dz) / CLEAR) * 255;
          if (far < d[k]) d[k] = far;
        }
    }
  const t = new THREE.DataTexture(d, n, n, THREE.LuminanceFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  wallMap.value = t;
}

/** Units from (x, z) to the first wall going the way of the unit vector (u, v), or Infinity if there is none within max. */
export function wallAhead(x: number, z: number, u: number, v: number, max: number) {
  const d = wallMap.value?.image.data,
    n = 2 * SIZE,
    px = (2 * HALF) / n;
  for (let t = 0; d && t < max;) {
    const i = Math.floor((x + u * t + HALF) / px),
      j = Math.floor((z + v * t + HALF) / px);
    if (i < 0 || j < 0 || i >= n || j >= n) break;
    const free = (d[j * n + i] / 255) * CLEAR;
    if (free < px) return t;
    t += Math.max(px / 2, free - px / 2);
  }
  return Infinity;
}

/** Draws the map, once all the lamps are up. Red: the low ones; green: the masts; blue: the height of the ground. */
export function bakeLamps(groundY: (x: number, z: number) => number) {
  const d = new Uint8Array(SIZE * SIZE * 4),
    px = (2 * HALF) / SIZE,
    cell = (v: number) => Math.min(SIZE - 1, Math.max(0, Math.floor((v + HALF) / px)));
  for (const {x, z, r, high} of lamps)
    for (let j = cell(z - r); j <= cell(z + r); j++)
      for (let i = cell(x - r); i <= cell(x + r); i++) {
        const [u, v] = [(i + 0.5) * px - HALF, (j + 0.5) * px - HALF],
          f = Math.max(0, 1 - ((u - x) ** 2 + (v - z) ** 2) / (r * r)),
          k = 4 * (j * SIZE + i) + +high;
        d[k] = Math.min(255, d[k] + 200 * f * f);
        d[4 * (j * SIZE + i) + 2] = Math.min(255, Math.max(0, ((groundY(u, v) - LOW) / DEEP) * 255));
      }
  const t = new THREE.DataTexture(d, SIZE, SIZE, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  map.value = t;
}
/** What a material with an onBeforeCompile of its own has to call in it, to be lit too. */
export const lit = (sh: {uniforms: Record<string, any>}) =>
  void Object.assign(sh.uniforms, {lampMap: map, lampNight: night, beamMap: beamTex, wideMap: wideTex, beamAt, beamOn});
THREE.Material.prototype.onBeforeCompile = lit;
for (const s of [THREE.ShaderLib.lambert, THREE.ShaderLib.phong]) {
  s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec4 vLamp;\nvoid main() {').replace(
    '#include <fog_vertex>',
    `#include <fog_vertex>
    vec4 lampAt = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      lampAt = instanceMatrix * lampAt;
    #endif
    // they are overhead: what faces up gets the most
    vLamp = vec4((modelMatrix * lampAt).xyz, 0.6 + 0.4 * dot(normalize(transformedNormal), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));`
  );
  s.fragmentShader = s.fragmentShader
    .replace(
      'void main() {',
      'varying vec4 vLamp;\nuniform sampler2D lampMap;\nuniform float lampNight;\nuniform sampler2D beamMap;\nuniform sampler2D wideMap;\nuniform vec3 beamAt;\nuniform float beamOn;\nvoid main() {'
    )
    .replace(
      '#include <envmap_fragment>',
      `if (lampNight > 0.0) {
        vec4 lamp = texture2D(lampMap, vLamp.xz / ${(2 * HALF).toFixed(1)} + 0.5);
        float up = vLamp.y - lamp.b * ${DEEP.toFixed(1)} - ${LOW.toFixed(1)};
        float shine = lamp.r * (1.0 - smoothstep(1.45, 1.55, up)) + lamp.g * (1.0 - smoothstep(5.0, 7.5, up));
        outgoingLight += diffuseColor.rgb * vec3(1.0, 0.86, 0.63) * shine * vLamp.w * lampNight * 1.5;
      }
      if (beamOn > 0.0) {
        // a side takes the light there is in front of it: the back of a wall stays dark
        vec3 out3 = cross(dFdx(vLamp.xyz), dFdy(vLamp.xyz));
        out3 /= max(length(out3), 1e-9);
        vec2 spot = vLamp.xz + out3.xz * clamp(beamAt.z / 512.0, 0.6, 1.2);
        vec2 at = (spot - beamAt.xy) / beamAt.z, all = spot / ${HALF.toFixed(1)};
        float in1 = 1.0 - smoothstep(0.8, 1.0, max(abs(at.x), abs(at.y))), in2 = step(max(abs(all.x), abs(all.y)), 1.0);
        float beam = mix(texture2D(wideMap, all * 0.5 + 0.5).r * in2, texture2D(beamMap, at * 0.5 + 0.5).r, in1);
        // they hang low: little above the height of a car
        outgoingLight += diffuseColor.rgb * vec3(1.0, 0.84, 0.52) * beam * beamOn * 1.7
          * (1.0 - smoothstep(0.1, 1.2, vLamp.y));
      }
      #include <envmap_fragment>`
    );
}
