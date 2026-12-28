// Ambience beds, one-shots, radio and interface sounds. No DOM and no game imports; sources in docs/sound-ambience.md.
export type Place = 'circuit' | 'garage' | 'truck' | 'flight' | 'globe' | 'none';
export type UiName = 'press' | 'open' | 'close' | 'confirm' | 'deny' | 'spend' | 'earn';
export type AlertName = 'open' | 'close' | 'static' | 'message' | 'yellow' | 'sc' | 'green' | 'blue' | 'decision';
export type ShotName = 'cheer' | 'applause' | 'door' | 'thunder1' | 'thunder2' | 'tools';
export type AmbienceState = {
  place: Place;
  night: number; // 0..1
  rain: number; // 0..1
  crowd: number; // 0..1, nearness to the stands
  height: number; // metres of the camera above ground
  speed: number; // m/s of the camera's car, 0 if none
};

// Loop length in seconds. The files hold the loop with 0.15 s of its own end before it and 0.25 s of its start after it,
// so the padding that each browser's mp3 decoder adds only shifts the phase and never leaves a gap.
const LOOPS = {
  birds: 45,
  night: 23,
  frogs: 29,
  crowd: 22,
  pa: 31,
  generator: 837784 / 44100,
  wind: 26,
  airflow: 17,
  rain: 22,
  compressor: 927611 / 44100,
  truck: 28,
  flight: 22
};
type Bed = keyof typeof LOOPS;
const BEDS = Object.keys(LOOPS) as Bed[];
const PRE = 0.15;

let prefix = '';
const files = new Map<string, Promise<AudioBuffer | null>>();

function load(ctx: BaseAudioContext, name: string): Promise<AudioBuffer | null> {
  let f = files.get(name);
  if (!f) {
    f = fetch(`${prefix}ambience/${name}.mp3`)
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then(b => ctx.decodeAudioData(b))
      .catch(() => null); // a missing file stays silent
    files.set(name, f);
  }
  return f;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x || 0));

// Loudness of each bed (all the files are at -23 LUFS, the birds at -26)
function levels(p: AmbienceState): Partial<Record<Bed, number>> {
  const night = clamp(p.night),
    rain = clamp(p.rain),
    near = clamp(p.crowd),
    high = clamp((p.height - 8) / 150),
    fast = clamp(p.speed / 80) ** 2;
  switch (p.place) {
    case 'circuit': {
      const ground = 1 - 0.8 * high;
      return {
        birds: 0.45 * (1 - night) * (1 - rain) * ground,
        night: 0.35 * night * (1 - 0.8 * rain) * ground,
        frogs: 0.22 * night * (1 - 0.4 * rain) * ground,
        crowd: (0.06 + 0.6 * near ** 1.5) * (1 - 0.5 * night) * (1 - 0.4 * rain),
        pa: (0.05 + 0.2 * near) * (1 - 0.4 * night),
        generator: 0.1 * ground,
        wind: 0.08 + 0.6 * high,
        airflow: 0.9 * fast,
        rain: rain && 0.12 + 0.68 * rain
      };
    }
    case 'garage':
      return {compressor: 0.22, generator: 0.05, night: 0.06 * night, rain: 0.6 * rain};
    case 'truck':
      return {truck: 0.7, rain: 0.35 * rain};
    case 'flight':
      return {flight: 0.7};
    case 'globe':
      return {wind: 0.12};
    default:
      return {};
  }
}

/** Renders the interface sounds and remembers where the files are; each file loads when it is first heard. */
export async function loadAmbience(ctx: BaseAudioContext, base: string): Promise<void> {
  prefix = base.replace(/\/?$/, '/');
  for (const n of Object.keys(UI) as UiName[]) uiBuffer(ctx, n);
  for (const n of Object.keys(ALERTS) as AlertName[]) alertBuffer(ctx, n);
}

export function makeAmbience(ctx: BaseAudioContext) {
  const out = ctx.createGain();
  // rain heard from inside is duller
  const roof = ctx.createBiquadFilter();
  roof.type = 'lowpass';
  roof.frequency.value = 18000;
  roof.connect(out);

  type Playing = {gain: GainNode; src?: AudioBufferSourceNode; loading?: boolean; want: number; off: number};
  const beds = {} as Record<Bed, Playing>;
  for (const b of BEDS) {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(b === 'rain' ? roof : out);
    beds[b] = {gain, want: 0, off: 0};
  }
  let dead = false,
    inside = false,
    flow = -1,
    nextThunder = 0,
    nextTool = 0;
  const shots = new Set<AudioBufferSourceNode>();

  async function start(b: Bed) {
    const bed = beds[b];
    bed.loading = true;
    const buffer = await load(ctx, b);
    bed.loading = false;
    if (!buffer || dead || !bed.want) return;
    const src = (bed.src = ctx.createBufferSource());
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = PRE;
    src.loopEnd = PRE + LOOPS[b];
    src.connect(bed.gain);
    src.start(0, PRE + Math.random() * LOOPS[b]);
    if (b === 'airflow') src.playbackRate.value = rate(flow);
    bed.gain.gain.cancelScheduledValues(ctx.currentTime);
    bed.gain.gain.setValueAtTime(0, ctx.currentTime);
    bed.gain.gain.setTargetAtTime(bed.want, ctx.currentTime, 0.7);
  }

  function stop(b: Bed) {
    const bed = beds[b];
    bed.src?.stop();
    bed.src?.disconnect();
    bed.src = undefined;
    files.delete(b); // decoded audio is about 8 MB a bed; the browser's cache keeps the file
  }

  const rate = (speed: number) => 0.8 + 0.5 * clamp(speed / 90);

  /** One-shot: start-finish crowd, garage door... Far thunder and garage tools also play by themselves. */
  async function play(name: ShotName, level = 0.6, offset = 0, length?: number) {
    const asked = ctx.currentTime,
      buffer = await load(ctx, name);
    if (!buffer || dead || ctx.currentTime - asked > 3) return; // too late to make sense
    const src = ctx.createBufferSource(),
      gain = ctx.createGain();
    src.buffer = buffer;
    gain.gain.value = level;
    src.connect(gain).connect(name.startsWith('thunder') ? roof : out);
    src.start(0, offset, length);
    shots.add(src);
    src.onended = () => {
      shots.delete(src);
      gain.disconnect();
    };
  }

  /** Safe to call on every frame. */
  function set(p: AmbienceState): void {
    if (dead) return;
    const now = ctx.currentTime,
      want = levels(p);
    for (const b of BEDS) {
      const bed = beds[b],
        w = want[b] ?? 0,
        level = w < 0.004 ? 0 : w;
      if (level !== bed.want && (Math.abs(level - bed.want) > 0.01 || !level || !bed.want)) {
        if (!level) bed.off = now;
        bed.want = level;
        if (bed.src) bed.gain.gain.setTargetAtTime(level, now, b === 'airflow' ? 0.25 : 0.7);
      }
      if (level && !bed.src && !bed.loading) start(b);
      if (!level && bed.src && now - bed.off > 10) stop(b);
    }
    const under = p.place !== 'circuit';
    if (under !== inside) roof.frequency.setTargetAtTime((inside = under) ? 900 : 18000, now, 0.4);
    if (Math.abs(p.speed - flow) > 1) {
      flow = p.speed;
      beds.airflow.src?.playbackRate.setTargetAtTime(rate(flow), now, 0.25);
    }
    if (p.rain > 0.5 && (p.place === 'circuit' || p.place === 'garage')) {
      if (!nextThunder) nextThunder = now + 8 + Math.random() * 20;
      else if (now > nextThunder) {
        nextThunder = now + (35 + Math.random() * 70) / p.rain;
        play(Math.random() < 0.5 ? 'thunder1' : 'thunder2', 0.25 + Math.random() * 0.3);
      }
    } else nextThunder = 0;
    if (p.place === 'garage') {
      if (!nextTool) nextTool = now + 3 + Math.random() * 6;
      else if (now > nextTool) {
        nextTool = now + 5 + Math.random() * 14;
        play('tools', 0.15 + Math.random() * 0.2, 4 * Math.floor(Math.random() * 6), 3.95); // six tools, 4 s each
      }
    } else nextTool = 0;
  }

  function dispose(): void {
    if (dead) return;
    dead = true;
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    const end = ctx.currentTime + 0.3;
    for (const b of BEDS) beds[b].src?.stop(end);
    for (const s of shots) s.stop(end);
    files.clear();
  }

  return {node: out as AudioNode, set, play, dispose};
}

// --- Synthesised: interface and radio ---

// One note: start s, frequency Hz, length s, level, and the frequency it glides to
type Note = [at: number, hz: number, len: number, level: number, to?: number];

// Interface: short damped ticks around the same few pitches, dull on purpose
const UI: Record<UiName, Note[]> = {
  press: [[0, 1150, 0.03, 0.5, 700]],
  open: [
    [0, 520, 0.05, 0.4],
    [0.045, 780, 0.07, 0.4]
  ],
  close: [
    [0, 780, 0.05, 0.35],
    [0.045, 520, 0.07, 0.35]
  ],
  confirm: [
    [0, 660, 0.06, 0.5],
    [0.07, 990, 0.14, 0.5]
  ],
  deny: [
    [0, 210, 0.07, 0.8, 190],
    [0.1, 190, 0.1, 0.8, 165]
  ],
  spend: [
    [0, 1560, 0.05, 0.3],
    [0.055, 1170, 0.05, 0.3],
    [0.11, 780, 0.12, 0.35]
  ],
  earn: [
    [0, 780, 0.05, 0.3],
    [0.055, 1170, 0.05, 0.3],
    [0.11, 1560, 0.18, 0.35]
  ]
};

// Race radio: plain beeps in the band of a radio speaker
const ALERTS: Record<AlertName, Note[]> = {
  open: [],
  close: [],
  static: [],
  message: [
    [0, 880, 0.08, 0.4],
    [0.13, 880, 0.08, 0.4]
  ],
  yellow: [
    [0, 740, 0.16, 0.6],
    [0.22, 740, 0.16, 0.6],
    [0.44, 740, 0.16, 0.6]
  ],
  sc: [
    [0, 740, 0.2, 0.6],
    [0.22, 555, 0.2, 0.6],
    [0.44, 740, 0.2, 0.6],
    [0.66, 555, 0.26, 0.6]
  ],
  green: [
    [0, 590, 0.09, 0.5],
    [0.1, 790, 0.09, 0.5],
    [0.2, 1180, 0.26, 0.5]
  ],
  blue: [
    [0, 1320, 0.07, 0.4],
    [0.1, 990, 0.12, 0.4]
  ],
  decision: [
    [0, 660, 0.09, 0.5],
    [0.12, 880, 0.16, 0.55],
    [0.5, 660, 0.09, 0.5],
    [0.62, 880, 0.22, 0.55]
  ]
};

function tones(ctx: BaseAudioContext, notes: Note[], soft: boolean): AudioBuffer {
  const sr = ctx.sampleRate,
    buf = ctx.createBuffer(1, Math.ceil((Math.max(...notes.map(n => n[0] + n[2])) + 0.03) * sr), sr),
    d = buf.getChannelData(0);
  for (const [at, hz, len, level, to = hz] of notes) {
    let phase = 0;
    const from = Math.round(at * sr),
      n = Math.round((len + 0.02) * sr);
    for (let i = 0; i < n && from + i < d.length; i++) {
      const t = i / sr;
      phase += (2 * Math.PI * (hz + (to - hz) * Math.min(1, t / len))) / sr;
      // ticks die away, beeps hold; both start and end without a step
      const env =
        Math.min(1, t / 0.002) *
        (soft ? Math.exp((-4 * t) / len) : 1) *
        Math.min(1, Math.max(0, (len + 0.02 - t) / 0.02));
      d[from + i] += level * env * (Math.sin(phase) + 0.18 * Math.sin(3 * phase) + 0.06 * Math.sin(5 * phase));
    }
  }
  return buf;
}

// Receiver hiss: noise in the 400-3000 Hz band of a radio speaker with a slow flutter
function hiss(sr: number, seconds: number): Float32Array {
  const n = Math.round(seconds * sr),
    d = new Float32Array(n),
    low = 1 - Math.exp((-2 * Math.PI * 2600) / sr),
    high = 1 - Math.exp((-2 * Math.PI * 450) / sr);
  let a = 0,
    b = 0,
    c = 0,
    e = 0,
    flutter = 0;
  for (let i = 0; i < n; i++) {
    a += low * (Math.random() * 2 - 1 - a);
    b += low * (a - b);
    c += high * (b - c);
    e += high * (b - c - e);
    flutter += 0.0004 * (Math.random() * 2 - 1 - flutter);
    d[i] = (b - c - e) * (1 + 12 * flutter);
  }
  return d;
}

function noise(ctx: BaseAudioContext, name: 'open' | 'close' | 'static'): AudioBuffer {
  const sr = ctx.sampleRate,
    len = name === 'static' ? 5 : name === 'open' ? 0.16 : 0.24,
    n = Math.round(len * sr),
    x = Math.round(0.3 * sr),
    raw = hiss(sr, len + 0.3),
    buf = ctx.createBuffer(1, n, sr),
    d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (name === 'static') {
      const w = (Math.min(1, i / x) * Math.PI) / 2; // seamless loop
      d[i] = 0.5 * (raw[i] * Math.sin(w) + (i < x ? raw[n + i] * Math.cos(w) : 0));
    } else {
      // switch click, then the squelch: short when the channel opens, a dying tail when it closes
      const click = 0.5 * Math.sin(2 * Math.PI * (name === 'open' ? 1700 : 1100) * t) * Math.exp(-t / 0.003),
        env = name === 'open' ? Math.min(1, t / 0.012) * 0.5 : Math.min(1, t / 0.004) * 1.4;
      d[i] =
        (click * Math.min(1, t / 0.0005) + raw[x + i] * env) * Math.min(1, (len - t) / (name === 'open' ? 0.09 : 0.2));
    }
  }
  return buf;
}

const made = new Map<string, AudioBuffer>();
function once(ctx: BaseAudioContext, key: string, make: () => AudioBuffer): AudioBuffer {
  const k = `${key}@${ctx.sampleRate}`;
  let b = made.get(k);
  if (!b) made.set(k, (b = make()));
  return b;
}
const uiBuffer = (ctx: BaseAudioContext, n: UiName) => once(ctx, `ui-${n}`, () => tones(ctx, UI[n], true));
const alertBuffer = (ctx: BaseAudioContext, n: AlertName) =>
  once(ctx, `radio-${n}`, () =>
    n === 'open' || n === 'close' || n === 'static' ? noise(ctx, n) : tones(ctx, ALERTS[n], false)
  );

function voice(ctx: BaseAudioContext, buffer: AudioBuffer, level: number, loop = false) {
  const src = ctx.createBufferSource(),
    gain = ctx.createGain();
  src.buffer = buffer;
  src.loop = loop;
  gain.gain.value = level;
  src.connect(gain);
  return {node: gain as AudioNode, start: (at = 0) => src.start(at), stop: (at = 0) => src.stop(at)};
}

export const ui = (ctx: BaseAudioContext, name: UiName) => voice(ctx, uiBuffer(ctx, name), 0.35);

/** 'static' loops until stop(); the rest end by themselves. */
export const radio = (ctx: BaseAudioContext, name: AlertName) =>
  voice(ctx, alertBuffer(ctx, name), name === 'static' ? 0.2 : 0.4, name === 'static');
