import * as THREE from 'three';
import './update';
import {revive} from './race';
import {TURN, keep, kept, storeCams} from './cams';
import {$, DRIVERS, ICON, KITS, PRESETS, RACE, STEPS, plan} from './data';
import {
  G,
  canStep,
  showroom,
  MULT,
  R,
  duskF,
  nightF,
  persistState,
  raceMs,
  save,
  sebHour,
  setCatchup,
  setR,
  wkNow
} from './save';
import {markBase, miniSVG, ringSVG, renderIcons, renderRaceUI, renderSide, renderTL, setBase} from './ui';
import {raining, startRace, step, tickPrompt, tickTrip, tickWeekend} from './sim';
import {
  GROUND,
  N,
  PTS,
  SUN_DIR,
  TER,
  TVS,
  inStill,
  stillAt,
  sees,
  shotAt,
  smooth,
  buildCars,
  cam,
  carObjs,
  placeCars,
  showDots,
  classMat,
  fog,
  GFX,
  groundY,
  hemi,
  playerMat,
  preview,
  renderer,
  resize,
  sky,
  sun,
  tmpV0,
  track,
  VIS,
  WRECK,
  headlights,
  shade,
  MARKS,
  lineOf,
  arcAt,
  MODEL
} from './track';
import {chassisOf, partsOf, spread} from './rules';
import {FLOODS, lightUp, yours} from './crowd';
import {drawBeams, glare, setLamps} from './lamps';
import {PANELS, flagLights} from './lights';
import {SND, frameSound, soundNow} from './sound';
import {dashNow, frameDash} from './dash';
import {crews, pits, yards} from './pitcrew';
import {
  AMAX,
  AMIN,
  moveAerial,
  buildMap,
  clampN,
  drag,
  drawRoute,
  earthReady,
  frameGlobe,
  keepGlobe,
  paintEarth,
  renderMapUI,
  restoreGlobe
} from './globe';
import {frameGarage, garageReady} from './garage'; // after track and globe: it uses their renderer
import {
  O,
  cars as traffic,
  chunks,
  frameSite,
  keepSite,
  siteReady,
  siteSpot,
  siteView,
  cam as siteCam,
  skies,
  truck,
  wholes
} from './site';
import {shower} from './rain';
import {frameRouteMap, routeMapOn, routeMapReady} from './routemap';
/* ================= loop ================= */
export const skyK = new THREE.Color(255 / 0x8f, 255 / 0xc3, 255 / 0xe8),
  skyDay = new THREE.Color(0x8fc3e8),
  skyDusk = new THREE.Color(0xf09a5a),
  skyNight = new THREE.Color(0x0c1330);
const wetSky = shower(3000);
track.add(wetSky.drops);
let wet = 0; // how hard it rains on the circuit (0-1), easing in and out
const skyRain = new THREE.Color(0x7b8794),
  tmpC = new THREE.Color();
/** Each view's first framing. */
const CHASE0 = {yaw: 0, pitch: 0.32, dist: 20, spin: 0, own: false},
  AERIAL0 = {ax: 0, az: 0, ah: 1150, ayaw: Math.PI / 2, apitch: 0.95},
  TV0 = {yaw: 0, pitch: 0, zoom: 1, own: false};
export const TV_ZOOM = [0.05, 4];
/** The circuit's cameras, where the player left them. spin: how far CHASE has turned by itself off the race, until the
    player turns it (own). tv: 0 = the broadcast, cutting from tower to tower with your car; −1 = the same with pictures
    that stand still, your car going through them; n = always tower n,
    which stays where the player leaves it. */
export const VC = {
    tv: 0,
    tvs: [TV0, ...TVS].map(() => ({...TV0})),
    ...CHASE0,
    ...AERIAL0
  },
  tmpV = new THREE.Vector3();
export const tvOf = () => VC.tvs[VC.tv] || TV0;
/** The TV picture: tower, aim, field of view (degrees), whether it follows the car and for how long (s) it has been on
    this tower and following or not; off: what is left of the last aim, so that it turns to the new one in a second; still: the shape of the
    screen a still picture was made for, 0 = it is not one. */
const pic = {i: -1, a: 0, p: 0, f: 30, on: false, shot: 0, t: 0, off: [0, 0, 0], still: 0};
const turnTo = (a: number) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
/** Points the TV camera at the car at `me`, or where the player left it. */
function aimTV(me: {x: number; z: number; h: number}, dt: number) {
  const o = tvOf();
  pic.shot += dt;
  pic.t += dt;
  if (VC.tv < 0) {
    // a still picture until your car leaves it (the side panel covers part of the screen)
    const asp = Math.max(0.5, (innerWidth - 2 * (cam.view?.enabled ? cam.view.offsetX : 0)) / innerHeight);
    if (
      pic.still !== asp ||
      inStill(pic, me.x, me.z, asp).some(e => Math.abs(e) > 0.97) ||
      (pic.t > 1 && !sees(TVS[pic.i], me.x, me.z)) // (a post hides it only for a moment)
    ) {
      Object.assign(pic, stillAt(me.x, me.z, asp), {on: false, shot: 0, t: 0, off: [0, 0, 0], still: asp});
    }
    return lookTV();
  }
  pic.still = 0;
  const i = VC.tv ? VC.tv - 1 : pic.i < 0 || pic.shot > 2 ? shotAt(me.x, me.z) : pic.i,
    s = TVS[i],
    cut = i !== pic.i,
    d = Math.hypot(me.x - s.x, me.z - s.z),
    on = !VC.tv, // a tower the player picks never moves by itself
    x = me.x + Math.cos(me.h) * 1.5, // a little ahead of the car
    z = me.z + Math.sin(me.h) * 1.5;
  const a = on ? Math.atan2(z - s.z, x - s.x) : s.yaw + o.yaw,
    p = on ? Math.atan2(groundY(me.x, me.z) + 0.6 - s.y, d) : s.pitch + o.pitch,
    f = clampN((on ? (2 * Math.atan(5.5 / d) * 180) / Math.PI : 30) * o.zoom, 1.5, 60); // 11 units tall at the car
  if (cut || VC.tv) pic.off = [0, 0, 0];
  else if (on !== pic.on) pic.off = [turnTo(pic.a - a), pic.p - p, Math.log(pic.f / f)];
  if (cut) pic.shot = 0;
  if (cut || on !== pic.on) pic.t = 0;
  const left = 1 - smooth(Math.min(1, pic.t));
  Object.assign(pic, {
    i,
    on,
    a: a + pic.off[0] * left,
    p: p + pic.off[1] * left,
    f: f * Math.exp(pic.off[2] * left)
  });
  lookTV();
}
function lookTV() {
  const s = TVS[pic.i];
  cam.position.set(s.x, s.y, s.z);
  cam.lookAt(s.x + Math.cos(pic.p) * Math.cos(pic.a), s.y + Math.sin(pic.p), s.z + Math.cos(pic.p) * Math.sin(pic.a));
  cam.fov = pic.f;
}
/** The player takes the tower on screen: from now on it stays where they leave it. */
export function holdTV() {
  if (!tvOf().own && pic.i >= 0) {
    const s = TVS[pic.i];
    VC.tv = pic.i + 1;
    Object.assign(tvOf(), {yaw: turnTo(pic.a - s.yaw), pitch: pic.p - s.pitch, zoom: pic.f / 30, own: true});
    renderVM();
  }
  return tvOf();
}
const VIEWS = ['map', 'aerial', 'chase', 'tv'];
function keepCams() {
  keep('view', [VIEWS.indexOf(G.cam)]);
  keep('chase', [VC.yaw, VC.pitch, VC.dist, +VC.own]);
  keep('aerial', [VC.ax, VC.az, VC.ah, VC.ayaw, VC.apitch]);
  keep('tv', [VC.tv]);
  // with its tower: a framing from a tower that has moved since is no use
  VC.tvs.forEach((c, i) => keep(`tv${i}`, [TVS[i - 1]?.x ?? 0, TVS[i - 1]?.z ?? 0, c.yaw, c.pitch, c.zoom, +c.own]));
  keepGlobe();
  keepSite();
  storeCams();
}
/** Puts them back; true when the view itself was saved. */
function restoreCams() {
  const far = [-TER.far, TER.far],
    c = kept('chase', [TURN, [0.05, 1.45], [3, 400], [0, 1]]),
    a = kept('aerial', [far, far, [AMIN, AMAX], TURN, [0.12, 1.5]]),
    v = kept('view', [[0, VIEWS.length - 1]]);
  if (c) Object.assign(VC, {yaw: c[0], pitch: c[1], dist: c[2], own: !!c[3]});
  if (a) Object.assign(VC, {ax: a[0], az: a[1], ah: a[2], ayaw: a[3], apitch: a[4]});
  VC.tv = kept('tv', [[-1, TVS.length]])?.[0]! | 0;
  VC.tvs.forEach((o, i) => {
    const near = (n = 0) => [n - 1, n + 1],
      t = kept(`tv${i}`, [near(TVS[i - 1]?.x), near(TVS[i - 1]?.z), TURN, [-0.8, 0.6], TV_ZOOM, [0, 1]]);
    if (t) Object.assign(o, {yaw: t[2], pitch: t[3], zoom: t[4], own: !!t[5]});
  });
  restoreGlobe();
  if (v) G.cam = VIEWS[v[0]] || G.cam;
  return !!v;
}
let planT = 0; // circuit camera
{
  let sx = 0,
    sz = 0;
  for (const p of PTS) {
    sx += p.x;
    sz += p.z;
  }
  VC.ax = AERIAL0.ax = sx / N;
  VC.az = AERIAL0.az = sz / N;
}
let lastF = performance.now(),
  uiT = 0,
  saveT = 0;
track.add(glare);
let beam = 0; // how much their light shows on the ground: at night and in the rain (they are always on)
function lighting(ms: number, rain: boolean) {
  const h = sebHour(ms),
    night = Math.min(1, Math.max(0, nightF(h))),
    dusk = Math.min(1, Math.max(0, duskF(h)));
  tmpC.copy(skyDay).lerp(skyDusk, dusk).lerp(skyNight, night);
  if (rain) tmpC.lerp(skyRain, 0.55 * (1 - night));
  renderer.setClearColor(tmpC);
  fog.color.copy(tmpC);
  sky.material.color.copy(tmpC).multiply(skyK);
  const fk = G.cam === 'aerial' ? Math.max(1, VC.ah / 350) : 1;
  fog.near = (rain ? 120 : 350) * fk;
  fog.far = (rain ? 700 : 1500 - night * 500) * fk;
  sun.intensity = 1 - night * 0.85 - (rain ? 0.4 : 0);
  hemi.intensity = 0.65 - night * 0.3;
  sun.color.set(dusk > 0.2 && night < 0.8 ? 0xffc08a : 0xffffff);
  for (const m of Object.values(classMat)) m.emissive.set(m.color).multiplyScalar(night * 0.12);
  playerMat.emissive.set(playerMat.color).multiplyScalar(night * 0.12);
  lightUp(night);
  beam = Math.max(night, rain ? 0.4 : 0);
  flagLights(performance.now());
}
function fitSun(me: {x: number; z: number} | null) {
  // the shadow covers what the camera sees: centred where the view hits the ground, sized by distance; the fine one goes
  // round your car, or in AERIAL round the middle of the view
  const d = cam.getWorldDirection(tmpV0),
    t = Math.min(d.y < -0.05 ? -cam.position.y / d.y : 300, 900),
    S = Math.min(Math.max(t * 0.7, 80), 700),
    at = new THREE.Vector3().copy(cam.position).addScaledVector(d, t * 0.8),
    close = G.cam !== 'aerial' && me;
  shade(
    SUN_DIR,
    at,
    S,
    close ? new THREE.Vector3(me.x, 0, me.z) : new THREE.Vector3().copy(cam.position).addScaledVector(d, t),
    close ? 20 : Math.max(20, S * 0.3)
  );
  sky.position.copy(cam.position);
  drawBeams(
    renderer,
    headlights(),
    beam,
    at.x,
    at.z,
    S * 1.5,
    carObjs.flatMap(({g}) => (g.visible ? [g] : []))
  );
}
let chaseAt = {x: 0, z: 0}; // where the car was on the last CHASE frame
export function viewOffset(c: THREE.PerspectiveCamera) {
  const side = $('side'),
    open = !side.hidden && !side.classList.contains('intro'), // the intro card floats over the middle
    wide = innerWidth > 760;
  const ox = open && wide ? side.offsetWidth / 2 : 0,
    oy = open && !wide ? side.offsetHeight / 2 : 0;
  if (ox || oy) c.setViewOffset(innerWidth, innerHeight, ox, oy, innerWidth, innerHeight);
  else c.clearViewOffset();
}
const LOAD_MS = 1000,
  LOAD_MAX = 8000,
  ROUTE_MAX = 30000, // the close route map: Overture's tiles take a while the first time
  SITE_MAX = 90000; // the city map waits for everything to the horizon: its chunks fall back to bare land on errors
let loadKey = '',
  loadT = 0; // loadT: when the loading screen came up, 0 = hidden
const FPS = 60;
let nextF = 0, // when the next frame is due, ms
  fpsN = 0,
  fpsT = 0;
function frame(now: number) {
  // at most 60 frames a second (a 120 Hz screen would draw twice as many for nothing): each frame due 1/60 s after
  // the last one was due, so a 90 or 100 Hz screen still averages 60, not every other refresh (1 ms early is on time)
  if (now < nextF - 1) return requestAnimationFrame(frame);
  nextF = Math.max(nextF + 1000 / FPS, now - 1000 / FPS);
  const dt = Math.min(0.1, (now - lastF) / 1000);
  lastF = now;
  // the frame-rate counter (Options → Show FPS): frames drawn over the last half second
  fpsN++;
  if (now - fpsT > 500) {
    const el = $('fps');
    el.hidden = !GFX.fps;
    if (GFX.fps) el.textContent = `${Math.round((fpsN * 1000) / (now - fpsT))} FPS`;
    fpsN = 0;
    fpsT = now;
  }
  if (G.phase === 'race' && R && !R.done) {
    const target = Math.min(RACE, ((Date.now() - R.startMs) / 1000) * MULT());
    let n = 0;
    while (R.t < target - 1e-6 && !R.done && n++ < 400) step(Math.min(10, target - R.t));
  }
  if (now - saveT > 5000) {
    saveT = now;
    keepCams();
    if (G.phase === 'race' || G.phase === 'trip') persistState();
  }
  if (G.phase === 'trip') tickTrip(dt);
  if (G.phase === 'arrived') tickWeekend();
  tickPrompt();
  const rm = !showroom() && !siteView() && routeMapOn();
  if ($('rmap').hidden === rm) $('rmap').hidden = !rm;
  setLamps(0); // lighting() turns them on, in the circuit only
  if (showroom()) {
    $('tags').innerHTML = '';
    drawRoute(); // clears the globe's route
    frameGarage(dt);
  } else if (siteView()) {
    drawRoute(); // clears the globe's route
    frameSite();
  } else if (routeMapOn()) {
    $('mapui').hidden = true;
    frameRouteMap(dt);
  } else if (G.view === 'globe') {
    frameGlobe(dt);
  } else {
    $('tags').innerHTML = '';
    drawRoute();
    lighting(R ? raceMs(R.t) : wkNow(), R ? raining(R.t) : false);
    carObjs.forEach(({g, c}) => (g.visible = !c.me || (G.phase !== 'paddock' && G.phase !== 'trip')));
    const me: any = placeCars(dt);
    yours();
    crews(dt);
    showDots(G.cam === 'aerial' && VC.ah > 300);
    if (G.cam === 'aerial' || !me) {
      // orbit around the circuit centre: left = rotate, right or W A S D = pan, wheel = distance
      moveAerial(dt);
      const a = VC.ayaw,
        tB = clampN((VC.ah - 1200) / (AMAX - 1200), 0, 1),
        p = VC.apitch + (1.5 - VC.apitch) * tB * tB * (3 - 2 * tB),
        d = VC.ah,
        low = groundY(VC.ax, VC.az) * clampN((60 - d) / 40, 0, 1), // up close it looks at the ground there is
        want = tmpV.set(
          VC.ax + Math.cos(a) * Math.cos(p) * d,
          low + Math.sin(p) * d,
          VC.az + Math.sin(a) * Math.cos(p) * d
        );
      want.y = Math.max(want.y, groundY(want.x, want.z) + 1); // never under a bank
      if (cam.position.distanceTo(want) > 3000) cam.position.copy(want);
      else cam.position.lerp(want, drag ? 0.5 : 0.2);
      cam.lookAt(VC.ax, low, VC.az);
    } else if (G.cam === 'tv') {
      aimTV(me, dt);
    } else {
      // chase: behind the car; drag = orbit, wheel = distance. In the paddock it rotates by itself
      // until the player turns it
      if (G.phase === 'race') VC.spin = 0;
      else if (!VC.own && !drag) VC.spin += dt * 0.05;
      const a = me.h + Math.PI + VC.yaw + VC.spin,
        d = VC.dist,
        up = Math.min(1, 0.4 + d * 0.03), // aim: the middle of the car up close
        go = Math.max(0, 1 - d / 20), // up close the camera goes with the car: trailing it would undo the zoom
        want = tmpV.set(
          me.x + Math.cos(a) * Math.cos(VC.pitch) * d,
          groundY(me.x, me.z) + up + Math.sin(VC.pitch) * d,
          me.z + Math.sin(a) * Math.cos(VC.pitch) * d
        );
      cam.position.x += (me.x - chaseAt.x) * go;
      cam.position.z += (me.z - chaseAt.z) * go;
      chaseAt = {x: me.x, z: me.z};
      if (cam.position.distanceTo(want) > 160) cam.position.copy(want);
      else cam.position.lerp(want, drag ? 0.5 : 0.15);
      cam.lookAt(me.x, groundY(me.x, me.z) + up, me.z);
    }
    if (G.cam === 'map') {
      if (now - planT > 120) {
        planT = now;
        $('plan').innerHTML = G.ring ? ringSVG(R ? R.cars : preview) : miniSVG(R ? R.cars : preview, true);
      }
    } else {
      if (G.cam !== 'tv') cam.fov = 55;
      viewOffset(cam);
      fitSun(me);
      wet = clampN(wet + (R && raining(R.t) ? dt : -dt) / 2, 0, 1);
      wetSky.fall(cam.position, 14, dt, wet, {
        dim: 1 - 0.55 * clampN(nightF(sebHour(R ? raceMs(R.t) : wkNow())), 0, 1)
      });
      GROUND.update(cam.position);
      renderer.render(track, cam);
    }
  }
  frameDash(dt);
  frameSound(dt);
  // loading screen when entering a view whose imagery is not there yet (globe, or the circuit's ground; MAP needs none),
  // at least LOAD_MS so it doesn't flicker, at most LOAD_MAX on a slow network (the rest streams in while playing; the
  // city map SITE_MAX: it opens whole);
  // not while moving the camera inside the view (tiles stream in then)
  // the garage (new game) always has one before and after: the car, then the globe
  const key = showroom()
      ? 'garage'
      : siteView()
        ? 'site:' + siteSpot().key
        : routeMapOn()
          ? 'route:' + G.phase + G.leg // the close map of a truck leg opens whole (not on a new airport)
          : G.view === 'globe'
            ? 'globe'
            : G.cam === 'map'
              ? 'map'
              : 'track',
    ready =
      key === 'globe'
        ? earthReady()
        : key === 'garage'
          ? garageReady()
          : key.startsWith('site')
            ? siteReady()
            : key.startsWith('route')
              ? routeMapReady()
              : key === 'map' || GROUND.ready();
  if (key !== loadKey) {
    loadT = ready && key !== 'garage' && loadKey !== 'garage' ? 0 : now;
    loadKey = key;
    $('loadT').textContent =
      key === 'garage'
        ? 'LOADING THE GARAGE'
        : key.startsWith('site')
          ? 'LOADING ' + siteSpot().n.toUpperCase()
          : key.startsWith('route')
            ? 'LOADING THE MAP'
            : key === 'globe'
              ? 'LOADING THE WORLD'
              : 'LOADING SEBRING';
  } else if (
    loadT &&
    now - loadT > (ready ? LOAD_MS : key.startsWith('site') ? SITE_MAX : key.startsWith('route') ? ROUTE_MAX : LOAD_MAX)
  )
    loadT = 0;
  if ($('load').hidden !== !loadT) $('load').hidden = !loadT;
  if (now - uiT > 300) {
    uiT = now;
    if (G.phase === 'race' && R && !R.done) {
      renderRaceUI();
    } else if (G.phase === 'trip') {
      renderTL();
      renderSide();
    } else if (G.phase === 'arrived') renderTL(); // the countdown
  }
  requestAnimationFrame(frame);
}
export function renderVM() {
  // view menu at the bottom centre of the 3D area
  const vm = $('vmenu'),
    side = $('side'),
    wide = innerWidth > 760;
  vm.hidden = G.view !== 'track';
  const sw = !side.hidden && wide ? side.offsetWidth : 0;
  vm.style.left = `calc((100% - ${sw}px) / 2)`;
  // MAP: between the standings tower and the HUD, or under the HUD where that leaves too little
  const race = G.phase === 'race' && wide,
    room = innerWidth - sw,
    tight = race && room < 960;
  $('plan').style.padding = race
    ? `${tight ? 230 : 90}px ${sw + (tight ? 30 : 290)}px ${tight ? 130 : 70}px ${sw && innerWidth <= 1000 ? 30 : 272}px`
    : wide
      ? `90px ${sw + 30}px 70px 30px`
      : '';
  vm.innerHTML =
    [
      ['map', 'MAP'],
      ['aerial', 'AERIAL'],
      ['chase', 'CHASE'],
      ['tv', G.cam === 'tv' ? (VC.tv < 0 ? 'TV FIXED' : VC.tv ? 'TV MANUAL' : 'TV AUTO') : 'TV']
    ]
      .map(([k, t]) => `<button data-vm="${k}" class="${G.cam === k ? 'on' : ''}">${t}</button>`)
      .join('') +
    (G.cam === 'tv' && VC.tv > 0
      ? `<div class="step"><button data-tv="-1" aria-label="Previous camera">◀</button><b aria-label="Camera ${VC.tv} of ${TVS.length}">${VC.tv}</b><button data-tv="1" aria-label="Next camera">▶</button></div>`
      : '') +
    (G.cam === 'map'
      ? `<div class="sub pn">${['LAYOUT', 'CIRCLE'].map((t, i) => `<button data-ring="${i}" class="${+G.ring === i ? 'on' : ''}">${t}</button>`).join('')}</div>`
      : G.cam === 'tv' && VC.tv < 0
        ? ''
        : `<button class="rs" data-reset aria-label="Reset camera" title="Reset camera">${ICON.reset}</button>`);
  const rs = vm.querySelector('[data-reset]');
  if (rs)
    rs.onclick = () =>
      // puts the current camera back to its first framing: nothing else does
      G.cam === 'tv' ? Object.assign(tvOf(), TV0) : Object.assign(VC, G.cam === 'aerial' ? AERIAL0 : CHASE0);
  vm.querySelectorAll('[data-ring]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.ring = b.dataset.ring === '1';
        planT = 0;
        renderVM();
      })
  );
  vm.querySelectorAll('[data-tv]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        VC.tv = ((VC.tv - 1 + Number(b.dataset.tv) + TVS.length) % TVS.length) + 1;
        renderVM();
        vm.querySelector(`[data-tv="${b.dataset.tv}"]`)?.focus(); // it was drawn again: the keyboard stays on it
      })
  );
  vm.querySelectorAll('[data-vm]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        // TV again = the broadcast following your car, with still pictures, or the camera on screen for the player to move
        const k = b.dataset.vm!;
        if (k === 'tv' && G.cam === 'tv') VC.tv = VC.tv > 0 ? 0 : VC.tv < 0 ? pic.i + 1 : -1;
        G.cam = k;
        renderVM();
        if (G.phase === 'race') renderRaceUI(); // the minimap hides in MAP
      })
  );
  $('plan').hidden = G.view !== 'track' || G.cam !== 'map';
}
export function renderAll() {
  renderIcons();
  renderSide();
  renderMapUI();
  renderVM();
  if (G.phase === 'race' && R) renderRaceUI();
  else {
    $('hud').hidden = true;
    renderTL();
  }
}
function restore(viewed: boolean) {
  let st: any = null;
  try {
    st = JSON.parse(localStorage.getItem('pe-state') || 'null');
  } catch (e) {}
  if (!st || !st.G) return;
  const g = st.G;
  Object.assign(G, {
    dev: !!g.dev,
    cls: g.cls || 'GTD',
    car: g.car || 0,
    picks: g.picks || [2, 4, 6],
    livery: g.livery || 0,
    kit: KITS.some(k => k.id === g.kit) ? g.kit : 'full', // they used to be sizes
    preset: PRESETS[g.preset] ? g.preset : 'Balanced',
    arrival: g.arrival || 0,
    extra: g.extra || 0,
    start: g.start || 0,
    wk: g.wk || null,
    step:
      g.step !== 'team' && STEPS.some(x => x[0] === g.step)
        ? g.step
        : !save.team
          ? 'team'
          : save.base?.site
            ? 'class'
            : 'base',
    entered: !!g.entered,
    mode: g.mode || '',
    co: g.co || [],
    rt: g.rt || [],
    apFrom: g.apFrom || '',
    apTo: g.apTo || ''
  });
  if (!canStep(G.step)) G.step = save.team ? 'base' : 'team'; // e.g. a city chosen but the facilities not placed yet
  const OLDT: Record<string, [string, string[]]> = {
    volvo: ['road', ['ridge']],
    actros: ['road', ['north']],
    a330f: ['air', ['ridge', 'skyvault', 'ridge']],
    a300f: ['air', ['ridge', 'meridian', 'ridge']]
  }; // saves from before the transport companies
  if (g.trans && OLDT[g.trans]) [G.mode, G.co] = OLDT[g.trans];
  G.trans = plan();
  const OLD: Record<string, string> = {Velocidad: 'Speed', Equilibrado: 'Balanced', Resistencia: 'Endurance'}; // presets of saves from before the English translation
  if (st.R) for (const c of st.R.cars) c.preset = PRESETS[c.preset] ? c.preset : OLD[c.preset] || 'Balanced';
  if (g.phase === 'race' && st.R) {
    setR(st.R);
    R.me = R.cars.find(c => c.me)!;
    revive(R);
    for (const d of R.me.lineup)
      if (d.night == null)
        Object.assign(
          d,
          DRIVERS.find(x => x.n === d.n)
        ); // a race saved before the skills
    G.phase = 'race';
    G.view = 'track';
  } else if (g.phase === 'results' && st.R) {
    setR(st.R);
    R.me = R.cars.find(c => c.me)!;
    revive(R);
    G.phase = 'results';
    if (!viewed) G.cam = 'aerial';
  } else if ((g.phase === 'trip' || g.phase === 'arrived') && g.trip && G.trans) {
    G.trip = g.trip;
    G.phase = g.phase;
    G.view = g.phase === 'trip' ? 'globe' : 'track';
    setCatchup(true);
    if (G.phase === 'trip') {
      tickTrip(0);
      tickTrip(0);
    }
    tickWeekend(); // with the page closed the sessions run as planned and the race starts at its time
    setCatchup(false);
  }
  // `as string`: tickWeekend() may have moved the phase on
  if ((G.phase as string) === 'race') {
    setCatchup(true);
    const target = Math.min(RACE, ((Date.now() - R.startMs) / 1000) * MULT());
    while (R.t < target - 1e-6 && !R.done) step(Math.min(10, target - R.t));
    setCatchup(false);
    if (R.done) {
      G.phase = 'results';
      G.cam = 'aerial';
    }
  }
}
$('tags').addEventListener('pointerdown', (e: PointerEvent) => {
  const t = (e.target as Element).closest<HTMLElement>('[data-ci]');
  if (t) markBase(Number(t.dataset.ci), false);
});
addEventListener('pagehide', () => {
  persistState();
  keepCams();
});
addEventListener('pe-road', () => {
  // a road route came in: its real km change the transport's prices
  if (G.phase === 'paddock' && G.step === 'transport') {
    G.trans = plan();
    renderAll();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  persistState();
  keepCams();
});
resize();
paintEarth();
buildMap();
restore(restoreCams());
if (G.phase === 'paddock' || G.phase === 'trip') G.view = 'globe';
buildCars();
renderAll();
requestAnimationFrame(frame);
window.PE = {
  partsOf,
  spread,
  chassisOf,
  MODEL,
  G,
  save,
  VC,
  TVS,
  aimTV,
  cam,
  placeCars,
  step,
  VIS,
  PANELS,
  FLOODS,
  pits,
  flagLights,
  SND,
  soundNow,
  dashNow: () => dashNow,
  WRECK,
  headlights,
  drawBeams,
  groundY,
  MARKS,
  crews,
  yards,
  lineOf,
  arcAt,
  startRace,
  tickWeekend,
  renderAll,
  setBase,
  siteO: O,
  chunks,
  wholes,
  skies,
  traffic,
  truck,
  siteCam,
  siteReady,
  renderer,
  get R() {
    return R;
  },
  get cars() {
    return carObjs;
  }
}; // for tests (tests/smoke.mjs) and the console
