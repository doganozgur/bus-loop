export type GameColor =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'brown';

export type VehicleSize = 'car' | 'van' | 'bus';

export type VehicleStatus =
  | 'parked'
  | 'escaping'
  | 'docked'
  | 'departing'
  | 'departed';

export type ExitMode = 'straight' | 'arc';

export type LoopShape = 'oval' | 'figure8' | 'diamond';

/**
 * Selectable visual & geometric variants for the revolving passenger loop walkway.
 * Add new variant IDs here and register their geometry in `LOOP_PATH_VARIANTS` (`passengerLoop.ts`).
 */
export type LoopPathVariantId = 'oval' | 'stadium' | 'peanut';

/** User or game-level preference: a fixed variant or `'auto'` (cycles per level). */
export type LoopVariantPreference = LoopPathVariantId | 'auto';

export type BoosterType = 'vip' | 'arrange' | 'jumble';

export type DockSlotType = 'vip' | 'standard' | 'locked';

export type GamePhase = 'playing' | 'won' | 'stuck' | 'paused';

export interface Vec2 {
  x: number;
  z: number;
}

export interface VehicleDimensions {
  length: number;
  width: number;
  capacity: number;
}

export const VEHICLE_SPECS: Record<VehicleSize, VehicleDimensions> = {
  car: { length: 0.86, width: 0.54, capacity: 16 },
  van: { length: 1.14, width: 0.57, capacity: 24 },
  bus: { length: 1.48, width: 0.6, capacity: 40 },
};

/**
 * Dynamically scales vehicle dimensions based on how many vehicles are on the lot:
 * - Lower vehicle counts (<= 26, e.g. early levels) scale up to 1.26x for chunky, readable proportions
 * - High/mega vehicle counts (50..70, e.g. Level 95..200) scale smoothly down to 0.85x
 *   so every vehicle fits comfortably inside the perspective viewport with zero corner overflow.
 */
export function getVehicleScaleForCount(vehicleCount: number): number {
  const minCount = 24;
  const maxCount = 70;
  const maxScale = 1.7;
  const minScale = 0.88;

  if (vehicleCount <= minCount) return maxScale;
  if (vehicleCount >= maxCount) return minScale;

  const t = (vehicleCount - minCount) / (maxCount - minCount);
  return Number((minScale + (maxScale - minScale) * Math.pow(1 - t, 1.75)).toFixed(3));
}

export function getScaledVehicleSpecs(
  size: VehicleSize,
  scale = 1
): VehicleDimensions {
  const base = VEHICLE_SPECS[size];
  return {
    length: Number((base.length * scale).toFixed(4)),
    width: Number((base.width * scale).toFixed(4)),
    capacity: base.capacity,
  };
}

/**
 * Smooth, monotonically increasing difficulty factor in [0, 1] across Levels 1..200:
 * - Level 1: 0.00 (accessible onboarding)
 * - Level 6: ~0.30 (7 colors, 4-5 peel layers, chunky color waves, buried-color mismatches)
 * - Level 20: ~0.65 (deep gatekeeper chains, high slot pressure)
 * - Level 200: 1.00 (maximum multi-layer challenge)
 */
export function getDifficultyFactor(levelId: number): number {
  const lv = Math.max(1, levelId);
  const early = Math.pow(Math.min(1, (lv - 1) / 28), 0.58);
  const late = Math.min(1, (lv - 1) / 199);
  return Number((early * 0.78 + late * 0.22).toFixed(3));
}

export interface ColorPaletteEntry {
  hex: string;
  accentHex: string;
  symbol: string;
}

export const COLOR_PALETTE: Record<GameColor, ColorPaletteEntry> = {
  red: { hex: '#ef4444', accentHex: '#b91c1c', symbol: '●' },
  orange: { hex: '#f97316', accentHex: '#c2410c', symbol: '▲' },
  yellow: { hex: '#facc15', accentHex: '#ca8a04', symbol: '■' },
  green: { hex: '#22c55e', accentHex: '#15803d', symbol: '◆' },
  cyan: { hex: '#06b6d4', accentHex: '#0e7490', symbol: '★' },
  blue: { hex: '#3b82f6', accentHex: '#1d4ed8', symbol: '✚' },
  purple: { hex: '#a855f7', accentHex: '#7e22ce', symbol: '◎' },
  pink: { hex: '#ec4899', accentHex: '#be185d', symbol: '♥' },
  brown: { hex: '#a16207', accentHex: '#713f12', symbol: '✦' },
};

export interface ArcConfig {
  center: Vec2;
  radius: number;
  /** 1 = clockwise in XZ, -1 = counter-clockwise */
  direction: 1 | -1;
  /** Exit when polar angle passes within threshold of this angle, or after sweep */
  exitAngle: number;
}

export interface VehicleDef {
  id: string;
  color: GameColor;
  size: VehicleSize;
  x: number;
  z: number;
  /** Angle in radians in XZ plane: 0 = +X, -PI/2 = -Z (toward dock) */
  angle: number;
  exitMode?: ExitMode;
  arc?: ArcConfig;
  /** If true, vehicle starts covered under a dark '?' tarp until unobstructed */
  mystery?: boolean;
}

export interface VehicleState extends VehicleDef {
  capacity: number;
  length: number;
  width: number;
  status: VehicleStatus;
  boardedCount: number;
  dockSlotIndex: number | null;
  /** True while still covered under a dark '?' tarp (reveals once unobstructed) */
  mysteryHidden?: boolean;
}

export interface DockSlot {
  index: number;
  type: DockSlotType;
  unlocked: boolean;
  vehicleId: string | null;
}

export interface LevelDef {
  id: number;
  nameKey: string;
  loopShape: LoopShape;
  /** Environment prop flavor around loop */
  scenery: 'shelters' | 'benches';
  /** Optional uniform scale multiplier derived from vehicle count (1.0..1.42) */
  vehicleScale?: number;
  /** Wave 0 vehicles (always immediately on the parking lot) */
  vehicles: VehicleDef[];
  /** Optional multi-wave vehicle batches (includes wave 0 as waves[0]) for mega levels up to 10,000 passengers */
  waves?: VehicleDef[][];
  /** Explicit passenger queue order; if omitted, generated deterministically from vehicles */
  passengerSeed?: number;
  /** Coin reward on completion */
  rewardCoins: number;
}

export interface EscapeCheckResult {
  canEscape: boolean;
  blockedById: string | null;
  hitDistance: number;
  waypoints: Vec2[];
}

export interface BoardingEvent {
  passengerColor: GameColor;
  vehicleId: string;
  dockSlotIndex: number;
  vehicleFull: boolean;
  sourceLane: 0 | 1 | 2;
  beltSlotIndex: number;
  boardedCount?: number;
}

export const BOOSTER_UNLOCK_LEVELS: Record<BoosterType, number> = {
  vip: 1,
  arrange: 8,
  jumble: 13,
};

export const LOT_BOUNDS = {
  minX: -6.2,
  maxX: 6.2,
  minZ: 1.65,
  maxZ: 11.4,
};
