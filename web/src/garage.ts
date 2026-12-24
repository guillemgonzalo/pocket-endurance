/* Garage: a car turning slowly on a turntable. New game: the GTP under the "New team" card; Class step: your chassis
   beside the side panel */
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader';
import {$, CLASSES, LIVERIES, chassisOf} from './data';
import {G, intro} from './save';
import {GFX, MODEL, renderer, rollWheels} from './track';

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

// the car is the track's glTF model (track.ts MODEL) back at its real size in metres: on New team the GTP in its class
// colour, on the Class step your chassis in your livery. "body" takes that colour, the rest keeps the track materials
const paint = new THREE.MeshLambertMaterial();
let shown = '';
const wanted = () => (G.garage === 'truck' ? 'truck' : intro() ? 'gtp' : chassisOf(G).file);
// GARAGE: the trip truck too, its cab in the truck colour, shrunk to fit the turntable
const TRUCK: Record<string, THREE.Object3D> = {};
new GLTFLoader().load('models/vehicles/casual/truck.glb', gl => {
  const m = gl.scene;
  m.traverse(o => {
    if (!(o instanceof THREE.Mesh) || o.material instanceof THREE.MeshBasicMaterial) return;
    const t = o.material as THREE.MeshStandardMaterial;
    if (t.name === 'cab') o.userData.body = true;
    else o.material = new THREE.MeshLambertMaterial({color: t.color});
    o.castShadow = true;
  });
  const b = new THREE.Box3().setFromObject(m),
    c = b.getCenter(new THREE.Vector3()),
    g = new THREE.Group(); // centred on the turntable
  m.position.set(-c.x, -b.min.y, -c.z);
  g.add(m);
  g.userData.fit = Math.min(1, 6.2 / Math.max(b.max.x - b.min.x, b.max.z - b.min.z));
  TRUCK.truck = g;
});
const model = (f: string) => MODEL[f] || TRUCK[f];
export const garageReady = () => !!model(wanted());
function swapCar() {
  const f = wanted();
  paint.color.set(intro() ? CLASSES.GTP.col : LIVERIES[G.livery].c);
  if (f === shown || !model(f)) return;
  car.clear();
  const m = model(f).clone();
  m.scale.setScalar(m.userData.fit || 1);
  m.position.set(0, 0, 0);
  m.rotation.set(0, 0, 0);
  m.traverse(o => o.userData.body && ((o as THREE.Mesh).material = paint));
  car.add(m);
  shown = f;
}
scene.add(car);
// turntable = a disc of road: asphalt with lane lines that slide under the car, as if it drove straight ahead
const road = (() => {
  const c = document.createElement('canvas'),
    x = c.getContext('2d')!,
    S = 256,
    m = S / 6.8; // px per metre over the 6.8 m disc
  c.width = c.height = S;
  x.fillStyle = '#2a2d31';
  x.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const g = 34 + Math.random() * 22;
    x.fillStyle = `rgb(${g},${g},${g + 3})`;
    x.fillRect(Math.random() * S, Math.random() * S, 2, 2);
  }
  x.fillStyle = '#d8d8d0';
  for (const e of [-1, 1]) {
    x.fillRect(S / 2 + e * 2.9 * m - 0.07 * m, 0, 0.14 * m, S); // edge lines
    for (let y = 0; y < S; y += S / 2) x.fillRect(S / 2 + e * 1.75 * m - 0.06 * m, y, 0.12 * m, S / 4); // dashed lanes
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  return t;
})();
const plate = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.08, 48), [
  new THREE.MeshLambertMaterial({color: 0x1c222b}),
  new THREE.MeshLambertMaterial({map: road}),
  new THREE.MeshLambertMaterial({color: 0x1c222b})
]); // side, top, bottom
plate.position.y = -0.04;
plate.receiveShadow = true;
scene.add(plate);

// Class step: drag turns the car (and tilts the view), wheel or pinch zooms; it starts turning again after a few seconds
let pitch = 0.25,
  zoom = 1,
  idle = 0;
export function garageDrag(dx: number, dy: number) {
  car.rotation.y += dx * 0.01;
  pitch = Math.min(1.3, Math.max(0.03, pitch + dy * 0.006));
  idle = 4;
}
export function garageZoom(f: number) {
  zoom = Math.min(1.6, Math.max(0.6, zoom / f));
  idle = 4;
}
export function frameGarage(dt: number) {
  key.castShadow = GFX.shadows;
  swapCar();
  if (intro()) ((pitch = 0.25), (zoom = 1)); // New team keeps its fixed view
  if ((idle -= dt) < 0) car.rotation.y += dt * 0.25; // slow turn
  plate.rotation.y = car.rotation.y;
  road.offset.y -= dt * 1.2; // cap v runs along the car's x (front at −x): the road slides back under it
  if (car.children[0]) rollWheels(car.children[0], dt * 1.2 * 6.8); // and the wheels roll over it
  cam.aspect = innerWidth / innerHeight;
  const d = 14 * Math.min(1.6, Math.max(1, 1.3 / cam.aspect)); // narrow screens: further back so the car fits
  const D = d * 1.03 * zoom; // 1.03 × d at pitch 0.25: the New team framing
  cam.position.set(0, D * Math.sin(pitch), D * Math.cos(pitch));
  cam.lookAt(0, intro() ? (-1.6 * d) / 14 : 0.4, 0); // New team: car in the upper half, the card below
  // Class: the car centred in the space the side panel leaves (left of it, or above it on phones)
  const r = $('side').getBoundingClientRect(),
    open = !intro() && r.width > 0,
    right = r.left > 0;
  cam.setViewOffset(
    innerWidth,
    innerHeight,
    open && right ? (innerWidth - r.left) / 2 : 0,
    open && !right ? (innerHeight - r.top) / 2 : 0,
    innerWidth,
    innerHeight
  );
  cam.updateProjectionMatrix();
  renderer.setClearColor(BG);
  renderer.render(scene, cam);
}
