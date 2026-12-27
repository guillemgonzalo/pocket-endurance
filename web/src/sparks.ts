import * as THREE from 'three';

/** Sparks from the floor of a car: short streaks that fly back, fall and go out. */
export function sparks(max = 400) {
  const geo = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(new Float32Array(max * 6), 3)
    ),
    mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({color: 0xffb347, depthWrite: false, fog: false})),
    live: number[][] = []; // x, y, z, speed of each, s left
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    /** n more at a point, from a car moving at (vx, vz) units/s. */
    add(n: number, x: number, y: number, z: number, vx: number, vz: number) {
      for (let i = 0; i < n && live.length < max; i++) {
        const k = 0.3 + Math.random() * 0.5, // they lose speed at once: from the car they fly back
          side = (Math.random() - 0.5) * 0.12;
        live.push([
          x + (Math.random() - 0.5) * 0.3,
          y,
          z + (Math.random() - 0.5) * 0.3,
          vx * k - vz * side,
          0.5 + Math.random() * 2.5,
          vz * k + vx * side,
          0.2 + Math.random() * 0.5
        ]);
      }
    },
    move(dt: number, floor: number) {
      const a = geo.attributes.position as THREE.BufferAttribute;
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i];
        p[4] -= 6 * dt;
        for (let j = 0; j < 3; j++) p[j] += p[j + 3] * dt;
        if (p[1] < floor) [p[1], p[4]] = [floor, -p[4] * 0.4];
        if ((p[6] -= dt) <= 0) live.splice(i, 1);
      }
      live.forEach(([x, y, z, vx, vy, vz], i) => {
        a.setXYZ(i * 2, x, y, z);
        a.setXYZ(i * 2 + 1, x - vx * 0.02, y - vy * 0.02, z - vz * 0.02);
      });
      geo.setDrawRange(0, live.length * 2);
      mesh.visible = live.length > 0;
      a.needsUpdate = true;
    }
  };
}
