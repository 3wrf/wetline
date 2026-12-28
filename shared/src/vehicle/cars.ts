export type Drivetrain = 'RWD' | 'AWD' | 'FWD';

export interface CarSpec {
  id: string;
  name: string;
  blurb: string;
  drivetrain: Drivetrain;
  mass: number;
  /** Peak power in watts. */
  power: number;
  /** Tyre friction coefficient in the wet-weather compound this game runs. */
  grip: number;
  /** Distance from centre of mass to each axle, metres. */
  cgToFront: number;
  cgToRear: number;
  cgHeight: number;
  /** 0.5 * rho * Cd * A */
  drag: number;
  /** 0.5 * rho * Cl * A */
  downforce: number;
  brakeG: number;
  maxSteer: number;
  gears: number[];
  redline: number;
  idle: number;
  /** Voice of the engine. 0 cylinders means electric. */
  cylinders: number;
  body: BodySpec;
  defaultColor: string;
}

/** Numbers that drive the procedural bodywork. Lengths in metres. */
export interface BodySpec {
  length: number;
  width: number;
  wheelRadius: number;
  tyreWidth: number;
  clearance: number;
  /** Body-top height at: nose, bonnet, cowl, rear deck, tail. */
  top: [number, number, number, number, number];
  /** Cabin z positions from the front bumper as a fraction of length: cowl, roof front, roof rear, tail. */
  cabin: [number, number, number, number];
  roof: number;
  cabinWidth: number;
  /** Superellipse exponent: higher is boxier. */
  boxiness: number;
  flare: number;
  noseBow: number;
  spoiler: 'none' | 'lip' | 'duck' | 'wing' | 'lmwing';
  lights: 'blade' | 'quad' | 'bar' | 'slit';
  rim: 5 | 6 | 7 | 10;
}

/**
 * Every car is available to everyone, always. There is deliberately no price,
 * level, currency or unlock field anywhere in this type.
 */
export const CARS: readonly CarSpec[] = [
  {
    id: 'vanta-gt', name: 'Vanta GT', blurb: 'Front-engined grand tourer. Settled, quick, forgiving.',
    drivetrain: 'RWD', mass: 1480, power: 395_000, grip: 1.42, cgToFront: 1.32, cgToRear: 1.38, cgHeight: 0.46,
    drag: 0.42, downforce: 0.95, brakeG: 1.35, maxSteer: 0.56, gears: [3.4, 2.3, 1.68, 1.29, 1.03, 0.84], redline: 7400, idle: 900,
    cylinders: 8, defaultColor: '#8c1018',
    body: { length: 4.62, width: 1.96, wheelRadius: 0.35, tyreWidth: 0.29, clearance: 0.12, top: [0.62, 0.84, 0.95, 0.98, 0.9], cabin: [0.36, 0.52, 0.66, 0.92], roof: 1.29, cabinWidth: 0.74, boxiness: 2.9, flare: 0.07, noseBow: 0.32, spoiler: 'duck', lights: 'blade', rim: 10 },
  },
  {
    id: 'kestrel-r', name: 'Kestrel R', blurb: 'Light hot hatch. Late brakes, tidy nose, low top speed.',
    drivetrain: 'FWD', mass: 1140, power: 228_000, grip: 1.4, cgToFront: 1.05, cgToRear: 1.5, cgHeight: 0.48,
    drag: 0.4, downforce: 0.6, brakeG: 1.36, maxSteer: 0.6, gears: [3.3, 2.2, 1.65, 1.3, 1.08, 0.92], redline: 8000, idle: 950,
    cylinders: 4, defaultColor: '#d8dde0',
    body: { length: 4.08, width: 1.84, wheelRadius: 0.325, tyreWidth: 0.24, clearance: 0.14, top: [0.72, 0.92, 1.0, 1.02, 0.98], cabin: [0.29, 0.46, 0.84, 0.985], roof: 1.43, cabinWidth: 0.79, boxiness: 3.5, flare: 0.06, noseBow: 0.26, spoiler: 'lip', lights: 'quad', rim: 7 },
  },
  {
    id: 'moraine-v8', name: 'Moraine V8', blurb: 'Big torque, long bonnet. Mind the throttle on exit.',
    drivetrain: 'RWD', mass: 1690, power: 470_000, grip: 1.34, cgToFront: 1.36, cgToRear: 1.44, cgHeight: 0.5,
    drag: 0.48, downforce: 0.7, brakeG: 1.24, maxSteer: 0.6, gears: [3.0, 2.05, 1.5, 1.16, 0.94, 0.76], redline: 6600, idle: 750,
    cylinders: 8, defaultColor: '#1d3d2c',
    body: { length: 4.86, width: 1.98, wheelRadius: 0.36, tyreWidth: 0.31, clearance: 0.14, top: [0.78, 0.96, 1.02, 1.04, 0.98], cabin: [0.4, 0.545, 0.68, 0.9], roof: 1.36, cabinWidth: 0.75, boxiness: 3.8, flare: 0.06, noseBow: 0.18, spoiler: 'lip', lights: 'quad', rim: 5 },
  },
  {
    id: 'solace-e', name: 'Solace E', blurb: 'Electric saloon. Instant shove and all-wheel traction.',
    drivetrain: 'AWD', mass: 1980, power: 540_000, grip: 1.4, cgToFront: 1.45, cgToRear: 1.45, cgHeight: 0.4,
    drag: 0.4, downforce: 0.75, brakeG: 1.28, maxSteer: 0.54, gears: [1.15], redline: 17000, idle: 0,
    cylinders: 0, defaultColor: '#2b4a63',
    body: { length: 4.92, width: 1.96, wheelRadius: 0.36, tyreWidth: 0.27, clearance: 0.13, top: [0.7, 0.9, 1.0, 1.04, 1.02], cabin: [0.27, 0.45, 0.68, 0.95], roof: 1.4, cabinWidth: 0.77, boxiness: 3.0, flare: 0.05, noseBow: 0.3, spoiler: 'lip', lights: 'bar', rim: 5 },
  },
  {
    id: 'halcyon-s', name: 'Halcyon S', blurb: 'Mid-engined supercar. Sharp turn-in, huge drive out.',
    drivetrain: 'RWD', mass: 1390, power: 490_000, grip: 1.5, cgToFront: 1.52, cgToRear: 1.1, cgHeight: 0.41,
    drag: 0.41, downforce: 1.35, brakeG: 1.42, maxSteer: 0.52, gears: [3.2, 2.25, 1.7, 1.34, 1.08, 0.89, 0.75], redline: 8600, idle: 1000,
    cylinders: 10, defaultColor: '#c8790a',
    body: { length: 4.54, width: 2.02, wheelRadius: 0.35, tyreWidth: 0.32, clearance: 0.1, top: [0.5, 0.74, 0.88, 0.98, 0.94], cabin: [0.27, 0.46, 0.56, 0.86], roof: 1.17, cabinWidth: 0.7, boxiness: 2.7, flare: 0.08, noseBow: 0.42, spoiler: 'lip', lights: 'slit', rim: 10 },
  },
  {
    id: 'sable-rs', name: 'Sable RS', blurb: 'Short, loose coupe that likes to go sideways.',
    drivetrain: 'RWD', mass: 1240, power: 285_000, grip: 1.33, cgToFront: 1.2, cgToRear: 1.3, cgHeight: 0.45,
    drag: 0.39, downforce: 0.65, brakeG: 1.3, maxSteer: 0.72, gears: [3.5, 2.35, 1.72, 1.34, 1.1, 0.92], redline: 8200, idle: 900,
    cylinders: 6, defaultColor: '#5a5f66',
    body: { length: 4.24, width: 1.82, wheelRadius: 0.33, tyreWidth: 0.27, clearance: 0.12, top: [0.64, 0.84, 0.94, 0.96, 0.92], cabin: [0.36, 0.52, 0.66, 0.9], roof: 1.27, cabinWidth: 0.75, boxiness: 3.2, flare: 0.09, noseBow: 0.26, spoiler: 'wing', lights: 'bar', rim: 6 },
  },
  {
    id: 'ironwood-x', name: 'Ironwood X', blurb: 'Tall rally machine. Barely notices the run-off.',
    drivetrain: 'AWD', mass: 1520, power: 330_000, grip: 1.38, cgToFront: 1.28, cgToRear: 1.36, cgHeight: 0.56,
    drag: 0.52, downforce: 0.7, brakeG: 1.28, maxSteer: 0.64, gears: [3.6, 2.4, 1.75, 1.35, 1.08, 0.9], redline: 7200, idle: 950,
    cylinders: 5, defaultColor: '#c9b26a',
    body: { length: 4.3, width: 1.94, wheelRadius: 0.38, tyreWidth: 0.27, clearance: 0.24, top: [0.9, 1.08, 1.16, 1.18, 1.12], cabin: [0.29, 0.44, 0.82, 0.975], roof: 1.6, cabinWidth: 0.8, boxiness: 4.0, flare: 0.09, noseBow: 0.2, spoiler: 'wing', lights: 'quad', rim: 7 },
  },
  {
    id: 'zephyr-lm', name: 'Zephyr LM', blurb: 'Endurance prototype. Downforce rewards commitment.',
    drivetrain: 'AWD', mass: 1060, power: 480_000, grip: 1.5, cgToFront: 1.5, cgToRear: 1.3, cgHeight: 0.34,
    drag: 0.5, downforce: 2.3, brakeG: 1.55, maxSteer: 0.46, gears: [3.0, 2.2, 1.7, 1.36, 1.11, 0.93, 0.79], redline: 9000, idle: 1200,
    cylinders: 6, defaultColor: '#e6e8ea',
    body: { length: 4.72, width: 2.0, wheelRadius: 0.35, tyreWidth: 0.34, clearance: 0.07, top: [0.4, 0.66, 0.7, 0.78, 0.66], cabin: [0.3, 0.44, 0.53, 0.9], roof: 1.08, cabinWidth: 0.52, boxiness: 3.2, flare: 0.12, noseBow: 0.46, spoiler: 'lmwing', lights: 'blade', rim: 5 },
  },
];

const byId = new Map(CARS.map((c) => [c.id, c]));
export const getCar = (id: string): CarSpec => byId.get(id) ?? CARS[0]!;
export const isCarId = (id: unknown): id is string => typeof id === 'string' && byId.has(id);

export const PAINTS = ['#8c1018', '#c8790a', '#c9b26a', '#1d3d2c', '#2b4a63', '#123a8a', '#4a2358', '#5a5f66', '#e6e8ea', '#0b0c0e'] as const;
export const isPaint = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
