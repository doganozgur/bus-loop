import * as THREE from 'three';
import { buildDockRoute } from '../engine/collision';
import { GameEngine } from '../engine/gameEngine';
import {
  BELT_LANES,
  DEFAULT_LOOP_VARIANT,
  FEEDER_ROW_SPACING,
  getLoopPathVariant,
  LANE_GATE_Z,
  LANE_X,
  PASSENGER_LANE_SPACING,
  sampleFeederRampTrack,
  sampleInfinityLoopAt,
  sampleLoopVariantTrack,
  sampleTopFeederPositions,
} from '../engine/passengerLoop';
import { COLOR_PALETTE, GameColor, LoopPathVariantId, Vec2 } from '../engine/types';
import { BUS_PARK_THEME, GameTheme } from './theme';
import {
  animatePassengerLimbs,
  createPassengerMesh,
  createVehicleMesh,
  updateVehicleAppearance,
  updateVehicleSeatPips,
} from './vehicleFactory';

interface AnimatedDrive {
  vehicleId: string;
  waypoints: Vec2[];
  segmentIndex: number;
  segmentProgress: number;
  speed: number;
  isVipFlight: boolean;
  prevHeading: number;
  onArrive: () => void;
  exhaustTimer: number;
}

interface BumpAnimation {
  vehicleId: string;
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  distance: number;
  elapsed: number;
  duration: number;
}

interface SquashSpring {
  vehicleId: string;
  elapsed: number;
  duration: number;
  intensity: number;
}

interface SpinHop {
  vehicleId: string;
  baseRotationY: number;
  elapsed: number;
  duration: number;
}

interface IntroPop {
  vehicleId: string;
  delay: number;
  elapsed: number;
  duration: number;
}

interface Particle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  kind: 'exhaust' | 'confetti' | 'spark';
}

interface HoppingPassenger {
  mesh: THREE.Group;
  start: THREE.Vector3;
  end: THREE.Vector3;
  elapsed: number;
  delay: number;
  duration: number;
  started: boolean;
  beltBaseDistance?: number;
  beltLane?: number;
  phaseOffset: number;
  onDone: () => void;
}

interface DockCapacityBadge {
  vehicleId: string;
  dockSlotIndex: number;
  color: GameColor;
  sprite: THREE.Sprite;
  remaining: number;
  baseY: number;
  animKind: 'popIn' | 'tick' | 'popOut' | 'idle';
  elapsed: number;
  duration: number;
}

interface ManagedPassenger {
  mesh: THREE.Group;
  color: GameColor;
  origIdx: number;
  targetX: number;
  targetZ: number;
  phaseOffset: number;
  baseDistance?: number;
}

interface BeltSlotVisual {
  slotIndex: number;
  baseDistance: number;
  lane: number;
  color: GameColor | null;
  mesh: THREE.Group | null;
  phaseOffset: number;
  /** Smooth entry animation when pouring down from one of the 3 top feeder roads into this gap */
  entryAnim?: {
    startX: number;
    startZ: number;
    elapsed: number;
    duration: number;
  };
}

export interface SceneCallbacks {
  onVehicleTap: (vehicleId: string) => void;
  onLockedSlotTap: (slotIndex: number) => void;
  onVehicleArrived: (vehicleId: string) => void;
  onVehicleDeparted: (vehicleId: string) => void;
  onBeltGapRefilled?: () => void;
  onBoardingOpportunity?: () => void;
}

/** Upper boarding bay row Z (stops sit above the dedicated dock driving road). */
const DOCK_Z = -0.78;
/** Lower dock driving road centerline Z where cars arrive into & depart from bays. */
const DOCK_ROAD_Z = 1.0;
/** World Z of the top outer curb of the dock (aligned with passenger loop boarding gate). */
const DOCK_TOP_Z = -1.95;
/** World Z dividing the dock driving road from the parking lot below. */
const LOT_TOP_Z = 1.65;
/** Target screen percentage from the top edge for the top of the passenger loop (z = -7.52). */
const MOBILE_TOP_MARGIN_PCT = 15.0;
const LOOP_TOP_EDGE_Z = -7.52;

export function getDockSlotPosition(index: number): Vec2 {
  const spacing = 1.4;
  const startX = -4.9;
  return { x: startX + index * spacing, z: DOCK_Z };
}

function getBodySubgroup(root: THREE.Group): THREE.Object3D {
  if (root.userData?.bodyGroup) return root.userData.bodyGroup as THREE.Object3D;
  return root.children.find((c) => c.userData?.isBodyGroup) ?? root;
}

export class GameScene {
  private container: HTMLElement;
  private theme: GameTheme;
  private callbacks: SceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  private environmentGroup = new THREE.Group();
  private loopTrackGroup = new THREE.Group();
  private vehicleGroup = new THREE.Group();
  private passengerGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private loopVariantId: LoopPathVariantId = DEFAULT_LOOP_VARIANT;
  private dockSlotMeshes = new Map<number, THREE.Group>();
  private swayingTrees: { mesh: THREE.Object3D; phase: number }[] = [];

  private engineRef: GameEngine | null = null;
  private vehicleMeshes = new Map<string, THREE.Group>();
  private managedLanes: [ManagedPassenger[], ManagedPassenger[], ManagedPassenger[]] = [
    [],
    [],
    [],
  ];
  private beltVisuals: BeltSlotVisual[] = [];
  private loopWalkerGroup = new THREE.Group();
  private loopScrollDist = 0;
  private feederRefillCooldown = 0;
  private laneGateIndicators = new Map<number, THREE.Mesh>();
  private activeLaneIndex: 0 | 1 | 2 | null = 0;
  private activeDrives: AnimatedDrive[] = [];
  private activeBumps: BumpAnimation[] = [];
  private activeSquashes: SquashSpring[] = [];
  private activeSpins: SpinHop[] = [];
  private activeIntroPops: IntroPop[] = [];
  private activeHops: HoppingPassenger[] = [];
  private dockBadges = new Map<string, DockCapacityBadge>();
  private capacityTextureCache = new Map<string, THREE.CanvasTexture>();
  private particles: Particle[] = [];

  private vipHighlightActive = false;
  private colorblindMode = false;
  private rafId = 0;
  private lastTime = 0;
  private elapsedTotal = 0;
  private disposed = false;

  private exhaustGeom = new THREE.SphereGeometry(0.18, 8, 8);
  private confettiGeom = new THREE.PlaneGeometry(0.2, 0.13);
  private sparkGeom = new THREE.OctahedronGeometry(0.14, 0);

  constructor(
    container: HTMLElement,
    callbacks: SceneCallbacks,
    theme: GameTheme = BUS_PARK_THEME
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.theme = theme;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(theme.skyColor);

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 100);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    container.appendChild(this.renderer.domElement);

    this.setupLighting();
    this.scene.add(this.environmentGroup);
    this.scene.add(this.loopTrackGroup);
    this.scene.add(this.vehicleGroup);
    this.scene.add(this.passengerGroup);
    this.scene.add(this.loopWalkerGroup);
    this.scene.add(this.fxGroup);

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);

    this.lastTime = performance.now();
    this.animate(this.lastTime);
  }

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      this.lastTime = performance.now();
    }
  };

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x3b7a4a, 1.12);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfffbeb, 1.4);
    dir.position.set(10, 26, 12);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 5;
    dir.shadow.camera.far = 55;
    const d = 14;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    dir.shadow.bias = -0.0004;
    this.scene.add(dir);

    // Subtle cool rim fill from opposite side for glossy toy-like specular edges
    const rim = new THREE.DirectionalLight(0xbae6fd, 0.35);
    rim.position.set(-12, 14, -10);
    this.scene.add(rim);
  }

  private solveLookAtZForTopMargin(
    camY: number,
    camZ: number,
    desiredTopPct: number,
    refZ: number
  ): number {
    const tanHalfY = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const projectTopPct = (targetZ: number) => {
      const fy = -camY;
      const fz = targetZ - camZ;
      const flen = Math.hypot(fy, fz);
      const fuy = fy / flen;
      const fuz = fz / flen;
      const uuy = -fuz;
      const uuz = fuy;
      const vy = -camY;
      const vz = refZ - camZ;
      const depth = vy * fuy + vz * fuz;
      const upCoord = vy * uuy + vz * uuz;
      const ndcY = upCoord / (depth * tanHalfY);
      return ((1 - ndcY) / 2) * 100;
    };

    let lo = -2.0;
    let hi = 8.0;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (projectTopPct(mid) > desiredTopPct) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  private handleResize = (): void => {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const aspect = w / h;

    this.camera.aspect = aspect;
    let camY: number;
    let camZ: number;
    if (aspect < 0.72) {
      const distScale = 0.62 / Math.max(aspect, 0.42);
      camY = 24.5 * distScale;
      camZ = 17.2 * distScale;
    } else {
      camY = 24.0;
      camZ = 16.8;
    }
    const targetZ = this.solveLookAtZForTopMargin(
      camY,
      camZ,
      MOBILE_TOP_MARGIN_PCT,
      LOOP_TOP_EDGE_Z
    );
    this.camera.position.set(0, camY, camZ);
    this.camera.lookAt(0, 0, targetZ);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);

    const vehicleHits = this.raycaster.intersectObjects(this.vehicleGroup.children, true);
    for (const hit of vehicleHits) {
      const vid = this.findUserData(hit.object, 'vehicleId');
      if (vid) {
        this.callbacks.onVehicleTap(vid);
        return;
      }
    }

    const envHits = this.raycaster.intersectObjects(this.environmentGroup.children, true);
    for (const hit of envHits) {
      const lockedIdx = this.findUserData(hit.object, 'lockedSlotIndex');
      if (lockedIdx !== undefined) {
        this.callbacks.onLockedSlotTap(lockedIdx);
        return;
      }
    }
  };

  private findUserData(obj: THREE.Object3D | null, key: string): any {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData && cur.userData[key] !== undefined) {
        return cur.userData[key];
      }
      cur = cur.parent;
    }
    return undefined;
  }

  public setVipModeHighlight(active: boolean): void {
    this.vipHighlightActive = active;
  }

  public setColorblindMode(enabled: boolean, engine: GameEngine): void {
    this.colorblindMode = enabled;
    for (const v of engine.vehicles) {
      const mesh = this.vehicleMeshes.get(v.id);
      if (mesh) {
        updateVehicleAppearance(mesh, v.color, enabled, Boolean(v.mysteryHidden));
      }
    }
  }

  public getLoopVariant(): LoopPathVariantId {
    return this.loopVariantId;
  }

  /**
   * Switches the active passenger loop path variant live without resetting vehicles or progress.
   */
  public setLoopVariant(variantId: LoopPathVariantId, engine?: GameEngine): void {
    const targetEngine = engine ?? this.engineRef;
    this.loopVariantId = variantId;
    this.rebuildLoopTrack();
    if (targetEngine) {
      this.syncPassengers(targetEngine, true);
    }
  }

  public loadLevel(engine: GameEngine, variantId?: LoopPathVariantId): void {
    if (variantId) {
      this.loopVariantId = variantId;
    }
    this.engineRef = engine;
    this.clearGroup(this.environmentGroup);
    this.clearGroup(this.loopTrackGroup);
    this.clearGroup(this.vehicleGroup);
    this.clearGroup(this.passengerGroup);
    this.clearGroup(this.loopWalkerGroup);
    this.clearGroup(this.fxGroup);
    this.vehicleMeshes.clear();
    this.dockSlotMeshes.clear();
    this.managedLanes = [[], [], []];
    this.beltVisuals = [];
    this.loopScrollDist = 0;
    this.feederRefillCooldown = 0;
    this.laneGateIndicators.clear();
    this.activeLaneIndex = engine.getActiveLaneIndex();
    this.swayingTrees = [];
    this.activeDrives = [];
    this.activeBumps = [];
    this.activeSquashes = [];
    this.activeSpins = [];
    this.activeIntroPops = [];
    this.activeHops = [];
    this.dockBadges.clear();
    this.particles = [];
    this.vipHighlightActive = false;

    this.buildEnvironment(engine);
    this.buildVehicles(engine);
    this.syncPassengers(engine, true);
  }

  private buildEnvironment(engine: GameEngine): void {
    // Clean solid green lawn (no stripes, matches inner loop grass islands)
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(52, 52),
      new THREE.MeshStandardMaterial({ color: this.theme.grassColor, roughness: 0.92 })
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.05;
    grass.receiveShadow = true;
    this.environmentGroup.add(grass);

    // Full-width, edge-to-edge darker gray Parking Lot floor (extends left, right, and bottom of screen)
    const lotTopZ = LOT_TOP_Z;
    const lotDepth = 36;
    const lotFloor = new THREE.Mesh(
      new THREE.BoxGeometry(64, 0.16, lotDepth),
      new THREE.MeshStandardMaterial({ color: this.theme.lotFloorColor, roughness: 0.84 })
    );
    lotFloor.position.set(0, 0, lotTopZ + lotDepth / 2);
    lotFloor.receiveShadow = true;
    this.environmentGroup.add(lotFloor);

    // Unified Asphalt Dock + Lower Driving Road surface (z ∈ [-1.95, +1.65])
    // Upper half holds the 8 boarding stops (DOCK_Z = -0.78), lower half is the driving lane (DOCK_ROAD_Z = 1.0)
    const dockAsphaltMat = new THREE.MeshStandardMaterial({
      color: this.theme.dockAsphaltColor,
      roughness: 0.88,
    });
    const totalDockDepth = lotTopZ - DOCK_TOP_Z;
    const dockPad = new THREE.Mesh(
      new THREE.BoxGeometry(64, 0.15, totalDockDepth),
      dockAsphaltMat
    );
    dockPad.position.set(0, 0.005, (DOCK_TOP_Z + lotTopZ) / 2);
    dockPad.receiveShadow = true;
    this.environmentGroup.add(dockPad);

    // Crisp split top curb with smoothly curved corners into the central boarding gateway (x ∈ [-1.35, +1.35])
    const curbWallMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 });
    const gateHalfW = 1.35;
    const cornerRadius = 0.56;
    const curbWidth = 0.14;
    const curbHalfW = curbWidth / 2;
    const curbZ = DOCK_TOP_Z - 0.02;
    const sideCurbStart = gateHalfW + cornerRadius;
    const sideCurbLen = 32 - sideCurbStart;

    const topCurbLeft = new THREE.Mesh(
      new THREE.BoxGeometry(sideCurbLen, 0.17, curbWidth),
      curbWallMat
    );
    topCurbLeft.position.set(-(sideCurbStart + sideCurbLen / 2), 0.015, curbZ);
    this.environmentGroup.add(topCurbLeft);

    const topCurbRight = new THREE.Mesh(
      new THREE.BoxGeometry(sideCurbLen, 0.17, curbWidth),
      curbWallMat
    );
    topCurbRight.position.set(sideCurbStart + sideCurbLen / 2, 0.015, curbZ);
    this.environmentGroup.add(topCurbRight);

    // Seamless flush asphalt boarding passageway meeting dockPad edge-to-edge at DOCK_TOP_Z (same y = 0.080!)
    const gateDepth = 1.1;
    const gatePassage = new THREE.Mesh(
      new THREE.BoxGeometry(gateHalfW * 2, 0.15, gateDepth),
      dockAsphaltMat
    );
    gatePassage.position.set(0, 0.005, DOCK_TOP_Z - gateDepth / 2);
    gatePassage.receiveShadow = true;
    this.environmentGroup.add(gatePassage);

    // Curved quarter-circle curb corners & matching concave asphalt fillets framing the boarding gateway
    const arcSteps = 18;
    const innerR = cornerRadius - curbHalfW;
    const outerR = cornerRadius + curbHalfW;
    for (const side of [-1, 1]) {
      const cx = side * (gateHalfW + cornerRadius);
      const cz = curbZ - cornerRadius;
      // Right side (+1): arc sweeps from bottom (pi/2) to left (pi)
      // Left side (-1): arc sweeps from bottom (pi/2) to right (0)
      const a0 = Math.PI / 2;
      const a1 = side === 1 ? Math.PI : 0;

      // 1. Flush curved asphalt fillet filling the inner corner seamlessly (topY = 0.080)
      const asphaltPts: Vec2[] = [
        { x: side * gateHalfW, z: DOCK_TOP_Z + 0.04 },
        { x: cx, z: DOCK_TOP_Z + 0.04 },
      ];
      for (let i = 0; i <= arcSteps; i++) {
        const a = a0 + (a1 - a0) * (i / arcSteps);
        asphaltPts.push({
          x: cx + Math.cos(a) * cornerRadius,
          z: cz + Math.sin(a) * cornerRadius,
        });
      }
      const asphaltFillet = this.createIslandMesh(asphaltPts, 0.15, 0.08, dockAsphaltMat);
      this.environmentGroup.add(asphaltFillet);

      // 2. Smooth curved white curb ribbon connecting horizontal curb to gateway edge (topY = 0.100)
      const curbPts: Vec2[] = [];
      for (let i = 0; i <= arcSteps; i++) {
        const a = a0 + (a1 - a0) * (i / arcSteps);
        curbPts.push({
          x: cx + Math.cos(a) * outerR,
          z: cz + Math.sin(a) * outerR,
        });
      }
      for (let i = arcSteps; i >= 0; i--) {
        const a = a0 + (a1 - a0) * (i / arcSteps);
        curbPts.push({
          x: cx + Math.cos(a) * innerR,
          z: cz + Math.sin(a) * innerR,
        });
      }
      const curvedCurb = this.createIslandMesh(curbPts, 0.17, 0.1, curbWallMat);
      this.environmentGroup.add(curvedCurb);
    }

    const roadDivider = new THREE.Mesh(
      new THREE.BoxGeometry(64, 0.165, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.65 })
    );
    roadDivider.position.set(0, 0.015, lotTopZ);
    this.environmentGroup.add(roadDivider);

    // 8 Dock Slots
    this.rebuildDockSlots(engine);

    // Passenger Loop & Side Feeder Roads (driven by active LoopPathVariant)
    this.rebuildLoopTrack();

    this.addSceneryProps(engine.level.scenery);
  }

  private createIslandMesh(
    points: Vec2[],
    depth: number,
    topY: number,
    material: THREE.Material
  ): THREE.Mesh {
    const shape = new THREE.Shape();
    points.forEach((pt, idx) => {
      if (idx === 0) shape.moveTo(pt.x, pt.z);
      else shape.lineTo(pt.x, pt.z);
    });
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
      curveSegments: 12,
    });
    geom.rotateX(Math.PI / 2);

    const mesh = new THREE.Mesh(geom, material);
    mesh.position.y = topY;
    mesh.receiveShadow = true;
    return mesh;
  }

  private rebuildLoopTrack(): void {
    this.clearGroup(this.loopTrackGroup);
    this.laneGateIndicators.clear();

    const variant = getLoopPathVariant(this.loopVariantId);
    const trackMat = new THREE.MeshStandardMaterial({
      color: this.theme.loopPathColor,
      roughness: 0.8,
    });
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
    });
    const grassIslandMat = new THREE.MeshStandardMaterial({
      color: 0x58b96a,
      roughness: 0.9,
    });

    // 1. Side Sweeping Curved Feeder Ramps (batched into 2 InstancedMeshes instead of 224 meshes!)
    const allRampPts: Vec2[] = [];
    const rampEntryPts = new Map<0 | 2, Vec2>();
    ([0, 2] as const).forEach((laneIdx) => {
      const rampPts = sampleFeederRampTrack(laneIdx, 56, this.loopVariantId);
      rampEntryPts.set(laneIdx, rampPts[0]);
      for (const pt of rampPts) allRampPts.push(pt);
    });

    const dummy = new THREE.Object3D();
    const rampCurbInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.18, 1.2, 0.06, 16),
      curbMat,
      allRampPts.length
    );
    rampCurbInst.receiveShadow = true;
    const rampInnerInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.06, 1.06, 0.08, 16),
      trackMat,
      allRampPts.length
    );
    rampInnerInst.receiveShadow = true;

    allRampPts.forEach((pt, idx) => {
      dummy.position.set(pt.x, 0.0, pt.z);
      dummy.updateMatrix();
      rampCurbInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pt.x, 0.012, pt.z);
      dummy.updateMatrix();
      rampInnerInst.setMatrixAt(idx, dummy.matrix);
    });
    rampCurbInst.instanceMatrix.needsUpdate = true;
    rampInnerInst.instanceMatrix.needsUpdate = true;
    this.loopTrackGroup.add(rampCurbInst);
    this.loopTrackGroup.add(rampInnerInst);

    // Inward arrow indicators where each side feeder road merges into the loop
    ([0, 2] as const).forEach((laneIdx) => {
      const entryPt = rampEntryPts.get(laneIdx)!;
      const arrowCanvas = document.createElement('canvas');
      arrowCanvas.width = 64;
      arrowCanvas.height = 64;
      const actx = arrowCanvas.getContext('2d')!;
      actx.fillStyle = '#ffffff';
      actx.beginPath();
      actx.moveTo(32, 54);
      actx.lineTo(10, 22);
      actx.lineTo(23, 22);
      actx.lineTo(23, 8);
      actx.lineTo(41, 8);
      actx.lineTo(41, 22);
      actx.lineTo(54, 22);
      actx.closePath();
      actx.fill();
      const arrowTex = new THREE.CanvasTexture(arrowCanvas);
      const isActive = laneIdx === this.activeLaneIndex;
      const indicator = new THREE.Mesh(
        new THREE.PlaneGeometry(0.66, 0.66),
        new THREE.MeshBasicMaterial({
          map: arrowTex,
          color: isActive ? 0x22c55e : 0x94a3b8,
          transparent: true,
          opacity: isActive ? 0.95 : 0.32,
        })
      );
      indicator.rotation.x = -Math.PI / 2;
      indicator.rotation.z = laneIdx === 0 ? Math.PI / 2 : -Math.PI / 2;
      indicator.position.set(entryPt.x + (laneIdx === 0 ? -0.35 : 0.35), 0.075, entryPt.z);
      this.loopTrackGroup.add(indicator);
      this.laneGateIndicators.set(laneIdx, indicator);
    });

    // 2. Active Loop Variant Track (batched into 2 InstancedMeshes instead of 260-320 meshes!)
    const trackPoints = sampleLoopVariantTrack(this.loopVariantId, variant.trackSamples);
    const loopCurbInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.12, 1.14, 0.06, 16),
      curbMat,
      trackPoints.length
    );
    loopCurbInst.receiveShadow = true;
    const loopInnerInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.0, 1.0, 0.082, 16),
      trackMat,
      trackPoints.length
    );
    loopInnerInst.receiveShadow = true;

    trackPoints.forEach((pt, idx) => {
      dummy.position.set(pt.x, 0.0, pt.z);
      dummy.updateMatrix();
      loopCurbInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pt.x, 0.013, pt.z);
      dummy.updateMatrix();
      loopInnerInst.setMatrixAt(idx, dummy.matrix);
    });
    loopCurbInst.instanceMatrix.needsUpdate = true;
    loopInnerInst.instanceMatrix.needsUpdate = true;
    this.loopTrackGroup.add(loopCurbInst);
    this.loopTrackGroup.add(loopInnerInst);

    // 3. Variant-specific inner green grass island(s) + crisp white inner curbs
    for (const island of variant.islands) {
      const curbMesh = this.createIslandMesh(island.curbPoints, 0.092, 0.06, curbMat);
      this.loopTrackGroup.add(curbMesh);

      const grassMesh = this.createIslandMesh(island.grassPoints, 0.098, 0.065, grassIslandMat);
      this.loopTrackGroup.add(grassMesh);
    }
  }

  public rebuildDockSlots(engine: GameEngine): void {
    for (const [, group] of this.dockSlotMeshes) {
      this.environmentGroup.remove(group);
    }
    this.dockSlotMeshes.clear();

    for (const slot of engine.dockSlots) {
      const pos = getDockSlotPosition(slot.index);
      const slotGroup = new THREE.Group();
      slotGroup.position.set(pos.x, 0.095, pos.z);
      slotGroup.userData = { slotType: slot.type, slotUnlocked: slot.unlocked };

      const outlineColor =
        slot.type === 'vip'
          ? this.theme.vipSlotColor
          : slot.unlocked
            ? this.theme.standardSlotColor
            : this.theme.lockedSlotColor;

      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 240;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 128, 240);

      ctx.save();
      ctx.globalAlpha = 0.68;
      ctx.strokeStyle = `#${outlineColor.toString(16).padStart(6, '0')}`;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.roundRect(10, 10, 108, 220, 20);
      ctx.stroke();
      ctx.restore();

      if (slot.type === 'vip') {
        ctx.fillStyle = 'rgba(181, 145, 74, 0.12)';
        ctx.fill();
        ctx.fillStyle = '#d6bc82';
        ctx.font = 'bold 34px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('VIP', 64, 120);
      } else if (!slot.unlocked) {
        ctx.fillStyle = 'rgba(90, 158, 116, 0.12)';
        ctx.fill();
        ctx.fillStyle = '#82b896';
        ctx.font = 'bold 64px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', 64, 120);
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.18, 2.0),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true })
      );
      plane.rotation.x = -Math.PI / 2;

      if (slot.type === 'locked' && !slot.unlocked) {
        plane.userData = { lockedSlotIndex: slot.index };
      }

      slotGroup.add(plane);
      this.environmentGroup.add(slotGroup);
      this.dockSlotMeshes.set(slot.index, slotGroup);
    }
  }

  private addSceneryProps(scenery: 'shelters' | 'benches'): void {
    // Lush multi-tiered cartoon trees placed neatly above and below the side feeder roads
    const treePositions: Vec2[] = [
      { x: -5.2, z: -8.65 },
      { x: 5.2, z: -8.65 },
      { x: -6.4, z: -2.95 },
      { x: 6.4, z: -2.95 },
      { x: -7.2, z: -8.95 },
      { x: 7.2, z: -8.95 },
    ];
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
    const leafDarkMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.65 });
    const leafBrightMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.6 });

    treePositions.forEach((tp, idx) => {
      const tree = new THREE.Group();
      tree.position.set(tp.x, 0, tp.z);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, 0.62, 8), trunkMat);
      trunk.position.y = 0.31;
      trunk.castShadow = true;
      tree.add(trunk);

      const canopy1 = new THREE.Mesh(new THREE.SphereGeometry(0.56, 10, 8), leafDarkMat);
      canopy1.position.set(0, 0.85, 0);
      canopy1.castShadow = true;
      tree.add(canopy1);

      const canopy2 = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), leafBrightMat);
      canopy2.position.set(0.18, 1.12, 0.14);
      canopy2.castShadow = true;
      tree.add(canopy2);

      this.environmentGroup.add(tree);
      this.swayingTrees.push({ mesh: tree, phase: idx * 1.15 });
    });

    // Colorful little park flower clusters on the lawn
    const flowerColors = [0xfef08a, 0xf9a8d4, 0x93c5fd, 0xfdba74];
    const flowerSpots: Vec2[] = [
      { x: -3.5, z: -8.05 },
      { x: 3.5, z: -8.05 },
      { x: -4.4, z: -2.75 },
      { x: 4.4, z: -2.75 },
    ];
    flowerSpots.forEach((fs, idx) => {
      const mat = new THREE.MeshBasicMaterial({ color: flowerColors[idx % flowerColors.length] });
      for (let k = 0; k < 3; k++) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), mat);
        dot.position.set(fs.x + (k - 1) * 0.22, 0.06, fs.z + (k % 2) * 0.18);
        this.environmentGroup.add(dot);
      }
    });

    if (scenery === 'shelters') {
      const roofMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.3 });
      const stripeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
      const postMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.4 });
      for (const sx of [-4.2, 4.2]) {
        const roof = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 1.7), roofMat);
        roof.position.set(sx, 1.08, -7.75);
        roof.castShadow = true;
        this.environmentGroup.add(roof);

        const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.42), stripeMat);
        stripe.position.set(sx, 1.13, -7.75);
        this.environmentGroup.add(stripe);

        for (const dz of [-0.65, 0.65]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.06, 8), postMat);
          post.position.set(sx, 0.53, -7.75 + dz);
          this.environmentGroup.add(post);
        }
      }
    } else {
      const woodMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.7 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
      for (const sx of [-4.2, 4.2]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 1.45), woodMat);
        seat.position.set(sx, 0.32, -7.75);
        seat.castShadow = true;
        this.environmentGroup.add(seat);

        for (const dz of [-0.55, 0.55]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.08), legMat);
          leg.position.set(sx, 0.15, -7.75 + dz);
          this.environmentGroup.add(leg);
        }
      }
    }
  }

  private buildVehicles(engine: GameEngine): void {
    engine.vehicles.forEach((v, idx) => {
      const mesh = createVehicleMesh(
        v.id,
        v.color,
        v.size,
        v.length,
        v.width,
        v.capacity,
        this.colorblindMode,
        Boolean(v.mysteryHidden)
      );
      mesh.position.set(v.x, 0.08, v.z);
      mesh.rotation.y = -v.angle;
      // Start at scale 0 for staggered elastic wave pop-in!
      mesh.scale.setScalar(0.001);
      this.vehicleGroup.add(mesh);
      this.vehicleMeshes.set(v.id, mesh);

      this.activeIntroPops.push({
        vehicleId: v.id,
        delay: idx * 0.032,
        elapsed: 0,
        duration: 0.34,
      });
    });
  }

  /**
   * Spawns 3D meshes for newly added wave vehicles with a staggered elastic pop-in!
   */
  public spawnNewVehicles(engine: GameEngine): void {
    let addedIdx = 0;
    for (const v of engine.vehicles) {
      if (this.vehicleMeshes.has(v.id)) continue;
      const mesh = createVehicleMesh(
        v.id,
        v.color,
        v.size,
        v.length,
        v.width,
        v.capacity,
        this.colorblindMode,
        Boolean(v.mysteryHidden)
      );
      mesh.position.set(v.x, 0.08, v.z);
      mesh.rotation.y = -v.angle;
      mesh.scale.setScalar(0.001);
      this.vehicleGroup.add(mesh);
      this.vehicleMeshes.set(v.id, mesh);

      this.activeIntroPops.push({
        vehicleId: v.id,
        delay: addedIdx * 0.028,
        elapsed: 0,
        duration: 0.34,
      });
      addedIdx++;
    }
  }

  public refreshVehicleColors(engine: GameEngine, withSpin = false): void {
    for (const v of engine.vehicles) {
      const mesh = this.vehicleMeshes.get(v.id);
      if (mesh) {
        updateVehicleAppearance(mesh, v.color, this.colorblindMode, Boolean(v.mysteryHidden));
        if (withSpin && v.status === 'parked' && !v.mysteryHidden) {
          this.activeSpins.push({
            vehicleId: v.id,
            baseRotationY: mesh.rotation.y,
            elapsed: 0,
            duration: 0.45,
          });
          this.spawnSparks(v.x, 0.7, v.z, COLOR_PALETTE[v.color].hex, 6);
        }
      }
    }
  }

  /**
   * Pops the dark '?' tarp off newly unblocked Mystery vehicles with a bouncy squash & colored spark burst!
   */
  public animateMysteryReveals(engine: GameEngine, vehicleIds: string[]): void {
    for (const id of vehicleIds) {
      const v = engine.getVehicle(id);
      const mesh = this.vehicleMeshes.get(id);
      if (!v || !mesh) continue;
      updateVehicleAppearance(mesh, v.color, this.colorblindMode, false);
      this.triggerSquash(id, 0.28, 0.22);
      this.spawnSparks(v.x, 0.75, v.z, COLOR_PALETTE[v.color].hex, 10);
    }
  }

  public triggerArrangeWave(_engine: GameEngine): void {
    LANE_X.forEach((lx, laneIdx) => {
      for (let i = 0; i < 6; i++) {
        setTimeout(() => {
          if (!this.disposed) {
            this.spawnSparks(
              lx,
              0.65,
              LANE_GATE_Z - i * PASSENGER_LANE_SPACING * 1.3,
              '#38bdf8',
              4
            );
          }
        }, (laneIdx * 4 + i) * 28);
      }
    });
  }

  /**
   * For each dock slot (0..7), returns ONLY the belt slots that have physically
   * approached the front/bottom side of the ∞ loop near that parked vehicle,
   * sorted in sequential line order (head of the approaching line first).
   * Passengers on the upper arc or far opposite side are excluded until they revolve near.
   */
  public getEligibleBeltSlotsByDock(): Record<number, number[]> {
    const result: Record<number, number[]> = {};
    const variant = getLoopPathVariant(this.loopVariantId);
    const snapshot = this.beltVisuals
      .filter((b) => b.color !== null && !b.entryAnim)
      .map((b) => {
        const { pos, centerPos } = sampleInfinityLoopAt(
          b.baseDistance + this.loopScrollDist,
          b.lane,
          this.loopVariantId
        );
        return {
          idx: b.slotIndex,
          lane: b.lane,
          x: pos.x,
          centerX: centerPos.x,
          centerZ: centerPos.z,
        };
      });

    for (let slotIdx = 0; slotIdx < 8; slotIdx++) {
      const dockPos = getDockSlotPosition(slotIdx);
      const anchorX = Math.max(-2.35, Math.min(2.35, dockPos.x));

      const eligible = snapshot.filter((p) => {
        // Check track centerline Z so ALL 4 parallel lanes (including the innermost lane) board cleanly!
        if (p.centerZ < variant.boardingMinZ) return false;
        // Must be near this dock slot's approaching side of the loop
        return Math.abs(p.centerX - anchorX) <= variant.boardingReachX;
      });

      // Strict sequential order along the loop's bottom travel direction, outer lane first
      eligible.sort((a, b) => a.centerX - b.centerX || a.lane - b.lane);
      result[slotIdx] = eligible.map((p) => p.idx);
    }

    return result;
  }

  /**
   * Reconciles the revolving ∞ belt (preserving real empty gaps where passengers boarded!)
   * and the 3 top incoming feeder lanes (Left -> Center -> Right).
   */
  public syncPassengers(engine: GameEngine, instant = false): void {
    this.engineRef = engine;
    const feederLanes = engine.lanes;
    this.activeLaneIndex = engine.getActiveLaneIndex();

    this.laneGateIndicators.forEach((ind, idx) => {
      const mat = ind.material as THREE.MeshBasicMaterial;
      const isActive = idx === this.activeLaneIndex;
      mat.color.setHex(isActive ? 0x22c55e : 0x94a3b8);
      mat.opacity = isActive ? 0.95 : 0.32;
    });

    const { totalLen } = sampleInfinityLoopAt(0, 0, this.loopVariantId);
    const slotCount = engine.beltSlots.length;
    const rowCount = Math.max(1, Math.ceil(slotCount / BELT_LANES));
    // Pack 4-abreast rows cleanly around the active loop variant
    const stepDist = totalLen / rowCount;

    if (instant || this.beltVisuals.length !== slotCount) {
      this.clearGroup(this.passengerGroup);
      this.clearGroup(this.loopWalkerGroup);
      this.managedLanes = [[], [], []];
      this.beltVisuals = [];

      // 1. Build fixed 4-abreast revolving belt slots around the loop (null = empty gap!)
      for (let i = 0; i < slotCount; i++) {
        const color = engine.beltSlots[i];
        const row = Math.floor(i / BELT_LANES);
        const lane = i % BELT_LANES;
        const baseDistance = row * stepDist;
        let mesh: THREE.Group | null = null;
        if (color) {
          const { pos } = sampleInfinityLoopAt(
            baseDistance + this.loopScrollDist,
            lane,
            this.loopVariantId
          );
          mesh = createPassengerMesh(color);
          // Slight +0.16 Z perspective offset centers tall passenger figures visually on the track
          mesh.position.set(pos.x, 0.04, pos.z + 0.16);
          this.loopWalkerGroup.add(mesh);
        }
        this.beltVisuals.push({
          slotIndex: i,
          baseDistance,
          lane,
          color,
          mesh,
          phaseOffset: row * 0.45 + lane * 0.65,
        });
      }

      // 2. Place remaining incoming crowd in the side feeder lanes (4-abreast rows)
      for (const li of [0, 1, 2] as const) {
        const laneQueue = feederLanes[li];
        const consumed = engine.laneConsumed[li];
        const positions = sampleTopFeederPositions(
          li,
          laneQueue.length,
          FEEDER_ROW_SPACING,
          consumed,
          this.loopVariantId
        );
        for (let i = 0; i < positions.length; i++) {
          const pMesh = createPassengerMesh(laneQueue[i]);
          pMesh.position.set(positions[i].x, 0.06, positions[i].z);
          this.passengerGroup.add(pMesh);
          this.managedLanes[li].push({
            mesh: pMesh,
            color: laneQueue[i],
            origIdx: consumed + i,
            targetX: positions[i].x,
            targetZ: positions[i].z,
            phaseOffset: li * 1.7 + i * 0.45,
          });
        }
      }
      return;
    }

    // Update each belt slot in-place so empty gaps stay empty until refilled!
    for (let i = 0; i < slotCount; i++) {
      const desired = engine.beltSlots[i];
      const vis = this.beltVisuals[i];
      if (vis.color === desired) continue;

      if (vis.mesh) {
        this.loopWalkerGroup.remove(vis.mesh);
        vis.mesh = null;
      }
      vis.color = desired;
      if (desired) {
        const { pos } = sampleInfinityLoopAt(
          vis.baseDistance + this.loopScrollDist,
          vis.lane,
          this.loopVariantId
        );
        const mesh = createPassengerMesh(desired);
        if (vis.entryAnim) {
          mesh.position.set(vis.entryAnim.startX, 0.06, vis.entryAnim.startZ);
        } else {
          mesh.position.set(pos.x, 0.04, pos.z + 0.16);
        }
        this.loopWalkerGroup.add(mesh);
        vis.mesh = mesh;
      }
    }

    // Clean column-stable update in each of the 3 top incoming feeder lanes:
    // Front row drains 4 -> 3 -> 2 -> 1 -> 0 with zero sideways zig-zagging;
    // when a full row clears, every row behind glides straight forward in its own column!
    for (const li of [0, 1, 2] as const) {
      const laneQueue = feederLanes[li];
      const consumed = engine.laneConsumed[li];
      const positions = sampleTopFeederPositions(
        li,
        laneQueue.length,
        FEEDER_ROW_SPACING,
        consumed,
        this.loopVariantId
      );
      const managed = this.managedLanes[li];

      // Pop any front passengers that have already entered the ∞ loop
      while (managed.length > 0 && managed[0].origIdx < consumed) {
        const removed = managed.shift()!;
        this.passengerGroup.remove(removed.mesh);
      }

      // Check if colors still match (e.g. Arrange booster may have reordered the queue)
      const colorsAligned =
        managed.length <= positions.length &&
        managed.every((m, idx) => m.origIdx === consumed + idx && m.color === laneQueue[idx]);

      if (!colorsAligned) {
        for (const m of managed) this.passengerGroup.remove(m.mesh);
        managed.length = 0;
        for (let i = 0; i < positions.length; i++) {
          const pMesh = createPassengerMesh(laneQueue[i]);
          pMesh.position.set(positions[i].x, 0.06, positions[i].z);
          this.passengerGroup.add(pMesh);
          managed.push({
            mesh: pMesh,
            color: laneQueue[i],
            origIdx: consumed + i,
            targetX: positions[i].x,
            targetZ: positions[i].z,
            phaseOffset: li * 1.7 + i * 0.45,
          });
        }
      } else {
        // Append any newly visible tail passengers at the back of the feeder road
        for (let i = managed.length; i < positions.length; i++) {
          const tailMesh = createPassengerMesh(laneQueue[i]);
          tailMesh.position.set(
            positions[i].x,
            0.06,
            positions[i].z - FEEDER_ROW_SPACING
          );
          this.passengerGroup.add(tailMesh);
          managed.push({
            mesh: tailMesh,
            color: laneQueue[i],
            origIdx: consumed + i,
            targetX: positions[i].x,
            targetZ: positions[i].z,
            phaseOffset: li * 1.7 + (consumed + i) * 0.45,
          });
        }

        // Update targets cleanly (unchanged while front row drains; straight forward step on full row clear)
        for (let i = 0; i < managed.length && i < positions.length; i++) {
          managed[i].targetX = positions[i].x;
          managed[i].targetZ = positions[i].z;
        }
      }
    }
  }

  public animateVehicleEscape(
    vehicleId: string,
    escapeWaypoints: Vec2[],
    dockSlotIndex: number,
    isVip: boolean
  ): void {
    this.triggerSquash(vehicleId, 0.22, 0.16);
    const dockPos = getDockSlotPosition(dockSlotIndex);
    let fullRoute: Vec2[];

    const mesh = this.vehicleMeshes.get(vehicleId);
    const startHeading = mesh ? -mesh.rotation.y : 0;

    if (isVip) {
      const start = mesh ? { x: mesh.position.x, z: mesh.position.z } : escapeWaypoints[0];
      fullRoute = [start, dockPos];
    } else {
      const exitPt = escapeWaypoints[escapeWaypoints.length - 1];
      const dockRoute = buildDockRoute(exitPt, dockPos);
      fullRoute = [...escapeWaypoints, ...dockRoute.slice(1)];
    }

    this.activeDrives.push({
      vehicleId,
      waypoints: fullRoute,
      segmentIndex: 0,
      segmentProgress: 0,
      speed: isVip ? 16.5 : 20,
      isVipFlight: isVip,
      prevHeading: startHeading,
      exhaustTimer: 0,
      onArrive: () => {
        const m = this.vehicleMeshes.get(vehicleId);
        if (m) {
          m.position.set(dockPos.x, 0.08, dockPos.z);
          m.rotation.y = Math.PI / 2;
          const body = getBodySubgroup(m);
          body.rotation.x = 0;
          updateVehicleSeatPips(m, 0, true);
        }
        this.triggerSquash(vehicleId, 0.24, 0.14);
        const arrivedVeh = this.engineRef?.getVehicle(vehicleId);
        if (arrivedVeh) {
          this.showDockCapacityBadge(
            vehicleId,
            dockSlotIndex,
            arrivedVeh.color,
            Math.max(0, arrivedVeh.capacity - arrivedVeh.boardedCount)
          );
        }
        if (isVip) {
          this.spawnConfetti(dockPos.x, 1.0, dockPos.z, 24);
        }
        this.callbacks.onVehicleArrived(vehicleId);
      },
    });
  }

  public animateVehicleBlocked(
    vehicleId: string,
    angle: number,
    hitDistance: number,
    blockedById?: string | null
  ): void {
    const mesh = this.vehicleMeshes.get(vehicleId);
    if (!mesh) return;
    if (this.activeBumps.some((b) => b.vehicleId === vehicleId)) return;

    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const dist = Math.min(hitDistance * 0.48, 0.44);

    this.activeBumps.push({
      vehicleId,
      originX: mesh.position.x,
      originZ: mesh.position.z,
      dirX,
      dirZ,
      distance: dist,
      elapsed: 0,
      duration: 0.26,
    });
    this.triggerSquash(vehicleId, 0.24, 0.14);

    // Impact sparks right at the front bumper!
    this.spawnSparks(
      mesh.position.x + dirX * (dist + 0.7),
      0.55,
      mesh.position.z + dirZ * (dist + 0.7),
      '#fb923c',
      7
    );

    // Sympathetic shudder on the blocking vehicle
    if (blockedById) {
      this.triggerSquash(blockedById, 0.2, 0.09);
    }
  }

  public animatePassengerBoarding(
    color: GameColor,
    dockSlotIndex: number,
    beltSlotIndex: number,
    onDone: () => void,
    duration = 0.14,
    delay = 0
  ): void {
    const dockPos = getDockSlotPosition(dockSlotIndex);
    const pMesh = createPassengerMesh(color);

    // Launch directly from the exact revolving belt slot where this passenger stood
    const vis = this.beltVisuals[beltSlotIndex];
    const startPos = vis
      ? sampleInfinityLoopAt(
          vis.baseDistance + this.loopScrollDist,
          vis.lane,
          this.loopVariantId
        ).pos
      : { x: -3.1, z: -2.1 };

    pMesh.position.set(startPos.x, 0.06, startPos.z + 0.16);
    this.fxGroup.add(pMesh);

    this.activeHops.push({
      mesh: pMesh,
      start: new THREE.Vector3(startPos.x, 0.06, startPos.z + 0.16),
      end: new THREE.Vector3(dockPos.x, 0.06, dockPos.z),
      elapsed: 0,
      delay,
      duration,
      started: delay <= 0,
      beltBaseDistance: vis?.baseDistance,
      beltLane: vis?.lane,
      phaseOffset: vis?.phaseOffset ?? 0,
      onDone: () => {
        this.fxGroup.remove(pMesh);
        this.spawnSparks(dockPos.x, 0.85, dockPos.z, COLOR_PALETTE[color].hex, 5);
        onDone();
      },
    });
  }

  public pulseDockedVehicle(vehicleId: string, boardedCount: number): void {
    const mesh = this.vehicleMeshes.get(vehicleId);
    if (!mesh) return;
    updateVehicleSeatPips(mesh, boardedCount, true);
    this.triggerSquash(vehicleId, 0.18, 0.13);
    this.tickDockCapacityBadge(vehicleId);
  }

  public animateVehicleDeparture(vehicleId: string, dockSlotIndex: number): void {
    const dockPos = getDockSlotPosition(dockSlotIndex);
    const mesh = this.vehicleMeshes.get(vehicleId);
    if (mesh) {
      updateVehicleSeatPips(mesh, 0, false);
    }
    this.hideDockCapacityBadge(vehicleId);
    this.spawnConfetti(dockPos.x, 1.0, dockPos.z, 28);
    this.triggerSquash(vehicleId, 0.22, 0.18);

    const exitX = dockPos.x < 0 ? -12.0 : 12.0;
    this.activeDrives.push({
      vehicleId,
      waypoints: [
        dockPos,
        { x: dockPos.x, z: DOCK_ROAD_Z },
        { x: exitX, z: DOCK_ROAD_Z },
      ],
      segmentIndex: 0,
      segmentProgress: 0,
      speed: 24,
      isVipFlight: false,
      prevHeading: Math.PI / 2,
      exhaustTimer: 0,
      onArrive: () => {
        const m = this.vehicleMeshes.get(vehicleId);
        if (m) {
          m.visible = false;
        }
        this.callbacks.onVehicleDeparted(vehicleId);
      },
    });
  }

  private getCapacityBadgeTexture(remaining: number, color: GameColor): THREE.CanvasTexture {
    const key = `${color}_${remaining}`;
    const cached = this.capacityTextureCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 84;
    const ctx = canvas.getContext('2d')!;

    const isDone = remaining <= 0;
    const borderHex = isDone ? '#22c55e' : COLOR_PALETTE[color].hex;

    // Pill shadow
    ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
    ctx.beginPath();
    ctx.roundRect(10, 12, 140, 66, 33);
    ctx.fill();

    // Crisp dark pill background
    ctx.fillStyle = isDone ? '#14532d' : '#0f172a';
    ctx.beginPath();
    ctx.roundRect(10, 8, 140, 66, 33);
    ctx.fill();

    // Glossy top highlight strip
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.roundRect(22, 12, 116, 20, 10);
    ctx.fill();

    // Vibrant color-matched border
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(10, 8, 140, 66, 33);
    ctx.stroke();

    // Bold crisp remaining seat count
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isDone ? '✓' : String(remaining), 80, 44);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.capacityTextureCache.set(key, tex);
    return tex;
  }

  private showDockCapacityBadge(
    vehicleId: string,
    dockSlotIndex: number,
    color: GameColor,
    remaining: number
  ): void {
    const existing = this.dockBadges.get(vehicleId);
    if (existing) {
      this.fxGroup.remove(existing.sprite);
      this.dockBadges.delete(vehicleId);
    }

    const dockPos = getDockSlotPosition(dockSlotIndex);
    const mat = new THREE.SpriteMaterial({
      map: this.getCapacityBadgeTexture(remaining, color),
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    const baseY = 0.34;
    sprite.position.set(dockPos.x, baseY, DOCK_Z + 0.82);
    sprite.scale.set(0.01, 0.01, 1);
    sprite.renderOrder = 20;
    this.fxGroup.add(sprite);

    this.dockBadges.set(vehicleId, {
      vehicleId,
      dockSlotIndex,
      color,
      sprite,
      remaining,
      baseY,
      animKind: 'popIn',
      elapsed: 0,
      duration: 0.24,
    });
  }

  private tickDockCapacityBadge(vehicleId: string): void {
    const badge = this.dockBadges.get(vehicleId);
    if (!badge || badge.animKind === 'popOut') return;

    badge.remaining = Math.max(0, badge.remaining - 1);
    const mat = badge.sprite.material as THREE.SpriteMaterial;
    mat.map = this.getCapacityBadgeTexture(badge.remaining, badge.color);
    mat.needsUpdate = true;

    badge.animKind = 'tick';
    badge.elapsed = 0;
    badge.duration = 0.16;
  }

  private hideDockCapacityBadge(vehicleId: string): void {
    const badge = this.dockBadges.get(vehicleId);
    if (!badge) return;
    badge.remaining = 0;
    const mat = badge.sprite.material as THREE.SpriteMaterial;
    mat.map = this.getCapacityBadgeTexture(0, badge.color);
    mat.needsUpdate = true;
    badge.animKind = 'popOut';
    badge.elapsed = 0;
    badge.duration = 0.24;
  }

  private updateDockBadges(dt: number): void {
    const baseW = 1.08;
    const baseH = 0.56;

    for (const [id, b] of this.dockBadges.entries()) {
      if (b.animKind === 'idle') continue;
      b.elapsed += dt;
      const t = Math.min(b.elapsed / b.duration, 1);

      if (b.animKind === 'popIn') {
        const s =
          t === 1
            ? 1
            : 1 + Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) * 0.28;
        const clamped = Math.max(0.01, t < 0.15 ? (t / 0.15) * 0.85 : s);
        b.sprite.scale.set(baseW * clamped, baseH * clamped, 1);
        b.sprite.position.y = b.baseY;
        if (t >= 1) {
          b.sprite.scale.set(baseW, baseH, 1);
          b.animKind = 'idle';
        }
      } else if (b.animKind === 'tick') {
        const pulse = 1 + Math.sin(t * Math.PI) * 0.34;
        b.sprite.scale.set(baseW * pulse, baseH * pulse, 1);
        b.sprite.position.y = b.baseY + Math.sin(t * Math.PI) * 0.14;
        if (t >= 1) {
          b.sprite.scale.set(baseW, baseH, 1);
          b.sprite.position.y = b.baseY;
          b.animKind = 'idle';
        }
      } else if (b.animKind === 'popOut') {
        const s = Math.max(0.01, 1 - t * t);
        b.sprite.scale.set(baseW * s, baseH * s, 1);
        b.sprite.position.y = b.baseY + t * 0.18;
        if (t >= 1) {
          this.fxGroup.remove(b.sprite);
          this.dockBadges.delete(id);
        }
      }
    }
  }

  private triggerSquash(vehicleId: string, duration = 0.2, intensity = 0.14): void {
    const existing = this.activeSquashes.find((s) => s.vehicleId === vehicleId);
    if (existing) {
      existing.elapsed = 0;
      existing.duration = duration;
      existing.intensity = Math.max(existing.intensity, intensity);
      return;
    }
    this.activeSquashes.push({ vehicleId, elapsed: 0, duration, intensity });
  }

  private spawnExhaust(x: number, z: number, golden = false): void {
    const mat = new THREE.MeshBasicMaterial({
      color: golden ? 0xfde047 : this.theme.exhaustColor,
      transparent: true,
      opacity: 0.85,
    });
    const puff = new THREE.Mesh(this.exhaustGeom, mat);
    puff.position.set(x, 0.35, z);
    this.fxGroup.add(puff);
    this.particles.push({
      mesh: puff,
      vx: (Math.random() - 0.5) * 0.7,
      vy: 1.0 + Math.random() * 0.6,
      vz: (Math.random() - 0.5) * 0.7,
      life: 0,
      maxLife: 0.46,
      kind: 'exhaust',
    });
  }

  private spawnSparks(x: number, y: number, z: number, hexColor: string, count = 6): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: hexColor });
      const spark = new THREE.Mesh(this.sparkGeom, mat);
      spark.position.set(x, y, z);
      this.fxGroup.add(spark);
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 2.0 + Math.random() * 2.4;
      this.particles.push({
        mesh: spark,
        vx: Math.cos(a) * spd,
        vy: 2.2 + Math.random() * 1.8,
        vz: Math.sin(a) * spd,
        life: 0,
        maxLife: 0.36 + Math.random() * 0.14,
        kind: 'spark',
      });
    }
  }

  public spawnConfetti(x: number, y: number, z: number, count = 24): void {
    const colors = Object.values(COLOR_PALETTE).map((p) => p.hex);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        side: THREE.DoubleSide,
      });
      const piece = new THREE.Mesh(this.confettiGeom, mat);
      piece.position.set(x, y, z);
      this.fxGroup.add(piece);
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 3.6;
      this.particles.push({
        mesh: piece,
        vx: Math.cos(angle) * spd,
        vy: 3.8 + Math.random() * 3.4,
        vz: Math.sin(angle) * spd,
        life: 0,
        maxLife: 0.9 + Math.random() * 0.35,
        kind: 'confetti',
      });
    }
  }

  private animate = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    // Pause simulation & GPU rendering when the browser tab or mobile app is backgrounded
    if (document.hidden) {
      this.lastTime = now;
      return;
    }

    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    this.elapsedTotal += dt;

    this.updateAmbient(dt);
    this.updateIntroPops(dt);
    this.updateDrives(dt);
    this.updateBumps(dt);
    this.updateSquashes(dt);
    this.updateSpins(dt);
    this.updatePassengers(dt);
    this.updateHops(dt);
    this.updateDockBadges(dt);
    this.updateParticles(dt);

    this.renderer.render(this.scene, this.camera);
  };

  private updateAmbient(_dt: number): void {
    // Gentle breeze sway on park trees
    for (const t of this.swayingTrees) {
      t.mesh.rotation.z = Math.sin(this.elapsedTotal * 1.6 + t.phase) * 0.04;
    }

    // Pulse Gold VIP slot when VIP targeting mode is active
    const vipSlot = this.dockSlotMeshes.get(0);
    if (vipSlot) {
      const scale = this.vipHighlightActive
        ? 1.04 + Math.sin(this.elapsedTotal * 9) * 0.07
        : 1;
      vipSlot.scale.setScalar(scale);
    }

    this.laneGateIndicators.forEach((ind, idx) => {
      if (idx === this.activeLaneIndex) {
        const s = 1.0 + Math.sin(this.elapsedTotal * 6) * 0.12;
        ind.scale.setScalar(s);
      } else {
        ind.scale.setScalar(1);
      }
    });
  }

  private updateIntroPops(dt: number): void {
    for (let i = this.activeIntroPops.length - 1; i >= 0; i--) {
      const p = this.activeIntroPops[i];
      p.elapsed += dt;
      if (p.elapsed < p.delay) continue;

      const t = Math.min((p.elapsed - p.delay) / p.duration, 1);
      // Elastic ease-out overshoot
      const s =
        t === 1
          ? 1
          : 1 + Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) * 0.25;
      const clamped = Math.max(0.01, t < 0.15 ? (t / 0.15) * 0.85 : s);

      const mesh = this.vehicleMeshes.get(p.vehicleId);
      if (mesh) {
        mesh.scale.setScalar(clamped);
      }

      if (t >= 1) {
        if (mesh) mesh.scale.setScalar(1);
        this.activeIntroPops.splice(i, 1);
      }
    }
  }

  private updatePassengers(dt: number): void {
    const slideSpeed = 8.5 * dt;
    // 1. Top 3 feeder lines smoothly glide downward as passengers feed into the ∞ loop
    for (const lane of this.managedLanes) {
      for (const p of lane) {
        const dx = p.targetX - p.mesh.position.x;
        const dz = p.targetZ - p.mesh.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.02) {
          const factor = Math.min(slideSpeed, 1);
          p.mesh.position.x += dx * factor;
          p.mesh.position.z += dz * factor;
          p.mesh.rotation.y = Math.atan2(dx, dz);
          const runPhase = this.elapsedTotal * 15 + p.phaseOffset;
          const runBob = Math.abs(Math.sin(runPhase)) * 0.02;
          p.mesh.position.y = 0.05 + runBob;
          p.mesh.rotation.z = Math.sin(runPhase) * 0.025;
          animatePassengerLimbs(p.mesh, runPhase, true);
        } else {
          p.mesh.position.x = p.targetX;
          p.mesh.position.z = p.targetZ;
          p.mesh.position.y = 0.05;
          p.mesh.rotation.z = 0;
          animatePassengerLimbs(p.mesh, 0, false);
        }
      }
    }

    // 2. Revolving ∞ belt slots move continuously; empty 4-abreast rows refill atomically when passing under the active feeder road!
    if (this.beltVisuals.length > 0) {
      this.loopScrollDist += dt * 2.25;
      if (this.feederRefillCooldown > 0) {
        this.feederRefillCooldown = Math.max(0, this.feederRefillCooldown - dt);
      }
      const variant = getLoopPathVariant(this.loopVariantId);
      const feederEntries = variant.feederJunctions;
      let anyRefilled = false;
      let bestEmptyRow: { rowIdx: number; dist: number } | null = null;

      for (const b of this.beltVisuals) {
        const { pos, centerPos, tangent } = sampleInfinityLoopAt(
          b.baseDistance + this.loopScrollDist,
          b.lane,
          this.loopVariantId
        );

        if (b.mesh) {
          if (b.entryAnim) {
            // Smooth grounded sprint from the front of the active feeder road onto the revolving round belt
            b.entryAnim.elapsed += dt;
            const t = Math.min(b.entryAnim.elapsed / b.entryAnim.duration, 1);
            const ease = 1 - Math.pow(1 - t, 2);
            const targetX = pos.x;
            const targetZ = pos.z + 0.16;
            const runPhase = this.elapsedTotal * 16 + b.phaseOffset;
            b.mesh.position.x = b.entryAnim.startX + (targetX - b.entryAnim.startX) * ease;
            b.mesh.position.z = b.entryAnim.startZ + (targetZ - b.entryAnim.startZ) * ease;
            b.mesh.position.y = 0.04 + Math.abs(Math.sin(runPhase)) * 0.018;
            b.mesh.rotation.y = Math.atan2(targetX - b.entryAnim.startX, targetZ - b.entryAnim.startZ);
            b.mesh.rotation.z = Math.sin(runPhase) * 0.025;
            animatePassengerLimbs(b.mesh, runPhase, true);
            if (t >= 1) {
              b.entryAnim = undefined;
            }
          } else {
            b.mesh.position.x = pos.x;
            // Perspective compensation (+0.16 Z) keeps running passengers centered on the track
            b.mesh.position.z = pos.z + 0.16;
            b.mesh.rotation.y = Math.atan2(tangent.x, tangent.z);
            const runPhase = this.elapsedTotal * 15 + b.phaseOffset;
            b.mesh.position.y = 0.04 + Math.abs(Math.sin(runPhase)) * 0.018;
            b.mesh.rotation.z = Math.sin(runPhase) * 0.025;
            animatePassengerLimbs(b.mesh, runPhase, true);
          }
        } else if (
          this.engineRef &&
          this.activeLaneIndex !== null &&
          this.feederRefillCooldown <= 0
        ) {
          // Find the empty 4-abreast row closest to the active feeder mouth
          const entry = feederEntries[this.activeLaneIndex];
          const d = Math.hypot(centerPos.x - entry.x, centerPos.z - entry.z);
          if (d < 0.88 && (!bestEmptyRow || d < bestEmptyRow.dist)) {
            bestEmptyRow = { rowIdx: Math.floor(b.slotIndex / BELT_LANES), dist: d };
          }
        }
      }

      if (bestEmptyRow && this.engineRef && this.activeLaneIndex !== null) {
        const laneIdx = this.activeLaneIndex;
        const entry = feederEntries[laneIdx];
        const frontStarts = this.managedLanes[laneIdx]
          .slice(0, BELT_LANES)
          .map((m) => ({ x: m.mesh.position.x, z: m.mesh.position.z }));

        const refilledRow = this.engineRef.refillBeltRow(bestEmptyRow.rowIdx);
        if (refilledRow.length > 0) {
          anyRefilled = true;
          this.feederRefillCooldown = 0.13;

          refilledRow.forEach((item, idx) => {
            const vis = this.beltVisuals[item.slotIndex];
            if (!vis) return;
            const startPt = frontStarts[idx] ?? entry;
            vis.entryAnim = {
              startX: startPt.x,
              startZ: startPt.z,
              elapsed: 0,
              duration: 0.18,
            };
          });
        }
      }

      if (anyRefilled && this.engineRef) {
        this.syncPassengers(this.engineRef, false);
        this.callbacks.onBeltGapRefilled?.();
      }

      // Trigger sequential boarding the moment a matching passenger revolves into a docked car's approaching zone
      if (this.engineRef && this.callbacks.onBoardingOpportunity) {
        const hasDocked = this.engineRef.vehicles.some(
          (v) => v.status === 'docked' && v.boardedCount < v.capacity
        );
        if (hasDocked) {
          const eligibleByDock = this.getEligibleBeltSlotsByDock();
          const hasMatchInZone = this.engineRef.vehicles.some((v) => {
            if (v.status !== 'docked' || v.boardedCount >= v.capacity || v.dockSlotIndex === null) {
              return false;
            }
            const slots = eligibleByDock[v.dockSlotIndex];
            return Boolean(slots && slots.some((idx) => this.engineRef!.beltSlots[idx] === v.color));
          });
          if (hasMatchInZone) {
            this.callbacks.onBoardingOpportunity();
          }
        }
      }
    }
  }

  private updateDrives(dt: number): void {
    for (let i = this.activeDrives.length - 1; i >= 0; i--) {
      const d = this.activeDrives[i];
      const mesh = this.vehicleMeshes.get(d.vehicleId);
      if (!mesh) {
        this.activeDrives.splice(i, 1);
        continue;
      }

      const from = d.waypoints[d.segmentIndex];
      const to = d.waypoints[d.segmentIndex + 1];
      if (!to) {
        this.activeDrives.splice(i, 1);
        d.onArrive();
        continue;
      }

      const segLen = Math.max(Math.hypot(to.x - from.x, to.z - from.z), 0.001);
      d.segmentProgress += (d.speed * dt) / segLen;

      if (d.segmentProgress >= 1) {
        d.segmentIndex += 1;
        d.segmentProgress = 0;
        if (d.segmentIndex >= d.waypoints.length - 1) {
          this.activeDrives.splice(i, 1);
          d.onArrive();
          continue;
        }
      }

      const curFrom = d.waypoints[d.segmentIndex];
      const curTo = d.waypoints[d.segmentIndex + 1];
      const t = d.segmentProgress;
      const nx = curFrom.x + (curTo.x - curFrom.x) * t;
      const nz = curFrom.z + (curTo.z - curFrom.z) * t;
      const ny = d.isVipFlight ? 0.08 + Math.sin(t * Math.PI) * 2.8 : 0.08;

      mesh.position.set(nx, ny, nz);
      const targetHeading = Math.atan2(curTo.z - curFrom.z, curTo.x - curFrom.x);

      // Smooth angular turn + cartoon body lean into corners!
      let diff = targetHeading - d.prevHeading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const smoothedHeading = d.prevHeading + diff * Math.min(18 * dt, 1);
      d.prevHeading = smoothedHeading;

      mesh.rotation.y = -smoothedHeading;
      const body = getBodySubgroup(mesh);
      body.rotation.x = THREE.MathUtils.clamp(diff * 0.35, -0.22, 0.22);

      d.exhaustTimer += dt;
      if (d.exhaustTimer > 0.042) {
        d.exhaustTimer = 0;
        this.spawnExhaust(
          nx - Math.cos(smoothedHeading) * 0.65,
          nz - Math.sin(smoothedHeading) * 0.65,
          d.isVipFlight
        );
      }
    }
  }

  private updateBumps(dt: number): void {
    for (let i = this.activeBumps.length - 1; i >= 0; i--) {
      const b = this.activeBumps[i];
      const mesh = this.vehicleMeshes.get(b.vehicleId);
      b.elapsed += dt;
      const t = Math.min(b.elapsed / b.duration, 1);
      const offset = Math.sin(t * Math.PI) * b.distance;

      if (mesh) {
        mesh.position.set(
          b.originX + b.dirX * offset,
          0.08,
          b.originZ + b.dirZ * offset
        );
      }

      if (t >= 1) {
        if (mesh) {
          mesh.position.set(b.originX, 0.08, b.originZ);
        }
        this.activeBumps.splice(i, 1);
      }
    }
  }

  private updateSquashes(dt: number): void {
    for (let i = this.activeSquashes.length - 1; i >= 0; i--) {
      const s = this.activeSquashes[i];
      s.elapsed += dt;
      const t = Math.min(s.elapsed / s.duration, 1);
      const mesh = this.vehicleMeshes.get(s.vehicleId);
      if (mesh) {
        const body = getBodySubgroup(mesh);
        const wave = Math.sin(t * Math.PI * 2) * (1 - t) * s.intensity;
        body.scale.set(1 + wave, 1 - wave * 1.2, 1 + wave);
      }
      if (t >= 1) {
        if (mesh) {
          getBodySubgroup(mesh).scale.set(1, 1, 1);
        }
        this.activeSquashes.splice(i, 1);
      }
    }
  }

  private updateSpins(dt: number): void {
    for (let i = this.activeSpins.length - 1; i >= 0; i--) {
      const s = this.activeSpins[i];
      s.elapsed += dt;
      const t = Math.min(s.elapsed / s.duration, 1);
      const mesh = this.vehicleMeshes.get(s.vehicleId);
      if (mesh) {
        mesh.rotation.y = s.baseRotationY + t * Math.PI * 2;
        mesh.position.y = 0.08 + Math.sin(t * Math.PI) * 0.9;
      }
      if (t >= 1) {
        if (mesh) {
          mesh.rotation.y = s.baseRotationY;
          mesh.position.y = 0.08;
        }
        this.activeSpins.splice(i, 1);
      }
    }
  }

  private updateHops(dt: number): void {
    for (let i = this.activeHops.length - 1; i >= 0; i--) {
      const h = this.activeHops[i];
      h.elapsed += dt;

      if (h.elapsed < h.delay) {
        // Stay seamlessly on the moving belt until this passenger's rapid one-by-one peel-off turn
        if (h.beltBaseDistance !== undefined && h.beltLane !== undefined) {
          const { pos, tangent } = sampleInfinityLoopAt(
            h.beltBaseDistance + this.loopScrollDist,
            h.beltLane,
            this.loopVariantId
          );
          const runPhase = this.elapsedTotal * 15 + h.phaseOffset;
          h.mesh.position.set(pos.x, 0.04 + Math.abs(Math.sin(runPhase)) * 0.018, pos.z + 0.16);
          h.mesh.rotation.y = Math.atan2(tangent.x, tangent.z);
          h.mesh.rotation.z = Math.sin(runPhase) * 0.025;
          animatePassengerLimbs(h.mesh, runPhase, true);
        }
        continue;
      }

      if (!h.started) {
        h.started = true;
        h.start.copy(h.mesh.position);
      }

      const t = Math.min((h.elapsed - h.delay) / h.duration, 1);
      h.mesh.position.lerpVectors(h.start, h.end, t);
      const runPhase = this.elapsedTotal * 19 + i * 1.3;
      h.mesh.position.y = 0.05 + Math.abs(Math.sin(runPhase)) * 0.02;
      h.mesh.rotation.y = Math.atan2(h.end.x - h.start.x, h.end.z - h.start.z);
      h.mesh.rotation.z = Math.sin(runPhase) * 0.03;
      animatePassengerLimbs(h.mesh, runPhase, true);

      if (t >= 1) {
        this.activeHops.splice(i, 1);
        h.onDone();
      }
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      const t = p.life / p.maxLife;
      if (t >= 1) {
        this.fxGroup.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }

      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;

      if (p.kind === 'confetti') {
        p.vy -= 9.5 * dt;
        p.mesh.rotation.x += 7 * dt;
        p.mesh.rotation.y += 5 * dt;
      } else if (p.kind === 'spark') {
        p.vy -= 6.5 * dt;
        p.mesh.scale.setScalar(1 - t);
        p.mesh.rotation.y += 9 * dt;
      } else {
        const s = 1 + t * 1.5;
        p.mesh.scale.set(s, s, s);
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.85 * (1 - t);
      }
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
