import type {BufferAttribute, Mesh, Object3D} from 'three';

/* A race car from above, cut into its own parts: one flat shape for each cut of the model. */
const DONE = new Map<string, {n: string; d: string}[]>();
/** The shapes of a model, lowest first; x = along the car (front to the left), y = across it, centimetres. */
function shapes(file: string, model: Object3D) {
  const old = DONE.get(file);
  if (old) return old;
  const top = new Map<string, {d: string; high: number}>();
  for (const name of ['body', 'dark', 'glass']) {
    const mesh = model.children.find(o => o.name === name) as Mesh | undefined;
    if (!mesh) continue;
    const p = mesh.geometry.attributes.position as BufferAttribute;
    for (const [part, [from, count]] of Object.entries((mesh.userData.parts ?? {}) as Record<string, number[]>)) {
      const id = name === 'glass' && part === 'shell' ? 'glass' : part, // black bodywork is in that mesh too
        s = top.get(id) ?? {d: '', high: 0};
      for (let i = from; i < from + count; i += 3) {
        const [a, b, c] = [i, i + 1, i + 2].map(j => [p.getX(j) * 100, p.getZ(j) * 100].map(Math.round));
        // only what faces up
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= 0) continue;
        s.d += `M${a}L${b}L${c}Z`;
        s.high = Math.max(s.high, p.getY(i));
      }
      top.set(id, s);
    }
  }
  const out = [...top].sort(([, a], [, b]) => a.high - b.high).map(([n, {d}]) => ({n, d}));
  // the shell under the parts, the windows over it
  out.sort((a, b) => +(b.n === 'shell') - +(a.n === 'shell'));
  DONE.set(file, out);
  return out;
}
type Look = {fill: string; data: string; on: boolean; title: string};
/** The car as a drawing: the shapes go once in the page (they are long) and each part is painted and named by `look`. */
export function topView(
  file: string,
  model: Object3D | undefined,
  look: (part: string) => Look | null,
  bent: (Look & {wheel: number; tie: boolean})[] = [] // broken wheels (fl, fr, rl, rr): a tie rod or the wheel itself
) {
  if (!model) return '';
  const id = 'top-' + file;
  if (!document.getElementById(id))
    document.body.insertAdjacentHTML(
      'beforeend',
      `<svg id="${id}" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${shapes(file, model)
        .map(({n, d}) => `<path id="${id}-${n}" d="${d}"/>`)
        .join('')}</defs></svg>`
    );
  return `<svg class="topview" viewBox="-265 -115 530 230" role="group" aria-label="Your car from above">${shapes(
    file,
    model
  )
    .map(({n}) => {
      const l = look(n),
        use = (attr: string) => `<use href="#${id}-${n}" ${attr}/>`;
      return l
        ? `<g ${l.data}><title>${l.title}</title>${use(`stroke="${l.on ? 'var(--amber)' : '#0b0d10'}" stroke-width="${l.on ? 12 : 6}" stroke-linejoin="round"`)}${use(`fill="${l.fill}" stroke="${l.fill}"`)}</g>`
        : use(n === 'glass' ? 'fill="#1b2027" pointer-events="none"' : 'fill="#4a525d" stroke="#4a525d"');
    })
    .join('')}${bent
    .map(({wheel, tie, ...l}) => {
      const at = model.children.find(o => o.name === ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'][wheel]);
      if (!at) return '';
      const [x, z] = [at.position.x * 100, at.position.z * 100],
        side = Math.sign(z);
      return `<g ${l.data}><title>${l.title}</title><g transform="translate(${x} ${z})" fill="${l.fill}" stroke="${l.on ? 'var(--amber)' : '#0b0d10'}" stroke-width="5">${
        tie
          ? `<rect x="-7" y="${side > 0 ? -z : 0}" width="14" height="${Math.abs(z)}" rx="5"/>`
          : `<rect x="-35" y="-14" width="70" height="28" rx="8" transform="rotate(${side * -14})"/>`
      }</g></g>`;
    })
    .join('')}</svg>`;
}
