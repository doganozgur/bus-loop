import * as THREE from 'three';
import { COLOR_PALETTE, GameColor, VehicleSize } from '../engine/types';

const arrowTextureCache = new Map<string, THREE.CanvasTexture>();
let contactShadowTexture: THREE.CanvasTexture | null = null;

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

export function createVehicleMesh(
  id: string,
  color: GameColor,
  size: VehicleSize,
  length: number,
  width: number,
  _capacity: number,
  colorblindMode: boolean,
  mysteryHidden = false
): THREE.Group {
  const root = new THREE.Group();
  root.userData = { vehicleId: id };

  // Soft contact shadow directly on the asphalt/concrete
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(length * 1.24, width * 1.38),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      depthWrite: false,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.015;
  root.add(shadowPlane);

  // Animated body subgroup (for squash-and-stretch, corner lean, and bounce without moving shadow)
  const bodyGroup = new THREE.Group();
  bodyGroup.userData = { vehicleId: id, isBodyGroup: true };
  root.add(bodyGroup);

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
    color: 0x38bdf8,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.35,
    roughness: 0.1,
    metalness: 0.55,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.85,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.3,
    metalness: 0.3,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfde047,
    emissiveIntensity: 0.75,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xfca5a5,
    emissive: 0xef4444,
    emissiveIntensity: 0.55,
  });

  const bodyHeight = size === 'bus' ? 0.56 : size === 'van' ? 0.49 : 0.38;

  // Rounded lower chassis
  const lowerGeom = createRoundedBoxGeometry(length, bodyHeight * 0.58, width, 0.16, 0.045);
  const lowerMesh = new THREE.Mesh(lowerGeom, bodyMat);
  lowerMesh.position.y = bodyHeight * 0.29 + 0.12;
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  lowerMesh.userData = { vehicleId: id, isPaintable: true };
  bodyGroup.add(lowerMesh);

  // Rounded lower skirt / bumper trim
  const bumperGeom = createRoundedBoxGeometry(length + 0.03, 0.1, width + 0.025, 0.14, 0.02);
  const bumperMesh = new THREE.Mesh(bumperGeom, accentMat);
  bumperMesh.position.y = 0.15;
  bumperMesh.userData = { vehicleId: id, isAccent: true };
  bodyGroup.add(bumperMesh);

  // Rounded upper cabin
  const cabinLength = size === 'car' ? length * 0.62 : size === 'van' ? length * 0.84 : length * 0.92;
  const cabinHeight = bodyHeight * 0.56;
  const cabinOffsetX = size === 'car' ? -length * 0.06 : size === 'van' ? -length * 0.03 : 0;
  const cabinGeom = createRoundedBoxGeometry(cabinLength, cabinHeight, width * 0.9, 0.14, 0.045);
  const cabinMesh = new THREE.Mesh(cabinGeom, bodyMat);
  cabinMesh.position.set(cabinOffsetX, bodyHeight * 0.56 + cabinHeight / 2 + 0.09, 0);
  cabinMesh.castShadow = true;
  cabinMesh.receiveShadow = true;
  cabinMesh.userData = { vehicleId: id, isPaintable: true };
  bodyGroup.add(cabinMesh);

  // Front & rear glossy windshields
  const windY = bodyHeight * 0.56 + cabinHeight * 0.46 + 0.09;
  const frontWind = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, cabinHeight * 0.64, width * 0.74),
    glassMat
  );
  frontWind.position.set(cabinOffsetX + cabinLength / 2 - 0.01, windY, 0);
  frontWind.rotation.z = size === 'car' ? 0.18 : 0.08;
  frontWind.userData = { vehicleId: id, isGlass: true };
  bodyGroup.add(frontWind);

  const rearWind = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, cabinHeight * 0.56, width * 0.7),
    glassMat
  );
  rearWind.position.set(cabinOffsetX - cabinLength / 2 + 0.01, windY, 0);
  rearWind.userData = { vehicleId: id, isGlass: true };
  bodyGroup.add(rearWind);

  // Side windows strip
  const sideWin = new THREE.Mesh(
    new THREE.BoxGeometry(cabinLength * 0.76, cabinHeight * 0.5, width * 0.91),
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
    new THREE.PlaneGeometry(cabinLength * 0.88, width * 0.76),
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

  // Glowing Headlights (+X) & Taillights (-X)
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), headlightMat);
    hl.scale.set(0.6, 0.85, 1.15);
    hl.position.set(length / 2 - 0.01, 0.25, side * (width * 0.31));
    hl.userData = { vehicleId: id, isLight: true };
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.08, 0.12), taillightMat);
    tl.position.set(-length / 2 - 0.01, 0.24, side * (width * 0.32));
    tl.userData = { vehicleId: id, isLight: true };
    bodyGroup.add(tl);
  }

  // Wheels + shiny hubcaps
  const wheelGeom = new THREE.CylinderGeometry(0.105, 0.105, 0.09, 14);
  wheelGeom.rotateX(Math.PI / 2);
  const hubGeom = new THREE.CylinderGeometry(0.052, 0.052, 0.102, 10);
  hubGeom.rotateX(Math.PI / 2);

  const wheelOffsetsX =
    size === 'bus'
      ? [-length * 0.34, 0, length * 0.34]
      : [-length * 0.3, length * 0.3];

  for (const wx of wheelOffsetsX) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeom, wheelMat);
      wheel.position.set(wx, 0.13, side * (width / 2 - 0.02));
      wheel.castShadow = true;
      bodyGroup.add(wheel);

      const hub = new THREE.Mesh(hubGeom, hubMat);
      hub.position.set(wx, 0.13, side * (width / 2 - 0.02));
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
    } else if (obj.userData?.isGlass || obj.userData?.isLight) {
      obj.visible = !mysteryHidden;
    }
  });
}

/**
 * Creates a cute stylized cartoon passenger figure with soft shadow and colored cap.
 */
export function createPassengerMesh(color: GameColor): THREE.Group {
  const group = new THREE.Group();
  const palette = COLOR_PALETTE[color];

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(palette.hex),
    roughness: 0.35,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    roughness: 0.5,
  });

  // Soft shadow disc
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 0.46),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  group.add(shadow);

  // Cute rounded capsule-like torso
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.16, 6, 10), bodyMat);
  torso.position.y = 0.22;
  torso.castShadow = true;
  group.add(torso);

  // Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), skinMat);
  head.position.y = 0.48;
  head.castShadow = true;
  group.add(head);

  // Bright color-matched cap
  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(0.158, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
    bodyMat
  );
  cap.position.y = 0.5;
  group.add(cap);

  return group;
}
