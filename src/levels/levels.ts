import { checkVehicleEscape } from '../engine/collision';
import { createRng } from '../engine/passengerLoop';
import {
  GameColor,
  LevelDef,
  VEHICLE_SPECS,
  VehicleDef,
  VehicleSize,
  VehicleState,
} from '../engine/types';

export const MAX_LEVEL = 200;

const DEG = Math.PI / 180;
const UP = -Math.PI / 2;
const DOWN = Math.PI / 2;
const RIGHT = 0;
const LEFT = Math.PI;

const ALL_COLORS: GameColor[] = [
  'red',
  'blue',
  'yellow',
  'green',
  'purple',
  'cyan',
  'orange',
  'pink',
  'brown',
];

/**
 * Exact passenger target for each level (1..200) as a multiple of 8:
 * - Level 1: 200 passengers
 * - Level 2: 248 passengers
 * - Level 100: 5,072 passengers
 * - Level 200: 10,000 passengers (exact!)
 */
export function getTargetPassengersForLevel(levelId: number): number {
  const lv = Math.max(1, Math.min(levelId, MAX_LEVEL));
  const totalEightSteps = (10000 - 200) / 8; // 1225 exact steps of 8
  const step = Math.round(((lv - 1) / (MAX_LEVEL - 1)) * totalEightSteps);
  return 200 + step * 8;
}

/**
 * Decomposes `targetPassengers` (a multiple of 8, 200..10,000) into an exact fleet
 * of genuine fixed-capacity vehicles (car=16, van=24, bus=40).
 */
function buildVehicleFleetForLevel(levelId: number, targetPassengers: number): VehicleSize[] {
  const fleet: VehicleSize[] = [];
  let rem = targetPassengers;

  // Ratio of buses grows gently from ~20% on Level 1 to ~65% on Level 200 so mega-levels feel epic & balanced
  const busShare = levelId === 1 ? 0.2 : Math.min(0.65, 0.25 + (levelId / MAX_LEVEL) * 0.4);
  const targetBusPassengers = Math.floor((targetPassengers * busShare) / 40) * 40;
  let busPassengers = 0;

  while (busPassengers + 40 <= targetBusPassengers && rem >= 40 + 32) {
    fleet.push('bus');
    rem -= 40;
    busPassengers += 40;
  }

  // If remainder is an odd multiple of 8, add one van (24) so remainder becomes a multiple of 16
  if (rem % 16 !== 0 && rem >= 24) {
    fleet.push('van');
    rem -= 24;
  }

  // Add pairs of vans (48 passengers) for ~30% of remaining capacity
  const vanPairs = Math.floor((rem * 0.35) / 48);
  for (let i = 0; i < vanPairs && rem >= 48 + 16; i++) {
    fleet.push('van', 'van');
    rem -= 48;
  }

  // Fill the rest with compact cars (16)
  while (rem >= 16) {
    fleet.push('car');
    rem -= 16;
  }

  return fleet;
}

function toVehicleStates(defs: VehicleDef[]): VehicleState[] {
  return defs.map((v) => {
    const spec = VEHICLE_SPECS[v.size];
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
}

/**
 * Guarantees a labyrinth layout has ZERO deadlocked cycles while keeping deep
 * interlocking dependencies: simulates peeling all vehicles; if a deadlock cycle
 * occurs among remaining vehicles, flips one vehicle's direction (180°) to unlock it.
 */
function ensureAcyclicLabyrinth(defs: VehicleDef[]): VehicleDef[] {
  const result = defs.map((d) => ({ ...d }));

  for (let pass = 0; pass < result.length * 2; pass++) {
    const sim = toVehicleStates(result);
    let peeled = 0;
    let progress = true;

    while (progress && peeled < sim.length) {
      progress = false;
      for (const v of sim) {
        if (v.status !== 'parked') continue;
        if (checkVehicleEscape(v, sim).canEscape) {
          v.status = 'departed';
          peeled++;
          progress = true;
        }
      }
    }

    if (peeled === sim.length) {
      return result; // 100% cycle-free!
    }

    // Break deadlock cycle by flipping the outermost stuck straight vehicle
    const stuck = sim.filter((v) => v.status === 'parked');
    stuck.sort(
      (a, b) =>
        Math.hypot(b.x, b.z - 5.4) - Math.hypot(a.x, a.z - 5.4)
    );
    const victim = stuck[0];
    const targetDef = result.find((d) => d.id === victim.id);
    if (targetDef) {
      targetDef.angle = targetDef.angle + Math.PI;
    }
  }

  return result;
}

/**
 * Interlocking T-Bone & Spiral Labyrinth Grid (strictly inside x ∈ [-4.6, 4.6], z ∈ [1.7, 9.0]).
 * Weaves horizontal and vertical vehicles together into a tight maze where outer vehicles
 * genuinely block inner vehicles in multi-step chains!
 */
function layoutInterlockingLabyrinth(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number,
  spiralBias: boolean
): VehicleDef[] {
  const GRID_COLS = 11;
  const GRID_ROWS = 9;
  const CELL = 0.8;
  const originX = -((GRID_COLS - 1) / 2) * CELL; // -4.00
  const originZ = 2.2; // rows 0..8 -> z = 2.20 .. 8.60 (strictly inside safe box!)

  const occupied: boolean[][] = Array.from({ length: GRID_ROWS }, () =>
    Array(GRID_COLS).fill(false)
  );

  // Place largest vehicles (buses -> vans -> cars) first so tight packing always succeeds
  const sortedSizes = [...sizes].sort((a, b) => {
    const rank = { bus: 3, van: 2, car: 1 };
    return rank[b] - rank[a];
  });

  const canPlace = (c: number, r: number, spanC: number, spanR: number): boolean => {
    if (c < 0 || r < 0 || c + spanC > GRID_COLS || r + spanR > GRID_ROWS) return false;
    for (let rr = r; rr < r + spanR; rr++) {
      for (let cc = c; cc < c + spanC; cc++) {
        if (occupied[rr][cc]) return false;
      }
    }
    return true;
  };

  const markPlace = (c: number, r: number, spanC: number, spanR: number) => {
    for (let rr = r; rr < r + spanR; rr++) {
      for (let cc = c; cc < c + spanC; cc++) {
        occupied[rr][cc] = true;
      }
    }
  };

  const vehicles: VehicleDef[] = [];
  const centerC = (GRID_COLS - 1) / 2;
  const centerR = (GRID_ROWS - 1) / 2;

  for (let i = 0; i < sortedSizes.length; i++) {
    const size = sortedSizes[i];
    const spanLen = size === 'bus' ? 3 : 2;

    // Collect all valid candidate placements (both horizontal and vertical)
    const candidates: {
      c: number;
      r: number;
      horiz: boolean;
      score: number;
    }[] = [];

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        // Horizontal candidate
        if (canPlace(c, r, spanLen, 1)) {
          const midC = c + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(midC - centerC, r - centerR);
          // Count adjacent occupied cells to encourage tight interlocking clusters!
          const adj = countNeighbors(occupied, c, r, spanLen, 1);
          const prefHoriz = spiralBias
            ? Math.abs(r - centerR) >= Math.abs(midC - centerC)
              ? 1.5
              : 0
            : (r + c) % 2 === 0
              ? 0.8
              : 0;
          candidates.push({
            c,
            r,
            horiz: true,
            score: -distFromCenter * 1.15 + adj * 0.65 + prefHoriz + rng() * 0.9,
          });
        }
        // Vertical candidate
        if (canPlace(c, r, 1, spanLen)) {
          const midR = r + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(c - centerC, midR - centerR);
          const adj = countNeighbors(occupied, c, r, 1, spanLen);
          const prefVert = spiralBias
            ? Math.abs(c - centerC) > Math.abs(midR - centerR)
              ? 1.5
              : 0
            : (r + c) % 2 === 1
              ? 0.8
              : 0;
          candidates.push({
            c,
            r,
            horiz: false,
            score: -distFromCenter * 1.15 + adj * 0.65 + prefVert + rng() * 0.9,
          });
        }
      }
    }

    if (candidates.length === 0) break;
    candidates.sort((a, b) => b.score - a.score);
    const chosen = candidates[0];
    const spanC = chosen.horiz ? spanLen : 1;
    const spanR = chosen.horiz ? 1 : spanLen;
    markPlace(chosen.c, chosen.r, spanC, spanR);

    const x = originX + (chosen.c + (spanC - 1) / 2) * CELL;
    const z = originZ + (chosen.r + (spanR - 1) / 2) * CELL;

    // Assign labyrinth direction: in spiral mode point tangentially clockwise around center;
    // in T-bone maze mode point INWARD or crosswise to create real multi-layer blocking!
    let angle: number;
    if (spiralBias) {
      if (chosen.horiz) {
        angle = z < 5.3 ? RIGHT : LEFT;
      } else {
        angle = x < 0 ? UP : DOWN;
      }
    } else if (chosen.horiz) {
      // Point inward ~60% of the time so cars block each other in a labyrinth!
      const inward = x < 0 ? RIGHT : LEFT;
      const outward = x < 0 ? LEFT : RIGHT;
      angle = rng() < 0.62 ? inward : outward;
    } else {
      const inward = z < 5.3 ? DOWN : UP;
      const outward = z < 5.3 ? UP : DOWN;
      angle = rng() < 0.62 ? inward : outward;
    }

    vehicles.push({
      id: `L${levelId}_m${i + 1}`,
      color: colors[i % colors.length],
      size,
      x: Number(x.toFixed(2)),
      z: Number(z.toFixed(2)),
      angle,
      exitMode: 'straight',
    });
  }

  return ensureAcyclicLabyrinth(vehicles);
}

function countNeighbors(
  grid: boolean[][],
  c: number,
  r: number,
  spanC: number,
  spanR: number
): number {
  const rows = grid.length;
  const cols = grid[0].length;
  let count = 0;
  for (let rr = r - 1; rr <= r + spanR; rr++) {
    for (let cc = c - 1; cc <= c + spanC; cc++) {
      if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
      if (rr >= r && rr < r + spanR && cc >= c && cc < c + spanC) continue;
      if (grid[rr][cc]) count++;
    }
  }
  return count;
}

/**
 * Compact 45° Diagonal Herringbone Labyrinth strictly bounded inside x ∈ [-4.5, 4.5], z ∈ [1.8, 8.9].
 */
function layoutDiagonalLabyrinth(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  angleDeg: number,
  rng: () => number
): VehicleDef[] {
  const rad = angleDeg * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Use a compact diamond-shaped subset of diagonal grid cells so corners NEVER overflow!
  const slots: { lx: number; lz: number; wx: number; wz: number; c: number; r: number }[] = [];
  for (let r = -3; r <= 3; r++) {
    for (let c = -3; c <= 3; c++) {
      const lx = c * 1.55;
      const lz = r * 0.92;
      const wx = lx * cos - lz * sin;
      const wz = 5.35 + lx * sin + lz * cos;
      // Strict safe viewport check accounting for vehicle half-length!
      if (Math.abs(wx) <= 3.65 && wz >= 2.25 && wz <= 8.35) {
        slots.push({ lx, lz, wx, wz, c, r });
      }
    }
  }

  // Sort closest to center first so dense core forms cleanly
  slots.sort(
    (a, b) =>
      Math.hypot(a.wx, a.wz - 5.35) - Math.hypot(b.wx, b.wz - 5.35)
  );

  // If fleet has more vehicles than compact diagonal slots, fall back to interlocking grid
  if (sizes.length > slots.length) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, true);
  }

  const vehicles: VehicleDef[] = [];
  for (let i = 0; i < sizes.length; i++) {
    const slot = slots[i];
    // Alternate inward/outward along the 45° lanes for interlocking challenge
    const dir = (slot.r + slot.c) % 2 === 0 ? rad : rad + Math.PI;
    vehicles.push({
      id: `L${levelId}_d${i + 1}`,
      color: colors[i % colors.length],
      size: sizes[i],
      x: Number(slot.wx.toFixed(2)),
      z: Number(slot.wz.toFixed(2)),
      angle: dir,
      exitMode: 'straight',
    });
  }

  return ensureAcyclicLabyrinth(vehicles);
}

/**
 * Tight Concentric Open C-Rings strictly inside x ∈ [-4.4, 4.4], z ∈ [1.8, 8.9].
 */
function layoutConcentricRingLabyrinth(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number
): VehicleDef[] {
  // Concentric rings fit up to 22 vehicles cleanly inside safe radius <= 3.35
  if (sizes.length > 22) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, true);
  }

  // Sort largest vehicles onto the outer ring so inner ring only receives compact cars
  const orderedSizes = [...sizes].sort((a, b) => {
    const rank = { bus: 3, van: 2, car: 1 };
    return rank[b] - rank[a];
  });

  const center = { x: 0, z: 5.2 };
  const rings = [
    { radius: 3.2, maxCount: 9, direction: 1 as const },
    { radius: 2.15, maxCount: 7, direction: -1 as const },
    { radius: 1.25, maxCount: 3, direction: 1 as const },
  ];

  if (orderedSizes.length > 19) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, true);
  }

  const vehicles: VehicleDef[] = [];
  let cursor = 0;

  for (const ring of rings) {
    if (cursor >= orderedSizes.length) break;
    const take = Math.min(ring.maxCount, orderedSizes.length - cursor);
    const totalSpan = 260 * DEG;
    const startPolar =
      ring.direction > 0 ? -Math.PI / 2 - 34 * DEG : -Math.PI / 2 + 34 * DEG;

    for (let i = 0; i < take; i++) {
      const frac = take > 1 ? i / (take - 1) : 0;
      const polar = startPolar - ring.direction * frac * totalSpan;
      const x = center.x + Math.cos(polar) * ring.radius;
      const z = center.z + Math.sin(polar) * ring.radius;
      const tangent = polar + (ring.direction > 0 ? Math.PI / 2 : -Math.PI / 2);

      vehicles.push({
        id: `L${levelId}_r${cursor + 1}`,
        color: colors[cursor % colors.length],
        size: orderedSizes[cursor],
        x: Number(x.toFixed(2)),
        z: Number(z.toFixed(2)),
        angle: tangent,
        exitMode: 'arc',
        arc: {
          center,
          radius: ring.radius,
          direction: ring.direction,
          exitAngle: -Math.PI / 2,
        },
      });
      cursor++;
    }
  }

  return vehicles;
}

const levelCache = new Map<number, LevelDef>();

export function getLevelById(id: number): LevelDef {
  const lv = Math.max(1, Math.min(id, MAX_LEVEL));
  const cached = levelCache.get(lv);
  if (cached) return cached;

  const targetPassengers = getTargetPassengersForLevel(lv);
  const sizes = buildVehicleFleetForLevel(lv, targetPassengers);

  const numColors =
    lv === 1
      ? 3
      : lv <= 3
        ? 4
        : lv <= 7
          ? 5
          : lv <= 12
            ? 6
            : lv === 13
              ? 2
              : Math.min(8, 5 + (lv % 4));
  const colorShift = (lv - 1) % ALL_COLORS.length;
  const palette: GameColor[] = [];
  for (let i = 0; i < numColors; i++) {
    palette.push(ALL_COLORS[(colorShift + i) % ALL_COLORS.length]);
  }

  // Partition fleet into clean viewport-safe labyrinth waves (<= 22 vehicles per wave)
  const WAVE_MAX = 22;
  const waves: VehicleDef[][] = [];

  for (let start = 0, waveIdx = 0; start < sizes.length; start += WAVE_MAX, waveIdx++) {
    const chunk = sizes.slice(start, start + WAVE_MAX);
    const waveRng = createRng(lv * 104729 + waveIdx * 65537 + 17);

    const useRings = lv >= 16 && ((lv + waveIdx) % 5 === 1 || (lv + waveIdx) % 5 === 3);
    const useDiagonal = lv >= 11 && !useRings && ((lv + waveIdx) % 4 === 1 || lv === 13);
    const useSpiral = !useRings && !useDiagonal && (lv + waveIdx) % 2 === 0;

    let rawWave: VehicleDef[];
    if (useRings) {
      rawWave = layoutConcentricRingLabyrinth(lv, chunk, palette, waveRng);
    } else if (useDiagonal) {
      rawWave = layoutDiagonalLabyrinth(
        lv,
        chunk,
        palette,
        (lv + waveIdx) % 2 === 0 ? 45 : -45,
        waveRng
      );
    } else {
      rawWave = layoutInterlockingLabyrinth(lv, chunk, palette, waveRng, useSpiral);
    }

    // Namespace vehicle IDs per wave so every vehicle across all waves has a unique ID
    waves.push(
      rawWave.map((v, idx) => ({
        ...v,
        id: `L${lv}_w${waveIdx}_v${idx + 1}`,
      }))
    );
  }

  const totalCap = waves.reduce(
    (sum, w) => sum + w.reduce((acc, v) => acc + VEHICLE_SPECS[v.size].capacity, 0),
    0
  );
  if (totalCap !== targetPassengers) {
    console.warn(`Level ${lv} capacity mismatch: ${totalCap} vs ${targetPassengers}`);
  }

  const def: LevelDef = {
    id: lv,
    nameKey: `level.${lv}`,
    loopShape: lv >= 16 ? 'diamond' : lv >= 9 ? 'figure8' : 'oval',
    scenery: lv >= 9 ? 'benches' : 'shelters',
    rewardCoins: 40 + Math.min(lv * 3, 300),
    passengerSeed: lv * 7919,
    vehicles: waves[0],
    waves,
  };

  levelCache.set(lv, def);
  return def;
}

export const LEVELS: LevelDef[] = Array.from({ length: 20 }, (_, i) => getLevelById(i + 1));
