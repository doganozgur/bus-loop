import * as THREE from 'three';
import { COLOR_PALETTE, GameColor, VEHICLE_SPECS, VehicleSize } from '../engine/types';

const arrowTextureCache = new Map<string, THREE.CanvasTexture>();
let contactShadowTexture: THREE.CanvasTexture | null = null;
let sharedShadowMat: THREE.MeshBasicMaterial | null = null;
let sharedWheelMat: THREE.MeshStandardMaterial | null = null;
let sharedHubMat: THREE.MeshStandardMaterial | null = null;
let sharedHeadlightMat: THREE.MeshStandardMaterial | null = null;
let sharedTaillightMat: THREE.MeshStandardMaterial | null = null;
let sharedWheelGeom: THREE.CylinderGeometry | null = null;
let sharedHubGeom: THREE.CylinderGeometry | null = null;
let sharedHeadlightGeom: THREE.SphereGeometry | null = null;
let sharedTaillightGeom: THREE.BoxGeometry | null = null;

function getContactShadowTexture(): THREE.CanvasTexture {
  if (contactShadowTexture) return contactShadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 60);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.42)');
  grad.addColorStop(0.65, 'rgba(15, 23, 42, 0.18)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  contactShadowTexture = new THREE.CanvasTexture(canvas);
  return contactShadowTexture;
}

function getSharedShadowMaterial(): THREE.MeshBasicMaterial {
  if (!sharedShadowMat) {
    sharedShadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      depthWrite: false,
    });
  }
  return sharedShadowMat;
}

function getSharedVehicleParts() {
  if (!sharedWheelMat) {
    sharedWheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    sharedHubMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.3 });
    sharedHeadlightMat = new THREE.MeshStandardMaterial({
      color: 0xe6d799,
      emissive: 0xd4be6a,
      emissiveIntensity: 0.08,
      roughness: 0.35,
    });
    sharedTaillightMat = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      emissive: 0x991b1b,
      emissiveIntensity: 0.15,
      roughness: 0.35,
    });
    sharedWheelGeom = new THREE.CylinderGeometry(0.105, 0.105, 0.09, 10);
    sharedWheelGeom.rotateX(Math.PI / 2);
    sharedHubGeom = new THREE.CylinderGeometry(0.052, 0.052, 0.102, 8);
    sharedHubGeom.rotateX(Math.PI / 2);
    sharedHeadlightGeom = new THREE.SphereGeometry(0.032, 8, 6);
    sharedTaillightGeom = new THREE.BoxGeometry(0.032, 0.052, 0.08);
  }
  return {
    wheelMat: sharedWheelMat,
    hubMat: sharedHubMat!,
    headlightMat: sharedHeadlightMat!,
    taillightMat: sharedTaillightMat!,
    wheelGeom: sharedWheelGeom!,
    hubGeom: sharedHubGeom!,
    headlightGeom: sharedHeadlightGeom!,
    taillightGeom: sharedTaillightGeom!,
  };
}

/**
 * Creates a rounded-rectangle ExtrudeGeometry centered at (0,0,0)
 * lying horizontally in XZ with thickness along Y.
 */
function createRoundedBoxGeometry(
  length: number,
  height: number,
  width: number,
  radius: number,
  bevel = 0.06
): THREE.BufferGeometry {
  const w = Math.max(length - bevel * 2, 0.1);
  const d = Math.max(width - bevel * 2, 0.1);
  const r = Math.min(radius, w / 2 - 0.01, d / 2 - 0.01);

  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -d / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + d - r);
  shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  shape.lineTo(x + r, y + d);
  shape.quadraticCurveTo(x, y + d, x, y + d - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);

  const extrudeDepth = Math.max(height - bevel * 2, 0.04);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 8,
  });

  // Rotate so extrusion goes along +Y and center vertically
  geom.rotateX(Math.PI / 2);
  geom.center();
  return geom;
}

function createRoofTexture(
  color: GameColor,
  _colorblindMode: boolean
): THREE.CanvasTexture {
  const key = `${color}_clean`;
  const cached = arrowTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const palette = COLOR_PALETTE[color];

  // Glossy roof gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, palette.hex);
  grad.addColorStop(0.5, palette.hex);
  grad.addColorStop(1, palette.accentHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // Specular cartoon highlight ribbon
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.roundRect(14, 10, 228, 22, 11);
  ctx.fill();

  // Clean centered bold white directional arrow ONLY (no circles or symbols)
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.34)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;

  const shaftX = 38;
  ctx.beginPath();
  ctx.moveTo(shaftX, 45);
  ctx.lineTo(154, 45);
  ctx.lineTo(154, 20);
  ctx.lineTo(226, 64);
  ctx.lineTo(154, 108);
  ctx.lineTo(154, 83);
  ctx.lineTo(shaftX, 83);
  ctx.closePath();

  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
  ctx.stroke();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  arrowTextureCache.set(key, tex);
  return tex;
}

/**
 * Creates a rounded, glossy, toy-like 3D cartoon vehicle (car, van, or coach bus)
 * oriented so its front faces +X (matching angle = 0 in the engine).
 */
function createMysteryRoofTexture(): THREE.CanvasTexture {
  const key = '__mystery_tarp_base__';
  const cached = arrowTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Matte dark charcoal tarp matching Bus Fever Party mystery covers
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#474e59');
  grad.addColorStop(0.5, '#3b414b');
  grad.addColorStop(1, '#2c313a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // Subtle fabric highlight ribbon
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.roundRect(16, 12, 224, 20, 10);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  arrowTextureCache.set(key, tex);
  return tex;
}

function createMysteryMarkTexture(): THREE.CanvasTexture {
  const key = '__mystery_qmark__';
  const cached = arrowTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 94px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 64, 68);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  arrowTextureCache.set(key, tex);
  return tex;
}

function getTintedGlassColor(color: GameColor): THREE.Color {
  // Blend the vehicle's own color with dark charcoal and gently mute saturation
  // so windows look dark/blackish with a subtle, faded tint of the car's own hue.
  const tinted = new THREE.Color(COLOR_PALETTE[color].hex).lerp(
    new THREE.Color('#1a1f28'),
    0.58
  );
  const hsl = { h: 0, s: 0, l: 0 };
  tinted.getHSL(hsl);
  tinted.setHSL(hsl.h, hsl.s * 0.72, Math.min(hsl.l, 0.32));
  return tinted;
}

export function createVehicleMesh(
  id: string,
  color: GameColor,
  size: VehicleSize,
  length: number,
  _width: number,
  _capacity: number,
  colorblindMode: boolean,
  mysteryHidden = false
): THREE.Group {
  const root = new THREE.Group();

  // Compute uniform scale from actual vehicle length vs base spec so height, wheels,
  // bevels, lights, and shadows scale 100% proportionally while keeping root.scale & bodyGroup.scale = 1.
  const baseSpec = VEHICLE_SPECS[size];
  const uniformScale = Math.max(length / baseSpec.length, 0.1);
  const baseLength = baseSpec.length;
  const baseWidth = baseSpec.width;

  const scaleGroup = new THREE.Group();
  scaleGroup.scale.setScalar(uniformScale);
  scaleGroup.userData = { vehicleId: id };
  root.add(scaleGroup);

  // Soft contact shadow directly on the asphalt/concrete (shared material)
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(baseLength * 1.24, baseWidth * 1.38),
    getSharedShadowMaterial()
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.015;
  scaleGroup.add(shadowPlane);

  // Animated body subgroup (for squash-and-stretch, corner lean, and bounce without moving shadow)
  const bodyGroup = new THREE.Group();
  bodyGroup.userData = { vehicleId: id, isBodyGroup: true };
  scaleGroup.add(bodyGroup);
  root.userData = { vehicleId: id, bodyGroup };

  const palette = COLOR_PALETTE[color];
  const bodyColor = new THREE.Color(palette.hex);
  const accentColor = new THREE.Color(palette.accentHex);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.24,
    metalness: 0.08,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.36,
    metalness: 0.1,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: getTintedGlassColor(color),
    roughness: 0.32,
    metalness: 0.14,
    transparent: true,
    opacity: 0.88,
  });
  const {
    wheelMat,
    hubMat,
    headlightMat,
    taillightMat,
    wheelGeom,
    hubGeom,
    headlightGeom,
    taillightGeom,
  } = getSharedVehicleParts();

  const bodyHeight = size === 'bus' ? 0.56 : size === 'van' ? 0.49 : 0.38;

  // Rounded lower chassis
  const lowerGeom = createRoundedBoxGeometry(baseLength, bodyHeight * 0.58, baseWidth, 0.16, 0.045);
  const lowerMesh = new THREE.Mesh(lowerGeom, bodyMat);
  lowerMesh.position.y = bodyHeight * 0.29 + 0.12;
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  lowerMesh.userData = { vehicleId: id, isPaintable: true };
  bodyGroup.add(lowerMesh);

  // Rounded lower skirt / bumper trim
  const bumperGeom = createRoundedBoxGeometry(baseLength + 0.03, 0.1, baseWidth + 0.025, 0.14, 0.02);
  const bumperMesh = new THREE.Mesh(bumperGeom, accentMat);
  bumperMesh.position.y = 0.15;
  bumperMesh.userData = { vehicleId: id, isAccent: true };
  bodyGroup.add(bumperMesh);

  // Rounded upper cabin
  const cabinLength = size === 'car' ? baseLength * 0.62 : size === 'van' ? baseLength * 0.84 : baseLength * 0.92;
  const cabinHeight = bodyHeight * 0.56;
  const cabinOffsetX = size === 'car' ? -baseLength * 0.06 : size === 'van' ? -baseLength * 0.03 : 0;
  const cabinGeom = createRoundedBoxGeometry(cabinLength, cabinHeight, baseWidth * 0.9, 0.14, 0.045);
  const cabinMesh = new THREE.Mesh(cabinGeom, bodyMat);
  cabinMesh.position.set(cabinOffsetX, bodyHeight * 0.56 + cabinHeight / 2 + 0.09, 0);
  cabinMesh.castShadow = true;
  cabinMesh.receiveShadow = true;
  cabinMesh.userData = { vehicleId: id, isPaintable: true };
  bodyGroup.add(cabinMesh);

  // Subtle tinted front & rear windshields
  const windY = bodyHeight * 0.56 + cabinHeight * 0.46 + 0.09;
  const frontWind = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, cabinHeight * 0.54, baseWidth * 0.68),
    glassMat
  );
  frontWind.position.set(cabinOffsetX + cabinLength / 2 - 0.022, windY, 0);
  frontWind.rotation.z = size === 'car' ? 0.18 : 0.08;
  frontWind.userData = { vehicleId: id, isGlass: true };
  bodyGroup.add(frontWind);

  const rearWind = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, cabinHeight * 0.46, baseWidth * 0.64),
    glassMat
  );
  rearWind.position.set(cabinOffsetX - cabinLength / 2 + 0.02, windY, 0);
  rearWind.userData = { vehicleId: id, isGlass: true };
  bodyGroup.add(rearWind);

  // Subtle flush side windows strip
  const sideWin = new THREE.Mesh(
    new THREE.BoxGeometry(cabinLength * 0.7, cabinHeight * 0.4, baseWidth * 0.905),
    glassMat
  );
  sideWin.position.set(cabinOffsetX, windY, 0);
  sideWin.userData = { vehicleId: id, isGlass: true };
  bodyGroup.add(sideWin);

  // Roof directional arrow plate
  const roofTex = createRoofTexture(color, colorblindMode);
  const roofMat = new THREE.MeshStandardMaterial({
    map: roofTex,
    roughness: 0.25,
    metalness: 0.05,
  });
  const roofMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(cabinLength * 0.88, baseWidth * 0.76),
    roofMat
  );
  roofMesh.rotation.x = -Math.PI / 2;
  roofMesh.position.set(cabinOffsetX, bodyHeight * 0.56 + cabinHeight + 0.105, 0);
  roofMesh.userData = { vehicleId: id, isRoof: true };
  bodyGroup.add(roofMesh);

  // Mystery ('?') badge aligned lengthwise along the vehicle's arrow axis (rotates WITH the vehicle!)
  const mysteryHolder = new THREE.Group();
  mysteryHolder.position.set(cabinOffsetX, bodyHeight * 0.56 + cabinHeight + 0.118, 0);
  // Rotate -90° around Y so the top of '?' points toward +X (front/arrow tip) and dot toward -X (rear)
  mysteryHolder.rotation.y = -Math.PI / 2;
  mysteryHolder.visible = mysteryHidden;
  mysteryHolder.userData = { vehicleId: id, isMysteryHolder: true };
  const mysteryPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.36, 0.36),
    new THREE.MeshBasicMaterial({
      map: createMysteryMarkTexture(),
      transparent: true,
      depthWrite: false,
    })
  );
  mysteryPlane.rotation.x = -Math.PI / 2;
  mysteryPlane.userData = { vehicleId: id };
  mysteryHolder.add(mysteryPlane);
  bodyGroup.add(mysteryHolder);

  // Subtle Headlights (+X) & compact red Taillights (-X)
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(headlightGeom, headlightMat);
    hl.scale.set(0.5, 0.78, 0.95);
    hl.position.set(baseLength / 2 - 0.01, 0.24, side * (baseWidth * 0.31));
    hl.userData = { vehicleId: id, isLight: true };
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(taillightGeom, taillightMat);
    tl.position.set(-baseLength / 2 - 0.008, 0.23, side * (baseWidth * 0.31));
    tl.userData = { vehicleId: id, isLight: true };
    bodyGroup.add(tl);
  }

  // Wheels + shiny hubcaps (shared geometry & materials; chassis casts shadow)
  const wheelOffsetsX =
    size === 'bus'
      ? [-baseLength * 0.34, 0, baseLength * 0.34]
      : [-baseLength * 0.3, baseLength * 0.3];

  for (const wx of wheelOffsetsX) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeom, wheelMat);
      wheel.position.set(wx, 0.13, side * (baseWidth / 2 - 0.02));
      bodyGroup.add(wheel);

      const hub = new THREE.Mesh(hubGeom, hubMat);
      hub.position.set(wx, 0.13, side * (baseWidth / 2 - 0.02));
      bodyGroup.add(hub);
    }
  }

  if (mysteryHidden) {
    updateVehicleAppearance(root, color, colorblindMode, true);
  }

  return root;
}

/**
 * Kept as a clean no-op (no dark spheres above docked vehicles).
 */
export function updateVehicleSeatPips(
  _root: THREE.Group,
  _boarded: number,
  _visible: boolean
): void {
  // Intentionally empty — clean vehicle roofs without floating dot overlays
}

/**
 * Updates a vehicle mesh's color or toggles its dark Mystery ('?') tarp cover.
 */
export function updateVehicleAppearance(
  group: THREE.Group,
  color: GameColor,
  colorblindMode: boolean,
  mysteryHidden = false
): void {
  const palette = COLOR_PALETTE[color];
  const bodyColor = mysteryHidden ? new THREE.Color('#3b414b') : new THREE.Color(palette.hex);
  const accentColor = mysteryHidden ? new THREE.Color('#272b33') : new THREE.Color(palette.accentHex);
  const glassColor = getTintedGlassColor(color);
  const roofTex = mysteryHidden
    ? createMysteryRoofTexture()
    : createRoofTexture(color, colorblindMode);

  group.traverse((obj) => {
    if (obj.userData?.isMysteryHolder) {
      obj.visible = mysteryHidden;
      return;
    }
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData?.isRoof) {
      const mat = obj.material as THREE.MeshStandardMaterial;
      mat.map = roofTex;
      mat.roughness = mysteryHidden ? 0.78 : 0.25;
      mat.needsUpdate = true;
    } else if (obj.userData?.isPaintable && obj.material instanceof THREE.MeshStandardMaterial) {
      obj.material.color.copy(bodyColor);
      obj.material.roughness = mysteryHidden ? 0.78 : 0.24;
    } else if (obj.userData?.isAccent && obj.material instanceof THREE.MeshStandardMaterial) {
      obj.material.color.copy(accentColor);
      obj.material.roughness = mysteryHidden ? 0.82 : 0.36;
    } else if (obj.userData?.isGlass) {
      obj.visible = !mysteryHidden;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        obj.material.color.copy(glassColor);
      }
    } else if (obj.userData?.isLight) {
      obj.visible = !mysteryHidden;
    }
  });
}

// Shared reusable geometries for lightweight 60 FPS big-head chibi crowd rendering
let passShadowGeom: THREE.PlaneGeometry | null = null;
let passTorsoGeom: THREE.CapsuleGeometry | null = null;
let passHeadGeom: THREE.SphereGeometry | null = null;
let passArmGeom: THREE.CapsuleGeometry | null = null;
let passLegGeom: THREE.CapsuleGeometry | null = null;
const passColorMatCache = new Map<GameColor, { body: THREE.MeshStandardMaterial; limb: THREE.MeshStandardMaterial }>();

function getPassengerMaterials(color: GameColor) {
  let entry = passColorMatCache.get(color);
  if (!entry) {
    const palette = COLOR_PALETTE[color];
    // Glossy, saturated toy-like monochrome material for cohesive "color mass" psychology
    const body = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.hex),
      roughness: 0.28,
      metalness: 0.04,
    });
    const limb = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.hex).lerp(new THREE.Color(palette.accentHex), 0.25),
      roughness: 0.36,
      metalness: 0.02,
    });
    entry = { body, limb };
    passColorMatCache.set(color, entry);
  }
  return entry;
}

/**
 * Animates a big-head chibi passenger's stubby legs, arms, and energetic forward jog!
 */
export function animatePassengerLimbs(
  group: THREE.Group,
  phase: number,
  isRunning: boolean
): void {
  const { leftArm, rightArm, leftLeg, rightLeg, upperBody } = group.userData as {
    leftArm?: THREE.Object3D;
    rightArm?: THREE.Object3D;
    leftLeg?: THREE.Object3D;
    rightLeg?: THREE.Object3D;
    upperBody?: THREE.Object3D;
  };
  if (!leftArm || !rightArm || !leftLeg || !rightLeg) return;

  if (isRunning) {
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    leftLeg.rotation.x = s * 1.25;
    leftLeg.position.z = s * 0.09;
    leftLeg.position.y = 0.15 + Math.max(0, c) * 0.025;

    rightLeg.rotation.x = -s * 1.25;
    rightLeg.position.z = -s * 0.09;
    rightLeg.position.y = 0.15 + Math.max(0, -c) * 0.025;

    leftArm.rotation.x = -s * 1.1;
    rightArm.rotation.x = s * 1.1;

    if (upperBody) {
      upperBody.rotation.x = 0.22;
      upperBody.rotation.y = s * 0.14;
    }
  } else {
    leftLeg.rotation.x = 0;
    leftLeg.position.z = 0;
    leftLeg.position.y = 0.15;
    rightLeg.rotation.x = 0;
    rightLeg.position.z = 0;
    rightLeg.position.y = 0.15;
    leftArm.rotation.x = 0;
    rightArm.rotation.x = 0;
    if (upperBody) {
      upperBody.rotation.x = 0;
      upperBody.rotation.y = 0;
    }
  }
}

/**
 * Creates a glossy, monochrome big-head ("chibi") passenger figure packed tightly
 * so adjacent same-color passengers merge visually into a juicy, tactile mass of color
 * (delivering strong mass-reduction satisfaction as vehicles board them!).
 */
export function createPassengerMesh(color: GameColor): THREE.Group {
  if (!passShadowGeom) {
    passShadowGeom = new THREE.PlaneGeometry(0.4, 0.4);
    passTorsoGeom = new THREE.CapsuleGeometry(0.115, 0.11, 3, 7);
    // Big glossy round chibi head (diameter ~0.38 so neighbors kiss shoulder-to-shoulder!)
    passHeadGeom = new THREE.SphereGeometry(0.19, 10, 8);
    passArmGeom = new THREE.CapsuleGeometry(0.042, 0.085, 2, 5);
    passLegGeom = new THREE.CapsuleGeometry(0.046, 0.095, 2, 5);
  }

  const group = new THREE.Group();
  const { body: bodyMat, limb: limbMat } = getPassengerMaterials(color);

  // Soft contact shadow (shared material; avoids expensive real-time shadow-map casting on 200+ passengers!)
  const shadow = new THREE.Mesh(passShadowGeom, getSharedShadowMaterial());
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  group.add(shadow);

  // Cute chunky same-color running legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.062, 0.15, 0);
  const leftLegMesh = new THREE.Mesh(passLegGeom!, limbMat);
  leftLegMesh.position.y = -0.065;
  leftLegPivot.add(leftLegMesh);
  group.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.062, 0.15, 0);
  const rightLegMesh = new THREE.Mesh(passLegGeom!, limbMat);
  rightLegMesh.position.y = -0.065;
  rightLegPivot.add(rightLegMesh);
  group.add(rightLegPivot);

  // Upper body subgroup (torso + stubby arms + giant glossy head)
  const upperBody = new THREE.Group();
  upperBody.position.y = 0.15;
  group.add(upperBody);

  const torso = new THREE.Mesh(passTorsoGeom!, bodyMat);
  torso.position.y = 0.1;
  upperBody.add(torso);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.135, 0.16, 0);
  const leftArmMesh = new THREE.Mesh(passArmGeom!, limbMat);
  leftArmMesh.position.y = -0.055;
  leftArmMesh.rotation.z = 0.25;
  leftArmPivot.add(leftArmMesh);
  upperBody.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.135, 0.16, 0);
  const rightArmMesh = new THREE.Mesh(passArmGeom!, limbMat);
  rightArmMesh.position.y = -0.055;
  rightArmMesh.rotation.z = -0.25;
  rightArmPivot.add(rightArmMesh);
  upperBody.add(rightArmPivot);

  // Giant glossy monochrome head (creates the iconic bubbly Bus Fever Party mass look!)
  const head = new THREE.Mesh(passHeadGeom!, bodyMat);
  head.position.y = 0.33;
  upperBody.add(head);

  group.scale.setScalar(1.3);

  group.userData = {
    leftArm: leftArmPivot,
    rightArm: rightArmPivot,
    leftLeg: leftLegPivot,
    rightLeg: rightLegPivot,
    upperBody,
  };

  return group;
}
