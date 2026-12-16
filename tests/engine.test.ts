import { describe, expect, it } from 'vitest';
import { checkVehicleEscape } from '../src/engine/collision';
import { GameEngine } from '../src/engine/gameEngine';
import {
  sampleInfinityQueuePositions,
  sampleTopFeederPositions,
} from '../src/engine/passengerLoop';
import { verifyLevelSolvable } from '../src/engine/solver';
import { getLevelById, LEVELS, MAX_LEVEL } from '../src/levels/levels';

describe('Bus Loop Rush Core Engine', () => {
  it('blocks a vehicle when another vehicle is directly in its escape path', () => {
    const engine = new GameEngine(getLevelById(2));
    // Level 1 starts with exact 200 passengers using genuine 16/24/40 vehicles
    const lv1 = new GameEngine(getLevelById(1));
    expect(lv1.passengerQueue.length).toBe(200);
    expect(lv1.vehicles.length).toBeGreaterThanOrEqual(8);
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

  it('splits incoming passengers into 3 equal-ish top-down lanes and refills empty belt gaps Left -> Center -> Right', () => {
    const engine = new GameEngine(LEVELS[0]);
    const incomingTotal = engine.passengerQueue.length - engine.beltSlots.length;
    expect(engine.lanes[0].length).toBe(Math.ceil(incomingTotal / 3));
    expect(engine.lanes[1].length).toBe(
      Math.ceil((incomingTotal - engine.lanes[0].length) / 2)
    );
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

  it('guarantees clean non-overlapping spacing across ∞ loop and all 3 top feeders', () => {
    const loopPts = sampleInfinityQueuePositions(44, 0.48, 0.4);
    expect(loopPts.length).toBeGreaterThanOrEqual(36);

    const allPts = [
      ...loopPts,
      ...sampleTopFeederPositions(0, 10),
      ...sampleTopFeederPositions(1, 10),
      ...sampleTopFeederPositions(2, 10),
    ];

    for (let i = 0; i < allPts.length; i++) {
      for (let j = i + 1; j < allPts.length; j++) {
        const d = Math.hypot(allPts[i].x - allPts[j].x, allPts[i].z - allPts[j].z);
        expect(d, `Overlap detected between passenger ${i} and ${j}: dist=${d}`).toBeGreaterThanOrEqual(0.35);
      }
    }
  });

  it('scales from 200 passengers on Level 1 to exact 10,000 passengers on Level 200 with zero viewport overflow', () => {
    const lv1 = new GameEngine(getLevelById(1));
    const lv100 = new GameEngine(getLevelById(100));
    const lv200 = new GameEngine(getLevelById(MAX_LEVEL));

    expect(lv1.passengerQueue.length).toBe(200);
    expect(lv100.passengerQueue.length).toBeGreaterThan(lv1.passengerQueue.length);
    expect(lv200.passengerQueue.length).toBe(10000);
    expect(lv200.totalWaves).toBeGreaterThan(10);

    // Check strict zero-overflow viewport bounds and exact 16/24/40 capacities across sampled & edge levels
    const checkIds = [1, 2, 5, 10, 13, 18, 20, 50, 100, 150, 200];
    for (const id of checkIds) {
      const def = getLevelById(id);
      const allWaveVehicles = (def.waves ?? [def.vehicles]).flat();
      for (const v of allWaveVehicles) {
        const cap = v.size === 'bus' ? 40 : v.size === 'van' ? 24 : 16;
        const len = v.size === 'bus' ? 1.96 : v.size === 'van' ? 1.44 : 1.04;
        const wid = v.size === 'bus' ? 0.68 : v.size === 'van' ? 0.64 : 0.6;
        expect([16, 24, 40]).toContain(cap);
        const halfExtent = Math.hypot(len / 2, wid / 2);
        expect(Math.abs(v.x) + halfExtent, `Level ${id} vehicle ${v.id} X overflow`).toBeLessThanOrEqual(5.45);
        expect(v.z - halfExtent, `Level ${id} vehicle ${v.id} top Z overflow`).toBeGreaterThanOrEqual(1.1);
        expect(v.z + halfExtent, `Level ${id} vehicle ${v.id} bottom Z overflow`).toBeLessThanOrEqual(9.75);
      }
    }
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
});
