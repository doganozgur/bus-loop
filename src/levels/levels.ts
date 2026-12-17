import { checkTwoVehiclesOverlap, checkVehicleEscape } from '../engine/collision';
import { createRng } from '../engine/passengerLoop';
import {
  GameColor,
  getDifficultyFactor,
  getScaledVehicleSpecs,
  getVehicleScaleForCount,
  LevelDef,
  VEHICLE_SPECS,
  VehicleDef,
  VehicleSize,
  VehicleState,
} from '../engine/types';

export const MAX_LEVEL = 200;

/**
 * Exact perspective-tapered viewport safe bounds on the parking lot ground plane (y = 0).
 * Checks all 4 actual OBB corners of a vehicle so not even a single bumper pixel can clip
 * out of the left/right/bottom screen corners or hide behind bottom booster buttons.
 * - Top of lot (z = 1.15): |x| <= 4.90
 * - Bottom of lot (z = 8.85): |x| <= 4.45 (accounts for perspective foreshortening!)
 */
export function fitsSafeViewportBounds(
  x: number,
  z: number,
  length: number,
  width: number,
  angle: number,
  margin = 0
): boolean {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const ux = cos * (length / 2);
  const uz = sin * (length / 2);
  const vx = -sin * (width / 2);
  const vz = cos * (width / 2);

  const corners = [
    [x + ux + vx, z + uz + vz],
    [x + ux - vx, z + uz - vz],
    [x - ux + vx, z - uz + vz],
    [x - ux - vx, z - uz - vz],
  ];

  const minZ = 1.85 + margin;
  const maxZ = 10.25 - margin;
  for (const [cx, cz] of corners) {
    if (cz < minZ || cz > maxZ) return false;
    const tZ = Math.max(0, Math.min(1, (cz - 1.85) / (10.25 - 1.85)));
    const maxX = 5.45 - tZ * 0.35 - margin;
    if (Math.abs(cx) > maxX) return false;
  }
  return true;
}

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
 * Exact passenger target for each level (1..200) as a multiple of 8,
 * ensuring every single level has enough vehicles to fill the parking lot:
 * - Level 1: 480 passengers (~24 vehicles — full lot from Level 1!)
 * - Level 4: 512 passengers (~26 vehicles)
 * - Level 107: 1,584 passengers (~56 vehicles)
 * - Level 200: 2,000 passengers (~69 vehicles — all on ONE screen, zero waves!)
 */
export function getTargetPassengersForLevel(levelId: number): number {
  const lv = Math.max(1, Math.min(levelId, MAX_LEVEL));
  if (lv <= 107) {
    const stepsTo107 = (1584 - 480) / 8; // 138 exact steps of 8
    const step = Math.round(((lv - 1) / 106) * stepsTo107);
    return 480 + step * 8;
  }
  const extraSteps = (2000 - 1584) / 8; // 52 exact steps of 8
  const step = Math.round(((lv - 107) / (MAX_LEVEL - 107)) * extraSteps);
  return 1584 + step * 8;
}

/**
 * Decomposes `targetPassengers` (a multiple of 8, 480..2,000) into an exact,
 * well-balanced mixed fleet of genuine fixed-capacity vehicles (car=16, van=24, bus=40),
 * keeping every level dense enough to fill the screen (~24 vehicles on Lv 1 -> ~69 on Lv 200).
 */
function buildVehicleFleetForLevel(levelId: number, targetPassengers: number): VehicleSize[] {
  const buses: VehicleSize[] = [];
  const vans: VehicleSize[] = [];
  const cars: VehicleSize[] = [];
  let rem = targetPassengers;

  // Ramp bus capacity share from 15% (Lv 1) -> 58% (Lv 107, ~23 buses) -> 62% (Lv 200)
  const busShare =
    levelId === 1
      ? 0.15
      : levelId <= 107
        ? 0.16 + ((levelId - 1) / 106) * 0.42
        : 0.58 + ((levelId - 107) / (MAX_LEVEL - 107)) * 0.04;
  const targetBusPassengers = Math.floor((targetPassengers * busShare) / 40) * 40;
  let busPassengers = 0;

  while (busPassengers + 40 <= targetBusPassengers && rem >= 40 + 32) {
    buses.push('bus');
    rem -= 40;
    busPassengers += 40;
  }

  // If remainder is an odd multiple of 8, add one van (24) so remainder becomes a multiple of 16
  if (rem % 16 !== 0 && rem >= 24) {
    vans.push('van');
    rem -= 24;
  }

  // Add pairs of vans (48 passengers) for ~58% of remaining non-bus capacity (~17 vans on Lv 107)
  const vanPairs = Math.floor((rem * 0.58) / 48);
  for (let i = 0; i < vanPairs && rem >= 48 + 16; i++) {
    vans.push('van', 'van');
    rem -= 48;
  }

  // Fill the rest with compact cars (16)
  while (rem >= 16) {
    cars.push('car');
    rem -= 16;
  }

  // Proportionally interleave buses, vans, and cars across the entire fleet
  // so every wave gets a balanced mix of all 3 vehicle sizes!
  const total = buses.length + vans.length + cars.length;
  const fleet: VehicleSize[] = [];
  let bIdx = 0;
  let vIdx = 0;
  let cIdx = 0;

  for (let i = 0; i < total; i++) {
    const progress = (i + 0.5) / total;
    const bNeed = buses.length > 0 ? progress * buses.length - bIdx : -1;
    const vNeed = vans.length > 0 ? progress * vans.length - vIdx : -1;
    const cNeed = cars.length > 0 ? progress * cars.length - cIdx : -1;

    if (bIdx < buses.length && bNeed >= vNeed && bNeed >= cNeed) {
      fleet.push(buses[bIdx++]);
    } else if (vIdx < vans.length && vNeed >= cNeed) {
      fleet.push(vans[vIdx++]);
    } else if (cIdx < cars.length) {
      fleet.push(cars[cIdx++]);
    } else if (vIdx < vans.length) {
      fleet.push(vans[vIdx++]);
    } else if (bIdx < buses.length) {
      fleet.push(buses[bIdx++]);
    }
  }

  return fleet;
}

/**
 * Measures real puzzle complexity of a vehicle wave:
 * - `initialFreeCount`: how many vehicles can escape on Move 1 (lower = harder to crack!)
 * - `peelLayers`: how many sequential unlocking layers are required to clear the whole board
 * - `acyclic`: true if 100% cycle-free
 */
export function measureLabyrinthComplexity(
  defs: VehicleDef[],
  vehicleScale = getVehicleScaleForCount(defs.length)
): {
  initialFreeCount: number;
  peelLayers: number;
  acyclic: boolean;
} {
  const sim = toVehicleStates(defs, vehicleScale);
  let peeled = 0;
  let layers = 0;
  let initialFreeCount = 0;

  while (peeled < sim.length) {
    const freeNow = sim.filter(
      (v) => v.status === 'parked' && checkVehicleEscape(v, sim).canEscape
    );
    if (layers === 0) initialFreeCount = freeNow.length;
    if (freeNow.length === 0) {
      return { initialFreeCount, peelLayers: layers, acyclic: false };
    }
    for (const v of freeNow) {
      v.status = 'departed';
      peeled++;
    }
    layers++;
  }

  return { initialFreeCount, peelLayers: layers, acyclic: true };
}

/** Normalized difficulty factor 0.0 (Level 1) -> 1.0 (Level 80..200). */
// Uses shared getDifficultyFactor(levelId) from ../engine/types so layout complexity
// and passenger wave strategy scale in lockstep from Level 1 to Level 200.

function toVehicleStates(defs: VehicleDef[], vehicleScale = 1): VehicleState[] {
  return defs.map((v) => {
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
}

/**
 * Guarantees a labyrinth layout has ZERO deadlocked cycles while keeping deep
 * interlocking dependencies: simulates peeling all vehicles; if a deadlock cycle
 * occurs among remaining vehicles, flips one vehicle's direction (180°) to unlock it.
 */
function ensureAcyclicLabyrinth(defs: VehicleDef[], vehicleScale = 1): VehicleDef[] {
  const result = defs.map((d) => ({ ...d }));

  for (let pass = 0; pass < result.length * 2; pass++) {
    const sim = toVehicleStates(result, vehicleScale);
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

    // Break deadlock cycle by flipping an outermost stuck vehicle (preferring one that actually frees up when flipped)
    const stuck = sim.filter((v) => v.status === 'parked');
    stuck.sort(
      (a, b) =>
        Math.hypot(b.x, b.z - 5.4) - Math.hypot(a.x, a.z - 5.4)
    );
    const victim =
      stuck.find((cand) => {
        const flipped = { ...cand, angle: cand.angle + Math.PI };
        return checkVehicleEscape(flipped, sim).canEscape;
      }) ?? stuck[pass % stuck.length];
    const targetDef = result.find((d) => d.id === victim.id);
    if (targetDef) {
      targetDef.angle = targetDef.angle + Math.PI;
    }
  }

  return result;
}

/**
 * Optimizes straight-vehicle directions (flipping 180° inward/outward) to match the
 * level's target difficulty curve:
 * - Early levels (1..10): friendly 2..3 peel layers, plenty of open exits
 * - Mid levels (11..35): 4..5 peel layers, tighter interlocking T-bones
 * - Hard/Expert levels (36..200, e.g. Lv 67): deep 6+ peel layers, only 1..4 entry keys!
 */
function optimizeDirectionsForDifficulty(
  baseDefs: VehicleDef[],
  levelId: number,
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  const diff = getDifficultyFactor(levelId);
  const targetMinLayers = Math.round(3 + diff * 5); // 3 on Lv1 -> 5 on Lv6 -> 8 on Lv200
  const targetMaxFree = Math.max(2, Math.round(7 - diff * 5)); // 7 on Lv1 -> 5-6 on Lv6 -> 2 on Lv200
  const inwardProb = 0.5 + diff * 0.42; // 50% inward on Lv1 -> 63% on Lv6 -> 92% on Lv200

  const scoreLayout = (defs: VehicleDef[]): number => {
    const m = measureLabyrinthComplexity(defs, vehicleScale);
    if (!m.acyclic) return -9999;
    // Reward deeper peel layers up to/beyond target, and penalize too many free exits on hard levels
    const layerScore =
      diff < 0.15
        ? -Math.abs(m.peelLayers - targetMinLayers) * 4
        : Math.min(m.peelLayers, targetMinLayers + 3) * 5;
    const freePenalty =
      m.initialFreeCount > targetMaxFree
        ? (m.initialFreeCount - targetMaxFree) * (2.5 + diff * 4)
        : 0;

    // Reward strategic gatekeeper buses blocking other vehicles (creates high-stakes dock dilemmas)
    const sim = toVehicleStates(defs, vehicleScale);
    let busGatekeeperScore = 0;
    for (const v of sim) {
      const chk = checkVehicleEscape(v, sim);
      if (!chk.canEscape && chk.blockedById) {
        const blocker = sim.find((b) => b.id === chk.blockedById);
        if (blocker?.size === 'bus') busGatekeeperScore += 1.0 * diff;
      }
    }
    return layerScore - freePenalty + busGatekeeperScore;
  };

  let best = ensureAcyclicLabyrinth(baseDefs, vehicleScale);
  let bestScore = scoreLayout(best);

  const trials = baseDefs.length >= 45 ? 3 : diff >= 0.2 ? 6 : 4;
  for (let t = 0; t < trials; t++) {
    const candidate = baseDefs.map((v) => {
      if (v.exitMode === 'arc') return { ...v };
      // Point toward center (0, 5.4) with probability `inwardProb`
      const toCenterX = -v.x;
      const toCenterZ = 5.4 - v.z;
      const dirX = Math.cos(v.angle);
      const dirZ = Math.sin(v.angle);
      const dot = dirX * toCenterX + dirZ * toCenterZ;
      const wantsInward = rng() < inwardProb;
      const isInward = dot >= 0;
      const angle = wantsInward === isInward ? v.angle : v.angle + Math.PI;
      return { ...v, angle };
    });

    const acyclic = ensureAcyclicLabyrinth(candidate, vehicleScale);
    const s = scoreLayout(acyclic);
    if (s > bestScore) {
      bestScore = s;
      best = acyclic;
    }
  }

  return best;
}

/**
 * Interlocking T-Bone, Spiral, & Fortress Box-In Labyrinth Grid
 * (strictly inside x ∈ [-4.6, 4.6], z ∈ [1.7, 9.0]).
 */
function layoutInterlockingLabyrinth(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number,
  mode: 'tbone' | 'spiral' | 'fortress',
  vehicleScale = 1
): VehicleDef[] {
  // Generous cell spacing on lower-count levels so vehicles don't look glued together;
  // smoothly compacts on high-density levels so everything still fits on one screen.
  const density = Math.max(0, Math.min(1, (sizes.length - 22) / 30));
  const cellFactor = 0.72 - density * 0.08; // 0.72 on Lv1..10 -> 0.64 on 52+ vehicles (clean gap around 0.60 width)
  const CELL = cellFactor * vehicleScale;
  const GRID_COLS = Math.min(15, Math.max(6, Math.floor(9.4 / CELL)));
  const GRID_ROWS = Math.min(12, Math.max(5, Math.floor(7.3 / CELL)));
  const originX = -((GRID_COLS - 1) / 2) * CELL;
  const originZ = 5.65 - ((GRID_ROWS - 1) / 2) * CELL;
  const diff = getDifficultyFactor(levelId);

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
    const spec = getScaledVehicleSpecs(size, vehicleScale);
    const spanLen = size === 'bus' ? 3 : 2;
    const isFortressWall = mode === 'fortress' && size !== 'car';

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
          const candX = originX + (c + (spanLen - 1) / 2) * CELL;
          const candZ = originZ + r * CELL;
          if (!fitsSafeViewportBounds(candX, candZ, spec.length, spec.width, 0)) continue;
          const midC = c + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(midC - centerC, r - centerR);
          const adj = countNeighbors(occupied, c, r, spanLen, 1);
          const isEdgeRow = r <= 1 || r >= GRID_ROWS - 2;

          let modeScore = 0;
          if (mode === 'fortress') {
            modeScore = isFortressWall
              ? (isEdgeRow ? 2.8 : -1.0) + distFromCenter * 0.5
              : -distFromCenter * 1.05;
          } else if (mode === 'spiral') {
            modeScore =
              -distFromCenter * 0.72 +
              (Math.abs(r - centerR) >= Math.abs(midC - centerC) ? 1.45 : 0);
          } else {
            modeScore = -distFromCenter * 0.68 + ((r + c) % 2 === 0 ? 0.9 : 0);
          }

          candidates.push({
            c,
            r,
            horiz: true,
            score: modeScore + adj * (0.15 + diff * 0.35) + rng() * 1.25,
          });
        }
        // Vertical candidate
        if (canPlace(c, r, 1, spanLen)) {
          const candX = originX + c * CELL;
          const candZ = originZ + (r + (spanLen - 1) / 2) * CELL;
          if (!fitsSafeViewportBounds(candX, candZ, spec.length, spec.width, Math.PI / 2)) continue;
          const midR = r + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(c - centerC, midR - centerR);
          const adj = countNeighbors(occupied, c, r, 1, spanLen);
          const isEdgeCol = c <= 1 || c >= GRID_COLS - 2;

          let modeScore = 0;
          if (mode === 'fortress') {
            modeScore = isFortressWall
              ? (isEdgeCol ? 2.8 : -1.0) + distFromCenter * 0.5
              : -distFromCenter * 1.05;
          } else if (mode === 'spiral') {
            modeScore =
              -distFromCenter * 0.72 +
              (Math.abs(c - centerC) > Math.abs(midR - centerR) ? 1.45 : 0);
          } else {
            modeScore = -distFromCenter * 0.68 + ((r + c) % 2 === 1 ? 0.9 : 0);
          }

          candidates.push({
            c,
            r,
            horiz: false,
            score: modeScore + adj * (0.15 + diff * 0.35) + rng() * 1.25,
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

    let angle: number;
    if (mode === 'spiral' || mode === 'fortress') {
      if (chosen.horiz) {
        angle = z < 5.3 ? RIGHT : LEFT;
      } else {
        angle = x < 0 ? UP : DOWN;
      }
    } else if (chosen.horiz) {
      const inward = x < 0 ? RIGHT : LEFT;
      const outward = x < 0 ? LEFT : RIGHT;
      angle = rng() < 0.5 + diff * 0.35 ? inward : outward;
    } else {
      const inward = z < 5.3 ? DOWN : UP;
      const outward = z < 5.3 ? UP : DOWN;
      angle = rng() < 0.5 + diff * 0.35 ? inward : outward;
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

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng, vehicleScale);
}

/**
 * Marks a modest, difficulty-scaled share of initially-blocked inner vehicles as Mystery ('?')
 * covered vehicles starting from Level 8 (2 at Lv 8, scaling gently up to a cap of 6 on Lv 200).
 */
function assignMysteryCovers(
  defs: VehicleDef[],
  levelId: number,
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  if (levelId < 8) return defs;
  const sim = toVehicleStates(defs, vehicleScale);
  const blockedIndices: number[] = [];

  for (let i = 0; i < sim.length; i++) {
    if (!checkVehicleEscape(sim[i], sim).canEscape) {
      blockedIndices.push(i);
    }
  }
  if (blockedIndices.length === 0) return defs;

  // Prefer deeper/inner vehicles for mystery tarps so outer keys remain readable
  blockedIndices.sort((a, b) => {
    const da = Math.hypot(defs[a].x, defs[a].z - 5.95);
    const db = Math.hypot(defs[b].x, defs[b].z - 5.95);
    return da - db + (rng() - 0.5) * 1.2;
  });

  const diff = getDifficultyFactor(levelId);
  const mysteryShare = 0.04 + diff * 0.06; // ~6% at Lv 8 -> 10% at Lv 200
  const minMystery = levelId >= 20 ? 2 : 1;
  const maxMystery = 6;
  const targetCount = Math.min(
    blockedIndices.length,
    maxMystery,
    Math.max(minMystery, Math.round(defs.length * mysteryShare))
  );

  const chosen = new Set(blockedIndices.slice(0, targetCount));
  return defs.map((v, idx) => (chosen.has(idx) ? { ...v, mystery: true } : v));
}

/**
 * Organic Multi-Angle Traffic Jam Pile (Bus Fever Party style!):
 * Tightly packs 24..36 mixed cars, vans, and buses at 5..8 organic angles into a dense,
 * bumper-to-bumper chaotic cluster with exact OBB SAT zero-overlap and deep multi-layer blocking.
 */
function layoutOrganicChaosPile(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  const diff = getDifficultyFactor(levelId);
  // Crisp, tighter gap between vehicles (~0.135 on early levels -> ~0.065 on 56..69 vehicle mega levels)
  // so vehicles interlock tightly like Bus Fever Party with fewer accidental escape corridors.
  const density = Math.max(0, Math.min(1, (sizes.length - 24) / 34));
  const minClearance = Math.max(0.06, (0.135 - density * 0.07) * vehicleScale);
  const extraRandGap = (0.032 - density * 0.02) * vehicleScale;
  const fallbackClearance = Math.max(0.05, (0.075 - density * 0.025) * vehicleScale);

  // Clean orthogonal angle pairs (2 pairs on early/mid levels, up to 3 pairs on high levels)
  // so vehicles form tidy parallel stacks and crisp 90° intersections instead of messy random tilts.
  const angleOffset = (rng() - 0.5) * 12;
  const pairAnglesDeg =
    diff < 0.35
      ? [36, -54, -20, 70]
      : [36, -54, -20, 70, 12, -78];
  const clusterAngles = pairAnglesDeg.map((deg) => (deg + angleOffset) * DEG);

  // Place buses -> vans -> cars in organic packing so ALL 56..70 vehicles fit cleanly on ONE screen!
  const sortedSizes = [...sizes].sort((a, b) => {
    const rank = { bus: 3, van: 2, car: 1 };
    return rank[b] - rank[a];
  });

  type Placed = {
    size: VehicleSize;
    length: number;
    width: number;
    x: number;
    z: number;
    angle: number;
  };
  const placed: Placed[] = [];

  const fitsBounds = (
    x: number,
    z: number,
    length: number,
    width: number,
    angle: number
  ): boolean => fitsSafeViewportBounds(x, z, length, width, angle);

  for (let i = 0; i < sortedSizes.length; i++) {
    const size = sortedSizes[i];
    const spec = getScaledVehicleSpecs(size, vehicleScale);

    if (placed.length === 0) {
      placed.push({
        size,
        length: spec.length,
        width: spec.width,
        x: (rng() - 0.5) * 0.4,
        z: 5.65 + (rng() - 0.5) * 0.3,
        angle: clusterAngles[0],
      });
      continue;
    }

    let bestCand: { x: number; z: number; angle: number; score: number } | null = null;
    const attempts = 72;

    for (let a = 0; a < attempts; a++) {
      const anchor = placed[Math.floor(rng() * placed.length)];
      const rMode = a % 10;
      let cx: number;
      let cz: number;
      let cAngle: number;

      if (rMode < 5) {
        // Tidy parallel stack at anchor's exact angle with crisp uniform gap
        cAngle = anchor.angle;
        const side = rng() < 0.5 ? 1 : -1;
        const nx = -Math.sin(anchor.angle);
        const nz = Math.cos(anchor.angle);
        const tx = Math.cos(anchor.angle);
        const tz = Math.sin(anchor.angle);
        const sep = anchor.width / 2 + spec.width / 2 + minClearance + rng() * extraRandGap;
        const slide = (rng() - 0.5) * (anchor.length * 0.45);
        cx = anchor.x + nx * side * sep + tx * slide;
        cz = anchor.z + nz * side * sep + tz * slide;
      } else if (rMode < 8) {
        // Crisp perpendicular 90° T-bone with uniform gap
        cAngle = anchor.angle + (rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
        const side = rng() < 0.5 ? 1 : -1;
        const nx = -Math.sin(anchor.angle);
        const nz = Math.cos(anchor.angle);
        const tx = Math.cos(anchor.angle);
        const tz = Math.sin(anchor.angle);
        const sep = anchor.width / 2 + spec.length / 2 + minClearance + rng() * extraRandGap;
        const slide = (rng() - 0.5) * (anchor.length * 0.45);
        cx = anchor.x + nx * side * sep + tx * slide;
        cz = anchor.z + nz * side * sep + tz * slide;
      } else {
        // Secondary angle-pair wing neighbor
        cAngle = clusterAngles[Math.floor(rng() * clusterAngles.length)];
        const dir = rng() * Math.PI * 2;
        const rad = (0.95 + rng() * 0.55) * vehicleScale;
        cx = anchor.x + Math.cos(dir) * rad;
        cz = anchor.z + Math.sin(dir) * rad;
      }

      if (!fitsBounds(cx, cz, spec.length, spec.width, cAngle)) continue;

      const candBox = { x: cx, z: cz, angle: cAngle, length: spec.length, width: spec.width };
      let overlaps = false;
      let neighbors = 0;
      for (const other of placed) {
        if (checkTwoVehiclesOverlap(candBox, other, minClearance)) {
          overlaps = true;
          break;
        }
        const dist = Math.hypot(cx - other.x, cz - other.z);
        if (dist < 1.8 * vehicleScale) neighbors++;
      }
      if (overlaps) continue;

      const distFromCenter = Math.hypot(cx, cz - 5.05);
      // Cohesive sculptural cluster (clean uniform gaps enforced by minClearance above)
      const score = -distFromCenter * 1.15 + neighbors * 0.6 + rng() * 0.28;
      if (!bestCand || score > bestCand.score) {
        bestCand = { x: cx, z: cz, angle: cAngle, score };
      }
    }

    // Deterministic fallback scan across the full lot so 100% of vehicles ALWAYS fit on ONE screen!
    if (!bestCand) {
      outerScan: for (let sz = 2.0; sz <= 9.5; sz += 0.18) {
        for (let sx = -4.65; sx <= 4.65; sx += 0.18) {
          for (const cAngle of [clusterAngles[i % clusterAngles.length], 0, Math.PI / 2]) {
            if (!fitsBounds(sx, sz, spec.length, spec.width, cAngle)) continue;
            const candBox = { x: sx, z: sz, angle: cAngle, length: spec.length, width: spec.width };
            let overlaps = false;
            for (const other of placed) {
              if (checkTwoVehiclesOverlap(candBox, other, fallbackClearance)) {
                overlaps = true;
                break;
              }
            }
            if (!overlaps) {
              bestCand = { x: sx, z: sz, angle: cAngle, score: 0 };
              break outerScan;
            }
          }
        }
      }
    }

    if (!bestCand) break;
    placed.push({
      size,
      length: spec.length,
      width: spec.width,
      x: bestCand.x,
      z: bestCand.z,
      angle: bestCand.angle,
    });
  }

  const rawDefs: VehicleDef[] = placed.map((p, idx) => ({
    id: `L${levelId}_o${idx + 1}`,
    color: colors[idx % colors.length],
    size: p.size,
    x: Number(p.x.toFixed(2)),
    z: Number(p.z.toFixed(2)),
    angle: Number(p.angle.toFixed(3)),
    exitMode: 'straight',
  }));

  return optimizeDirectionsForDifficulty(rawDefs, levelId, rng, vehicleScale);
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
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  const rad = angleDeg * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const maxBusSpec = getScaledVehicleSpecs('bus', vehicleScale);
  const maxHalfExtent = Math.hypot(maxBusSpec.length / 2, maxBusSpec.width / 2);

  // Use a compact diamond-shaped subset of diagonal grid cells so corners NEVER overflow!
  const slots: { lx: number; lz: number; wx: number; wz: number; c: number; r: number }[] = [];
  for (let r = -3; r <= 3; r++) {
    for (let c = -3; c <= 3; c++) {
      const lx = c * 1.55 * vehicleScale;
      const lz = r * 0.92 * vehicleScale;
      const wx = lx * cos - lz * sin;
      const wz = 5.95 + lx * sin + lz * cos;
      // Strict safe viewport check accounting for scaled vehicle half-extent!
      if (
        Math.abs(wx) + maxHalfExtent <= 5.2 &&
        wz - maxHalfExtent >= 1.9 &&
        wz + maxHalfExtent <= 10.1
      ) {
        slots.push({ lx, lz, wx, wz, c, r });
      }
    }
  }

  // Sort closest to center first so dense core forms cleanly
  slots.sort(
    (a, b) =>
      Math.hypot(a.wx, a.wz - 5.95) - Math.hypot(b.wx, b.wz - 5.95)
  );

  // If fleet has more vehicles than compact diagonal slots, fall back to interlocking fortress/spiral
  if (sizes.length > slots.length) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'spiral', vehicleScale);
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

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng, vehicleScale);
}

/**
 * Cross-Angle Diamond Trap (Lv 20+): 45° diagonal inner core surrounded by orthogonal
 * perimeter walls (horizontal top/bottom, vertical left/right) — mixing 0°/90° and 45°
 * orientations on the same lot for high-level spatial challenge!
 */
function layoutCrossAngleTrap(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  const perimeterSlots: { x: number; z: number; angle: number }[] = [
    // Top horizontal wall
    { x: -2.4, z: 2.85, angle: RIGHT },
    { x: 0.0, z: 2.85, angle: LEFT },
    { x: 2.4, z: 2.85, angle: RIGHT },
    // Bottom horizontal wall
    { x: -2.4, z: 9.15, angle: LEFT },
    { x: 0.0, z: 9.15, angle: RIGHT },
    { x: 2.4, z: 9.15, angle: LEFT },
    // Left vertical wall
    { x: -4.15, z: 4.45, angle: DOWN },
    { x: -4.15, z: 7.45, angle: UP },
    // Right vertical wall
    { x: 4.15, z: 4.45, angle: UP },
    { x: 4.15, z: 7.45, angle: DOWN },
  ];

  // Compact 45° diamond inner core sized safely inside the orthogonal perimeter walls
  const rad = 45 * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const maxCoreSpec = getScaledVehicleSpecs('van', vehicleScale);
  const corePad = Math.hypot(maxCoreSpec.length / 2, maxCoreSpec.width / 2) + 0.35 * vehicleScale;
  const maxCoreX = Math.max(1.2, 4.15 - corePad);
  const minCoreZ = 2.85 + corePad;
  const maxCoreZ = 9.15 - corePad;
  const coreSlots: { x: number; z: number; angle: number }[] = [];
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const lx = c * 1.52 * vehicleScale;
      const lz = r * 0.96 * vehicleScale;
      const wx = lx * cos - lz * sin;
      const wz = 5.95 + lx * sin + lz * cos;
      if (Math.abs(wx) <= maxCoreX && wz >= minCoreZ && wz <= maxCoreZ) {
        const dir = (r + c) % 2 === 0 ? rad : rad + Math.PI;
        coreSlots.push({ x: wx, z: wz, angle: dir });
      }
    }
  }
  coreSlots.sort((a, b) => Math.hypot(a.x, a.z - 5.95) - Math.hypot(b.x, b.z - 5.95));

  const maxSlots = perimeterSlots.length + coreSlots.length;
  if (sizes.length > maxSlots) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'fortress', vehicleScale);
  }

  // Put larger vehicles (buses/vans) on the wide orthogonal perimeter and compact cars/vans in the 45° core
  const ordered = [...sizes].sort((a, b) => {
    const rank = { bus: 3, van: 2, car: 1 };
    return rank[b] - rank[a];
  });

  const vehicles: VehicleDef[] = [];
  let pIdx = 0;
  let cIdx = 0;

  for (let i = 0; i < ordered.length; i++) {
    const size = ordered[i];
    const slot =
      size === 'bus' && pIdx < perimeterSlots.length
        ? perimeterSlots[pIdx++]
        : cIdx < coreSlots.length
          ? coreSlots[cIdx++]
          : perimeterSlots[pIdx++];

    vehicles.push({
      id: `L${levelId}_x${i + 1}`,
      color: colors[i % colors.length],
      size,
      x: Number(slot.x.toFixed(2)),
      z: Number(slot.z.toFixed(2)),
      angle: slot.angle,
      exitMode: 'straight',
    });
  }

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng, vehicleScale);
}

/**
 * Tight Concentric Open C-Rings strictly inside x ∈ [-4.4, 4.4], z ∈ [1.8, 8.9].
 */
function layoutConcentricRingLabyrinth(
  levelId: number,
  sizes: VehicleSize[],
  colors: GameColor[],
  rng: () => number,
  vehicleScale = 1
): VehicleDef[] {
  // Sort largest vehicles onto the outer ring so inner ring only receives compact cars
  const orderedSizes = [...sizes].sort((a, b) => {
    const rank = { bus: 3, van: 2, car: 1 };
    return rank[b] - rank[a];
  });

  const maxBusSpec = getScaledVehicleSpecs('bus', vehicleScale);
  const maxHalfExtent = Math.hypot(maxBusSpec.length / 2, maxBusSpec.width / 2);
  const center = { x: 0, z: 5.95 };
  const outerR = Math.min(3.2, 4.1 - maxHalfExtent);
  const ringStep = Math.max(0.95, 0.92 * vehicleScale);
  const midR = outerR - ringStep;
  const innerR = midR - ringStep;

  const totalSpan = 260 * DEG;
  const rings: { radius: number; maxCount: number; direction: 1 | -1 }[] = [];
  const candidates = [
    { radius: outerR, direction: 1 as const, minArcGap: 1.65 * vehicleScale },
    { radius: midR, direction: -1 as const, minArcGap: 1.45 * vehicleScale },
    { radius: innerR, direction: 1 as const, minArcGap: 1.25 * vehicleScale },
  ];
  for (const r of candidates) {
    if (r.radius < 0.95) continue;
    const maxCount = Math.max(2, Math.floor((totalSpan * r.radius) / r.minArcGap) + 1);
    rings.push({ radius: r.radius, maxCount, direction: r.direction });
  }

  const totalRingCapacity = rings.reduce((sum, r) => sum + r.maxCount, 0);
  if (orderedSizes.length > totalRingCapacity) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'fortress', vehicleScale);
  }

  const vehicles: VehicleDef[] = [];
  let cursor = 0;

  for (const ring of rings) {
    if (cursor >= orderedSizes.length) break;
    const take = Math.min(ring.maxCount, orderedSizes.length - cursor);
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
  const vehicleScale = getVehicleScaleForCount(sizes.length);

  // Progressive color complexity against 4 standard dock slots:
  // Lv 1: 4 colors -> Lv 2-3: 5 -> Lv 4-5: 6 -> Lv 6-12: 7 (high slot pressure!) -> Lv 14+: 8-9 colors
  const numColors =
    lv === 1
      ? 4
      : lv <= 3
        ? 5
        : lv <= 5
          ? 6
          : lv <= 12
            ? 7
            : lv === 13
              ? 2
              : lv <= 25
                ? 8
                : Math.min(9, 8 + (lv % 2));
  const colorShift = (lv - 1) % ALL_COLORS.length;
  const palette: GameColor[] = [];
  for (let i = 0; i < numColors; i++) {
    palette.push(ALL_COLORS[(colorShift + i) % ALL_COLORS.length]);
  }

  // Single-screen level: ALL vehicles for the entire passenger count spawn on screen AT ONCE (zero waves!)
  const levelRng = createRng(lv * 104729 + 17);
  const patternSlot = lv % 6;

  let archetype:
    | 'tbone'
    | 'spiral'
    | 'diagonal'
    | 'rings'
    | 'fortress'
    | 'cross'
    | 'organic';

  if (lv <= 3) {
    archetype = lv === 1 ? 'tbone' : 'organic';
  } else if (lv <= 7) {
    archetype = patternSlot === 3 ? 'spiral' : 'organic';
  } else if (sizes.length <= 19 && (patternSlot === 2 || patternSlot === 5)) {
    archetype = 'rings';
  } else if (sizes.length <= 20 && (lv === 13 || patternSlot === 1)) {
    archetype = lv === 13 ? 'diagonal' : 'cross';
  } else if (sizes.length <= 42 && patternSlot === 4) {
    archetype = 'fortress';
  } else {
    // High-density levels (up to 70 vehicles on ONE screen): signature Bus Fever Party organic multi-angle pile!
    archetype = 'organic';
  }

  let rawVehicles: VehicleDef[];
  if (archetype === 'organic') {
    rawVehicles = layoutOrganicChaosPile(lv, sizes, palette, levelRng, vehicleScale);
  } else if (archetype === 'rings') {
    rawVehicles = layoutConcentricRingLabyrinth(lv, sizes, palette, levelRng, vehicleScale);
  } else if (archetype === 'diagonal') {
    rawVehicles = layoutDiagonalLabyrinth(
      lv,
      sizes,
      palette,
      lv % 2 === 0 ? 45 : -45,
      levelRng,
      vehicleScale
    );
  } else if (archetype === 'cross') {
    rawVehicles = layoutCrossAngleTrap(lv, sizes, palette, levelRng, vehicleScale);
  } else {
    rawVehicles = layoutInterlockingLabyrinth(lv, sizes, palette, levelRng, archetype, vehicleScale);
  }

  // If a non-organic archetype couldn't fit every vehicle, guarantee 100% single-screen fit via organic packer
  if (rawVehicles.length < sizes.length) {
    rawVehicles = layoutOrganicChaosPile(lv, sizes, palette, levelRng, vehicleScale);
  }

  // Apply Mystery ('?') covers on Level 8+ (only on initially-blocked inner vehicles)
  const withMystery = assignMysteryCovers(rawVehicles, lv, levelRng, vehicleScale);
  const finalVehicles = withMystery.map((v, idx) => ({
    ...v,
    id: `L${lv}_v${idx + 1}`,
  }));
  const waves: VehicleDef[][] = [finalVehicles];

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
    vehicleScale,
    vehicles: waves[0],
    waves,
  };

  levelCache.set(lv, def);
  return def;
}

export const LEVELS: LevelDef[] = Array.from({ length: 20 }, (_, i) => getLevelById(i + 1));
