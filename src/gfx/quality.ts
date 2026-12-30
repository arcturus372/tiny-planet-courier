export type Tier = 'low' | 'medium' | 'high' | 'ultra';
export type QualitySetting = 'auto' | Tier;

export interface Quality {
  tier: Tier;
  maxRatio: number;
  /** Off = draw straight to the screen with ACES only. */
  post: boolean;
  samples: number;
  shadow: number;
  /** Icosphere subdivisions of the ground. */
  ground: number;
  /** Extra segments on round shapes. */
  smooth: number;
  /** Leaf cards per canopy. */
  leaves: number;
  /** Clumps of grass, single flowers and floating sparkles. */
  grass: number;
  flowers: number;
  motes: number;
  detailMaps: boolean;
  clearcoat: boolean;
  ao: number;
  fogSteps: number;
  ssrSteps: number;
  planar: boolean;
  waves: number;
  motionBlur: boolean;
}

export const TIERS: Record<Tier, Quality> = {
  low: { tier: 'low', maxRatio: 1.5, post: false, samples: 0, shadow: 1024, ground: 34, smooth: 0, leaves: 26, grass: 5000, flowers: 700, motes: 60, detailMaps: false, clearcoat: false, ao: 0, fogSteps: 0, ssrSteps: 0, planar: false, waves: 6, motionBlur: false },
  medium: { tier: 'medium', maxRatio: 1, post: true, samples: 0, shadow: 1536, ground: 40, smooth: 1, leaves: 40, grass: 10000, flowers: 1500, motes: 120, detailMaps: true, clearcoat: false, ao: 0, fogSteps: 6, ssrSteps: 0, planar: false, waves: 10, motionBlur: false },
  high: { tier: 'high', maxRatio: 1.25, post: true, samples: 4, shadow: 2048, ground: 60, smooth: 1, leaves: 72, grass: 24000, flowers: 2400, motes: 160, detailMaps: true, clearcoat: true, ao: 9, fogSteps: 16, ssrSteps: 20, planar: false, waves: 16, motionBlur: true },
  ultra: { tier: 'ultra', maxRatio: 2, post: true, samples: 4, shadow: 4096, ground: 84, smooth: 2, leaves: 120, grass: 42000, flowers: 3400, motes: 220, detailMaps: true, clearcoat: true, ao: 14, fogSteps: 28, ssrSteps: 32, planar: true, waves: 24, motionBlur: true },
};

export const lower = (t: Tier): Tier => (t === 'ultra' ? 'high' : t === 'high' ? 'medium' : 'low');

/** A first guess from the graphics chip; the frame rate corrects it later. */
export function guessTier(gpu: string, touch: boolean): Tier {
  if (touch) return 'low';
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/nvidia|geforce|rtx|radeon rx|apple m\d|arc\b/i.test(gpu)) return 'high';
  return 'medium';
}
