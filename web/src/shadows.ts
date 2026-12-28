import * as THREE from 'three';
/* ================= the sun's shadow in two maps: a fine one round what the player looks at, a wide one for the rest ================= */
const FINE = 2048,
  WIDE = 4096,
  DEPTH = 300, // units above and below its middle that the fine one takes in
  UP = new THREE.Vector3(0, 1, 0),
  [X, Y, AT] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
/** Where both maps reach, only the fine one counts: the wide one's big pixels would show round its edges. */
{
  const C = THREE.ShaderChunk,
    swap = (k: 'shadowmask_pars_fragment' | 'lights_fragment_begin', a: string, b: string) => {
      if (!C[k].includes(a)) throw new Error(`shadows: three has changed ${k}`);
      C[k] = C[k].replace(a, b);
    },
    end = C.shadowmap_pars_fragment.lastIndexOf('#endif');
  C.shadowmap_pars_fragment =
    C.shadowmap_pars_fragment.slice(0, end) +
    `#if NUM_DIR_LIGHT_SHADOWS == 2
      #define SUN_SHADOW(i) getShadow(directionalShadowMap[i], directionalLightShadows[i].shadowMapSize, directionalLightShadows[i].shadowBias, directionalLightShadows[i].shadowRadius, vDirectionalShadowCoord[i])
      float sunShadow() {
        vec3 fine = vDirectionalShadowCoord[1].xyz; // orthographic: w = 1
        return all(greaterThan(fine, vec3(0.002))) && all(lessThan(fine, vec3(0.998))) ? SUN_SHADOW(1) : SUN_SHADOW(0);
      }
    #endif
    #endif`;
  swap(
    'shadowmask_pars_fragment', // Lambert materials
    '#if NUM_DIR_LIGHT_SHADOWS > 0',
    `#if NUM_DIR_LIGHT_SHADOWS == 2
      if (receiveShadow) shadow = sunShadow();
    #elif NUM_DIR_LIGHT_SHADOWS > 0`
  );
  swap(
    'lights_fragment_begin', // Phong ones
    '#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )',
    `#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
      if (UNROLLED_LOOP_INDEX == 0 && receiveShadow) directLight.color *= sunShadow();
    #elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )`
  );
}
/** Aims a light's shadow at `at`, `half` units each way, in whole texels: the edges stay put while the camera moves. */
function aim(l: THREE.DirectionalLight, at: THREE.Vector3, dir: THREE.Vector3, half: number, back: number) {
  const px = (2 * half) / l.shadow.mapSize.x,
    c = l.shadow.camera;
  X.crossVectors(UP, dir).normalize();
  Y.crossVectors(dir, X);
  const [x, y] = [at.dot(X), at.dot(Y)];
  l.target.position
    .copy(at)
    .addScaledVector(X, Math.round(x / px) * px - x)
    .addScaledVector(Y, Math.round(y / px) * px - y);
  l.position.copy(l.target.position).addScaledVector(dir, back);
  if (c.right === half) return;
  c.left = c.bottom = -half;
  c.right = c.top = half;
  c.updateProjectionMatrix();
  l.shadow.bias = (-2 * px) / (c.far - c.near); // two texels: more, and shadows come away from what casts them
}
/** Gives `sun` its second map. The light that carries it shines nothing: it is only there for its shadow. */
export function twoShadows(scene: THREE.Scene, sun: THREE.DirectionalLight, far: number) {
  const fine = new THREE.DirectionalLight(0, 0);
  sun.shadow.mapSize.set(WIDE, WIDE);
  fine.shadow.mapSize.set(FINE, FINE);
  Object.assign(sun.shadow.camera, {near: 1, far: 2 * far});
  Object.assign(fine.shadow.camera, {near: 1, far: 2 * DEPTH});
  sun.shadow.autoUpdate = false;
  scene.add(sun, sun.target, fine, fine.target); // in this order: map 0, the wide one, and 1
  let frame = 0;
  /** Each frame: the middle and half the side of the wide map, and of the fine one. dir = towards the sun. */
  return (dir: THREE.Vector3, at: THREE.Vector3, half: number, near: THREE.Vector3, nearHalf: number) => {
    fine.castShadow = sun.castShadow;
    aim(sun, AT.copy(at), dir, half, far);
    aim(fine, AT.copy(near), dir, nearHalf, DEPTH);
    sun.shadow.needsUpdate = frame++ % 3 === 0; // from afar nobody sees it two frames late
  };
}
