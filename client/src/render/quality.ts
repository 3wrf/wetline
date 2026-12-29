export type QualityId = 'low' | 'medium' | 'high';
export interface Quality {
  /** Cap on device pixel ratio. */
  pixelRatio: number;
  msaa: number;
  reflectionScale: number;
  volumetricScale: number;
  fogSteps: number;
  shadowSize: number;
  /** Width of the live picture in the driver's mirrors. 0 leaves them dark. */
  mirror: number;
  /** Samples for shading in corners and light bounced between nearby surfaces. 0 turns both off. */
  indirect: number;
  /** Taps along the path of a moving picture, for the look of a 1/60 s shutter. */
  motion: number;
  /** Multiplier on instanced prop counts. */
  density: number;
}
export const QUALITY: Record<QualityId, Quality> = {
  low: { pixelRatio: 1, msaa: 2, reflectionScale: 0.28, volumetricScale: 0.34, fogSteps: 12, shadowSize: 1024, mirror: 160, indirect: 0, motion: 0, density: 0.4 },
  medium: { pixelRatio: 1.25, msaa: 2, reflectionScale: 0.4, volumetricScale: 0.4, fogSteps: 16, shadowSize: 1536, mirror: 256, indirect: 8, motion: 4, density: 0.75 },
  high: { pixelRatio: 2, msaa: 4, reflectionScale: 0.6, volumetricScale: 0.5, fogSteps: 32, shadowSize: 2048, mirror: 512, indirect: 14, motion: 8, density: 1 },
};
