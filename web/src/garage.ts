/* New game: the top class car (GTP, web/public/models/gtp.glb) turning slowly on a turntable, under the "New team" card */
import * as THREE from 'three';
import {CLASSES} from './data';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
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

// the car is a glTF file (Blender: File › Import/Export › glTF 2.0, .glb). Materials count by name: "body" takes the
// class colour, unlit ones (emission only) stay as lights, the rest keep their colour; everything gets the flat look
let loaded = false;
export const garageReady = () => loaded;
new GLTFLoader().load('models/gtp.glb', g => {
  g.scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    if (!(m instanceof THREE.MeshBasicMaterial))
      o.material = new THREE.MeshLambertMaterial({color: m.name === 'body' ? CLASSES.GTP.col : m.color, side: m.side}); // thin panels (wing endplates) are double sided
    o.castShadow = true;
  });
  car.add(g.scene);
  loaded = true;
});
scene.add(car);
const plate = new THREE.Mesh(
  new THREE.CylinderGeometry(3.4, 3.4, 0.08, 48),
  new THREE.MeshLambertMaterial({color: 0x1c222b})
); // turntable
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
