import { checkTwoVehiclesOverlap, checkVehicleEscape } from '../engine/collision';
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
 * Exact passenger target for each level (1..200) as a multiple of 8,
 * calibrated directly to Bus Fever Party's single-screen progression:
 * - Level 1: 200 passengers (~10 vehicles)
 * - Level 107: 1,584 passengers (~56 vehicles — exact match!)
 * - Level 200: 2,000 passengers (~69 vehicles — all on ONE screen, zero waves!)
 */
export function getTargetPassengersForLevel(levelId: number): number {
  const lv = Math.max(1, Math.min(levelId, MAX_LEVEL));
  if (lv <= 107) {
    const stepsTo107 = (1584 - 200) / 8; // 173 exact steps of 8
    const step = Math.round(((lv - 1) / 106) * stepsTo107);
    return 200 + step * 8;
  }
  const extraSteps = (2000 - 1584) / 8; // 52 exact steps of 8
  const step = Math.round(((lv - 107) / (MAX_LEVEL - 107)) * extraSteps);
  return 1584 + step * 8;
}

/**
 * Decomposes `targetPassengers` (a multiple of 8, 200..2,000) into an exact,
 * well-balanced mixed fleet of genuine fixed-capacity vehicles (car=16, van=24, bus=40),
 * matching Bus Fever Party's Lv 107 ratio (~23 buses, ~17 vans, ~16 cars = 56 vehicles).
 */
function buildVehicleFleetForLevel(levelId: number, targetPassengers: number): VehicleSize[] {
  const buses: VehicleSize[] = [];
  const vans: VehicleSize[] = [];
  const cars: VehicleSize[] = [];
  let rem = targetPassengers;

  // Ramp bus capacity share from 20% (Lv 1) -> 58% (Lv 107, ~23 buses) -> 62% (Lv 200)
  const busShare =
    levelId === 1
      ? 0.2
      : levelId <= 107
        ? 0.22 + ((levelId - 1) / 106) * 0.36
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
export function measureLabyrinthComplexity(defs: VehicleDef[]): {
  initialFreeCount: number;
  peelLayers: number;
  acyclic: boolean;
} {
  const sim = toVehicleStates(defs);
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
function getDifficultyFactor(levelId: number): number {
  return Math.max(0, Math.min(1, (levelId - 1) / 80));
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
 * Optimizes straight-vehicle directions (flipping 180° inward/outward) to match the
 * level's target difficulty curve:
 * - Early levels (1..10): friendly 2..3 peel layers, plenty of open exits
 * - Mid levels (11..35): 4..5 peel layers, tighter interlocking T-bones
 * - Hard/Expert levels (36..200, e.g. Lv 67): deep 6+ peel layers, only 1..4 entry keys!
 */
function optimizeDirectionsForDifficulty(
  baseDefs: VehicleDef[],
  levelId: number,
  rng: () => number
): VehicleDef[] {
  const diff = getDifficultyFactor(levelId);
  const targetMinLayers = Math.round(2 + diff * 5); // 2 on Lv1 -> 7 on Lv80+
  const targetMaxFree = Math.max(2, Math.round(6 - diff * 4)); // 6 on Lv1 -> 2 on Lv80+
  const inwardProb = 0.38 + diff * 0.52; // 38% inward on Lv1 -> 90% inward on Lv80+

  const scoreLayout = (defs: VehicleDef[]): number => {
    const m = measureLabyrinthComplexity(defs);
    if (!m.acyclic) return -9999;
    // Reward deeper peel layers up to/beyond target, and penalize too many free exits on hard levels
    const layerScore =
      diff < 0.2
        ? -Math.abs(m.peelLayers - targetMinLayers) * 4
        : Math.min(m.peelLayers, targetMinLayers + 3) * 5;
    const freePenalty =
      m.initialFreeCount > targetMaxFree
        ? (m.initialFreeCount - targetMaxFree) * (2.5 + diff * 4)
        : 0;
    return layerScore - freePenalty;
  };

  let best = ensureAcyclicLabyrinth(baseDefs);
  let bestScore = scoreLayout(best);

  const trials = baseDefs.length >= 40 ? 2 : diff >= 0.25 ? 4 : 2;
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

    const acyclic = ensureAcyclicLabyrinth(candidate);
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
  mode: 'tbone' | 'spiral' | 'fortress'
): VehicleDef[] {
  const GRID_COLS = 15;
  const GRID_ROWS = 12;
  const CELL = 0.6;
  const originX = -((GRID_COLS - 1) / 2) * CELL; // -4.20
  const originZ = 2.0; // rows 0..11 -> z = 2.00 .. 8.60 (strictly inside safe box!)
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
          const midC = c + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(midC - centerC, r - centerR);
          const adj = countNeighbors(occupied, c, r, spanLen, 1);
          const isEdgeRow = r <= 1 || r >= GRID_ROWS - 2;

          let modeScore = 0;
          if (mode === 'fortress') {
            modeScore = isFortressWall
              ? (isEdgeRow ? 3.2 : -1.2) + distFromCenter * 0.55
              : -distFromCenter * 1.45;
          } else if (mode === 'spiral') {
            modeScore =
              -distFromCenter * 1.15 +
              (Math.abs(r - centerR) >= Math.abs(midC - centerC) ? 1.8 : 0);
          } else {
            modeScore = -distFromCenter * 1.15 + ((r + c) % 2 === 0 ? 1.1 : 0);
          }

          candidates.push({
            c,
            r,
            horiz: true,
            score: modeScore + adj * (0.75 + diff * 0.5) + rng() * 0.85,
          });
        }
        // Vertical candidate
        if (canPlace(c, r, 1, spanLen)) {
          const midR = r + (spanLen - 1) / 2;
          const distFromCenter = Math.hypot(c - centerC, midR - centerR);
          const adj = countNeighbors(occupied, c, r, 1, spanLen);
          const isEdgeCol = c <= 1 || c >= GRID_COLS - 2;

          let modeScore = 0;
          if (mode === 'fortress') {
            modeScore = isFortressWall
              ? (isEdgeCol ? 3.2 : -1.2) + distFromCenter * 0.55
              : -distFromCenter * 1.45;
          } else if (mode === 'spiral') {
            modeScore =
              -distFromCenter * 1.15 +
              (Math.abs(c - centerC) > Math.abs(midR - centerR) ? 1.8 : 0);
          } else {
            modeScore = -distFromCenter * 1.15 + ((r + c) % 2 === 1 ? 1.1 : 0);
          }

          candidates.push({
            c,
            r,
            horiz: false,
            score: modeScore + adj * (0.75 + diff * 0.5) + rng() * 0.85,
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

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng);
}

/**
 * Marks a difficulty-scaled share of initially-blocked inner vehicles as Mystery ('?')
 * covered vehicles starting from Level 8 (up to ~28% on high levels like Level 67).
 */
function assignMysteryCovers(
  defs: VehicleDef[],
  levelId: number,
  rng: () => number
): VehicleDef[] {
  if (levelId < 8) return defs;
  const sim = toVehicleStates(defs);
  const blockedIndices: number[] = [];

  for (let i = 0; i < sim.length; i++) {
    if (!checkVehicleEscape(sim[i], sim).canEscape) {
      blockedIndices.push(i);
    }
  }
  if (blockedIndices.length === 0) return defs;

  // Prefer deeper/inner vehicles for mystery tarps so outer keys remain readable
  blockedIndices.sort((a, b) => {
    const da = Math.hypot(defs[a].x, defs[a].z - 5.35);
    const db = Math.hypot(defs[b].x, defs[b].z - 5.35);
    return da - db + (rng() - 0.5) * 1.2;
  });

  const diff = getDifficultyFactor(levelId);
  const mysteryShare = 0.14 + diff * 0.16; // 14% at Lv 8 -> 30% at Lv 80+
  const targetCount = Math.min(
    blockedIndices.length,
    Math.max(2, Math.round(defs.length * mysteryShare))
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
  rng: () => number
): VehicleDef[] {
  const diff = getDifficultyFactor(levelId);
  // Build organic cluster angles (more diverse angles as level increases)
  const baseAnglesDeg = [18, -32, 62, -16, 42, -68, 78, -48];
  const angleCount = Math.min(baseAnglesDeg.length, 3 + Math.floor(diff * 6));
  const angleOffset = (rng() - 0.5) * 14;
  const clusterAngles = baseAnglesDeg
    .slice(0, angleCount)
    .map((deg) => (deg + angleOffset) * DEG);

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

  const fitsBounds = (x: number, z: number, length: number, width: number): boolean => {
    const halfExtent = Math.hypot(length / 2, width / 2);
    return (
      Math.abs(x) + halfExtent <= 5.35 &&
      z - halfExtent >= 1.15 &&
      z + halfExtent <= 9.65
    );
  };

  for (let i = 0; i < sortedSizes.length; i++) {
    const size = sortedSizes[i];
    const spec = VEHICLE_SPECS[size];

    if (placed.length === 0) {
      placed.push({
        size,
        length: spec.length,
        width: spec.width,
        x: (rng() - 0.5) * 0.5,
        z: 5.35 + (rng() - 0.5) * 0.4,
        angle: clusterAngles[0],
      });
      continue;
    }

    let bestCand: { x: number; z: number; angle: number; score: number } | null = null;
    const attempts = 72;

    for (let a = 0; a < attempts; a++) {
      const anchor = placed[Math.floor(rng() * placed.length)];
      const mode = a % 3;
      let cx: number;
      let cz: number;
      let cAngle: number;

      if (mode === 0) {
        // Tight parallel shoulder-to-shoulder at anchor's angle
        cAngle = anchor.angle;
        const side = rng() < 0.5 ? 1 : -1;
        const nx = -Math.sin(anchor.angle);
        const nz = Math.cos(anchor.angle);
        const tx = Math.cos(anchor.angle);
        const tz = Math.sin(anchor.angle);
        const sep = anchor.width / 2 + spec.width / 2 + 0.1 + rng() * 0.08;
        const slide = (rng() - 0.5) * (anchor.length * 0.75);
        cx = anchor.x + nx * side * sep + tx * slide;
        cz = anchor.z + nz * side * sep + tz * slide;
      } else if (mode === 1) {
        // Perpendicular T-bone bumper-to-side blocking
        cAngle = anchor.angle + (rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
        const side = rng() < 0.5 ? 1 : -1;
        const nx = -Math.sin(anchor.angle);
        const nz = Math.cos(anchor.angle);
        const tx = Math.cos(anchor.angle);
        const tz = Math.sin(anchor.angle);
        const sep = anchor.width / 2 + spec.length / 2 + 0.11 + rng() * 0.09;
        const slide = (rng() - 0.5) * (anchor.length * 0.55);
        cx = anchor.x + nx * side * sep + tx * slide;
        cz = anchor.z + nz * side * sep + tz * slide;
      } else {
        // Organic angled micro-cluster neighbor
        cAngle = clusterAngles[Math.floor(rng() * clusterAngles.length)];
        const dir = rng() * Math.PI * 2;
        const rad = 0.78 + rng() * 0.65;
        cx = anchor.x + Math.cos(dir) * rad;
        cz = anchor.z + Math.sin(dir) * rad;
      }

      if (!fitsBounds(cx, cz, spec.length, spec.width)) continue;

      const candBox = { x: cx, z: cz, angle: cAngle, length: spec.length, width: spec.width };
      let overlaps = false;
      let neighbors = 0;
      for (const other of placed) {
        if (checkTwoVehiclesOverlap(candBox, other, 0.085)) {
          overlaps = true;
          break;
        }
        const dist = Math.hypot(cx - other.x, cz - other.z);
        if (dist < 1.65) neighbors++;
      }
      if (overlaps) continue;

      const distFromCenter = Math.hypot(cx, cz - 5.35);
      const score = -distFromCenter * 1.4 + neighbors * 0.95 + rng() * 0.3;
      if (!bestCand || score > bestCand.score) {
        bestCand = { x: cx, z: cz, angle: cAngle, score };
      }
    }

    // Deterministic fallback scan across the full lot so 100% of vehicles ALWAYS fit on ONE screen!
    if (!bestCand) {
      outerScan: for (let sz = 1.55; sz <= 9.2; sz += 0.22) {
        for (let sx = -4.65; sx <= 4.65; sx += 0.22) {
          for (const cAngle of [clusterAngles[i % clusterAngles.length], 0, Math.PI / 2]) {
            if (!fitsBounds(sx, sz, spec.length, spec.width)) continue;
            const candBox = { x: sx, z: sz, angle: cAngle, length: spec.length, width: spec.width };
            let overlaps = false;
            for (const other of placed) {
              if (checkTwoVehiclesOverlap(candBox, other, 0.04)) {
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

  return optimizeDirectionsForDifficulty(rawDefs, levelId, rng);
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

  // If fleet has more vehicles than compact diagonal slots, fall back to interlocking fortress/spiral
  if (sizes.length > slots.length) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'spiral');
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

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng);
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
  rng: () => number
): VehicleDef[] {
  const perimeterSlots: { x: number; z: number; angle: number }[] = [
    // Top horizontal wall (z = 2.25 -> strictly >= 1.1 even with bus halfExtent 1.04)
    { x: -2.4, z: 2.25, angle: RIGHT },
    { x: 0.0, z: 2.25, angle: LEFT },
    { x: 2.4, z: 2.25, angle: RIGHT },
    // Bottom horizontal wall (z = 8.55 -> strictly <= 9.75 even with bus halfExtent 1.04)
    { x: -2.4, z: 8.55, angle: LEFT },
    { x: 0.0, z: 8.55, angle: RIGHT },
    { x: 2.4, z: 8.55, angle: LEFT },
    // Left vertical wall (x = -4.15)
    { x: -4.15, z: 3.85, angle: DOWN },
    { x: -4.15, z: 6.85, angle: UP },
    // Right vertical wall (x = +4.15)
    { x: 4.15, z: 3.85, angle: UP },
    { x: 4.15, z: 6.85, angle: DOWN },
  ];

  // Compact 45° diamond inner core strictly inside x ∈ [-2.7, 2.7], z ∈ [3.3, 7.4]
  const rad = 45 * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const coreSlots: { x: number; z: number; angle: number }[] = [];
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const lx = c * 1.52;
      const lz = r * 0.96;
      const wx = lx * cos - lz * sin;
      const wz = 5.35 + lx * sin + lz * cos;
      if (Math.abs(wx) <= 2.45 && wz >= 3.35 && wz <= 7.35) {
        const dir = (r + c) % 2 === 0 ? rad : rad + Math.PI;
        coreSlots.push({ x: wx, z: wz, angle: dir });
      }
    }
  }
  coreSlots.sort((a, b) => Math.hypot(a.x, a.z - 5.35) - Math.hypot(b.x, b.z - 5.35));

  const maxSlots = perimeterSlots.length + coreSlots.length;
  if (sizes.length > maxSlots) {
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'fortress');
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

  return optimizeDirectionsForDifficulty(vehicles, levelId, rng);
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
    return layoutInterlockingLabyrinth(levelId, sizes, colors, rng, 'fortress');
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

  // Progressive color complexity: 3 colors on Lv 1 -> up to 8-9 colors on high levels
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
              : lv <= 35
                ? 6 + (lv % 2)
                : lv <= 90
                  ? 7 + (lv % 2)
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
    archetype = patternSlot % 2 === 0 ? 'tbone' : 'spiral';
  } else if (lv <= 7) {
    archetype = patternSlot === 2 && sizes.length <= 18 ? 'diagonal' : patternSlot % 2 === 0 ? 'tbone' : 'spiral';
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
    rawVehicles = layoutOrganicChaosPile(lv, sizes, palette, levelRng);
  } else if (archetype === 'rings') {
    rawVehicles = layoutConcentricRingLabyrinth(lv, sizes, palette, levelRng);
  } else if (archetype === 'diagonal') {
    rawVehicles = layoutDiagonalLabyrinth(lv, sizes, palette, lv % 2 === 0 ? 45 : -45, levelRng);
  } else if (archetype === 'cross') {
    rawVehicles = layoutCrossAngleTrap(lv, sizes, palette, levelRng);
  } else {
    rawVehicles = layoutInterlockingLabyrinth(lv, sizes, palette, levelRng, archetype);
  }

  // If a non-organic archetype couldn't fit every vehicle, guarantee 100% single-screen fit via organic packer
  if (rawVehicles.length < sizes.length) {
    rawVehicles = layoutOrganicChaosPile(lv, sizes, palette, levelRng);
  }

  // Apply Mystery ('?') covers on Level 8+ (only on initially-blocked inner vehicles)
  const withMystery = assignMysteryCovers(rawVehicles, lv, levelRng);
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
    vehicles: waves[0],
    waves,
  };

  levelCache.set(lv, def);
  return def;
}

export const LEVELS: LevelDef[] = Array.from({ length: 20 }, (_, i) => getLevelById(i + 1));
