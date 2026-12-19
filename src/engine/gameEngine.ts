import { checkVehicleEscape } from './collision';
import {
  BELT_LANES,
  createRng,
  generatePassengerQueueForWaves,
  LOOP_VISIBLE_SLOTS,
  splitIntoThreeLanes,
} from './passengerLoop';
import {
  BoardingEvent,
  BOOSTER_UNLOCK_LEVELS,
  BoosterType,
  DockSlot,
  EscapeCheckResult,
  GameColor,
  GamePhase,
  getDifficultyFactor,
  getScaledVehicleSpecs,
  getVehicleScaleForCount,
  LevelDef,
  VehicleState,
} from './types';

export interface TapVehicleResult {
  action: 'escaped' | 'blocked' | 'no_slot' | 'invalid';
  vehicleId: string;
  dockSlotIndex?: number;
  escapeCheck?: EscapeCheckResult;
  usedVip?: boolean;
  /** IDs of Mystery ('?') vehicles that just became unobstructed and revealed */
  revealedMysteryIds?: string[];
}

export interface BoosterResult {
  success: boolean;
  reason?: 'locked' | 'no_charges' | 'not_applicable' | 'vip_slot_full';
  affectedIds?: string[];
}

export class GameEngine {
  public level: LevelDef;
  public vehicles: VehicleState[] = [];
  public waveIndex = 0;
  public totalWaves = 1;
  private allWaves: VehicleState[][] = [];
  public dockSlots: DockSlot[] = [];
  /** Fixed revolving slots around the ∞ loop; null = empty gap waiting to be refilled from top feeders */
  public beltSlots: (GameColor | null)[] = [];
  /** Remaining incoming passengers in the 3 top feeder lanes (0=Left, 1=Center, 2=Right) */
  public lanes: [GameColor[], GameColor[], GameColor[]] = [[], [], []];
  /** Count of passengers already poured from each top feeder lane (keeps 4-abreast columns stable) */
  public laneConsumed: [number, number, number] = [0, 0, 0];
  public passengerQueue: GameColor[] = [];
  public phase: GamePhase = 'playing';
  public vipModeActive = false;
  public movesCount = 0;
  public boosters: Record<BoosterType, number>;

  constructor(
    level: LevelDef,
    initialBoosters: Record<BoosterType, number> = { vip: 3, arrange: 3, jumble: 3 }
  ) {
    this.level = level;
    this.boosters = { ...initialBoosters };
    this.reset(level);
  }

  public reset(level: LevelDef = this.level): void {
    this.level = level;
    this.phase = 'playing';
    this.vipModeActive = false;
    this.movesCount = 0;

    const rawWaves = level.waves && level.waves.length > 0 ? level.waves : [level.vehicles];
    const vehicleScale =
      level.vehicleScale ?? getVehicleScaleForCount(rawWaves[0]?.length ?? 1);
    this.totalWaves = rawWaves.length;
    this.waveIndex = 0;
    this.allWaves = rawWaves.map((waveDefs) =>
      waveDefs.map((v) => {
        const spec = getScaledVehicleSpecs(v.size, vehicleScale);
        return {
          ...v,
          capacity: spec.capacity,
          length: spec.length,
          width: spec.width,
          status: 'parked',
          boardedCount: 0,
          dockSlotIndex: null,
          mysteryHidden: Boolean(v.mystery),
        };
      })
    );
    this.vehicles = [...this.allWaves[0]];
    // Ensure any mystery vehicle that happens to be unobstructed on spawn is revealed immediately
    this.revealUnblockedMysteryVehicles();

    // 8-slot dock layout matching Bus Fever Party:
    // Slot 0: VIP (gold), Slots 1..4: 4 standard active, Slots 5..7: 3 expandable locked (+)
    this.dockSlots = [
      { index: 0, type: 'vip', unlocked: false, vehicleId: null },
      { index: 1, type: 'standard', unlocked: true, vehicleId: null },
      { index: 2, type: 'standard', unlocked: true, vehicleId: null },
      { index: 3, type: 'standard', unlocked: true, vehicleId: null },
      { index: 4, type: 'standard', unlocked: true, vehicleId: null },
      { index: 5, type: 'locked', unlocked: false, vehicleId: null },
      { index: 6, type: 'locked', unlocked: false, vehicleId: null },
      { index: 7, type: 'locked', unlocked: false, vehicleId: null },
    ];

    const fullQueue = generatePassengerQueueForWaves(
      rawWaves,
      level.passengerSeed ?? level.id * 9973,
      {
        difficulty: getDifficultyFactor(level.id),
        vehicleScale,
      }
    );

    // Pack the 4-abreast revolving round belt tightly, then split remaining incoming passengers 1/3 Left, 1/3 Center, 1/3 Right
    const beltCap = Math.min(
      LOOP_VISIBLE_SLOTS,
      Math.max(48, Math.floor((fullQueue.length * 0.56) / 4) * 4)
    );
    this.beltSlots = fullQueue.slice(0, beltCap);
    const incoming = fullQueue.slice(beltCap);
    this.lanes = splitIntoThreeLanes(incoming);
    this.laneConsumed = [0, 0, 0];
    this.syncFlatQueue();
  }

  /**
   * When the parking lot has no parked vehicles left and more waves remain,
   * spawns the next wave of labyrinth vehicles onto the lot.
   */
  public advanceWaveIfReady(): boolean {
    if (this.waveIndex + 1 >= this.totalWaves) return false;
    const anyParked = this.vehicles.some((v) => v.status === 'parked');
    if (anyParked) return false;

    this.waveIndex += 1;
    this.vehicles.push(...this.allWaves[this.waveIndex]);
    this.revealUnblockedMysteryVehicles();
    return true;
  }

  /**
   * Reveals any parked Mystery ('?') vehicle whose escape path is now completely unobstructed.
   * Returns the IDs of vehicles revealed on this check.
   */
  public revealUnblockedMysteryVehicles(): string[] {
    const revealed: string[] = [];
    for (const v of this.vehicles) {
      if (v.status !== 'parked' || !v.mysteryHidden) continue;
      if (checkVehicleEscape(v, this.vehicles).canEscape) {
        v.mysteryHidden = false;
        revealed.push(v.id);
      }
    }
    return revealed;
  }

  private syncFlatQueue(): void {
    const onBelt = this.beltSlots.filter((c): c is GameColor => c !== null);
    this.passengerQueue = [...onBelt, ...this.lanes[0], ...this.lanes[1], ...this.lanes[2]];
  }

  /** Returns the currently active top feeder lane (0=Left -> 1=Center -> 2=Right), or null if all feeders are empty. */
  public getActiveLaneIndex(): 0 | 1 | 2 | null {
    if (this.lanes[0].length > 0) return 0;
    if (this.lanes[1].length > 0) return 1;
    if (this.lanes[2].length > 0) return 2;
    return null;
  }

  /**
   * Refills a single empty gap (`beltSlots[slotIndex] === null`) with the front passenger
   * from the active top feeder lane (Left -> Center -> Right).
   */
  public refillBeltSlot(slotIndex: number): { color: GameColor; fromLane: 0 | 1 | 2 } | null {
    if (slotIndex < 0 || slotIndex >= this.beltSlots.length) return null;
    if (this.beltSlots[slotIndex] !== null) return null;
    const activeLane = this.getActiveLaneIndex();
    if (activeLane === null) return null;

    const color = this.lanes[activeLane].shift()!;
    this.laneConsumed[activeLane] += 1;
    this.beltSlots[slotIndex] = color;
    this.syncFlatQueue();
    return { color, fromLane: activeLane };
  }

  /**
   * Refills all empty gaps in a single 4-abreast belt row (`rowIndex * BELT_LANES .. +3`)
   * atomically from the front of the active feeder lane so 4-passenger color rows stay intact.
   */
  public refillBeltRow(
    rowIndex: number
  ): { slotIndex: number; color: GameColor; fromLane: 0 | 1 | 2; laneOffset: number }[] {
    const startIdx = rowIndex * BELT_LANES;
    if (startIdx < 0 || startIdx >= this.beltSlots.length) return [];
    const endIdx = Math.min(startIdx + BELT_LANES, this.beltSlots.length);

    const refilled: {
      slotIndex: number;
      color: GameColor;
      fromLane: 0 | 1 | 2;
      laneOffset: number;
    }[] = [];

    for (let slotIdx = startIdx; slotIdx < endIdx; slotIdx++) {
      if (this.beltSlots[slotIdx] !== null) continue;
      const activeLane = this.getActiveLaneIndex();
      if (activeLane === null) break;

      const color = this.lanes[activeLane].shift()!;
      this.laneConsumed[activeLane] += 1;
      this.beltSlots[slotIdx] = color;
      refilled.push({
        slotIndex: slotIdx,
        color,
        fromLane: activeLane,
        laneOffset: slotIdx - startIdx,
      });
    }

    if (refilled.length > 0) {
      this.syncFlatQueue();
    }
    return refilled;
  }

  /**
   * Fills all currently empty belt gaps from the top feeder lanes (used by headless solver/tests).
   */
  public refillAllEmptyBeltSlots(): number {
    let filled = 0;
    for (let i = 0; i < this.beltSlots.length; i++) {
      if (this.beltSlots[i] === null) {
        if (this.refillBeltSlot(i)) {
          filled++;
        } else {
          break;
        }
      }
    }
    return filled;
  }

  public isBoosterUnlocked(type: BoosterType): boolean {
    return this.level.id >= BOOSTER_UNLOCK_LEVELS[type];
  }

  public getVehicle(id: string): VehicleState | undefined {
    return this.vehicles.find((v) => v.id === id);
  }

  public getFreeStandardSlot(): DockSlot | undefined {
    return this.dockSlots.find(
      (s) => s.index >= 1 && s.unlocked && s.vehicleId === null
    );
  }

  /**
   * Unlocks one of the 3 expandable '+' slots (indices 5, 6, 7) for the current level.
   */
  public unlockExtraSlot(slotIndex?: number): DockSlot | null {
    const target =
      slotIndex !== undefined
        ? this.dockSlots.find(
            (s) => s.index === slotIndex && s.type === 'locked' && !s.unlocked
          )
        : this.dockSlots.find((s) => s.type === 'locked' && !s.unlocked);

    if (!target) return null;
    target.unlocked = true;
    if (this.phase === 'stuck') {
      this.phase = 'playing';
    }
    return target;
  }

  /**
   * Toggles VIP targeting mode. When active, tapping ANY parked vehicle lifts it
   * directly into the gold VIP slot (index 0) even if blocked.
   */
  public activateVipMode(): BoosterResult {
    if (!this.isBoosterUnlocked('vip')) {
      return { success: false, reason: 'locked' };
    }
    if (this.boosters.vip <= 0) {
      return { success: false, reason: 'no_charges' };
    }
    if (this.dockSlots[0].vehicleId !== null) {
      return { success: false, reason: 'vip_slot_full' };
    }
    this.vipModeActive = !this.vipModeActive;
    return { success: true };
  }

  /**
   * Player taps a parked vehicle on the lot.
   */
  public tapVehicle(vehicleId: string): TapVehicleResult {
    if (this.phase !== 'playing' && !(this.phase === 'stuck' && this.vipModeActive)) {
      return { action: 'invalid', vehicleId };
    }

    const vehicle = this.getVehicle(vehicleId);
    if (!vehicle || vehicle.status !== 'parked') {
      return { action: 'invalid', vehicleId };
    }

    // VIP bypasses obstacles and goes directly to slot 0
    if (this.vipModeActive) {
      if (this.dockSlots[0].vehicleId !== null || this.boosters.vip <= 0) {
        this.vipModeActive = false;
        return { action: 'no_slot', vehicleId };
      }

      this.boosters.vip -= 1;
      this.vipModeActive = false;
      this.phase = 'playing';
      this.dockSlots[0].unlocked = true;
      this.dockSlots[0].vehicleId = vehicle.id;
      vehicle.status = 'escaping';
      vehicle.dockSlotIndex = 0;
      const wasMystery = Boolean(vehicle.mysteryHidden);
      vehicle.mysteryHidden = false;
      this.movesCount += 1;
      const newlyRevealed = this.revealUnblockedMysteryVehicles();
      if (wasMystery) newlyRevealed.unshift(vehicle.id);

      return {
        action: 'escaped',
        vehicleId: vehicle.id,
        dockSlotIndex: 0,
        usedVip: true,
        revealedMysteryIds: newlyRevealed,
        escapeCheck: {
          canEscape: true,
          blockedById: null,
          hitDistance: 0,
          waypoints: [{ x: vehicle.x, z: vehicle.z }],
        },
      };
    }

    const check = checkVehicleEscape(vehicle, this.vehicles);
    if (!check.canEscape) {
      return {
        action: 'blocked',
        vehicleId: vehicle.id,
        escapeCheck: check,
      };
    }

    const freeSlot = this.getFreeStandardSlot();
    if (!freeSlot) {
      return {
        action: 'no_slot',
        vehicleId: vehicle.id,
        escapeCheck: check,
      };
    }

    freeSlot.vehicleId = vehicle.id;
    vehicle.status = 'escaping';
    vehicle.dockSlotIndex = freeSlot.index;
    this.movesCount += 1;
    const newlyRevealed = this.revealUnblockedMysteryVehicles();

    return {
      action: 'escaped',
      vehicleId: vehicle.id,
      dockSlotIndex: freeSlot.index,
      escapeCheck: check,
      revealedMysteryIds: newlyRevealed,
    };
  }

  /**
   * Called when an escaping vehicle arrives at its assigned dock slot.
   */
  public completeVehicleArrival(vehicleId: string): void {
    const vehicle = this.getVehicle(vehicleId);
    if (!vehicle || vehicle.status !== 'escaping') return;
    vehicle.status = 'docked';
  }

  /**
   * Attempts to board ONE matching passenger currently on the revolving ∞ belt into
   * a docked vehicle of the same color.
   * When `eligibleSlotsByDock` is provided (live 3D gameplay), ONLY passengers who have
   * physically approached that vehicle's front boarding zone can board, in sequential line order
   * (passengers on the far side of the loop must revolve around first).
   * Leaves an empty gap (`null`) in `beltSlots[slotIdx]` until it revolves under the active top feeder.
   */
  public stepBoarding(
    preferredSlotOrder?: number[],
    eligibleSlotsByDock?: Record<number, number[]>
  ): BoardingEvent | null {
    if (this.passengerQueue.length === 0) {
      this.evaluateWinOrStuck();
      return null;
    }

    const dockedVehicles = this.vehicles
      .filter((v) => v.status === 'docked' && v.boardedCount < v.capacity)
      .sort((a, b) => b.boardedCount - a.boardedCount);

    if (dockedVehicles.length === 0) {
      this.evaluateWinOrStuck();
      return null;
    }

    if (eligibleSlotsByDock) {
      for (const target of dockedVehicles) {
        const dockSlotIdx = target.dockSlotIndex;
        if (dockSlotIdx === null) continue;
        const candidates = eligibleSlotsByDock[dockSlotIdx];
        if (!candidates || candidates.length === 0) continue;

        for (const slotIdx of candidates) {
          const color = this.beltSlots[slotIdx];
          if (color !== target.color) continue;

          // Remove from this exact belt slot -> leaves a real visible empty gap!
          this.beltSlots[slotIdx] = null;
          this.syncFlatQueue();
          target.boardedCount += 1;

          const full = target.boardedCount >= target.capacity;
          if (full) {
            target.status = 'departing';
          }

          return {
            passengerColor: color,
            vehicleId: target.id,
            dockSlotIndex: dockSlotIdx,
            vehicleFull: full,
            sourceLane: this.getActiveLaneIndex() ?? 0,
            beltSlotIndex: slotIdx,
          };
        }
      }

      this.evaluateWinOrStuck();
      return null;
    }

    const order =
      preferredSlotOrder ?? this.beltSlots.map((_, idx) => idx);

    for (const slotIdx of order) {
      const color = this.beltSlots[slotIdx];
      if (!color) continue;

      const target = dockedVehicles.find((v) => v.color === color);
      if (!target) continue;

      // Remove from this exact belt slot -> leaves a real visible empty gap!
      this.beltSlots[slotIdx] = null;
      this.syncFlatQueue();
      target.boardedCount += 1;

      const full = target.boardedCount >= target.capacity;
      const dockSlotIdx = target.dockSlotIndex ?? 0;

      if (full) {
        target.status = 'departing';
      }

      return {
        passengerColor: color,
        vehicleId: target.id,
        dockSlotIndex: dockSlotIdx,
        vehicleFull: full,
        sourceLane: this.getActiveLaneIndex() ?? 0,
        beltSlotIndex: slotIdx,
      };
    }

    this.evaluateWinOrStuck();
    return null;
  }

  /**
   * Attempts to board a full 4-abreast row (up to `BELT_LANES` matching passengers)
   * atomically into a docked vehicle of the same color.
   * Because every vehicle capacity (16 / 24 / 40) and every color wave is a multiple of 4,
   * boarding complete 4-person rows ensures NO 1–2 stray passengers are ever left behind
   * when a vehicle fills up and departs.
   */
  public stepBoardingBatch(
    preferredSlotOrder?: number[],
    eligibleSlotsByDock?: Record<number, number[]>
  ): BoardingEvent[] {
    if (this.passengerQueue.length === 0) {
      this.evaluateWinOrStuck();
      return [];
    }

    const dockedVehicles = this.vehicles
      .filter((v) => v.status === 'docked' && v.boardedCount < v.capacity)
      .sort((a, b) => b.boardedCount - a.boardedCount);

    if (dockedVehicles.length === 0) {
      this.evaluateWinOrStuck();
      return [];
    }

    const boardFromRow = (
      target: VehicleState,
      rowIdx: number,
      dockSlotIdx: number
    ): BoardingEvent[] => {
      const startSlot = rowIdx * BELT_LANES;
      const endSlot = Math.min(startSlot + BELT_LANES, this.beltSlots.length);
      const matchingSlots: number[] = [];
      for (let s = startSlot; s < endSlot; s++) {
        if (this.beltSlots[s] === target.color) {
          matchingSlots.push(s);
        }
      }
      if (matchingSlots.length === 0) return [];

      const seatsLeft = target.capacity - target.boardedCount;
      const toBoard = matchingSlots.slice(0, seatsLeft);
      if (toBoard.length === 0) return [];

      const events: BoardingEvent[] = [];
      const sourceLane = this.getActiveLaneIndex() ?? 0;

      for (const slotIdx of toBoard) {
        this.beltSlots[slotIdx] = null;
        target.boardedCount += 1;
        const full = target.boardedCount >= target.capacity;
        if (full) {
          target.status = 'departing';
        }
        events.push({
          passengerColor: target.color,
          vehicleId: target.id,
          dockSlotIndex: dockSlotIdx,
          vehicleFull: full,
          sourceLane,
          beltSlotIndex: slotIdx,
          boardedCount: target.boardedCount,
        });
      }

      this.syncFlatQueue();
      return events;
    };

    if (eligibleSlotsByDock) {
      for (const target of dockedVehicles) {
        const dockSlotIdx = target.dockSlotIndex;
        if (dockSlotIdx === null) continue;
        const candidates = eligibleSlotsByDock[dockSlotIdx];
        if (!candidates || candidates.length === 0) continue;

        const seenRows = new Set<number>();
        for (const slotIdx of candidates) {
          if (this.beltSlots[slotIdx] !== target.color) continue;
          const rowIdx = Math.floor(slotIdx / BELT_LANES);
          if (seenRows.has(rowIdx)) continue;
          seenRows.add(rowIdx);

          const events = boardFromRow(target, rowIdx, dockSlotIdx);
          if (events.length > 0) {
            return events;
          }
        }
      }

      this.evaluateWinOrStuck();
      return [];
    }

    const order =
      preferredSlotOrder ?? this.beltSlots.map((_, idx) => idx);
    const seenRows = new Set<number>();

    for (const slotIdx of order) {
      const color = this.beltSlots[slotIdx];
      if (!color) continue;
      const rowIdx = Math.floor(slotIdx / BELT_LANES);
      if (seenRows.has(rowIdx)) continue;

      const target = dockedVehicles.find((v) => v.color === color);
      if (!target) continue;
      seenRows.add(rowIdx);

      const events = boardFromRow(target, rowIdx, target.dockSlotIndex ?? 0);
      if (events.length > 0) {
        return events;
      }
    }

    this.evaluateWinOrStuck();
    return [];
  }

  /**
   * Called when a full departing vehicle finishes driving away, freeing its dock slot.
   */
  public completeVehicleDeparture(vehicleId: string): void {
    const vehicle = this.getVehicle(vehicleId);
    if (!vehicle || vehicle.status !== 'departing') return;

    if (vehicle.dockSlotIndex !== null) {
      const slot = this.dockSlots[vehicle.dockSlotIndex];
      if (slot && slot.vehicleId === vehicle.id) {
        slot.vehicleId = null;
        if (slot.type === 'vip') {
          slot.unlocked = false;
        }
      }
    }

    vehicle.dockSlotIndex = null;
    vehicle.status = 'departed';
    this.evaluateWinOrStuck();
  }

  /**
   * Arrange (Sort) booster: pulls passengers matching currently docked vehicles
   * (or the first escapable vehicle if dock is empty) straight to the front of the queue.
   */
  public useArrangeBooster(): BoosterResult {
    if (!this.isBoosterUnlocked('arrange')) {
      return { success: false, reason: 'locked' };
    }
    if (this.boosters.arrange <= 0) {
      return { success: false, reason: 'no_charges' };
    }
    if (this.passengerQueue.length === 0) {
      return { success: false, reason: 'not_applicable' };
    }

    const docked = this.vehicles.filter(
      (v) => (v.status === 'docked' || v.status === 'escaping') && v.boardedCount < v.capacity
    );

    const priorityColors: { color: GameColor; needed: number }[] = [];
    for (const v of docked) {
      priorityColors.push({ color: v.color, needed: v.capacity - v.boardedCount });
    }

    if (priorityColors.length === 0) {
      // No docked vehicles -> sort for the first escapable parked vehicle
      const escapable = this.vehicles.find(
        (v) => v.status === 'parked' && checkVehicleEscape(v, this.vehicles).canEscape
      );
      if (!escapable) {
        return { success: false, reason: 'not_applicable' };
      }
      priorityColors.push({ color: escapable.color, needed: escapable.capacity });
    }

    // Pull matching passengers from the 3 top feeders directly onto the ∞ belt (swapping with non-matching belt slots)
    const pulled: GameColor[] = [];
    const remainingLanes: [GameColor[], GameColor[], GameColor[]] = [
      [...this.lanes[0]],
      [...this.lanes[1]],
      [...this.lanes[2]],
    ];

    for (const req of priorityColors) {
      let count = req.needed;
      for (let li = 0; li < 3 && count > 0; li++) {
        const lane = remainingLanes[li];
        for (let i = 0; i < lane.length && count > 0; ) {
          if (lane[i] === req.color) {
            pulled.push(lane.splice(i, 1)[0]);
            count--;
          } else {
            i++;
          }
        }
      }
    }

    if (pulled.length === 0) {
      return { success: false, reason: 'not_applicable' };
    }

    const prioritySet = new Set(priorityColors.map((r) => r.color));
    const displaced: GameColor[] = [];
    const nextBelt = [...this.beltSlots];
    const totalRows = Math.floor(nextBelt.length / BELT_LANES);

    // Swap whole 4-passenger rows first so 4-abreast color groups stay intact
    for (let r = 0; r < totalRows && pulled.length >= BELT_LANES; r++) {
      const base = r * BELT_LANES;
      const rowHasPriority =
        (nextBelt[base] !== null && prioritySet.has(nextBelt[base]!)) ||
        (nextBelt[base + 1] !== null && prioritySet.has(nextBelt[base + 1]!)) ||
        (nextBelt[base + 2] !== null && prioritySet.has(nextBelt[base + 2]!)) ||
        (nextBelt[base + 3] !== null && prioritySet.has(nextBelt[base + 3]!));

      if (!rowHasPriority) {
        for (let lane = 0; lane < BELT_LANES; lane++) {
          const cur = nextBelt[base + lane];
          if (cur !== null) displaced.push(cur);
          nextBelt[base + lane] = pulled.shift()!;
        }
      }
    }

    for (let i = 0; i < nextBelt.length && pulled.length > 0; i++) {
      if (nextBelt[i] === null || !prioritySet.has(nextBelt[i]!)) {
        if (nextBelt[i] !== null) {
          displaced.push(nextBelt[i]!);
        }
        nextBelt[i] = pulled.shift()!;
      }
    }

    const activeLane = this.getActiveLaneIndex() ?? 0;
    remainingLanes[activeLane] = [...displaced, ...pulled, ...remainingLanes[activeLane]];
    this.beltSlots = nextBelt;
    this.lanes = remainingLanes;
    this.syncFlatQueue();
    this.boosters.arrange -= 1;
    if (this.phase === 'stuck') {
      this.phase = 'playing';
    }
    return { success: true };
  }

  /**
   * Jumble (Shuffle) booster: shuffles colors among parked vehicles of the same size
   * (preserving exact capacity-to-passenger balance per color!).
   */
  public useJumbleBooster(seed = Date.now()): BoosterResult {
    if (!this.isBoosterUnlocked('jumble')) {
      return { success: false, reason: 'locked' };
    }
    if (this.boosters.jumble <= 0) {
      return { success: false, reason: 'no_charges' };
    }

    const parked = this.vehicles.filter((v) => v.status === 'parked');
    if (parked.length < 2) {
      return { success: false, reason: 'not_applicable' };
    }

    const rng = createRng(seed);
    const affected: string[] = [];

    // Group by vehicle size so total capacity per color stays strictly invariant
    const bySize: Record<string, VehicleState[]> = { car: [], van: [], bus: [] };
    for (const v of parked) {
      bySize[v.size].push(v);
    }

    const frontColor = this.passengerQueue[0];

    for (const group of Object.values(bySize)) {
      if (group.length < 2) continue;
      const colors = group.map((v) => v.color);
      // Fisher-Yates shuffle
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [colors[i], colors[j]] = [colors[j], colors[i]];
      }

      // Bonus smart-assist: if an escapable vehicle is in this group and frontColor is available,
      // place frontColor on an escapable vehicle so the booster always feels helpful!
      if (frontColor) {
        const escapableIdx = group.findIndex(
          (v) => checkVehicleEscape(v, this.vehicles).canEscape
        );
        const frontColorIdx = colors.indexOf(frontColor);
        if (escapableIdx !== -1 && frontColorIdx !== -1) {
          [colors[escapableIdx], colors[frontColorIdx]] = [
            colors[frontColorIdx],
            colors[escapableIdx],
          ];
        }
      }

      for (let i = 0; i < group.length; i++) {
        group[i].color = colors[i];
        affected.push(group[i].id);
      }
    }

    if (affected.length === 0) {
      return { success: false, reason: 'not_applicable' };
    }

    this.boosters.jumble -= 1;
    return { success: true, affectedIds: affected };
  }

  public evaluateWinOrStuck(): GamePhase {
    const allWavesSpawned = this.waveIndex + 1 >= this.totalWaves;
    const allDeparted = this.vehicles.every((v) => v.status === 'departed');
    if (allWavesSpawned && allDeparted && this.passengerQueue.length === 0) {
      this.phase = 'won';
      return this.phase;
    }

    const anyInTransit = this.vehicles.some(
      (v) => v.status === 'escaping' || v.status === 'departing'
    );
    if (anyInTransit) {
      return this.phase;
    }

    const freeStandard = this.getFreeStandardSlot();
    if (!freeStandard && this.passengerQueue.length > 0) {
      // Don't declare stuck while empty belt gaps are still waiting to be refilled from top feeders
      const hasEmptyGapAndFeeder =
        this.beltSlots.some((c) => c === null) && this.getActiveLaneIndex() !== null;
      if (hasEmptyGapAndFeeder) {
        return this.phase;
      }

      const beltColors = new Set(this.beltSlots.filter((c): c is GameColor => c !== null));
      const anyMatch = this.vehicles.some(
        (v) =>
          v.status === 'docked' &&
          beltColors.has(v.color) &&
          v.boardedCount < v.capacity
      );
      if (!anyMatch) {
        this.phase = 'stuck';
        return this.phase;
      }
    }

    return this.phase;
  }

  /**
   * Returns how many vehicles are left on the lot or docked.
   */
  public getRemainingVehicleCount(): number {
    return this.vehicles.filter((v) => v.status !== 'departed').length;
  }
}
