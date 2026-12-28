import {R} from './save';
import {TER, VIS, pitNow} from './track';
import {$} from './data';
import {chassisOf} from './rules';
import type {Car} from './race';
import {ENGINES, gearing} from './sound/engines';
/* ================= what a car is doing: gear, revs and pedals, for the engine sound and for the panel of your car ================= */
const M = 1 / TER.scale; // one metre, in units
export type Drive = {gear: number; speed: number; push: number};
/** Gear, revs and pedals of a car from how it moves on the track. `h` is what it was doing the frame before. */
export function driving(c: Car, h: Drive, dt: number) {
  const v = VIS.get(c)!,
    key = chassisOf(c).file,
    speed = (v.lane ? v.du : v.v) / M,
    a = dt > 0 ? (speed - h.speed) / dt : 0;
  h.speed = speed;
  if (Math.abs(a) < 60) h.push += (a - h.push) * Math.min(1, dt * 12); // more is a skip, not driving
  // the pedals: what the car does, against the air and with the power it has at this speed
  const {gear, rpm} = gearing(key, speed, h.gear),
    need = h.push + 0.4 + 7 * (speed / 85) ** 2,
    stop = pitNow(c);
  h.gear = gear;
  return {
    key,
    speed,
    gear,
    rpm,
    stop,
    throttle: speed < 0.5 ? 0 : Math.max(0, Math.min(1, need / Math.min(11, 336 / Math.max(speed, 1)))),
    brake: Math.max(0, Math.min(1, (-need - 2.6) / 15)), // only what the air does not do

    on: !(c.dnf && speed < 1) && !(stop?.where === 'box' && speed < 0.3 && stop.jobs.some(j => j.f < 1))
  };
}

const TURN = 240, // degrees from one end of a dial to the other
  KMH = 320,
  RED = 0.93, // of the limiter: where the red zone starts
  spot = (f: number, r: number) => {
    const a = ((f - 0.5) * TURN * Math.PI) / 180;
    return `${(50 + Math.sin(a) * r).toFixed(1)} ${(50 - Math.cos(a) * r).toFixed(1)}`;
  },
  arc = (from: number, to: number, cls: string) =>
    `<path class="${cls}" d="M${spot(from, 44)}A44 44 0 ${(to - from) * TURN > 180 ? 1 : 0} 1 ${spot(to, 44)}"/>`,
  dial = (id: string, max: number, step: number, name: (v: number) => number, red: number, unit: string) => {
    let marks = '';
    for (let v = 0; v <= max; v += step) {
      const f = v / max;
      marks += `<path class="tick" d="M${spot(f, 44)}L${spot(f, 38)}"/>`;
      const [x, y] = spot(f, 30).split(' ');
      marks += `<text class="no" x="${x}" y="${+y + 2.5}">${name(v)}</text>`;
    }
    return `<svg viewBox="0 0 100 86" aria-hidden="true">${arc(0, 1, 'rim')}${red < 1 ? arc(red, 1, 'red') : ''}${marks}
      <path class="hand" id="${id}H" d="M50 24V7"/><text class="big" id="${id}N" x="50" y="58"></text><text class="unit" x="50" y="78">${unit}</text></svg>`;
  };
let me: Car | null = null,
  h: Drive = {gear: 1, speed: 0, push: 0},
  max = 0,
  rev = 0;
const was: Record<string, string> = {},
  put = (id: string, v: string, set: (e: any, v: string) => void) => {
    if (was[id] !== v) set($(id), (was[id] = v));
  },
  text = (e: any, v: string) => (e.textContent = v),
  hand = (e: any, v: string) => e.setAttribute('transform', `rotate(${v} 50 50)`),
  wide = (e: any, v: string) => (e.style.transform = `scaleX(${v})`);
/** What the panel shows, for the tests. */
export let dashNow: {kmh: number; rpm: number; gear: string; throttle: number; brake: number} | null = null;
/** The panel of your car, every frame of a race. */
export function frameDash(dt: number) {
  const el = $('dash'),
    c = R?.me as Car | undefined;
  el.hidden = $('hud').hidden || !c || !VIS.has(c);
  if (el.hidden || !c) return void (dashNow = null);
  if (me !== c) {
    const {limit, top = limit} = ENGINES[chassisOf(c).file];
    me = c;
    h = {gear: 1, speed: 0, push: 0};
    max = Math.ceil((Math.max(limit, top) * 1.03) / 1000) * 1000;
    Object.keys(was).forEach(k => delete was[k]);
    el.innerHTML = `<div class="dials">${dial('dR', max, 1000, v => v / 1000, (RED * limit) / max, 'RPM ×1000')}${dial('dS', KMH, 80, v => v, 1, 'KM/H')}</div>
      <div class="flat"><b id="dG"></b><b id="dK"></b><span>KM/H</span><div class="revs"><i id="dV"></i><u style="left:${((RED * limit) / max) * 100}%"></u></div></div>
      <div class="pedals"><span>BRAKE</span><div><i id="dB"></i></div><span>GAS</span><div><i id="dT"></i></div></div>`;
  }
  const d = driving(c, h, dt),
    kmh = Math.round(d.speed * 3.6),
    gear = !d.on || d.speed < 0.3 ? 'N' : String(d.gear);
  rev += ((d.on ? d.rpm : 0) - rev) * Math.min(1, dt * 18);
  dashNow = {kmh, rpm: rev, gear, throttle: d.on ? d.throttle : 0, brake: d.brake};
  const f = Math.min(1, rev / max);
  put('dRN', gear, text);
  put('dG', gear, text);
  put('dSN', String(kmh), text);
  put('dK', String(kmh), text);
  put('dRH', ((f - 0.5) * TURN).toFixed(1), hand);
  put('dSH', ((Math.min(1, (d.speed * 3.6) / KMH) - 0.5) * TURN).toFixed(1), hand);
  put('dV', f.toFixed(3), wide);
  put('dB', dashNow.brake.toFixed(2), wide);
  put('dT', dashNow.throttle.toFixed(2), wide);
}
