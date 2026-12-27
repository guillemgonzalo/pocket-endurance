/** Where the player left every camera, by name: per browser (localStorage), so it survives a reload or an update. */
const KEY = 'pe-cam',
  MAPS = 40; // framings kept of the 3D maps ('site:…', one per city and trip leg): the oldest go first
let left: Record<string, number[]> = {};
try {
  left = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
} catch (e) {}

export function keep(name: string, v: number[]) {
  delete left[name]; // back to the end: the last one used
  left[name] = v;
}
/** A camera's saved numbers, or null when there are none or one is out of its [min, max] (the first framing then). */
export function kept(name: string, lims: readonly (readonly number[])[]) {
  const v = left[name];
  return Array.isArray(v) &&
    v.length === lims.length &&
    v.every((n, i) => Number.isFinite(n) && n >= lims[i][0] && n <= lims[i][1])
    ? v
    : null;
}
export function storeCams() {
  const maps = Object.keys(left).filter(k => k.startsWith('site:'));
  for (const k of maps.slice(0, -MAPS)) delete left[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(left));
  } catch (e) {}
}
export const TURN = [-1e4, 1e4]; // an angle that goes round and round, radians
