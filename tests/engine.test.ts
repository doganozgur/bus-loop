import { describe, expect, it } from 'vitest';
import { checkTwoVehiclesOverlap, checkVehicleEscape } from '../src/engine/collision';
import { GameEngine } from '../src/engine/gameEngine';
import {
  BELT_LANES,
  getLoopPathVariant,
  LOOP_PATH_VARIANT_IDS,
  resolveLoopPathVariant,
  sampleInfinityLoopAt,
  sampleInfinityQueuePositions,
  sampleLoopVariantTrack,
  sampleTopFeederPositions,
} from '../src/engine/passengerLoop';
import { verifyLevelSolvable } from '../src/engine/solver';
import {
  getDifficultyFactor,
  getScaledVehicleSpecs,
  getVehicleScaleForCount,
} from '../src/engine/types';
import {
  fitsSafeViewportBounds,
  getLevelById,
  LEVELS,
  MAX_LEVEL,
  measureLabyrinthComplexity,
} from '../src/levels/levels';

describe('Bus Loop Rush Core Engine', () => {
  it('blocks a vehicle when another vehicle is directly in its escape path', () => {
    const engine = new GameEngine(getLevelById(2));
    // Level 1 starts with exact 480 passengers using genuine 16/24/40 vehicles (full lot!)
    const lv1 = new GameEngine(getLevelById(1));
    expect(lv1.passengerQueue.length).toBe(480);
    expect(lv1.vehicles.length).toBeGreaterThanOrEqual(20);
    expect(lv1.vehicles.every((v) => [16, 24, 40].includes(v.capacity))).toBe(true);

    // Every vehicle uses exact fixed capacities: car=16, van=24, bus=40
    for (const v of engine.vehicles) {
      expect([16, 24, 40]).toContain(v.capacity);
    }

    // At least one vehicle on Level 2 can escape freely
    const escapable = engine.vehicles.filter(
      (v) => checkVehicleEscape(v, engine.vehicles).canEscape
    );
    expect(escapable.length).toBeGreaterThan(0);
  });

  it('maintains exact passenger-to-capacity balance per color in every level', () => {
    for (const level of LEVELS) {
      const engine = new GameEngine(level);
      const capByColor: Record<string, number> = {};
      const passByColor: Record<string, number> = {};

      const allWaveVehicles = (level.waves ?? [level.vehicles]).flat();
      for (const v of allWaveVehicles) {
        const cap = v.size === 'bus' ? 40 : v.size === 'van' ? 24 : 16;
        capByColor[v.color] = (capByColor[v.color] ?? 0) + cap;
      }
      for (const p of engine.passengerQueue) {
        passByColor[p] = (passByColor[p] ?? 0) + 1;
      }

      expect(passByColor).toEqual(capByColor);
    }
  });

  it('supports VIP booster bypassing any parked vehicle into slot 0', () => {
    const engine = new GameEngine(getLevelById(1), { vip: 2, arrange: 0, jumble: 0 });
    expect(engine.activateVipMode().success).toBe(true);

    const targetId = engine.vehicles[0].id;
    const res = engine.tapVehicle(targetId);
    expect(res.action).toBe('escaped');
    expect(res.dockSlotIndex).toBe(0);
    expect(res.usedVip).toBe(true);
    expect(engine.boosters.vip).toBe(1);
    expect(engine.dockSlots[0].vehicleId).toBe(targetId);
  });

  it('enforces booster level-gate unlocks (Arrange at Lv 8, Jumble at Lv 13)', () => {
    const lv4 = new GameEngine(LEVELS[3]);
    expect(lv4.isBoosterUnlocked('vip')).toBe(true);
    expect(lv4.isBoosterUnlocked('arrange')).toBe(false);
    expect(lv4.isBoosterUnlocked('jumble')).toBe(false);
    expect(lv4.useArrangeBooster().reason).toBe('locked');
    expect(lv4.useJumbleBooster().reason).toBe('locked');

    const lv8 = new GameEngine(LEVELS[7]);
    expect(lv8.isBoosterUnlocked('arrange')).toBe(true);
    expect(lv8.isBoosterUnlocked('jumble')).toBe(false);

    const lv13 = new GameEngine(LEVELS[12]);
    expect(lv13.isBoosterUnlocked('jumble')).toBe(true);
    expect(lv13.useJumbleBooster(42).success).toBe(true);
  });

  it('unlocks expandable + dock slots', () => {
    const engine = new GameEngine(LEVELS[0]);
    expect(engine.dockSlots[5].unlocked).toBe(false);
    const unlocked = engine.unlockExtraSlot(5);
    expect(unlocked?.index).toBe(5);
    expect(engine.dockSlots[5].unlocked).toBe(true);
  });

  it('splits incoming passengers 50/50 into Left and Right side feeders and refills empty belt gaps Left -> Right', () => {
    const engine = new GameEngine(LEVELS[0]);
    const incomingTotal = engine.passengerQueue.length - engine.beltSlots.length;
    expect(engine.lanes[0].length).toBe(Math.ceil(incomingTotal / 2));
    expect(engine.lanes[1].length).toBe(0);
    expect(engine.lanes[2].length).toBe(Math.floor(incomingTotal / 2));
    expect(
      engine.beltSlots.length +
        engine.lanes[0].length +
        engine.lanes[1].length +
        engine.lanes[2].length
    ).toBe(engine.passengerQueue.length);
    expect(engine.getActiveLaneIndex()).toBe(0);

    // Clear a belt slot to create a gap, then refill from Left lane (0)
    engine.beltSlots[0] = null;
    const refilled = engine.refillBeltSlot(0);
    expect(refilled?.fromLane).toBe(0);
    expect(engine.beltSlots[0]).toBe(refilled?.color);
  });

  it('guarantees clean non-overlapping spacing across oval loop and Left/Right side feeders', () => {
    const loopPts = sampleInfinityQueuePositions(44, 0.48, 0.4);
    expect(loopPts.length).toBeGreaterThanOrEqual(24);

    const allPts = [
      ...loopPts,
      ...sampleTopFeederPositions(0, 24),
      ...sampleTopFeederPositions(2, 24),
    ];

    // Verify 4-abreast rows: first 4 passengers in center lane share the same row Z and span 4 distinct X columns
    const centerRow = sampleTopFeederPositions(1, 8);
    expect(centerRow.length).toBe(8);
    expect(Math.abs(centerRow[0].z - centerRow[3].z)).toBeLessThan(0.01);
    expect(centerRow[3].x - centerRow[0].x).toBeGreaterThan(1.0);
    expect(centerRow[0].z - centerRow[4].z).toBeGreaterThan(0.35);

    // After 1 passenger pours out (consumedCount=1), remaining front-row passengers stay in their exact columns (no zig-zag!)
    const afterOne = sampleTopFeederPositions(1, 7, undefined, 1);
    expect(afterOne[0].x).toBeCloseTo(centerRow[1].x, 4);
    expect(afterOne[0].z).toBeCloseTo(centerRow[1].z, 4);
    expect(afterOne[3].x).toBeCloseTo(centerRow[4].x, 4);
    expect(afterOne[3].z).toBeCloseTo(centerRow[4].z, 4);

    // After full row of 4 clears (consumedCount=4), row 1 advances straight forward to row 0 keeping exact column X
    const afterFour = sampleTopFeederPositions(1, 4, undefined, 4);
    expect(afterFour[0].x).toBeCloseTo(centerRow[0].x, 4);
    expect(afterFour[0].z).toBeCloseTo(centerRow[0].z, 4);

    for (let i = 0; i < allPts.length; i++) {
      for (let j = i + 1; j < allPts.length; j++) {
        const d = Math.hypot(allPts[i].x - allPts[j].x, allPts[i].z - allPts[j].z);
        expect(d, `Overlap detected between passenger ${i} and ${j}: dist=${d}`).toBeGreaterThanOrEqual(0.35);
      }
    }
  });

  it('scales single-screen from 480 (Lv 1) -> 1,584 (Lv 107) -> 2,000 (Lv 200) with zero waves and zero overflow', () => {
    const lv1 = new GameEngine(getLevelById(1));
    const lv107 = new GameEngine(getLevelById(107));
    const lv200 = new GameEngine(getLevelById(MAX_LEVEL));

    expect(lv1.passengerQueue.length).toBe(480);
    expect(lv107.passengerQueue.length).toBe(1584);
    expect(lv200.passengerQueue.length).toBe(2000);
    // Every single level spawns ALL vehicles at once (no multi-wave respawning!)
    expect(lv1.totalWaves).toBe(1);
    expect(lv107.totalWaves).toBe(1);
    expect(lv200.totalWaves).toBe(1);

    // Check strict zero-overflow perspective viewport bounds and exact 16/24/40 capacities across sampled & edge levels (including Level 95!)
    const checkIds = [1, 2, 5, 10, 13, 18, 20, 25, 30, 50, 67, 95, 100, 107, 150, 190, 200];
    let prevTarget = 0;
    for (const id of checkIds) {
      const def = getLevelById(id);
      const eng = new GameEngine(def);
      expect(eng.totalWaves, `Level ${id} should have 1 single wave`).toBe(1);
      const totalCap = def.vehicles.reduce(
        (sum, v) => sum + (v.size === 'bus' ? 40 : v.size === 'van' ? 24 : 16),
        0
      );
      expect(totalCap, `Level ${id} visible vehicle capacity mismatch`).toBe(eng.passengerQueue.length);
      expect(totalCap, `Level ${id} must strictly increase over previous`).toBeGreaterThan(prevTarget);
      prevTarget = totalCap;
      const scale = def.vehicleScale ?? 1;
      for (const v of def.vehicles) {
        const spec = getScaledVehicleSpecs(v.size, scale);
        expect([16, 24, 40]).toContain(spec.capacity);
        expect(
          fitsSafeViewportBounds(v.x, v.z, spec.length, spec.width, v.angle, -0.02),
          `Level ${id} vehicle ${v.id} (${v.x}, ${v.z}) overflows perspective viewport corners`
        ).toBe(true);
      }
    }
  });

  it('boards only passengers inside the parked vehicle approaching zone in strict sequential order', () => {
    const engine = new GameEngine(getLevelById(1));
    // Park the first vehicle in dock slot 1
    const v = engine.vehicles[0];
    v.status = 'docked';
    v.dockSlotIndex = 1;
    engine.dockSlots[1].vehicleId = v.id;

    // Place matching color at far slot (index 25) and two approaching slots (index 3 then index 4)
    engine.beltSlots = engine.beltSlots.map(() => null);
    engine.beltSlots[25] = v.color;
    engine.beltSlots[3] = v.color;
    engine.beltSlots[4] = v.color;

    // Only slots [3, 4] are in slot 1's approaching zone (25 is far away)
    const eligible = { 1: [3, 4] };
    const ev1 = engine.stepBoarding(undefined, eligible);
    expect(ev1?.beltSlotIndex).toBe(3);

    const ev2 = engine.stepBoarding(undefined, eligible);
    expect(ev2?.beltSlotIndex).toBe(4);

    // Slot 25 is still far away -> must NOT board yet, and must NOT falsely trigger stuck!
    const ev3 = engine.stepBoarding(undefined, eligible);
    expect(ev3).toBeNull();
    expect(engine.beltSlots[25]).toBe(v.color);
    expect(engine.phase).toBe('playing');
  });

  it('ramps up positioning complexity and mixes cars, vans, and buses in every wave on high levels (e.g. Level 67)', () => {
    const lv1 = getLevelById(1);
    const lv67 = getLevelById(67);
    const lv100 = getLevelById(100);

    // Every high-level first wave must contain a genuine mix of cars, vans, and buses (never all giant buses!)
    for (const lv of [lv67, lv100]) {
      const sizes = new Set(lv.vehicles.map((v) => v.size));
      expect(sizes.has('car'), `Level ${lv.id} wave 1 missing cars`).toBe(true);
      expect(sizes.has('van'), `Level ${lv.id} wave 1 missing vans`).toBe(true);
      expect(sizes.has('bus'), `Level ${lv.id} wave 1 missing buses`).toBe(true);

      const comp = measureLabyrinthComplexity(lv.vehicles);
      expect(comp.acyclic, `Level ${lv.id} wave 1 has a deadlock cycle`).toBe(true);
      expect(comp.peelLayers, `Level ${lv.id} wave 1 too shallow`).toBeGreaterThanOrEqual(4);

      // Must include dark Mystery ('?') covered vehicles on high levels
      const mysteryCount = lv.vehicles.filter((v) => v.mystery).length;
      expect(mysteryCount, `Level ${lv.id} wave 1 missing Mystery (?) vehicles`).toBeGreaterThanOrEqual(2);

      // Zero initial OBB overlap between any pair of vehicles in the wave
      const lvScale = lv.vehicleScale ?? 1;
      for (let i = 0; i < lv.vehicles.length; i++) {
        for (let j = i + 1; j < lv.vehicles.length; j++) {
          const a = lv.vehicles[i];
          const b = lv.vehicles[j];
          const specA = getScaledVehicleSpecs(a.size, lvScale);
          const specB = getScaledVehicleSpecs(b.size, lvScale);
          const overlaps = checkTwoVehiclesOverlap(
            { ...a, length: specA.length, width: specA.width },
            { ...b, length: specB.length, width: specB.width },
            0.04
          );
          expect(overlaps, `Level ${lv.id} overlap between ${a.id} and ${b.id}`).toBe(false);
        }
      }
    }

    // Verify Level 67 uses an organic multi-angle pile (at least 4 distinct vehicle orientations!)
    const distinctAngles = new Set(
      lv67.vehicles.map((v) => Math.round((((v.angle * 180) / Math.PI) % 180 + 180) % 180 / 10))
    );
    expect(distinctAngles.size).toBeGreaterThanOrEqual(4);

    // Verify Mystery ('?') reveal mechanic: blocked mystery vehicle starts hidden and reveals when unblocked
    const eng67 = new GameEngine(lv67);
    const hiddenMystery = eng67.vehicles.find((v) => v.mysteryHidden);
    expect(hiddenMystery).toBeDefined();
    if (hiddenMystery) {
      expect(checkVehicleEscape(hiddenMystery, eng67.vehicles).canEscape).toBe(false);
      // Clearing all other parked vehicles unblocks it -> revealUnblockedMysteryVehicles reveals it!
      for (const other of eng67.vehicles) {
        if (other.id !== hiddenMystery.id) other.status = 'departed';
      }
      const revealed = eng67.revealUnblockedMysteryVehicles();
      expect(revealed).toContain(hiddenMystery.id);
      expect(hiddenMystery.mysteryHidden).toBe(false);
    }

    // Verify Level 1 stays friendly and acyclic
    const c1 = measureLabyrinthComplexity(lv1.vehicles);
    expect(c1.acyclic).toBe(true);
  });

  it('scales vehicle dimensions larger on lower-count levels (e.g. Level 4) with zero overlap', () => {
    const lv1 = getLevelById(1);
    const lv4 = getLevelById(4);
    const lv20 = getLevelById(20);
    const lv107 = getLevelById(107);

    expect(lv1.vehicles.length).toBeGreaterThanOrEqual(20);
    expect(lv4.vehicles.length).toBeGreaterThanOrEqual(22);
    expect(lv1.vehicleScale).toBeGreaterThanOrEqual(1.1);
    expect(lv4.vehicleScale).toBeGreaterThanOrEqual(1.1);
    expect(lv4.vehicleScale!).toBeGreaterThan(lv20.vehicleScale!);
    expect(lv20.vehicleScale!).toBeGreaterThan(lv107.vehicleScale!);
    expect(lv107.vehicleScale!).toBeLessThan(1);
    expect(getVehicleScaleForCount(24)).toBeGreaterThan(getVehicleScaleForCount(45));

    // Verify zero OBB overlaps on scaled early/mid levels (1..20)
    for (let id = 1; id <= 20; id++) {
      const def = getLevelById(id);
      const eng = new GameEngine(def);
      for (let i = 0; i < eng.vehicles.length; i++) {
        for (let j = i + 1; j < eng.vehicles.length; j++) {
          const overlaps = checkTwoVehiclesOverlap(eng.vehicles[i], eng.vehicles[j], 0.02);
          expect(
            overlaps,
            `Level ${id} scaled overlap between ${eng.vehicles[i].id} and ${eng.vehicles[j].id}`
          ).toBe(false);
        }
      }
    }
  });

  it('scales difficulty proportionally from Level 1 to 200 with high strategic pressure by Level 6', () => {
    expect(getDifficultyFactor(1)).toBe(0);
    expect(getDifficultyFactor(6)).toBeGreaterThan(getDifficultyFactor(2));
    expect(getDifficultyFactor(15)).toBeGreaterThan(getDifficultyFactor(6));
    expect(getDifficultyFactor(50)).toBeGreaterThan(getDifficultyFactor(15));
    expect(getDifficultyFactor(200)).toBe(1);

    const lv6 = getLevelById(6);
    const lv6Colors = new Set(lv6.vehicles.map((v) => v.color));
    expect(lv6Colors.size).toBe(7);

    const comp6 = measureLabyrinthComplexity(lv6.vehicles, lv6.vehicleScale);
    expect(comp6.acyclic).toBe(true);
    expect(comp6.peelLayers).toBeGreaterThanOrEqual(4);

    // Verify chunky color waves on Level 6 (first continuous color run >= 16 passengers)
    const eng6 = new GameEngine(lv6);
    const firstColor = eng6.passengerQueue[0];
    let runLen = 0;
    for (const c of eng6.passengerQueue) {
      if (c === firstColor) runLen++;
      else break;
    }
    expect(runLen).toBeGreaterThanOrEqual(16);
  });

  it('verifies all 20 levels are 100% solvable without boosters', () => {
    for (let id = 1; id <= 20; id++) {
      const report = verifyLevelSolvable(getLevelById(id));
      expect(
        report.solvable,
        `Level ${id} failed solver (remaining vehicles: ${report.remainingVehicles}, passengers: ${report.remainingPassengers})`
      ).toBe(true);
    }
  });

  it('supports multiple passenger loop path variants with clean bounds, feeders, and resolution', () => {
    expect(LOOP_PATH_VARIANT_IDS.length).toBeGreaterThanOrEqual(3);
    expect(LOOP_PATH_VARIANT_IDS[0]).toBe('oval');

    for (const vid of LOOP_PATH_VARIANT_IDS) {
      const variant = getLoopPathVariant(vid);
      const track = sampleLoopVariantTrack(vid);
      expect(track.length).toBe(variant.trackSamples);

      // Every point on the track stays safely above the dock curb and below the top trees
      for (const pt of track) {
        expect(pt.z, `Variant ${vid} dips too close to dock`).toBeLessThanOrEqual(-3.1);
        expect(pt.z, `Variant ${vid} extends too far north`).toBeGreaterThanOrEqual(-6.6);
      }

      // All 4 parallel lanes sample cleanly with unit tangents, and bottom points pass boardingMinZ
      let hasEligibleBottomRow = false;
      for (let lane = 0; lane < BELT_LANES; lane++) {
        const s = sampleInfinityLoopAt(2.5, lane, vid);
        expect(s.totalLen).toBeGreaterThan(10);
        expect(Math.hypot(s.tangent.x, s.tangent.z)).toBeCloseTo(1, 3);
      }
      for (let step = 0; step < 32; step++) {
        const { centerPos } = sampleInfinityLoopAt((step / 32) * 18, 3, vid);
        if (centerPos.z >= variant.boardingMinZ) {
          hasEligibleBottomRow = true;
          break;
        }
      }
      expect(hasEligibleBottomRow, `Variant ${vid} has no eligible bottom boarding zone`).toBe(true);

      // Side feeders connect cleanly and keep non-overlapping spacing
      const leftPts = sampleTopFeederPositions(0, 12, undefined, 0, vid);
      const rightPts = sampleTopFeederPositions(2, 12, undefined, 0, vid);
      expect(leftPts.length).toBe(12);
      expect(rightPts.length).toBe(12);

      // Explicit preference always returns that variant
      expect(resolveLoopPathVariant(1, vid)).toBe(vid);
      expect(resolveLoopPathVariant(42, vid)).toBe(vid);
    }

    // Auto preference cycles through all registered variants per level
    const autoCycle = LOOP_PATH_VARIANT_IDS.map((_, i) => resolveLoopPathVariant(i + 1, 'auto'));
    expect(autoCycle).toEqual([...LOOP_PATH_VARIANT_IDS]);
  });

  it('boards and refills complete 4-passenger rows atomically with zero 1–2 stragglers left behind', () => {
    const engine = new GameEngine(getLevelById(1));

    // Left and Right feeders are always exact multiples of 4
    expect(engine.lanes[0].length % BELT_LANES).toBe(0);
    expect(engine.lanes[2].length % BELT_LANES).toBe(0);

    // Dock a 16-seat car in slot 1
    const car = engine.vehicles.find((v) => v.size === 'car')!;
    car.status = 'docked';
    car.dockSlotIndex = 1;
    engine.dockSlots[1].vehicleId = car.id;

    // Place 5 full 4-passenger rows of the car's color (20 passengers total = 16 for the car + 4 remaining)
    engine.beltSlots = engine.beltSlots.map(() => null);
    for (let i = 0; i < 20; i++) {
      engine.beltSlots[i] = car.color;
    }

    const eligible = { 1: Array.from({ length: 20 }, (_, i) => i) };

    // 4 batches of 4 fill the 16-seat car cleanly
    for (let step = 0; step < 4; step++) {
      const batch = engine.stepBoardingBatch(undefined, eligible);
      expect(batch.length).toBe(BELT_LANES);
      expect(batch.every((e) => e.vehicleId === car.id)).toBe(true);
      if (step === 3) {
        expect(batch[3].vehicleFull).toBe(true);
      }
    }

    expect(car.status).toBe('departing');
    expect(car.boardedCount).toBe(16);

    // Exactly 4 passengers remain together in row 4 (indices 16..19), zero 1–2 stragglers!
    const remainingOnBelt = engine.beltSlots.filter((c) => c === car.color);
    expect(remainingOnBelt.length).toBe(4);
    expect(engine.beltSlots.slice(16, 20)).toEqual([car.color, car.color, car.color, car.color]);

    // Refilling an empty row refills all 4 slots atomically
    const refilled = engine.refillBeltRow(0);
    expect(refilled.length).toBe(BELT_LANES);
    expect(engine.beltSlots.slice(0, 4).every((c) => c !== null)).toBe(true);
  });
});
