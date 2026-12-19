import { checkVehicleEscape } from './collision';
import {
  GameColor,
  getScaledVehicleSpecs,
  LoopPathVariantId,
  LoopShape,
  LoopVariantPreference,
  Vec2,
  VehicleDef,
  VehicleState,
} from './types';

/** Deterministic PRNG (Mulberry32) */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PassengerQueueOptions {
  /** Proportional level difficulty in [0, 1] controlling wave chunkiness and buried-color pressure */
  difficulty?: number;
  /** Vehicle scale multiplier so extraction simulation matches the actual parking lot OBBs */
  vehicleScale?: number;
}

/**
 * Generates a guaranteed-solvable passenger queue for a level by simulating
 * a valid vehicle extraction order, grouping passengers into chunky color waves,
 * and applying difficulty-scaled "buried color" shifts (pulling inner-layer colors
 * ahead of outer blockers within a safe <4-slot window so the player must clear
 * gatekeepers strategically without ever making the level unsolvable).
 */
export function generatePassengerQueue(
  vehicles: VehicleDef[],
  seed = 1337,
  options: PassengerQueueOptions = {}
): GameColor[] {
  const rng = createRng(seed);
  const difficulty = Math.max(0, Math.min(1, options.difficulty ?? 0.2));
  const vehicleScale = options.vehicleScale ?? 1;

  const sim: VehicleState[] = vehicles.map((v) => {
    const spec = getScaledVehicleSpecs(v.size, vehicleScale);
    return {
      ...v,
      capacity: spec.capacity,
      length: spec.length,
      width: spec.width,
      status: 'parked',
      boardedCount: 0,
      dockSlotIndex: null,
    };
  });

  const extractionOrder: { vehicle: VehicleState; layer: number }[] = [];
  let guard = 0;
  let currentLayer = 0;

  while (extractionOrder.length < sim.length && guard < sim.length * 4) {
    guard++;
    const escapable = sim.filter(
      (v) => v.status === 'parked' && checkVehicleEscape(v, sim).canEscape
    );
    if (escapable.length === 0) {
      const remaining = sim.filter((v) => v.status === 'parked');
      for (const r of remaining) {
        r.status = 'departed';
        extractionOrder.push({ vehicle: r, layer: currentLayer });
      }
      break;
    }

    const pickIdx = Math.floor(rng() * escapable.length);
    const chosen = escapable[pickIdx];
    chosen.status = 'departed';
    extractionOrder.push({ vehicle: chosen, layer: currentLayer });
    if (escapable.length <= 2) currentLayer++;
  }

  // Strategic "Buried Color" ordering: pull inner-layer vehicles' passenger waves slightly ahead
  // of outer blocking vehicles (strictly bounded by maxShift <= 1..2 so 4 standard dock slots
  // can ALWAYS park the blocker(s) and solve the level with zero boosters).
  const ordered = [...extractionOrder];
  if (difficulty >= 0.12 && ordered.length >= 4) {
    const swapProb = Math.min(0.65, 0.22 + difficulty * 0.55);
    const maxLookahead = difficulty >= 0.28 ? 2 : 1;
    let i = 0;
    while (i < ordered.length - 1) {
      const step = maxLookahead === 2 && i + 2 < ordered.length && rng() < difficulty * 0.65 ? 2 : 1;
      const a = ordered[i];
      const b = ordered[i + step];
      if (a.vehicle.color !== b.vehicle.color && rng() < swapProb) {
        ordered[i] = b;
        ordered[i + step] = a;
        i += step + 1;
      } else {
        i += 1;
      }
    }
  }

  // Scale wave chunkiness with difficulty:
  // - Early levels (diff < 0.15): 16-passenger bands for forgiving boarding
  // - Mid levels (Lv 6+, diff >= 0.25): 24-passenger chunky waves
  // - Hard levels (diff >= 0.5): full 40-passenger solid color waves that punish wrong dock picks
  const maxChunk = difficulty < 0.15 ? 16 : difficulty < 0.45 ? 24 : 40;
  const blocks: { color: GameColor; count: number }[] = [];
  for (const entry of ordered) {
    let rem = entry.vehicle.capacity;
    while (rem > 0) {
      const chunk = Math.min(maxChunk, rem);
      blocks.push({ color: entry.vehicle.color, count: chunk });
      rem -= chunk;
    }
  }

  // Light local interleaving only on early levels; high levels keep solid chunky waves
  const interleaveProb = Math.max(0.08, 0.28 - difficulty * 0.22);
  for (let i = 0; i < blocks.length - 1; i++) {
    if (rng() < interleaveProb && blocks[i].color !== blocks[i + 1].color) {
      const tmp = blocks[i];
      blocks[i] = blocks[i + 1];
      blocks[i + 1] = tmp;
      i++;
    }
  }

  const queue: GameColor[] = [];
  for (const b of blocks) {
    for (let c = 0; c < b.count; c++) {
      queue.push(b.color);
    }
  }
  return queue;
}

/**
 * Generates a guaranteed-solvable passenger queue across multiple waves of vehicles
 * (fast O(waveSize^2) per wave even for 10,000-passenger mega levels!).
 */
export function generatePassengerQueueForWaves(
  waves: VehicleDef[][],
  seed = 1337,
  options: PassengerQueueOptions = {}
): GameColor[] {
  const full: GameColor[] = [];
  for (let w = 0; w < waves.length; w++) {
    const waveQueue = generatePassengerQueue(waves[w], seed + w * 997, options);
    for (let i = 0; i < waveQueue.length; i++) {
      full.push(waveQueue[i]);
    }
  }
  return full;
}

/**
 * Generates raw high-resolution polyline points for the requested loop topology,
 * starting at the bottom boarding funnel (x = 0, z ≈ -2.2).
 */
function buildRawLoopCurve(shape: LoopShape): Vec2[] {
  const pts: Vec2[] = [];
  const cz = -4.4;

  if (shape === 'oval') {
    // Smooth 2-ring spiral: outer oval -> smooth inward transition -> inner oval
    const outerSteps = 180;
    for (let i = 0; i <= outerSteps; i++) {
      const u = i / outerSteps;
      const theta = Math.PI / 2 + u * Math.PI * 1.92;
      pts.push({
        x: Math.cos(theta) * 4.5,
        z: cz + Math.sin(theta) * 2.15,
      });
    }
    const innerSteps = 140;
    for (let i = 0; i <= innerSteps; i++) {
      const u = i / innerSteps;
      const theta = Math.PI / 2 - 0.08 * Math.PI + u * Math.PI * 1.85;
      pts.push({
        x: Math.cos(theta) * 3.1,
        z: cz + Math.sin(theta) * 1.25,
      });
    }
    return pts;
  }

  if (shape === 'figure8') {
    // Wide horizontal oval positioned cleanly above the taller dock top curb (z = -1.97) with zero overlap!
    const pts: Vec2[] = [];
    const ringCz = -4.8;
    const rx = 2.65;
    const rz = 1.58;
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const theta = u * Math.PI * 2;
      const x = Math.cos(theta) * rx;
      const z = ringCz + Math.sin(theta) * rz;
      pts.push({ x, z });
    }
    return pts;
  }

  // Diamond 2-ring path
  const addDiamondRing = (rx: number, rz: number, segSteps: number) => {
    const verts: Vec2[] = [
      { x: 0, z: cz + rz },
      { x: rx, z: cz },
      { x: 0, z: cz - rz },
      { x: -rx, z: cz },
      { x: -0.35, z: cz + rz - 0.12 },
    ];
    for (let s = 0; s < 4; s++) {
      const a = verts[s];
      const b = verts[s + 1];
      for (let k = 0; k < segSteps; k++) {
        const u = k / segSteps;
        pts.push({
          x: a.x + (b.x - a.x) * u,
          z: a.z + (b.z - a.z) * u,
        });
      }
    }
  };
  addDiamondRing(4.7, 2.2, 40);
  addDiamondRing(3.05, 1.32, 32);
  return pts;
}

function buildArcLengthTable(raw: Vec2[]): { pts: Vec2[]; cumLen: number[]; totalLen: number } {
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < raw.length; i++) {
    total += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].z - raw[i - 1].z);
    cumLen.push(total);
  }
  return { pts: raw, cumLen, totalLen: total };
}

function sampleAtDistance(
  table: { pts: Vec2[]; cumLen: number[]; totalLen: number },
  dist: number
): Vec2 {
  const d = Math.max(0, Math.min(dist, table.totalLen));
  const { pts, cumLen } = table;
  let lo = 0;
  let hi = cumLen.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(cumLen[hi] - cumLen[lo], 1e-6);
  const t = (d - cumLen[lo]) / segLen;
  return {
    x: pts[lo].x + (pts[hi].x - pts[lo].x) * t,
    z: pts[lo].z + (pts[hi].z - pts[lo].z) * t,
  };
}

export interface LoopIslandPolygon {
  /** Closed 2D polygon points in world XZ for the inner grass island */
  grassPoints: Vec2[];
  /** Closed 2D polygon points in world XZ for the white inner curb rim */
  curbPoints: Vec2[];
}

export interface LoopPathVariant {
  id: LoopPathVariantId;
  /** i18n key for UI display */
  labelKey: string;
  /** Builds the closed high-resolution centerline curve (clockwise in XZ) */
  buildCurve: () => Vec2[];
  /** Junction points where Left (0), Center (1), and Right (2) feeder roads attach */
  feederJunctions: readonly [Vec2, Vec2, Vec2];
  /** Inner grass islands with matching white curbs */
  islands: LoopIslandPolygon[];
  /** Front/bottom boarding zone minimum Z threshold */
  boardingMinZ: number;
  /** Horizontal boarding reach around each dock slot's anchor X */
  boardingReachX: number;
  /** Number of walkway discs used to render the smooth track */
  trackSamples: number;
}

export const DEFAULT_LOOP_VARIANT: LoopPathVariantId = 'oval';

export const LOOP_PATH_VARIANT_IDS: readonly LoopPathVariantId[] = [
  'oval',
  'stadium',
  'peanut',
];

function buildEllipsePoints(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  steps = 64
): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(theta) * rx,
      z: cz + Math.sin(theta) * rz,
    });
  }
  return pts;
}

function buildStadiumPoints(
  cx: number,
  cz: number,
  straightHalf: number,
  radius: number,
  arcSteps = 48,
  lineSteps = 32,
  closeLoop = false
): Vec2[] {
  const pts: Vec2[] = [];
  // Right semicircle (-PI/2 -> +PI/2)
  for (let i = 0; i <= arcSteps; i++) {
    const theta = -Math.PI / 2 + (i / arcSteps) * Math.PI;
    pts.push({
      x: cx + straightHalf + Math.cos(theta) * radius,
      z: cz + Math.sin(theta) * radius,
    });
  }
  // Bottom straight (+S -> -S)
  for (let i = 1; i <= lineSteps; i++) {
    const u = i / lineSteps;
    pts.push({
      x: cx + straightHalf - 2 * straightHalf * u,
      z: cz + radius,
    });
  }
  // Left semicircle (+PI/2 -> +3PI/2)
  for (let i = 1; i <= arcSteps; i++) {
    const theta = Math.PI / 2 + (i / arcSteps) * Math.PI;
    pts.push({
      x: cx - straightHalf + Math.cos(theta) * radius,
      z: cz + Math.sin(theta) * radius,
    });
  }
  // Top straight (-S -> +S)
  const topEnd = closeLoop ? lineSteps : lineSteps - 1;
  for (let i = 1; i <= topEnd; i++) {
    const u = i / lineSteps;
    pts.push({
      x: cx - straightHalf + 2 * straightHalf * u,
      z: cz - radius,
    });
  }
  return pts;
}

function buildPeanutPoints(
  cx: number,
  cz: number,
  rx: number,
  sin1: number,
  sin3: number,
  steps = 240,
  closeLoop = false
): Vec2[] {
  const pts: Vec2[] = [];
  const end = closeLoop ? steps : steps - 1;
  for (let i = 0; i <= end; i++) {
    const theta = (i / steps) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(theta) * rx,
      z: cz + Math.sin(theta) * sin1 + Math.sin(3 * theta) * sin3,
    });
  }
  return pts;
}

/**
 * Registry of all passenger loop path variants.
 * To add a new shape, simply add a new entry here and in `LoopPathVariantId`.
 */
export const LOOP_PATH_VARIANTS: Record<LoopPathVariantId, LoopPathVariant> = {
  // Variant 1: Classic wide horizontal oval (original default)
  oval: {
    id: 'oval',
    labelKey: 'loopVariant.oval',
    buildCurve: () => {
      const pts: Vec2[] = [];
      const ringCz = -4.8;
      const rx = 2.65;
      const rz = 1.58;
      const steps = 240;
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        pts.push({
          x: Math.cos(theta) * rx,
          z: ringCz + Math.sin(theta) * rz,
        });
      }
      return pts;
    },
    feederJunctions: [
      { x: -2.65, z: -4.65 },
      { x: 0, z: -6.2 },
      { x: 2.65, z: -4.65 },
    ],
    islands: [
      {
        grassPoints: buildEllipsePoints(0, -4.8, 1.52, 0.58, 64),
        curbPoints: buildEllipsePoints(0, -4.8, 1.62, 0.68, 64),
      },
    ],
    boardingMinZ: -3.9,
    boardingReachX: 2.35,
    trackSamples: 130,
  },

  // Variant 2: Wide racetrack / stadium with straight top & bottom promenades
  stadium: {
    id: 'stadium',
    labelKey: 'loopVariant.stadium',
    buildCurve: () => buildStadiumPoints(0, -4.82, 1.75, 1.52, 48, 36, true),
    feederJunctions: [
      { x: -3.27, z: -4.82 },
      { x: 0, z: -6.34 },
      { x: 3.27, z: -4.82 },
    ],
    islands: [
      {
        grassPoints: buildStadiumPoints(0, -4.82, 1.75, 0.48, 28, 12, false),
        curbPoints: buildStadiumPoints(0, -4.82, 1.75, 0.58, 28, 12, false),
      },
    ],
    boardingMinZ: -3.9,
    boardingReachX: 2.55,
    trackSamples: 150,
  },

  // Variant 3: Wavy peanut / bowtie promenade with pinched center waist
  peanut: {
    id: 'peanut',
    labelKey: 'loopVariant.peanut',
    buildCurve: () => buildPeanutPoints(0, -4.82, 3.35, 1.66, 0.5, 260, true),
    feederJunctions: [
      { x: -3.35, z: -4.82 },
      { x: 0, z: -5.98 },
      { x: 3.35, z: -4.82 },
    ],
    islands: [
      {
        grassPoints: buildPeanutPoints(0, -4.82, 2.15, 0.44, 0.26, 96, false),
        curbPoints: buildPeanutPoints(0, -4.82, 2.25, 0.54, 0.28, 96, false),
      },
    ],
    boardingMinZ: -4.05,
    boardingReachX: 2.55,
    trackSamples: 160,
  },
};

export function getLoopPathVariant(variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT): LoopPathVariant {
  return LOOP_PATH_VARIANTS[variantId] ?? LOOP_PATH_VARIANTS[DEFAULT_LOOP_VARIANT];
}

/**
 * Resolves the active loop path variant from either an explicit user choice
 * or `'auto'` (which cycles cleanly across variants per level).
 */
export function resolveLoopPathVariant(
  levelId: number,
  preference: LoopVariantPreference = DEFAULT_LOOP_VARIANT
): LoopPathVariantId {
  if (preference === 'auto') {
    const idx = Math.max(0, levelId - 1) % LOOP_PATH_VARIANT_IDS.length;
    return LOOP_PATH_VARIANT_IDS[idx];
  }
  return preference in LOOP_PATH_VARIANTS ? preference : DEFAULT_LOOP_VARIANT;
}

const variantTrackTableCache = new Map<
  LoopPathVariantId,
  { pts: Vec2[]; cumLen: number[]; totalLen: number }
>();

function getVariantTrackTable(variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT) {
  let table = variantTrackTableCache.get(variantId);
  if (!table) {
    const variant = getLoopPathVariant(variantId);
    table = buildArcLengthTable(variant.buildCurve());
    variantTrackTableCache.set(variantId, table);
  }
  return table;
}

const trackTableCache = new Map<
  LoopShape,
  { pts: Vec2[]; cumLen: number[]; totalLen: number }
>();

function getTrackTable(shape: LoopShape) {
  let table = trackTableCache.get(shape);
  if (!table) {
    table = buildArcLengthTable(buildRawLoopCurve(shape));
    trackTableCache.set(shape, table);
  }
  return table;
}

/**
 * Samples `count` uniformly arc-length-spaced points covering the requested loop variant
 * (used for rendering the smooth paved walkway).
 */
export function sampleLoopVariantTrack(
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT,
  count?: number
): Vec2[] {
  const variant = getLoopPathVariant(variantId);
  const table = getVariantTrackTable(variantId);
  const total = Math.max(count ?? variant.trackSamples, 2);
  const out: Vec2[] = [];
  for (let i = 0; i < total; i++) {
    const d = (i / (total - 1)) * table.totalLen;
    out.push(sampleAtDistance(table, d));
  }
  return out;
}

/**
 * Samples `count` uniformly arc-length-spaced points covering the full loop track
 * (used for rendering the smooth paved walkway).
 */
export function sampleLoopTrack(shape: LoopShape, count: number): Vec2[] {
  const table = getTrackTable(shape);
  const total = Math.max(count, 2);
  const out: Vec2[] = [];
  for (let i = 0; i < total; i++) {
    const d = (i / (total - 1)) * table.totalLen;
    out.push(sampleAtDistance(table, d));
  }
  return out;
}

/** World X coordinates of the 3 top-down passenger lanes (Left, Center, Right). */
export const LANE_X: readonly [number, number, number] = [-2.6, 0, 2.6];

/** Starting Z coordinate at the bottom boarding gate of each lane. */
export const LANE_GATE_Z = -1.95;

/** Z coordinate where the 3 top feeder lanes connect into the top of the ∞ loop. */
export const FEEDER_ENTRY_Z = -5.0;

/** Exact tight crowd spacing between passengers in each top feeder lane. */
export const PASSENGER_LANE_SPACING = 0.46;

/** Number of passengers standing side-by-side (4 abreast) in each side feeder road. */
export const FEEDER_COLS = 4;

/** Lateral shoulder-to-shoulder spacing across the 4 columns in a feeder road (scaled for 1.3x passengers). */
export const FEEDER_COL_SPACING = 0.43;

/** Forward/backward spacing between consecutive 4-passenger rows in a feeder road (6 rows visible per side on mobile). */
export const FEEDER_ROW_SPACING = 0.44;

/** Max visible rows per side feeder road (fills past screen edge while keeping 60 FPS on mobile). */
export const FEEDER_MAX_VISIBLE_ROWS = 12;

/** Number of parallel running passenger lanes (4 abreast) around the oval. */
export const BELT_LANES = 4;

/** Lateral spacing between the 4 side-by-side big-head passengers on the oval (scaled for 1.3x passengers). */
export const BELT_LANE_SPACING = 0.43;

/** Dense 4-abreast mass-packed crowd around the oval (32 rows × 4 abreast = 128 runners). */
export const LOOP_VISIBLE_SLOTS = 32 * BELT_LANES;

/**
 * Splits the total passenger queue 50/50 into Left (Lane 0) and Right (Lane 2) side feeders,
 * strictly aligned to 4-passenger row boundaries (`BELT_LANES`) so no 4-person group is ever split!
 */
export function splitIntoThreeLanes(
  queue: GameColor[]
): [GameColor[], GameColor[], GameColor[]] {
  const totalRows = Math.floor(queue.length / BELT_LANES);
  const leftRows = Math.ceil(totalRows / 2);
  const half = leftRows * BELT_LANES;
  const left = queue.slice(0, half);
  const right = queue.slice(half);
  return [left, [], right];
}

/**
 * Generates raw polyline points for the 2 side feeder roads sweeping into the active loop variant:
 * - Lane 0 (Left): sweeps smoothly from the left side edge into the variant's left flank junction
 * - Lane 1 (Center): unused (kept empty so top-center green park stays completely open)
 * - Lane 2 (Right): mirrors Lane 0 from the right side edge into the variant's right flank junction
 */
export function buildFeederRampCurve(
  laneIndex: 0 | 1 | 2,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
): Vec2[] {
  const variant = getLoopPathVariant(variantId);
  const junction = variant.feederJunctions[laneIndex];
  const pts: Vec2[] = [];
  const steps = 60;

  for (let i = 0; i <= steps; i++) {
    const u = i / steps; // 0 = junction on left/right side of loop, 1 = past outer screen edge
    if (laneIndex === 0) {
      const x = junction.x - u * 8.2;
      const z = junction.z - Math.pow(u, 1.75) * 8.5;
      pts.push({ x, z });
    } else if (laneIndex === 1) {
      const x = junction.x;
      const z = junction.z - u * 7.0;
      pts.push({ x, z });
    } else {
      const x = junction.x + u * 8.2;
      const z = junction.z - Math.pow(u, 1.75) * 8.5;
      pts.push({ x, z });
    }
  }
  return pts;
}

const feederTableCache = new Map<
  string,
  { pts: Vec2[]; cumLen: number[]; totalLen: number }
>();

function getFeederTable(
  laneIndex: 0 | 1 | 2,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
) {
  const key = `${variantId}_${laneIndex}`;
  let table = feederTableCache.get(key);
  if (!table) {
    table = buildArcLengthTable(buildFeederRampCurve(laneIndex, variantId));
    feederTableCache.set(key, table);
  }
  return table;
}

/**
 * Samples uniformly spaced walkway discs for rendering a sweeping top feeder ramp.
 */
export function sampleFeederRampTrack(
  laneIndex: 0 | 1 | 2,
  count = 48,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
): Vec2[] {
  const table = getFeederTable(laneIndex, variantId);
  const out: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    out.push(sampleAtDistance(table, (i / Math.max(count - 1, 1)) * table.totalLen));
  }
  return out;
}

/**
 * Computes exact non-overlapping, evenly-spaced single-file positions along the
 * loop variant (skipping any second-pass collision at crossings!).
 */
export function sampleInfinityQueuePositions(
  count: number,
  spacing = 0.72,
  minClearance = 0.54,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
): Vec2[] {
  const table = getVariantTrackTable(variantId);
  const out: Vec2[] = [];
  let dist = 0;

  while (out.length < count && dist <= table.totalLen - 0.15) {
    const candidate = sampleAtDistance(table, dist);
    const overlapsExisting = out.some(
      (p) => Math.hypot(p.x - candidate.x, p.z - candidate.z) < minClearance
    );

    if (!overlapsExisting) {
      out.push(candidate);
      dist += spacing;
    } else {
      // Smoothly step past any crossing so no two passengers ever collide!
      dist += 0.22;
    }
  }
  return out;
}

/**
 * Computes exact 4-abreast (4 side-by-side per row) world XZ positions for incoming
 * passengers descending from the top of the screen along each widened sweeping feeder road.
 * Using `consumedCount`, each passenger stays in their own fixed column while the front row
 * drains 4 -> 3 -> 2 -> 1 -> 0; once a full row clears, all rows behind glide straight forward
 * in unison with zero sideways zig-zagging.
 */
export function sampleTopFeederPositions(
  laneIndex: 0 | 1 | 2,
  count: number,
  rowSpacing = FEEDER_ROW_SPACING,
  consumedCount = 0,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
): Vec2[] {
  const table = getFeederTable(laneIndex, variantId);
  const startOffset = 1.35;
  const maxVisible = Math.min(count, FEEDER_MAX_VISIBLE_ROWS * FEEDER_COLS);
  const baseRow = Math.floor(consumedCount / FEEDER_COLS);
  const out: Vec2[] = [];

  for (let i = 0; i < maxVisible; i++) {
    const origIdx = consumedCount + i;
    const row = Math.floor(origIdx / FEEDER_COLS) - baseRow;
    const col = origIdx % FEEDER_COLS;
    const d = startOffset + row * rowSpacing;
    if (d > table.totalLen) break;

    const center = sampleAtDistance(table, d);
    // Compute unit tangent pointing downward toward the loop (decreasing d)
    const pAhead = sampleAtDistance(table, Math.max(0, d - 0.15));
    const pBehind = sampleAtDistance(table, Math.min(table.totalLen, d + 0.15));
    const dx = pAhead.x - pBehind.x;
    const dz = pAhead.z - pBehind.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;

    // Rightward perpendicular normal across the feeder road
    const nx = tz;
    const nz = -tx;
    const lateral = (col - (FEEDER_COLS - 1) / 2) * FEEDER_COL_SPACING;

    out.push({
      x: center.x + nx * lateral,
      z: center.z + nz * lateral,
    });
  }
  return out;
}

/**
 * Samples a point and forward tangent at a wrapped arc-length distance along the active
 * loop variant, offset laterally into one of the parallel moving lanes (lane = 0 .. BELT_LANES - 1).
 */
export function sampleInfinityLoopAt(
  dist: number,
  lane = 0,
  variantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT
): { pos: Vec2; centerPos: Vec2; tangent: Vec2; totalLen: number } {
  const table = getVariantTrackTable(variantId);
  const wrapped = ((dist % table.totalLen) + table.totalLen) % table.totalLen;
  const centerPos = sampleAtDistance(table, wrapped);

  const prevD = ((wrapped - 0.16) % table.totalLen + table.totalLen) % table.totalLen;
  const nextD = (wrapped + 0.16) % table.totalLen;
  const pPrev = sampleAtDistance(table, prevD);
  const pNext = sampleAtDistance(table, nextD);
  const dx = pNext.x - pPrev.x;
  const dz = pNext.z - pPrev.z;
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;
  const nx = -tz;
  const nz = tx;

  const lateral = (lane - (BELT_LANES - 1) / 2) * BELT_LANE_SPACING;

  return {
    pos: {
      x: centerPos.x + nx * lateral,
      z: centerPos.z + nz * lateral,
    },
    centerPos,
    tangent: { x: tx, z: tz },
    totalLen: table.totalLen,
  };
}

/**
 * Computes exact equal-distance world XZ positions for passengers standing in the queue,
 * guaranteeing uniform spacing between every passenger with zero overlap or bunching.
 */
export function samplePassengerPositions(
  shape: LoopShape,
  count: number,
  spacing = 0.62
): Vec2[] {
  const table = getTrackTable(shape);
  const maxFit = Math.max(1, Math.floor(table.totalLen / spacing));
  const visibleCount = Math.min(count, maxFit);
  const out: Vec2[] = [];

  for (let i = 0; i < visibleCount; i++) {
    out.push(sampleAtDistance(table, i * spacing));
  }
  return out;
}
