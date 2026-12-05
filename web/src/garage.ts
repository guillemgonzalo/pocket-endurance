/* New game: the top class car (GTP) turning slowly on a turntable, under the "New team" card. Low-poly, built here */
import * as THREE from 'three';
import {CLASSES} from './data';
import {renderer} from './track';

const scene = new THREE.Scene(),
  cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100),
  car = new THREE.Group(),
  BG = 0x0d1117;
scene.background = new THREE.Color(BG);
scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x20242c, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 0.9);
key.position.set(-4, 7, 5);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
Object.assign(key.shadow.camera, {left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20});
scene.add(key);

const mat = (color: number | string) => new THREE.MeshLambertMaterial({color}),
  body = mat(CLASSES.GTP.col),
  dark = mat(0x15181d),
  glass = mat(0x2b3440);
function side(xy: number[], width: number, m: THREE.Material) {
  // side profile x0, y0, x1, y1… (x along the car, y up, metres) extruded across the car, centred
  const s = new THREE.Shape(xy.filter((_, i) => !(i % 2)).map((x, i) => new THREE.Vector2(x, xy[2 * i + 1]))),
    g = new THREE.ExtrudeGeometry(s, {depth: width, bevelEnabled: false});
  g.translate(0, 0, -width / 2);
  const o = new THREE.Mesh(g, m);
  o.castShadow = true;
  car.add(o);
  return o;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z);
  o.castShadow = true;
  car.add(o);
}
// hybrid prototype, ≈ 5.1 × 2.0 m: low nose, fenders over the wheels, closed cockpit, fin and a wide rear wing
side([-2.55, 0.12, 2.55, 0.12, 2.55, 0.55, 1.2, 0.72, -1.7, 0.78, -2.55, 0.42], 1.98, body); // floor and sidepods
side([-2.5, 0.4, -1.2, 0.95, -0.7, 0.95, -0.2, 0.62, 0.7, 0.62, 1.2, 0.92, 1.75, 0.92, 2.5, 0.6, 2.5, 0.4], 2.0, body); // fenders
side([-1.6, 0.7, -0.35, 1.12, 0.55, 1.12, 1.9, 0.75, 1.9, 0.6, -1.6, 0.6], 0.95, body); // engine cover and cockpit
side([-1.25, 0.82, -0.45, 1.14, -0.1, 1.15, -0.1, 0.8], 0.82, glass); // windscreen
side([0.1, 1.12, 2.25, 1.08, 2.25, 0.75, 1.2, 0.8], 0.04, body); // shark fin
box(0.38, 0.04, 2.0, 2.3, 1.12, 0, dark); // rear wing
for (const z of [-0.99, 0.99]) box(0.6, 0.4, 0.03, 2.3, 1.0, z, dark); // endplates
for (const z of [-0.3, 0.3]) box(0.08, 0.4, 0.04, 2.25, 0.88, z, dark); // pylons
const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.32, 14);
wheel.rotateX(Math.PI / 2);
for (const x of [-1.5, 1.45])
  for (const z of [-0.86, 0.86]) {
    const w = new THREE.Mesh(wheel, dark);
    w.position.set(x, 0.36, z);
    w.castShadow = true;
    car.add(w);
  }
scene.add(car);
const plate = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.08, 48), mat(0x1c222b)); // turntable
plate.position.y = -0.04;
plate.receiveShadow = true;
scene.add(plate);

export function frameGarage(dt: number) {
  car.rotation.y += dt * 0.25; // slow turn
  plate.rotation.y = car.rotation.y;
  cam.aspect = innerWidth / innerHeight;
  const d = 14 * Math.min(1.6, Math.max(1, 1.3 / cam.aspect)); // narrow screens: further back so the car fits
  cam.position.set(0, (3.6 * d) / 14, d);
  cam.lookAt(0, (-1.6 * d) / 14, 0); // car in the upper half, the card below
  cam.updateProjectionMatrix();
  renderer.setClearColor(BG);
  renderer.render(scene, cam);
}
