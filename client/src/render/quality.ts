export type QualityId = 'low' | 'medium' | 'high';
export interface Quality {
  /** Cap on device pixel ratio. */
  pixelRatio: number;
  msaa: number;
  reflectionScale: number;
  volumetricScale: number;
  fogSteps: number;
  shadowSize: number;
  /** Multiplier on instanced prop counts. */
  density: number;
}
export const QUALITY: Record<QualityId, Quality> = {
  low: { pixelRatio: 0.85, msaa: 2, reflectionScale: 0.28, volumetricScale: 0.34, fogSteps: 12, shadowSize: 1024, density: 0.4 },
  medium: { pixelRatio: 1, msaa: 2, reflectionScale: 0.4, volumetricScale: 0.4, fogSteps: 16, shadowSize: 1536, density: 0.75 },
  high: { pixelRatio: 1.5, msaa: 4, reflectionScale: 0.6, volumetricScale: 0.5, fogSteps: 32, shadowSize: 2048, density: 1 },
};
