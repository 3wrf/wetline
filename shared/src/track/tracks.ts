export type SkyId = 'night' | 'dusk' | 'twilight' | 'morning' | 'noon' | 'sunset' | 'moon' | 'frost' | 'gloom';
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

export interface TrackDef {
  id: string;
  name: string;
  blurb: string;
  seed: number;
  halfWidth: number;
  /** Paved-to-barrier run-off, metres. */
  runoff: number;
  sky: SkyId;
  /** 0 dry .. 1 standing water */
  wetness: number;
  rain: number;
  /** 0 open country .. 1 dense city */
  urban: number;
  trees: number;
  hills: number;
  /** Control points: x, z, elevation. The first straight holds the grid. */
  points: readonly (readonly [number, number, number])[];
  /** Summer when absent. */
  season?: Season;
  /** Something is out there among the trees. */
  haunted?: boolean;
  /** An open road through nature instead of a circuit: no walls, no laps, the day and the year pass. */
  free?: {
    /** How far from the road one can drive, metres. */
    reach: number;
    /** Control points a stretch runs between. */
    bridge: readonly [number, number]; tunnel: readonly [number, number];
    /** Half length and half width of the lake under the bridge, and how far its water lies below the road. */
    lake: readonly [number, number, number];
    /** Half length, half width and height of the mountain over the tunnel. */
    peak: readonly [number, number, number];
  };
}

export const TRACKS: readonly TrackDef[] = [
  {
    id: 'harrow', name: 'Harrow Circuit', blurb: 'Fast and flowing at blue hour, floodlit, with rain just passed.',
    seed: 4107, halfWidth: 7, runoff: 4.5, sky: 'twilight', wetness: 0.8, rain: 0.22, urban: 0.45, trees: 1, hills: 10,
    points: [
      [-200, -250, 0], [0, -255, 0], [180, -250, 0], [300, -222, 1], [345, -130, 3], [290, -45, 5], [200, -20, 6], [150, 50, 6],
      [200, 130, 5], [305, 165, 4], [335, 250, 3], [260, 320, 3], [120, 300, 5], [50, 215, 7], [20, 110, 7], [-55, 60, 6],
      [-140, 90, 4], [-190, 190, 3], [-280, 225, 3], [-350, 150, 3], [-345, 30, 2], [-275, -55, 1], [-300, -150, 0], [-290, -225, 0],
    ],
  },
  {
    id: 'foundry', name: 'Foundry Quarter', blurb: 'Tight neon streets. Walls close, standing water, heavy rain.',
    seed: 9120, halfWidth: 6.5, runoff: 2.6, sky: 'night', wetness: 1, rain: 1, urban: 1, trees: 0.15, hills: 2,
    points: [
      [-150, -180, 0], [40, -182, 0], [165, -170, 0], [205, -90, 1], [135, -45, 2], [110, 20, 2], [190, 62, 1], [212, 150, 0],
      [130, 195, 0], [20, 180, 0], [-10, 90, 1], [-55, 20, 2], [-130, 15, 2], [-172, 90, 1], [-250, 100, 0], [-290, 10, 0],
      [-265, -110, 0], [-230, -168, 0],
    ],
  },
  {
    id: 'cinder', name: 'Cinder Pass', blurb: 'Long climb through pines at dusk, then a committed descent.',
    seed: 2718, halfWidth: 6.5, runoff: 3.8, sky: 'dusk', wetness: 0.55, rain: 0, urban: 0, trees: 2, hills: 34,
    points: [
      [-240, -300, 0], [0, -318, 0], [220, -300, 3], [355, -220, 9], [380, -85, 15], [280, -10, 20], [290, 105, 24], [385, 205, 26],
      [340, 330, 23], [185, 350, 19], [85, 255, 15], [90, 125, 12], [0, 60, 10], [-95, 130, 11], [-130, 265, 12], [-255, 330, 10],
      [-375, 240, 7], [-370, 95, 5], [-265, 20, 3], [-255, -85, 2], [-350, -180, 1], [-345, -268, 0],
    ],
  },
  {
    id: 'frosthorn', name: 'Frosthorn', blurb: 'Fresh snow under great white peaks. Wide, quiet corners and a frozen valley.',
    seed: 6031, halfWidth: 7, runoff: 4.6, sky: 'frost', wetness: 0.12, rain: 0, urban: 0, trees: 1.15, hills: 30, season: 'winter',
    points: [
      [-260, -330, 0], [-40, -345, 0], [190, -335, 2], [360, -270, 6], [430, -130, 11], [390, 20, 16], [300, 110, 20], [310, 230, 24],
      [390, 340, 27], [330, 460, 27], [180, 480, 24], [70, 390, 20], [30, 270, 17], [-60, 190, 15], [-170, 230, 14], [-240, 340, 13],
      [-370, 380, 11], [-470, 280, 8], [-450, 140, 5], [-340, 60, 4], [-310, -60, 3], [-400, -160, 1], [-390, -280, 0],
    ],
  },
  {
    id: 'wolfwood', name: 'Wolfwood', blurb: 'A road through old forest at midnight. Something howls, and something watches.',
    seed: 1313, halfWidth: 6.2, runoff: 3.6, sky: 'gloom', wetness: 0.62, rain: 0, urban: 0, trees: 2.5, hills: 22, season: 'autumn', haunted: true,
    points: [
      [-230, -300, 0], [-20, -312, 0], [170, -300, 1], [300, -240, 3], [320, -120, 5], [220, -50, 7], [130, 10, 8], [170, 110, 8],
      [290, 150, 7], [370, 240, 6], [320, 350, 5], [190, 360, 5], [100, 280, 7], [0, 230, 9], [-90, 300, 10], [-200, 350, 9],
      [-310, 290, 7], [-320, 170, 6], [-220, 90, 6], [-150, 0, 5], [-210, -90, 3], [-330, -130, 1], [-350, -240, 0],
    ],
  },
  {
    id: 'longway', name: 'The Long Way', blurb: 'No race. Open country, a bridge, a mountain tunnel, and the day passing.',
    seed: 5521, halfWidth: 5.6, runoff: 2, sky: 'morning', wetness: 0.06, rain: 0, urban: 0, trees: 1, hills: 40,
    points: [
      [-1300, -1050, 8], [-900, -1080, 8], [-500, -1000, 12], [-150, -1080, 16], [250, -1040, 14], [600, -900, 18], [930, -960, 22], [1250, -900, 27],
      [1450, -620, 31], [1390, -260, 35], [1340, 40, 38], [1310, 350, 38], [1290, 650, 36], [1380, 940, 41], [1220, 1230, 52], [880, 1290, 62], [600, 1110, 70],
      [300, 1040, 73], [30, 1015, 74], [-240, 990, 73], [-500, 1040, 69], [-800, 1240, 60], [-1150, 1200, 50], [-1390, 950, 42], [-1290, 650, 36],
      [-950, 500, 32], [-660, 250, 28], [-880, -40, 24], [-1230, -160, 20], [-1540, -400, 14], [-1580, -760, 10],
    ],
    free: { reach: 110, bridge: [10, 11], tunnel: [17, 19], lake: [470, 128, 27], peak: [286, 340, 85] },
  },
];
/** Circuits to race on, and the road that is only for driving. */
export const CIRCUITS = TRACKS.filter((t) => !t.free);
export const FREE_RIDE = TRACKS.find((t) => t.free)!;

export const getTrackDef = (id: string): TrackDef => TRACKS.find((t) => t.id === id) ?? TRACKS[0]!;
export const isTrackId = (id: unknown): id is string => TRACKS.some((t) => t.id === id);
