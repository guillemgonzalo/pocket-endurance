/* What each car weighs, where its engine sits, and how its body moves on its springs. Every wheel follows the road by
   itself; the body hangs from the four springs, so weight goes forward on the brakes, back on power and to the outside
   of a corner. It only draws: lap times and places are the race engine's. Metres, kg, radians. No DOM.
   Weights: the published figures of the car each model is based on (LMDh and GT3 balance of performance, LMP2 rules).
   Nobody publishes the front share, the height of the centre of gravity or how spread out the weight is: those are
   estimates from where the real engine is. */
type Mass = {
  kg: number; // without fuel
  front: number; // share of it on the front wheels
  cg: number; // height of the centre of gravity
  spin: number; // how far the weight lies from the middle: a mid-engined car turns and pitches quicker
  hz: number; // how stiff the springs are. ponytail: about half the real ones, or nothing would show at this size
  squat: number; // how far the air pushes it down at 80 m/s
  tank: number; // kg of fuel, full
  skid: boolean; // titanium blocks under the floor: sparks
};
const gtp = (kg: number): Mass => ({kg, front: 0.47, cg: 0.3, spin: 1.15, hz: 2.4, squat: 0.014, tank: 65, skid: true}),
  gt3 = (kg: number, front: number, cg: number, spin: number): Mass => ({
    kg,
    front,
    cg,
    spin,
    hz: 2.2,
    squat: 0.008,
    tank: 80,
    skid: false
  });
/** By model file (CHASSIS in rules.ts). */
export const MASS: Record<string, Mass> = {
  gtp: gtp(1058), // all the prototypes: engine in the middle
  gtp_2: gtp(1059),
  gtp_3: gtp(1040), // no figure published for this one and the next
  gtp_4: gtp(1040),
  gtp_5: gtp(1100),
  lmp2: {...gtp(950), front: 0.46, hz: 2.3, tank: 56},
  gt3: gt3(1290, 0.51, 0.45, 1.36), // engine in front
  gt3_2: gt3(1265, 0.41, 0.43, 1.34), // behind the rear axle
  gt3_3: gt3(1300, 0.52, 0.46, 1.38), // in front
  gt3_4: gt3(1300, 0.49, 0.45, 1.3), // in front, set back towards the driver
  gt3_5: gt3(1270, 0.43, 0.42, 1.18) // in the middle
};
/** Measured on the model: metres ahead (+) of its origin, half the track, and the lowest bodywork [ahead, height]. */
export type Shape = {front: number; rear: number; half: number; low: number[][]};
export type Ride = {
  y: number[]; // the body from its place at rest: height of the centre of gravity, nose up, left side up
  dy: number[]; // and how fast they change
  up: number[]; // each wheel from its place at rest: front left, front right, rear left, rear right
  hit: number[] | null; // the floor touching the road this frame: [metres ahead, how hard in m/s]
};
export const still = (): Ride => ({y: [0, 0, 0], dy: [0, 0, 0], up: [0, 0, 0, 0], hit: null});
const G = 9.81,
  STEP = 1 / 90, // s at most at a time
  BAR = 2.2, // anti-roll bars, × the springs
  FEED = 0.3, // how much of a bump gets through a spring to the body: the dampers let the wheel go up quickly
  TRAVEL = 0.045, // the most a wheel goes up into its arch
  FLOOR = 0.035, // m from the road to the floor at rest: the skid blocks; and some models sit lower than the real car
  SIDE = [1, -1, 1, -1];
/** How far ahead of the model's origin the weight is. */
const middle = (m: Mass, s: Shape) => s.rear + m.front * (s.front - s.rear);
/** How high the body is over its place at rest at a point x ahead and z to the left. */
export const bodyY = (r: Ride, m: Mass, s: Shape, x: number, z: number) =>
  r.y[0] + (x - middle(m, s)) * r.y[1] + z * r.y[2];
/** dt seconds on its springs. fuel = 0-1 of the tank, push = m/s² forward and to the right, v = m/s, road = height of
 *  the road under each wheel. */
export function ride(r: Ride, m: Mass, s: Shape, fuel: number, push: number[], v: number, road: number[], dt: number) {
  const long = s.front - s.rear,
    x = [(1 - m.front) * long, (1 - m.front) * long, -m.front * long, -m.front * long],
    share = [m.front / 2, m.front / 2, (1 - m.front) / 2, (1 - m.front) / 2],
    k = ((2 * Math.PI * m.hz) ** 2 * m.kg) / (m.kg + fuel * m.tank), // a full car is softer, and lower
    [ax, ay] = push.map(a => Math.max(-2.5 * G, Math.min(2.5 * G, a))),
    down = -((G * fuel * m.tank) / m.kg) * (k / (2 * Math.PI * m.hz) ** 2) - k * m.squat * Math.min(1.2, v / 80) ** 2,
    ground = Math.min(...road),
    // stiffness against going up, pitching and rolling
    stiff = [k, (k * long * long * m.front * (1 - m.front)) / m.spin ** 2, (k * BAR * s.half ** 2) / 0.5 ** 2],
    sum = (f: (i: number) => number) => road.reduce((t, y, i) => t + share[i] * k * FEED * y * f(i), 0),
    want = [
      down + sum(() => 1),
      (sum(i => x[i]) + ax * m.cg) / m.spin ** 2,
      (sum(i => SIDE[i] * s.half * BAR) - ay * m.cg) / 0.5 ** 2
    ];
  r.hit = null;
  for (let left = Math.min(dt, 0.25); left > 1e-6; left -= STEP) {
    const h = Math.min(left, STEP);
    for (let j = 0; j < 3; j++) {
      r.dy[j] += (want[j] - stiff[j] * r.y[j] - 1.1 * Math.sqrt(stiff[j]) * r.dy[j]) * h;
      r.y[j] += r.dy[j] * h;
    }
    // the floor stops at the road
    for (const [at, y] of s.low) {
      const deep = ground - bodyY(r, m, s, at, 0) - (m.skid ? FLOOR : Math.max(y, FLOOR));
      if (deep <= 0) continue;
      const hard = Math.max(0, -(r.dy[0] + (at - middle(m, s)) * r.dy[1]));
      if (hard > (r.hit?.[1] ?? 0)) r.hit = [at, hard];
      r.y[0] += deep;
      r.dy[0] = Math.max(0, r.dy[0]);
    }
  }
  r.up = road.map((y, i) => Math.min(y, bodyY(r, m, s, i < 2 ? s.front : s.rear, SIDE[i] * s.half) + TRAVEL));
}
