/* Listen to and check the engines without the game:
     node --experimental-strip-types scripts/engine-wav.ts folder [model…]
   Writes <model>-onboard.wav (idle, blip, up and down the gears, pit limiter), <model>-flyby.wav (past a camera 8 m away) and
   gt3_2-around.wav (round the car in 12 s), and fails if an engine clips, has an offset, jumps in level as it passes, does not
   run at the revs asked for, or hunts between gears. Also says what each one costs. */
import {mkdirSync, writeFileSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import type * as Engines from '../web/src/sound/engines.ts';

const [out = 'test-results/engines', ...only] = process.argv.slice(2),
  RATE = 48000;

type Kind = 'onboard' | 'flyby' | 'around' | 'sweep' | 'steady' | 'cost';

/** In the page. */
async function render({key, what}: {key: string; what: string}) {
  const {ENGINES, gearing, loadEngines, makeEngine} = (await import(
      '/src/sound/engines.ts' as string
    )) as typeof Engines,
    kind = what as Kind,
    len = {onboard: 14, flyby: 7, around: 12, sweep: 2, steady: 2, cost: 6}[kind],
    ctx = new OfflineAudioContext(1, len * 48000, 48000),
    {idle, limit, gears} = ENGINES[key],
    top = gears.at(-1)!,
    fast = top * 0.96;
  await loadEngines(ctx);
  const cars = Array.from({length: kind === 'cost' ? 8 : 1}, () => makeEngine(ctx, key));
  for (const c of cars) c.node.connect(ctx.destination);
  let gear = 1,
    v = 0;
  const at = (t: number) => {
    let s: Engines.EngineState = {rpm: limit * 0.8, throttle: 1, gear: 4};
    if (kind === 'around') {
      const a = (t / len) * 2 * Math.PI;
      s = {...s, angle: Math.min(a, 2 * Math.PI - a), side: a < Math.PI ? 1 : -1};
    } else if (kind === 'sweep') s.angle = Math.PI * Math.min(1, Math.max(0, (t - 1) / 0.3));
    else if (kind === 'flyby') {
      const x = fast * (t - 3.3); // ahead of the camera
      s = {...gearing(key, fast, 6), throttle: 1, angle: Math.atan2(8, -x), distance: Math.hypot(x, 8)};
    } else if (kind === 'onboard') {
      s = {rpm: idle, throttle: 0};
      if (t > 1.3 && t < 2.4) {
        const up = t < 1.65;
        s.rpm = up
          ? idle + (limit * 0.75 - idle) * ((t - 1.3) / 0.35)
          : idle + limit * 0.6 * Math.exp(-(t - 1.65) / 0.3);
        s.throttle = +up;
      } else if (t > 2.8) {
        if (t < 8.2) v = fast * Math.min(1, ((t - 2.8) / 5.2) ** 0.8);
        else if (t < 11) v = Math.max(16.5, v - 26 / 60);
        const g = gearing(key, v, gear),
          pits = t > 11.6;
        gear = g.gear;
        s = {...g, throttle: t < 8.2 ? 1 : pits ? 0.6 : 0, brake: +(t > 8.2 && t < 11), limiter: pits};
      }
      s = {...s, angle: Math.PI, distance: 2, inside: 1};
    }
    for (const c of cars) c.set(s);
  };
  at(0);
  for (let t = 1 / 60; t < len; t += 1 / 60) void ctx.suspend(t).then(() => (at(t), ctx.resume()));
  const start = performance.now(),
    data = (await ctx.startRendering()).getChannelData(0);
  if (kind === 'cost') return [(performance.now() - start) / 1000 / len / 8];
  if (kind !== 'flyby') return Array.from(data);
  // what the game does with every sound: the way through the air, its Doppler, and 1/r
  return Array.from({length: 6 * 48000}, (_, i) => {
    let t = i / 48000,
      r = 8;
    for (let k = 0; k < 30; k++) ((r = Math.hypot(fast * (t - 3.3), 8)), (t = i / 48000 + 0.35 - r / 343));
    const n = Math.max(0, t * 48000),
      a = data[n | 0] ?? 0;
    return ((a + ((data[(n | 0) + 1] ?? 0) - a) * (n % 1)) * 8) / r;
  });
}

const wav = (x: number[]) => {
    const b = Buffer.alloc(44 + 2 * x.length);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + 2 * x.length, 4);
    b.write('WAVEfmt ', 8);
    [16, 0x10001, RATE, RATE * 2, 0x100002].forEach((v, i) => b.writeUInt32LE(v, 16 + 4 * i));
    b.write('data', 36);
    b.writeUInt32LE(2 * x.length, 40);
    x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + 2 * i));
    return b;
  },
  /** Level of one frequency. */
  tone = (x: number[], hz: number) => {
    let re = 0,
      im = 0;
    x.forEach((v, i) => {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length),
        a = (2 * Math.PI * hz * i) / RATE;
      re += v * w * Math.cos(a);
      im += v * w * Math.sin(a);
    });
    return (4 * Math.hypot(re, im)) / x.length;
  },
  db = (x: number) => (20 * Math.log10(x + 1e-9)).toFixed(1);

const server = await createServer({server: {port: 8141, open: false}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch({channel: 'chromium'});
let bad = 0;
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:8141/updates.json');
  mkdirSync(out, {recursive: true});
  const keys = await page.evaluate(async () => {
    const {ENGINES, gearing} = (await import('/src/sound/engines.ts' as string)) as typeof Engines;
    return Object.entries(ENGINES).map(([k, e]) => {
      // up to top speed and back, trembling 3% all the way: each gear once
      let gear = 1,
        shifts = 0;
      for (let i = 0; i <= 4000; i++) {
        const v = e.gears.at(-1)! * (1 - Math.abs(i / 2000 - 1)) * (1 + 0.03 * Math.sin(i)),
          g = gearing(k, v, gear).gear;
        shifts += +(g !== gear);
        gear = g;
      }
      return {k, limit: e.limit, cyl: e.fire.length, hunts: shifts !== 2 * (e.gears.length - 1)};
    });
  });
  for (const {k, limit, cyl, hunts} of keys.filter(e => !only.length || only.includes(e.k))) {
    const go = (what: Kind) => page.evaluate(render, {key: k, what}),
      rms = (x: number[]) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length),
      onboard = await go('onboard'),
      flyby = await go('flyby'),
      steady = (await go('steady')).slice(RATE),
      sweep = await go('sweep'),
      [cost] = await go('cost'),
      rpm = limit * 0.8,
      peak = [...onboard, ...flyby].reduce((a, x) => Math.max(a, Math.abs(x)), 0),
      offset = steady.reduce((a, x) => a + x, 0) / steady.length,
      // round half the car in 0.3 s: from one 20 ms to the next
      steps = Array.from({length: 25}, (_, i) => +db(rms(sweep.slice(RATE * (0.95 + i / 50), RATE * (0.97 + i / 50))))),
      jump = Math.max(...steps.slice(1).map((v, i) => Math.abs(v - steps[i]))),
      // the firing frequency must stand out from 2% to either side of it
      hz = (rpm / 60) * (cyl / 2),
      clear = tone(steady, hz) / Math.max(tone(steady, hz * 0.98), tone(steady, hz * 1.02)),
      ok = peak < 0.99 && Math.abs(offset) < 0.003 && clear > 3 && jump < 4 && !hunts;
    if (!ok) bad++;
    writeFileSync(`${out}/${k}-onboard.wav`, wav(onboard));
    writeFileSync(`${out}/${k}-flyby.wav`, wav(flyby));
    if (k === 'gt3_2') writeFileSync(`${out}/${k}-around.wav`, wav(await go('around')));
    console.log(
      `${ok ? 'ok ' : 'BAD'} ${k.padEnd(6)} peak ${peak.toFixed(2)} pull ${db(rms(steady))} dB onboard ${db(rms(onboard.slice(6 * RATE, 8 * RATE)))} dB` +
        ` offset ${offset.toExponential(0)} ${hz.toFixed(0)} Hz ${db(clear)} dB clear, passing ${steps[0]} … ${steps.at(-1)} dB` +
        ` in steps of ${jump.toFixed(1)} at most, cost ${(cost * 100).toFixed(2)}% of a core`
    );
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(bad ? 1 : 0);
