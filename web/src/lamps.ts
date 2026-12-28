import * as THREE from 'three';
/* ================= light of the lamps at night: a map of the circuit seen from above, that every material looks up ================= */
const HALF = 420, // units from the centre to the edge of the map: the whole circuit
  SIZE = 1024, // texels a side, ≈ 1.3 m each
  [LOW, DEEP] = [-4, 8]; // units: the lowest ground the map can tell, and how much higher it goes
type Lamp = {x: number; z: number; r: number; high: boolean};
const lamps: Lamp[] = [],
  map = {value: null as THREE.DataTexture | null},
  night = {value: 0};
/** A lamp over (x, z) that lights r units around. high = on a mast: it lights whatever is under some 9 m, not under 2.5. */
export const lamp = (x: number, z: number, r: number, high = false) => void lamps.push({x, z, r, high});
/** How much they light, 0 to 1. Only for the circuit: 0 in any other view. */
export const setLamps = (k: number) => void (night.value = k);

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
  void Object.assign(sh.uniforms, {lampMap: map, lampNight: night});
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
      'varying vec4 vLamp;\nuniform sampler2D lampMap;\nuniform float lampNight;\nvoid main() {'
    )
    .replace(
      '#include <envmap_fragment>',
      `if (lampNight > 0.0) {
        vec4 lamp = texture2D(lampMap, vLamp.xz / ${(2 * HALF).toFixed(1)} + 0.5);
        float up = vLamp.y - lamp.b * ${DEEP.toFixed(1)} - ${LOW.toFixed(1)};
        float shine = lamp.r * (1.0 - smoothstep(1.45, 1.55, up)) + lamp.g * (1.0 - smoothstep(5.0, 7.5, up));
        outgoingLight += diffuseColor.rgb * vec3(1.0, 0.86, 0.63) * shine * vLamp.w * lampNight * 1.5;
      }
      #include <envmap_fragment>`
    );
}
