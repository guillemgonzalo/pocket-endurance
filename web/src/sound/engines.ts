/* Engine sounds, one kind for each car model. No DOM: works in an OfflineAudioContext too.
   Limits: IMSA bulletin 24-70 (Petit Le Mans 2024), which lists all eleven cars. Idle speeds, gear speeds, and everything
   in `Voice`, are estimates: tuned against free recordings of the road cars with these engines. */
/// <reference path="./engine-url.d.ts" />
import WORKLET from './engine-worklet.ts?worker&url';

export type Voice = {
  /** Rise and fall of the pressure when an exhaust valve opens, ms. */
  pulse: [number, number];
  /** There and back along the header and the tailpipe, ms, and how much of the wave returns. */
  pipe: [number, number];
  ring: [number, number];
  /** The second pipe as heard from the first one: level and delay, ms. */
  side: [number, number];
  /** Difference between cylinders and from one cycle to the next, 0–1. */
  uneven: number;
  /** Instead of a chance one: level and delay, ms, of the header of each cylinder, in the order they fire. */
  runners?: [number, number][];
  rough: number;
  /** Turbulence, distortion, and corners of the exhaust, Hz. */
  rasp: number;
  drive: number;
  hp: number;
  bright: number;
  /** Intake: level and its two resonances, Hz. */
  intake: [number, number, number];
  turbo: number;
  /** The block: level, and what it rings at, Hz. */
  block: [number, number, number];
  /** Bangs with the throttle closed, electric motor. */
  crackle: number;
  hybrid: number;
  /** Seconds without spark in an upshift. */
  shift: number;
  gain: number;
};
/** The gearbox, by the frequencies its teeth meet at. */
export type Box = {
  /** Teeth a turn of the crankshaft: of the bevel at the entrance, and of the pair of each gear. */
  bevel: number;
  pair: number[];
  /** Teeth of the final drive a metre of road. */
  final: number;
  level: number;
  /** Knock of the dogs, and what the casing rings at, Hz. */
  clunk: number;
  ring: number;
  /** What moves the selector: compressed air or an electric motor. */
  shift: 'air' | 'electric';
};
/** Where things are. Angles in degrees: 0 straight ahead of the car, 180 behind it. */
export type Place = {
  exhaust: 'rear' | 'sides' | 'right';
  engine: number;
  box: number;
  /** Where the intake faces, its level from there, and its level in the car. */
  intake: [number, number, number];
  /** How much of the gearbox is heard in the car. */
  cabin: number;
};
export type Part = 'exhaust' | 'intake' | 'block' | 'gearbox' | 'turbo';
export type EngineSpec = {
  name: string;
  idle: number;
  limit: number;
  /** Limit in the top gear, if it is another one. */
  top?: number;
  /** Metres a second at the limit in each gear. */
  gears: number[];
  /** Each firing: crank angle, 0–720°, and the exhaust pipe it goes to. */
  fire: [number, number][];
  voice: Voice;
  box: Box;
  place: Place;
};

const every = (step: number, pipes: string) => [...pipes].map((p, i): [number, number] => [i * step, +p]),
  FLAT_V8 = every(90, '01010101'), // each bank evenly: a scream
  CROSS_V8 = every(90, '01011010'), // 1-5-4-8-6-3-7-2 and the like: each bank unevenly, the burble
  CROSS_V8_AMG = every(90, '01001011'), // 1-5-4-2-6-3-7-8
  EVEN_SIX = every(120, '010101'),
  ODD_V6: [number, number][] = [0, 90, 240, 330, 480, 570].map((d, i) => [d, i % 2]),
  /** Speeds from first to top gear: even steps in speed, so closer ratios higher up. */
  box = (n: number, first: number, top: number) =>
    Array.from({length: n}, (_, i) => first + ((top - first) * i) / (n - 1)),
  // tops: a little over the fastest point of each class on the game's racing line (line.json)
  GTP = box(7, 27, 82),
  GT3 = box(6, 29, 74),
  /** One gearbox for all LMDh by the rules (Xtrac P1359): bevel, pair, final drive; tyres of 349 mm. Its teeth are estimates. */
  XTRAC_LMDH: Box = {
    bevel: 17,
    pair: [8.2, 10.3, 12.1, 13.6, 15.1, 16.4, 17.6],
    final: 19.6,
    level: 0.75,
    clunk: 0.8,
    ring: 620,
    shift: 'air'
  },
  // what the kinds of car have in common
  proto = {crackle: 0.5, hybrid: 1, shift: 0.03},
  gt = {crackle: 1, hybrid: 0, shift: 0.05};

/** By model file (web/public/models/vehicles). In brackets, the real car behind each fictional name. */
export const ENGINES: Record<string, EngineSpec> = {
  // Cadillac V-Series.R: 5.5 V8, naturally aspirated, cross-plane
  gtp: {
    name: 'Calder V-R',
    idle: 1500,
    limit: 8800,
    gears: GTP,
    fire: CROSS_V8,
    box: XTRAC_LMDH,
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [0, 2.2, 1.5], cabin: 0.8},
    voice: {
      ...proto,
      pulse: [0.09, 0.6],
      pipe: [2.1, 5.2],
      ring: [0.42, 0.45],
      side: [0.62, 0.9],
      uneven: 0.1,
      rough: 0.07,
      rasp: 0.83,
      drive: 1.5,
      hp: 190,
      bright: 6500,
      intake: [0.5, 420, 1150],
      block: [6.1, 820, 2300],
      turbo: 0,
      gain: 0.95
    }
  },
  // BMW M Hybrid V8: 4.0 V8 twin turbo, flat-plane
  gtp_2: {
    name: 'Brenner M8 Hybrid',
    idle: 1500,
    limit: 8000,
    gears: GTP,
    fire: FLAT_V8,
    box: XTRAC_LMDH,
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [0, 5.5, 2.5], cabin: 0.8},
    voice: {
      ...proto,
      pulse: [0.14, 0.75],
      pipe: [1.7, 4.4],
      ring: [0.35, 0.5],
      side: [0.6, 0.7],
      uneven: 0.1,
      rough: 0.06,
      rasp: 0.75,
      drive: 1.3,
      hp: 170,
      bright: 4200,
      intake: [0.12, 500, 1400],
      block: [2.4, 900, 2600],
      turbo: 0.8,
      gain: 1.6
    }
  },
  // Lamborghini SC63: 3.8 V8 twin turbo outside the V; flat-plane is an estimate
  gtp_3: {
    name: 'Toro SC6',
    idle: 1500,
    limit: 8200,
    gears: GTP,
    fire: FLAT_V8,
    box: XTRAC_LMDH,
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [0, 13, 5.9], cabin: 0.8},
    voice: {
      ...proto,
      pulse: [0.11, 0.55],
      pipe: [1.25, 3.5],
      ring: [0.5, 0.4],
      side: [0.8, 0.35],
      uneven: 0.07,
      rough: 0.05,
      rasp: 1.1,
      drive: 1.7,
      hp: 220,
      bright: 5200,
      intake: [0.12, 650, 1700],
      block: [7, 980, 2800],
      turbo: 1,
      gain: 0.65
    }
  },
  // Acura ARX-06: 2.4 V6 90° twin turbo; firing 90/150° (three crankpins) is an estimate
  gtp_4: {
    name: 'Arkon RX-6',
    idle: 1700,
    limit: 9512,
    gears: GTP,
    fire: ODD_V6,
    box: XTRAC_LMDH,
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [0, 13, 5.9], cabin: 0.8},
    voice: {
      ...proto,
      pulse: [0.1, 0.5],
      pipe: [1.4, 3.1],
      ring: [0.45, 0.42],
      side: [0.85, 0.3],
      uneven: 0.06,
      rough: 0.05,
      rasp: 1.15,
      drive: 1.6,
      hp: 220,
      bright: 5200,
      intake: [0.1, 800, 1900],
      block: [5.7, 1150, 3300],
      turbo: 1.2,
      gain: 0.76
    }
  },
  // Porsche 963: 4.6 V8 twin turbo, flat-plane as in the 918 Spyder it comes from
  gtp_5: {
    name: 'Falke F9',
    idle: 1400,
    limit: 8158,
    gears: GTP,
    fire: FLAT_V8,
    box: XTRAC_LMDH,
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [0, 8, 3.6], cabin: 0.8},
    voice: {
      ...proto,
      pulse: [0.17, 0.95],
      pipe: [2.4, 6],
      ring: [0.4, 0.5],
      side: [0.72, 0.5],
      uneven: 0.08,
      rough: 0.06,
      rasp: 0.63,
      drive: 1.2,
      hp: 140,
      bright: 3400,
      intake: [0.15, 380, 1050],
      block: [2.7, 860, 2400],
      turbo: 0.7,
      gain: 1.5
    }
  },
  // Oreca 07 with the Gibson GK428: 4.2 V8, naturally aspirated, flat-plane
  lmp2: {
    name: 'Kestrel KA1',
    idle: 1800,
    limit: 8000,
    top: 8500,
    gears: box(6, 31, 80),
    fire: FLAT_V8,
    box: {
      bevel: 19,
      pair: [9.1, 11.6, 13.4, 15.2, 16.9, 18.3],
      final: 20.6,
      level: 0.9,
      clunk: 0.9,
      ring: 680,
      shift: 'air'
    },
    place: {exhaust: 'sides', engine: 95, box: 150, intake: [0, 2, 1.5], cabin: 0.9},
    voice: {
      ...proto,
      hybrid: 0,

      crackle: 0.9,
      pulse: [0.07, 0.45],
      pipe: [1.55, 3.9],
      ring: [0.55, 0.45],
      side: [0.75, 0.45],
      uneven: 0.09,
      rough: 0.05,
      rasp: 0.9,
      drive: 1.9,
      hp: 240,
      bright: 7500,
      intake: [0.6, 700, 1600],
      block: [4, 1000, 3000],
      turbo: 0,
      gain: 0.93
    }
  },
  // BMW M4 GT3 (P58): 3.0 straight six twin turbo; cylinders 1–3 and 4–6 each to its turbo, one exhaust
  gt3: {
    name: 'Brenner M4 GT',
    idle: 1100,
    limit: 7250,
    gears: GT3,
    fire: EVEN_SIX,
    box: {bevel: 0, pair: [12, 15, 17, 20, 22, 24], final: 16.4, level: 0.75, clunk: 1, ring: 480, shift: 'electric'},
    place: {exhaust: 'right', engine: 55, box: 150, intake: [0, 22, 9.9], cabin: 0.6},
    voice: {
      ...gt,
      pulse: [0.15, 0.7],
      pipe: [1.9, 4.9],
      ring: [0.45, 0.5],
      side: [0.8, 0.6],
      uneven: 0.12,
      rough: 0.07,
      rasp: 0.83,
      drive: 1.5,
      hp: 170,
      bright: 4000,
      intake: [0.1, 450, 1300],
      block: [6.3, 760, 2500],
      turbo: 1,
      gain: 0.91
    }
  },
  // Porsche 911 GT3 R (992): 4.2 flat six, naturally aspirated. Its headers are all of a different length, so each cylinder
  // sounds its own way: fitted to the harmonics (orders 0.5 to 20, from 6,000 to 8,000 rpm) of the real car at Imola
  gt3_2: {
    name: 'Falke 92 GT',
    idle: 1300,
    limit: 9400,
    gears: GT3,
    fire: EVEN_SIX,
    box: {
      bevel: 15,
      pair: [13, 17, 20, 24, 24, 28].map(t => (t * 15) / 23),
      final: 39 / (2 * Math.PI * 0.355),
      level: 1,
      clunk: 1.2,
      ring: 560,
      shift: 'electric'
    },
    place: {exhaust: 'rear', engine: 120, box: 115, intake: [20, 14, 1.5], cabin: 1},
    voice: {
      ...gt,
      pulse: [0.04, 0.701],
      pipe: [3.78, 4.353],
      ring: [0, 0.102],
      side: [0.858, 0],
      uneven: 0.09,
      rough: 0.098,
      rasp: 0.99,
      drive: 0.613,
      hp: 241.43,
      bright: 6866.533,
      intake: [0.097, 522.861, 1716.304],
      block: [1.943, 799.188, 4399.685],
      turbo: 0,
      runners: [
        [0.903, 0.993],
        [0.684, 0.174],
        [0.942, 0.209],
        [0.764, 0.165],
        [0.76, 0.456],
        [1.182, 0.126]
      ],
      gain: 1.8
    }
  },
  // Ford Mustang GT3: 5.4 V8 of the Coyote family, naturally aspirated; cross-plane like the Coyote
  gt3_3: {
    name: 'Stallion GT',
    idle: 1150,
    limit: 8250,
    gears: GT3,
    fire: CROSS_V8,
    box: {bevel: 0, pair: [13, 16, 18, 21, 23, 26], final: 15.6, level: 0.6, clunk: 1, ring: 430, shift: 'electric'},
    place: {exhaust: 'sides', engine: 55, box: 150, intake: [0, 6, 2.7], cabin: 0.6},
    voice: {
      ...gt,
      pulse: [0.1, 0.8],
      pipe: [1.7, 3.3],
      ring: [0.38, 0.55],
      side: [0.35, 1.4],
      uneven: 0.12,
      rough: 0.09,
      rasp: 1.05,
      drive: 1.9,
      hp: 150,
      bright: 6000,
      intake: [0.35, 330, 900],
      block: [4.5, 700, 2100],
      turbo: 0,
      gain: 1.5
    }
  },
  // Mercedes-AMG GT3 (M159): 6.2 V8, naturally aspirated, cross-plane
  gt3_4: {
    name: 'Sternwerk GT',
    idle: 1000,
    limit: 7700,
    gears: GT3,
    fire: CROSS_V8_AMG,
    box: {bevel: 0, pair: [14, 17, 19, 21, 24, 25], final: 14.7, level: 0.65, clunk: 1.3, ring: 390, shift: 'air'},
    place: {exhaust: 'sides', engine: 60, box: 150, intake: [0, 8, 3.6], cabin: 0.6},
    voice: {
      ...gt,
      crackle: 1.3,
      pulse: [0.13, 1.1],
      pipe: [2.5, 4.3],
      ring: [0.45, 0.55],
      side: [0.55, 1.1],
      uneven: 0.12,
      rough: 0.1,
      rasp: 0.9,
      drive: 2,
      hp: 120,
      bright: 4800,
      intake: [0.3, 260, 720],
      block: [2.5, 640, 1900],
      turbo: 0,
      gain: 2.7
    }
  },
  // Ferrari 296 GT3: 3.0 V6 120° twin turbo. One bank is heard more than the other, so half the firing note is nearly as
  // loud as the note itself: fitted to levels (orders 0.5 to 20, from 5,000 to 8,000 rpm) measured from behind the car
  gt3_5: {
    name: 'Cavallo C6 GT',
    idle: 1250,
    limit: 8000,
    gears: GT3,
    fire: EVEN_SIX,
    box: {
      bevel: 18,
      pair: [9.6, 12, 13.8, 15.4, 17.1, 18.9],
      final: 18.3,
      level: 0.85,
      clunk: 0.8,
      ring: 640,
      shift: 'electric'
    },
    place: {exhaust: 'rear', engine: 95, box: 150, intake: [50, 30, 13], cabin: 0.9},
    voice: {
      ...gt,
      crackle: 0.7,
      pulse: [0.04, 1.004],
      pipe: [1.283, 5.509],
      ring: [0.079, 0.271],
      side: [0.53, 0.558],
      uneven: 0.035,
      rough: 0.064,
      rasp: 1.066,
      drive: 0.707,
      hp: 85.894,
      bright: 4494.265,
      intake: [0.055, 271.129, 1892.62],
      block: [3.929, 725.146, 2151.931],
      turbo: 1.1,
      runners: [
        [1.538, 0.883],
        [0.49, 0],
        [1.038, 0.681],
        [0.449, 0.2],
        [1.359, 0.671],
        [1.278, 0.37]
      ],
      gain: 1.85
    }
  }
};

/** Gear and revs of a car from its speed. It keeps `gear` until its revs run out, or until the next one down fits well. */
export function gearing(key: string, metresPerSecond: number, gear: number): {gear: number; rpm: number} {
  const {gears, limit, top = limit, idle} = ENGINES[key],
    n = gears.length,
    v = Math.max(0, metresPerSecond || 0);
  let g = Math.min(n, Math.max(1, Math.round(gear) || 1));
  while (g < n && v > gears[g - 1] * 0.985) g++;
  while (g > 1 && v < gears[g - 2] * 0.83) g--;
  const max = g === n ? top : limit;
  return {gear: g, rpm: Math.min(max, Math.max(idle, (v / gears[g - 1]) * max))};
}

export const loadEngines = (ctx: BaseAudioContext): Promise<void> => ctx.audioWorklet.addModule(WORKLET);

export type EngineState = {
  rpm: number;
  throttle: number;
  brake?: number;
  gear?: number;
  /** Pit limiter. */
  limiter?: boolean;
  damage?: number;
  /** Off, the engine runs down; on again, the starter motor and the flare. */
  on?: boolean;
  /** Of the camera round the car, radians: 0 straight ahead of it, π behind. */
  angle?: number;
  /** Camera on its left, −1, or on its right, 1. It matters to a car with its exhaust on one side. */
  side?: number;
  /** Metres. Only changes the mix: far away little but the exhaust is left. The level is for the caller. */
  distance?: number;
  /** Camera on or in the car, 0–1. */
  inside?: number;
};

/** `mute`: parts to leave out, to check the others. */
export function makeEngine(ctx: BaseAudioContext, key: string, mute: Part[] = []) {
  const {name: _, voice, ...spec} = ENGINES[key],
    node = new AudioWorkletNode(ctx, 'engine', {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: {...voice, ...spec, mute, seed: (Math.random() * 2 ** 31) | 0}
    }),
    was: Record<string, number> = {},
    put = (name: string, v: number) => {
      if (was[name] !== v && Number.isFinite(v)) node.parameters.get(name)!.value = was[name] = v;
    };
  return {
    node: node as AudioNode,
    set(p: EngineState) {
      put('rpm', p.rpm);
      put('throttle', p.throttle);
      put('brake', p.brake ?? 0);
      put('gear', p.gear ?? 1);
      put('limiter', +(p.limiter ?? false));
      put('damage', p.damage ?? 0);
      put('on', +(p.on ?? true));
      put('angle', p.angle ?? 2.36);
      put('side', p.side ?? 1);
      put('distance', p.distance ?? 8);
      put('inside', p.inside ?? 0);
    },
    dispose() {
      node.port.postMessage(0);
      node.disconnect();
    }
  };
}
