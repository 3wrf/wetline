export type SkyId = 'night' | 'dusk' | 'twilight';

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
];

export const getTrackDef = (id: string): TrackDef => TRACKS.find((t) => t.id === id) ?? TRACKS[0]!;
export const isTrackId = (id: unknown): id is string => TRACKS.some((t) => t.id === id);
