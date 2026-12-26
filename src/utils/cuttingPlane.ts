import { Vector3 } from 'three';
import { ProfileConfig } from '../types';

// Standard positions are world coordinates. Only a custom plane uses a
// signed distance from the part centre, independent of the normal's length.
export function cuttingPlane({ planeType, position, normal, origin }: ProfileConfig) {
  const point = new Vector3(origin.x, origin.y, origin.z);
  const n = new Vector3();
  switch (planeType) {
    case 'XY': n.z = 1; point.z = position; break;
    case 'XZ': n.y = 1; point.y = position; break;
    case 'YZ': n.x = 1; point.x = position; break;
    case 'CUSTOM':
      n.set(normal.x, normal.y, normal.z).normalize();
      point.addScaledVector(n, position);
      break;
  }
  if (!point.toArray().every(Number.isFinite) || !(n.lengthSq() > 0)) {
    throw new Error('Enter a finite position and a nonzero cutting plane normal.');
  }

  // The named views read X/Y, X/Z and Y/Z, with the second axis pointing up.
  const u = Math.abs(n.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const v = new Vector3().crossVectors(n, u).normalize();
  u.crossVectors(v, n);
  if (planeType === 'XZ') v.negate();
  return { point, normal: n, u, v };
}
