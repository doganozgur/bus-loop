import {
  EscapeCheckResult,
  LOT_BOUNDS,
  Vec2,
  VehicleState,
} from './types';

interface OBB {
  cx: number;
  cz: number;
  halfL: number;
  halfW: number;
  cos: number;
  sin: number;
}

function makeOBB(
  cx: number,
  cz: number,
  length: number,
  width: number,
  angle: number,
  shrink = 0.88
): OBB {
  return {
    cx,
    cz,
    halfL: (length * shrink) / 2,
    halfW: (width * shrink) / 2,
    cos: Math.cos(angle),
    sin: Math.sin(angle),
  };
}

function getOBBCorners(obb: OBB): Vec2[] {
  const ux = obb.cos * obb.halfL;
  const uz = obb.sin * obb.halfL;
  const vx = -obb.sin * obb.halfW;
  const vz = obb.cos * obb.halfW;

  return [
    { x: obb.cx + ux + vx, z: obb.cz + uz + vz },
    { x: obb.cx + ux - vx, z: obb.cz + uz - vz },
    { x: obb.cx - ux - vx, z: obb.cz - uz - vz },
    { x: obb.cx - ux + vx, z: obb.cz - uz + vz },
  ];
}

function projectCorners(corners: Vec2[], ax: number, az: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const c of corners) {
    const p = c.x * ax + c.z * az;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

/**
 * Separating Axis Theorem (SAT) overlap test for two 2D OBBs in XZ plane.
 */
export function obbsOverlap(a: OBB, b: OBB): boolean {
  // Fast bounding circle reject
  const dx = a.cx - b.cx;
  const dz = a.cz - b.cz;
  const rA = Math.hypot(a.halfL, a.halfW);
  const rB = Math.hypot(b.halfL, b.halfW);
  if (dx * dx + dz * dz > (rA + rB) * (rA + rB)) {
    return false;
  }

  const cornersA = getOBBCorners(a);
  const cornersB = getOBBCorners(b);

  const axes: Vec2[] = [
    { x: a.cos, z: a.sin },
    { x: -a.sin, z: a.cos },
    { x: b.cos, z: b.sin },
    { x: -b.sin, z: b.cos },
  ];

  for (const axis of axes) {
    const [minA, maxA] = projectCorners(cornersA, axis.x, axis.z);
    const [minB, maxB] = projectCorners(cornersB, axis.x, axis.z);
    if (maxA <= minB || maxB <= minA) {
      return false;
    }
  }
  return true;
}

function isOutsideLot(x: number, z: number): boolean {
  return (
    x < LOT_BOUNDS.minX - 0.8 ||
    x > LOT_BOUNDS.maxX + 0.8 ||
    z < LOT_BOUNDS.minZ - 0.6 ||
    z > LOT_BOUNDS.maxZ + 0.8
  );
}

/**
 * Exact 2D OBB overlap test between two arbitrary-angle vehicles (with optional clearance padding).
 * Used by the organic multi-angle traffic jam packer to guarantee zero initial vehicle overlap.
 */
export function checkTwoVehiclesOverlap(
  a: { x: number; z: number; angle: number; length: number; width: number },
  b: { x: number; z: number; angle: number; length: number; width: number },
  padding = 0.14
): boolean {
  const obbA = makeOBB(a.x, a.z, a.length + padding, a.width + padding, a.angle, 1.0);
  const obbB = makeOBB(b.x, b.z, b.length + padding, b.width + padding, b.angle, 1.0);
  return obbsOverlap(obbA, obbB);
}

/**
 * Checks whether a parked vehicle can escape along its straight ray or circular arc
 * without colliding with any other currently parked vehicle.
 */
export function checkVehicleEscape(
  vehicle: VehicleState,
  allVehicles: VehicleState[]
): EscapeCheckResult {
  const others = allVehicles
    .filter((v) => v.id !== vehicle.id && v.status === 'parked')
    .map((v) => ({
      id: v.id,
      obb: makeOBB(v.x, v.z, v.length, v.width, v.angle, 0.86),
    }));

  const waypoints: Vec2[] = [{ x: vehicle.x, z: vehicle.z }];

  if (vehicle.exitMode === 'arc' && vehicle.arc) {
    const { center, radius, direction, exitAngle } = vehicle.arc;
    const startPolar = Math.atan2(vehicle.z - center.z, vehicle.x - center.x);
    const stepArc = 0.25;
    const dTheta = (stepArc / Math.max(radius, 0.5)) * direction;
    // Sweep up to 300 degrees along the ring until reaching exitAngle, then peel tangentially out
    const maxArcSteps = Math.ceil((Math.PI * 1.65 * radius) / stepArc);
    let curPolar = startPolar;
    let curX = vehicle.x;
    let curZ = vehicle.z;
    let curAngle = vehicle.angle;
    let totalDist = 0;

    const angleDiff = (a: number, b: number) => {
      let d = (a - b) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    for (let i = 1; i <= maxArcSteps; i++) {
      curPolar += dTheta;
      curX = center.x + Math.cos(curPolar) * radius;
      curZ = center.z + Math.sin(curPolar) * radius;
      curAngle = curPolar + (direction > 0 ? Math.PI / 2 : -Math.PI / 2);
      totalDist += stepArc;

      const testOBB = makeOBB(curX, curZ, vehicle.length, vehicle.width, curAngle, 0.82);
      for (const other of others) {
        if (obbsOverlap(testOBB, other.obb)) {
          return {
            canEscape: false,
            blockedById: other.id,
            hitDistance: Math.max(0.15, totalDist - stepArc),
            waypoints,
          };
        }
      }

      if (i % 3 === 0) {
        waypoints.push({ x: curX, z: curZ });
      }

      // If we reached the top exit gate of the ring, peel straight upward toward the dock!
      if (angleDiff(curPolar, exitAngle) < 0.16) {
        curAngle = -Math.PI / 2;
        waypoints.push({ x: curX, z: curZ });
        break;
      }

      if (isOutsideLot(curX, curZ)) {
        waypoints.push({ x: curX, z: curZ });
        return {
          canEscape: true,
          blockedById: null,
          hitDistance: totalDist,
          waypoints,
        };
      }
    }

    // Continue tangentially straight out of the lot
    const dirX = Math.cos(curAngle);
    const dirZ = Math.sin(curAngle);
    for (let s = 1; s <= 55; s++) {
      curX += dirX * 0.28;
      curZ += dirZ * 0.28;
      totalDist += 0.28;

      const testOBB = makeOBB(curX, curZ, vehicle.length, vehicle.width, curAngle, 0.82);
      for (const other of others) {
        if (obbsOverlap(testOBB, other.obb)) {
          return {
            canEscape: false,
            blockedById: other.id,
            hitDistance: Math.max(0.15, totalDist - 0.28),
            waypoints,
          };
        }
      }

      if (isOutsideLot(curX, curZ)) {
        waypoints.push({ x: curX, z: curZ });
        return {
          canEscape: true,
          blockedById: null,
          hitDistance: totalDist,
          waypoints,
        };
      }
    }

    waypoints.push({ x: curX, z: curZ });
    return {
      canEscape: true,
      blockedById: null,
      hitDistance: totalDist,
      waypoints,
    };
  }

  // Standard straight-line escape along vehicle.angle (supports 0°, 45°, 90°, any angle!)
  const dirX = Math.cos(vehicle.angle);
  const dirZ = Math.sin(vehicle.angle);
  const step = 0.24;
  const maxSteps = 75;

  for (let i = 1; i <= maxSteps; i++) {
    const dist = i * step;
    const tx = vehicle.x + dirX * dist;
    const tz = vehicle.z + dirZ * dist;
    const testOBB = makeOBB(tx, tz, vehicle.length, vehicle.width, vehicle.angle, 0.84);

    for (const other of others) {
      if (obbsOverlap(testOBB, other.obb)) {
        return {
          canEscape: false,
          blockedById: other.id,
          hitDistance: Math.max(0.15, dist - step),
          waypoints,
        };
      }
    }

    if (isOutsideLot(tx, tz)) {
      waypoints.push({ x: tx, z: tz });
      return {
        canEscape: true,
        blockedById: null,
        hitDistance: dist,
        waypoints,
      };
    }
  }

  waypoints.push({
    x: vehicle.x + dirX * (maxSteps * step),
    z: vehicle.z + dirZ * (maxSteps * step),
  });
  return {
    canEscape: true,
    blockedById: null,
    hitDistance: maxSteps * step,
    waypoints,
  };
}

/**
 * Generates smooth road waypoints from the lot exit perimeter point onto the
 * dedicated dock driving road (z = 1.0) and then up into the target dock bay.
 */
export function buildDockRoute(exitPoint: Vec2, dockSlotPos: Vec2): Vec2[] {
  const route: Vec2[] = [exitPoint];
  const topLaneZ = 1.0;
  const leftLaneX = LOT_BOUNDS.minX - 0.55;
  const rightLaneX = LOT_BOUNDS.maxX + 0.55;

  if (exitPoint.z <= LOT_BOUNDS.minZ + 0.2) {
    // Exited directly through the top edge
    route.push({ x: exitPoint.x, z: topLaneZ });
    route.push({ x: dockSlotPos.x, z: topLaneZ });
  } else if (exitPoint.x <= LOT_BOUNDS.minX) {
    // Exited through left edge -> drive up left perimeter road
    route.push({ x: leftLaneX, z: exitPoint.z });
    route.push({ x: leftLaneX, z: topLaneZ });
    route.push({ x: dockSlotPos.x, z: topLaneZ });
  } else if (exitPoint.x >= LOT_BOUNDS.maxX) {
    // Exited through right edge -> drive up right perimeter road
    route.push({ x: rightLaneX, z: exitPoint.z });
    route.push({ x: rightLaneX, z: topLaneZ });
    route.push({ x: dockSlotPos.x, z: topLaneZ });
  } else {
    // Exited through bottom edge -> pick closer side road up to dock
    const sideX = exitPoint.x < 0 ? leftLaneX : rightLaneX;
    route.push({ x: sideX, z: exitPoint.z });
    route.push({ x: sideX, z: topLaneZ });
    route.push({ x: dockSlotPos.x, z: topLaneZ });
  }

  route.push(dockSlotPos);
  return route;
}
