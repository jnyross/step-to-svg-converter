import { Curve2D, Vector2 } from '../types';

export const MAX_POINTS = 50000;
export const ambiguous = 'The section has open, overlapping or ambiguous boundaries. Move the plane or increase precision.';

export function cross(a: Vector2, b: Vector2, c: Vector2) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

// Check both the sampled section and its final rounded SVG coordinates.
// A shared seam (e.g. at the bottom of a pocket) must not become two paths.
export function checkContours(curves: Curve2D[]) {
  const segments: { a: Vector2; b: Vector2; from: number; to: number; minX: number; maxX: number }[] = [];
  const winding: number[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { points, closed } of curves) {
    if (!closed || points.length < 3) throw new Error(ambiguous);
    if (points.length + segments.length > MAX_POINTS) throw new Error('Section too complex to verify.');
    const start = segments.length;
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % points.length;
      const prev = points[(i + points.length - 1) % points.length];
      const a = points[i], b = points[next];
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || (a.x === b.x && a.y === b.y)) {
        throw new Error(ambiguous);
      }
      // Neighbours may meet at one vertex but must never retrace an edge.
      if (cross(prev, a, b) === 0 && (prev.x - a.x) * (b.x - a.x) + (prev.y - a.y) * (b.y - a.y) > 0) {
        throw new Error(ambiguous);
      }
      area += cross(points[0], a, b);
      minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
      minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
      segments.push({ a, b, from: start + i, to: start + next, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x) });
    }
    if (!area || !Number.isFinite(area)) throw new Error(ambiguous);
    winding.push(Math.sign(area));
  }
  if (!segments.length) throw new Error('No material at this plane. Move it inside a solid.');

  // Bound the sweep even for many nearly vertical or coincident edges.
  segments.sort((a, b) => a.minX - b.minX);
  let budget = 2000000;
  for (let i = 0; i < segments.length; i++) {
    const { a, b, maxX, from, to } = segments[i];
    for (let j = i + 1; j < segments.length && segments[j].minX <= maxX; j++) {
      if (--budget === 0) throw new Error('Section too complex to verify.');
      const { a: c, b: d } = segments[j];
      if (from === segments[j].to || to === segments[j].from || Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
          Math.max(c.y, d.y) < Math.min(a.y, b.y)) continue;
      if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) {
        throw new Error(ambiguous);
      }
    }
  }

  const boundingBox = {
    min: { x: minX, y: minY }, max: { x: maxX, y: maxY },
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    dimensions: { x: maxX - minX, y: maxY - minY }
  };
  return { boundingBox, winding };
}
