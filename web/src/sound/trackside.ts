/** Track and pit sounds: tyres, surfaces, contact, pit work and rain. The recordings are in public/sound/track/ (docs/sound-track.md says whose
 *  they are), all at a like loudness. No DOM; a file that is missing is a silent sound. */

/** Seconds that one turn of each loop lasts. Its file has 0.1 s more of the loop at both ends: whatever padding an mp3 decoder adds, there is
 *  always one whole turn to go round in. */
const LOOPS = {
    squeal: 5.21351,
    lock: 1.50902,
    spin: 1.86571,
    roll: 4.47932,
    wet: 4.38306,
    grass: 3.12113,
    dirt: 4.38975,
    gravel: 1.59662, // tyres sliding on it
    kerb: 1, // 40 teeth
    scrape: 1.65707,
    drag: 2.00583,
    fuel: 3.37807,
    rain1: 6.44485,
    rain2: 3.75011
  },
  /** How many recordings there are of each one. */
  SHOTS = {
    touch: 5,
    hit: 4,
    crash: 3,
    tyrewall: 3,
    part: 3,
    stone: 6,
    thump: 4,
    gunoff: 4,
    gunon: 4,
    jackup: 1,
    jackdown: 1,
    drop: 3,
    fuelon: 1,
    fueloff: 1,
    hammer: 4,
    tape: 4
  };

type LoopName = keyof typeof LOOPS;
/** 'fuel' flows until it is told to stop; the others end on their own. */
export type ShotName = keyof typeof SHOTS | 'fuel';

/** Every sound there is, and where it starts (s) after the decoder's padding. */
const bank = new Map<string, {buf: AudioBuffer; at: number}>(),
  last: Partial<Record<ShotName, number>> = {};

export async function loadTrackside(ctx: BaseAudioContext, base: string): Promise<void> {
  const names = Object.keys(LOOPS);
  for (const [k, n] of Object.entries(SHOTS)) for (let i = 1; i <= n; i++) names.push(k + i);
  await Promise.all(
    names.map(async n => {
      try {
        const r = await fetch(`${base}${n}.mp3`);
        if (!r.ok) return;
        const buf = await ctx.decodeAudioData(await r.arrayBuffer()),
          d = buf.getChannelData(0),
          most = 0.06 * buf.sampleRate;
        let i = 0;
        while (i < most && Math.abs(d[i]) < 0.004) i++;
        bank.set(n, {buf, at: i < most ? i / buf.sampleRate : 0});
      } catch {
        // stays silent
      }
    })
  );
}

function loopSource(ctx: BaseAudioContext, name: LoopName, buf: AudioBuffer, rate: number, at?: number) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.loopStart = 0.1;
  s.loopEnd = 0.1 + LOOPS[name];
  s.playbackRate.value = rate;
  s.start(at, 0.1 + Math.random() * LOOPS[name]); // no two cars in step
  return s;
}

/** One sound, once. hard 0..1: louder, lower, brighter, and which of the recordings. */
export function oneShot(ctx: BaseAudioContext, name: ShotName, hard: number) {
  const h = Math.min(1, Math.max(0, hard)),
    n = name === 'fuel' ? 1 : SHOTS[name],
    node = ctx.createGain(),
    rate = (1.08 - 0.16 * h) * (0.96 + 0.08 * Math.random());
  let i = Math.min(n, Math.max(1, Math.round(1 + h * (n - 1) + (Math.random() - 0.5) * 3))),
    src: AudioBufferSourceNode | undefined,
    done = () => {};
  if (n > 1 && i === last[name]) i = (i % n) + 1;
  last[name] = i;
  node.gain.value = 0.2 * 5 ** h;
  const sound = bank.get(name === 'fuel' ? name : name + i),
    ended = new Promise<void>(r => (done = r));
  return {
    node,
    ended,
    start(at = ctx.currentTime) {
      if (!sound || src) return done();
      if (name === 'fuel') {
        src = loopSource(ctx, 'fuel', sound.buf, 1, at);
        node.gain.setValueAtTime(0, at);
        node.gain.linearRampToValueAtTime(0.05 * 5 ** h, at + 0.25); // a hose: under the crew and the engines
        src.connect(node);
      } else {
        const dull = ctx.createBiquadFilter();
        dull.frequency.value = Math.min(4000 * 5 ** h, ctx.sampleRate / 2);
        src = ctx.createBufferSource();
        src.buffer = sound.buf;
        src.playbackRate.value = rate;
        src.connect(dull).connect(node);
        src.start(at, sound.at);
      }
      src.onended = () => {
        node.disconnect();
        done();
      };
    },
    /** Fades out in a tenth of a second. */
    stop(at = ctx.currentTime) {
      if (!src) return done();
      node.gain.setTargetAtTime(0, at, 0.03);
      src.stop(at + 0.2);
    }
  };
}

/** A loop that has nodes only while it can be heard. */
function part(ctx: BaseAudioContext, name: LoopName, out: AudioNode, input = 0) {
  let on: {src: AudioBufferSourceNode; gain: GainNode; vol: number; rate: number} | undefined;
  return (vol: number, rate: number) => {
    const t = ctx.currentTime,
      sound = bank.get(name);
    if (vol < 0.004 || !sound) {
      if (!on) return;
      const {src, gain} = on;
      gain.gain.setTargetAtTime(0, t, 0.05);
      src.stop(t + 0.4);
      src.onended = () => gain.disconnect();
      on = undefined;
      return;
    }
    if (!on) {
      const gain = ctx.createGain(),
        src = loopSource(ctx, name, sound.buf, rate);
      gain.gain.value = 0;
      src.connect(gain).connect(out, 0, input);
      on = {src, gain, vol: 0, rate};
    }
    if (Math.abs(vol - on.vol) > 0.01) on.gain.gain.setTargetAtTime((on.vol = vol), t, 0.04);
    if (Math.abs(rate / on.rate - 1) > 0.005) on.src.playbackRate.setTargetAtTime((on.rate = rate), t, 0.06);
  };
}

/** All that one car does on the road, but for its engine. */
export function makeCarNoise(ctx: BaseAudioContext) {
  const node = ctx.createGain(),
    p = {} as Record<LoopName, ReturnType<typeof part>>,
    own = 0.96 + 0.08 * Math.random(); // no two sets of tyres sing the same note
  for (const n of Object.keys(LOOPS) as LoopName[]) p[n] = part(ctx, n, node);
  let stone = 0;
  return {
    node: node as AudioNode,
    set(o: {
      speed: number; // m/s
      slip: number; // 0..1, like the rest
      lock: number;
      spin: number;
      surface: 'asphalt' | 'kerb' | 'grass' | 'dirt';
      wet: number;
      scrape: number;
      drag: number;
    }) {
      const v = Math.min(1, o.speed / 80),
        by = (s: number) => Math.min(1, o.speed / s), // comes in up to s m/s
        road = o.surface === 'asphalt' || o.surface === 'kerb' ? 1 : 0,
        grass = o.surface === 'grass' ? 1 : 0,
        dirt = o.surface === 'dirt' ? 1 : 0,
        dry = 1 - 0.85 * o.wet,
        slide = Math.max(o.slip * by(8), o.lock * by(8), o.spin);
      p.roll((road ? 0.5 * (1 - 0.5 * o.wet) : 0.15) * v ** 1.3, 0.6 + 0.7 * v);
      p.wet(road * o.wet * 0.8 * v ** 1.1, 0.75 + 0.45 * v);
      p.squeal(
        road * dry * 0.6 * Math.max(0, (o.slip - 0.2) / 0.8) ** 1.3 * by(12),
        own * (0.9 + 0.12 * o.slip + 0.08 * v)
      );
      p.lock(road * dry * 0.7 * o.lock * by(10), own * (0.86 + 0.25 * v));
      p.spin(road * dry * 0.55 * o.spin, own * (0.88 + 0.2 * o.spin));
      p.kerb(o.surface === 'kerb' ? 0.9 * by(12) : 0, Math.max(0.1, o.speed / 40)); // a tooth a metre
      p.grass(grass * 0.6 * by(25), 0.7 + 0.5 * v);
      p.dirt(dirt * 0.8 * by(25), 0.75 + 0.5 * v);
      p.gravel((dirt * 0.7 + grass * 0.2) * slide, 0.85 + 0.3 * v);
      p.scrape(0.8 * o.scrape * by(6), 0.8 + 0.35 * v);
      p.drag(0.5 * o.drag * by(5), 0.75 + 0.4 * v);
      if (dirt && o.speed > 5 && ctx.currentTime > stone) {
        // stones on the floor
        stone = ctx.currentTime + (0.05 + 0.3 * Math.random()) / (0.4 + v + slide);
        const s = oneShot(ctx, 'stone', Math.random() * (0.4 + 0.6 * v));
        s.node.connect(node);
        s.start();
      }
    },
    dispose() {
      for (const f of Object.values(p)) f(0, 1);
      setTimeout(() => node.disconnect(), 500);
    }
  };
}

/** Rain on the track, amount 0..1: drops on the ground, and a downpour over them. In stereo, each side from another place in the recording. */
export function makeRain(ctx: BaseAudioContext) {
  const node = ctx.createChannelMerger(2),
    sides = [0, 1].map(i => ({
      soft: part(ctx, 'rain1', node, i),
      hard: part(ctx, 'rain2', node, i),
      rate: 1 - 0.03 * i
    }));
  return {
    node: node as AudioNode,
    set(amount: number) {
      for (const s of sides) {
        s.soft(0.6 * Math.min(1, 2 * amount) * (1 - 0.4 * amount), s.rate);
        s.hard(0.8 * Math.max(0, (amount - 0.25) / 0.75), s.rate);
      }
    },
    dispose() {
      for (const s of sides) {
        s.soft(0, 1);
        s.hard(0, 1);
      }
      setTimeout(() => node.disconnect(), 500);
    }
  };
}
