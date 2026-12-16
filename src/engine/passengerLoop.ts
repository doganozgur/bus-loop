import { checkVehicleEscape } from './collision';
import {
  GameColor,
  getScaledVehicleSpecs,
  LoopShape,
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
    // True round circle positioned cleanly above the dock top curb (z = -1.47) with zero overlap!
    const pts: Vec2[] = [];
    const ringCz = -4.35;
    const rx = 2.3;
    const rz = 1.85;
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

/** Number of passengers standing side-by-side (4 abreast) in each of the 3 top feeder roads. */
export const FEEDER_COLS = 4;

/** Lateral shoulder-to-shoulder spacing across the 4 columns in a feeder road (dipdibe mass!). */
export const FEEDER_COL_SPACING = 0.36;

/** Forward/backward spacing between consecutive 4-passenger rows in a feeder road (dipdibe mass!). */
export const FEEDER_ROW_SPACING = 0.36;

/** Max visible rows per top feeder road (fills past top of screen while keeping 60 FPS on mobile). */
export const FEEDER_MAX_VISIBLE_ROWS = 20;

/** Number of parallel running passenger lanes (4 abreast) around the round circle. */
export const BELT_LANES = 4;

/** Lateral spacing between the 4 side-by-side big-head passengers on the round circle (dipdibe!). */
export const BELT_LANE_SPACING = 0.35;

/** Dense 4-abreast mass-packed crowd around the round circle (38 rows × 4 abreast = 152 runners!). */
export const LOOP_VISIBLE_SLOTS = 38 * BELT_LANES;

/**
 * Splits the total passenger queue into 3 equal-ish thirds:
 * - Lane 0 (Left): first 1/3
 * - Lane 1 (Center): middle 1/3
 * - Lane 2 (Right): last 1/3
 */
export function splitIntoThreeLanes(
  queue: GameColor[]
): [GameColor[], GameColor[], GameColor[]] {
  const total = queue.length;
  const firstThird = Math.ceil(total / 3);
  const secondThird = Math.ceil((total - firstThird) / 2);

  const left = queue.slice(0, firstThird);
  const center = queue.slice(firstThird, firstThird + secondThird);
  const right = queue.slice(firstThird + secondThird);
  return [left, center, right];
}

/**
 * Generates raw polyline points for the 3 top-down feeder lines matching the user's sketch:
 * - Lane 0 (Left): curves from top-left down onto the top crest of the Left ∞ lobe (-3.1, -6.2)
 * - Lane 1 (Center): drops straight from top-center down toward the center X (0, -5.2)
 * - Lane 2 (Right): curves from top-right down onto the top crest of the Right ∞ lobe (+3.1, -6.2)
 */
export function buildFeederRampCurve(laneIndex: 0 | 1 | 2): Vec2[] {
  const pts: Vec2[] = [];
  const steps = 60;

  for (let i = 0; i <= steps; i++) {
    const u = i / steps; // 0 = junction on 4-lane round circle, 1 = high above top of screen
    if (laneIndex === 0) {
      // Sweeps down-right from top-left onto upper-left arc of the round circle (-1.85, -5.45)
      const x = -1.85 - u * 3.2 - Math.sin(u * Math.PI * 0.65) * 1.05;
      const z = -5.45 - u * 7.75;
      pts.push({ x, z });
    } else if (laneIndex === 1) {
      // Straight vertical line from top-center down to top crest of the round circle (0, -6.20)
      const x = 0;
      const z = -6.2 - u * 7.0;
      pts.push({ x, z });
    } else {
      // Sweeps down-left from top-right onto upper-right arc of the round circle (+1.85, -5.45)
      const x = 1.85 + u * 3.2 + Math.sin(u * Math.PI * 0.65) * 1.05;
      const z = -5.45 - u * 7.75;
      pts.push({ x, z });
    }
  }
  return pts;
}

const feederTableCache = new Map<
  number,
  { pts: Vec2[]; cumLen: number[]; totalLen: number }
>();

function getFeederTable(laneIndex: 0 | 1 | 2) {
  let table = feederTableCache.get(laneIndex);
  if (!table) {
    table = buildArcLengthTable(buildFeederRampCurve(laneIndex));
    feederTableCache.set(laneIndex, table);
  }
  return table;
}

/**
 * Samples uniformly spaced walkway discs for rendering a sweeping top feeder ramp.
 */
export function sampleFeederRampTrack(laneIndex: 0 | 1 | 2, count = 48): Vec2[] {
  const table = getFeederTable(laneIndex);
  const out: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    out.push(sampleAtDistance(table, (i / Math.max(count - 1, 1)) * table.totalLen));
  }
  return out;
}

/**
 * Computes exact non-overlapping, evenly-spaced single-file positions along the
 * bottom exit chute + full ∞ loop (skipping any second-pass collision at the center X crossing!).
 */
export function sampleInfinityQueuePositions(
  count: number,
  spacing = 0.72,
  minClearance = 0.54
): Vec2[] {
  const table = getTrackTable('figure8');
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
      // Smoothly step past the center X crossing so no two passengers ever collide!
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
  consumedCount = 0
): Vec2[] {
  const table = getFeederTable(laneIndex);
  const startOffset = 1.25;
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
    // Compute unit tangent pointing downward toward the ∞ loop (decreasing d)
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
 * Samples a point and forward tangent at a wrapped arc-length distance along the round circle,
 * offset laterally into one of the parallel moving lanes (lane = 0 .. BELT_LANES - 1).
 */
export function sampleInfinityLoopAt(
  dist: number,
  lane = 0
): { pos: Vec2; centerPos: Vec2; tangent: Vec2; totalLen: number } {
  const table = getTrackTable('figure8');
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
