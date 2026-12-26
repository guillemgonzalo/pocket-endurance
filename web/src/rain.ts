import * as THREE from 'three';

/** Rain or snow around a camera, for one scene: streaks in a box that moves with the camera and falls through it. */
export function shower(max = 4000) {
  const geo = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(new Float32Array(max * 6), 3)
    ),
    at = Float32Array.from({length: max * 3}, () => Math.random() * 1e4), // (spread: wrapped into the box)
    mat = new THREE.LineBasicMaterial({transparent: true, depthWrite: false, fog: false}),
    drops = new THREE.LineSegments(geo, mat);
  drops.frustumCulled = false;
  drops.visible = false;
  return {
    drops,
    /** dt seconds later: B = half the box's side, wet = 0-1 how many drops, dim = 0-1 how bright they are. */
    fall(c: THREE.Vector3, B: number, dt: number, wet: number, {snow = false, dim = 1} = {}) {
      drops.visible = wet > 0;
      if (!drops.visible) return;
      const a = geo.attributes.position as THREE.BufferAttribute,
        L = (snow ? 0.01 : 0.045) * B, // streak length
        vy = (snow ? 0.15 : 1.5) * B * dt,
        n = Math.round(max * Math.min(1, wet)),
        w = (u: number) => ((((u + B) % (2 * B)) + 2 * B) % (2 * B)) - B;
      geo.setDrawRange(0, n * 2);
      mat.color.set(snow ? 0xffffff : 0xc3c9cf).multiplyScalar(dim);
      mat.opacity = snow ? 0.9 : 0.38;
      for (let i = 0; i < n; i++) {
        const x = w(at[i * 3] - c.x),
          y = w(at[i * 3 + 1] - c.y - vy),
          z = w(at[i * 3 + 2] - c.z),
          l = Math.hypot(x, y, z) < B * 0.35 ? 0 : L; // right at the lens a streak would cross the screen
        at[i * 3] = c.x + x;
        at[i * 3 + 1] = c.y + y;
        at[i * 3 + 2] = c.z + z;
        a.setXYZ(i * 2, c.x + x, c.y + y, c.z + z);
        a.setXYZ(i * 2 + 1, c.x + x + l * 0.12, c.y + y + l, c.z + z);
      }
      a.needsUpdate = true;
    }
  };
}
