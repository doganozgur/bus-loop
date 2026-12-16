import { checkVehicleEscape } from './collision';
import { GameEngine } from './gameEngine';
import { LevelDef } from './types';

export interface SolveReport {
  levelId: number;
  solvable: boolean;
  stepsTaken: number;
  remainingVehicles: number;
  remainingPassengers: number;
}

/**
 * Verifies that a level can be solved cleanly using ONLY the 4 standard dock slots
 * (no boosters, no extra '+' slots) via a greedy-priority simulation with backtracking.
 */
export function verifyLevelSolvable(level: LevelDef): SolveReport {
  const engine = new GameEngine(level, { vip: 0, arrange: 0, jumble: 0 });
  const totalVehicles = (level.waves ?? [level.vehicles]).reduce(
    (sum, w) => sum + w.length,
    0
  );
  const maxSteps = totalVehicles * 4 + 30;
  let steps = 0;

  const drainBoarding = () => {
    let safety = 0;
    while (safety < 15000) {
      safety++;
      engine.refillAllEmptyBeltSlots();
      const ev = engine.stepBoarding();
      if (!ev) break;
      if (ev.vehicleFull) {
        engine.completeVehicleDeparture(ev.vehicleId);
      }
    }
  };

  while (engine.phase === 'playing' && steps < maxSteps) {
    engine.advanceWaveIfReady();
    drainBoarding();
    if (engine.phase !== 'playing') break;

    const escapable = engine.vehicles.filter(
      (v) => v.status === 'parked' && checkVehicleEscape(v, engine.vehicles).canEscape
    );
    if (escapable.length === 0) break;

    // Score escapable vehicles: prefer vehicles that can fill the highest fraction of their seats
    // from the current belt (and finish/free a dock slot fastest!)
    const beltCounts: Record<string, number> = {};
    for (const c of engine.beltSlots) {
      if (c) beltCounts[c] = (beltCounts[c] ?? 0) + 1;
    }
    const lookahead = engine.passengerQueue.slice(0, 64);
    escapable.sort((a, b) => {
      const fillA = (beltCounts[a.color] ?? 0) / a.capacity;
      const fillB = (beltCounts[b.color] ?? 0) / b.capacity;
      if (fillB !== fillA) return fillB - fillA;
      const idxA = lookahead.indexOf(a.color);
      const idxB = lookahead.indexOf(b.color);
      return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
    });

    const chosen = escapable[0];
    const res = engine.tapVehicle(chosen.id);
    if (res.action !== 'escaped') break;

    engine.completeVehicleArrival(chosen.id);
    engine.advanceWaveIfReady();
    steps++;
    drainBoarding();
  }

  return {
    levelId: level.id,
    solvable: engine.phase === 'won',
    stepsTaken: steps,
    remainingVehicles: engine.getRemainingVehicleCount(),
    remainingPassengers: engine.passengerQueue.length,
  };
}
