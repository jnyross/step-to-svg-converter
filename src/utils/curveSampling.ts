import { Line3, Vector3, Vector4 } from 'three';
import type { Bezier, Curve, OpenCascade } from '../types/opencascade';
import { ambiguous } from './contours';
import { withHandles } from './stepSolid';

export const tooComplex = 'Section too complex. Use fewer solids or a larger tolerance.';

// A circular or elliptical arc may start at any angle. Split it at both
// drawing axes' extrema so the guides include the actual width and height.
function arcParameters(oc: OpenCascade, curve: Curve, u: Vector3, v: Vector3, tolerance: number, budget: number) {
  const type = curve.GetType();
  const { GeomAbs_Circle, GeomAbs_Ellipse } = oc.GeomAbs_CurveType;
  if (type !== GeomAbs_Circle && type !== GeomAbs_Ellipse) return;
  return withHandles(own => {
    const arc = own(type === GeomAbs_Circle ? curve.Circle() : curve.Ellipse());
    const rx = 'Radius' in arc ? arc.Radius() : arc.MajorRadius();
    const ry = 'Radius' in arc ? rx : arc.MinorRadius();
    const frame = own(arc.Position());
    const x = own(frame.XDirection()), y = own(frame.YDirection());
    const first = curve.FirstParameter(), last = curve.LastParameter();
    // Chord deviation is at most 2 * major radius * sin²(angle / 4).
    const step = Math.min(Math.PI / 32, 4 * Math.asin(Math.sqrt(Math.min(1, tolerance / (2 * rx)))));
    if (!(step > 0 && ry > 0 && last > first && last - first <= 2 * Math.PI + 1e-8)) throw new Error(ambiguous);
    const ends: number[] = [];
    for (const axis of [u, v]) {
      const project = (d: typeof x) => axis.x * d.X() + axis.y * d.Y() + axis.z * d.Z();
      const phase = Math.atan2(ry * project(y), rx * project(x));
      const start = phase + Math.PI * Math.floor((first - phase) / Math.PI);
      for (const angle of [start + Math.PI, start + 2 * Math.PI]) {
        if (angle > first + 1e-10 && angle < last - 1e-10) ends.push(angle);
      }
    }
    ends.sort((a, b) => a - b);
    const angles = [first];
    for (const b of [...ends, last]) {
      const a = angles[angles.length - 1];
      const count = Math.ceil((b - a) / step);
      if (angles.length + count - 1 > budget) throw new Error(tooComplex);
      for (let j = 1; j < count; j++) angles.push(a + (b - a) * j / count);
      angles.push(b);
    }
    return angles;
  });
}

// A spline can cross its chord at the midpoint and still bow far away on
// either side. Each positive-weight Bézier span lies in the convex hull of
// its poles. Split in homogeneous coordinates until the entire hull is
// within tolerance of the finite chord, including at inflections.
function splitBezier(poles: Vector4[]) {
  const row = poles.slice();
  const left = [row[0]], right = [row[row.length - 1]];
  for (let n = row.length - 1; n > 0; n--) {
    for (let j = 0; j < n; j++) row[j] = row[j].clone().lerp(row[j + 1], 0.5);
    left.push(row[0]);
    right.push(row[n - 1]);
  }
  return [left, right.reverse()];
}

function flat(poles: Vector4[], tolerance: number) {
  const points = poles.map(p => new Vector3(p.x, p.y, p.z).divideScalar(p.w));
  const chord = new Line3(points[0], points[points.length - 1]);
  const nearest = new Vector3();
  return points.every(p => p.distanceTo(chord.closestPointToPoint(p, true, nearest)) <= tolerance);
}

export function edgeParameters(oc: OpenCascade, curve: Curve, u: Vector3, v: Vector3, tolerance: number, budget: number) {
  const type = curve.GetType(), types = oc.GeomAbs_CurveType;
  const first = curve.FirstParameter(), last = curve.LastParameter();
  if (!(last > first) || !Number.isFinite(last - first)) throw new Error(ambiguous);
  if (type === types.GeomAbs_Line) return [first, last];
  const angles = arcParameters(oc, curve, u, v, tolerance, budget);
  if (angles) return angles;

  const values = [first];
  function point(t: number) {
    const p = curve.Value(t);
    const value = new Vector3(p.X(), p.Y(), p.Z());
    p.delete();
    return value;
  }
  function visit(a: number, b: number, depth: number, poles?: Vector4[]) {
    if (depth > 32 || values.length > budget) throw new Error(tooComplex);
    const mid = a + (b - a) / 2;
    // For a parabola or hyperbola the intersection of the end tangents
    // lies at most twice as far from the chord midpoint as the curve midpoint.
    if (poles ? flat(poles, tolerance) : point(mid).distanceTo(point(a).lerp(point(b), 0.5)) <= tolerance / 2) {
      values.push(b);
      return;
    }
    const [left, right] = poles ? splitBezier(poles) : [];
    visit(a, mid, depth + 1, left);
    visit(mid, b, depth + 1, right);
  }
  function span(arc: Bezier, a: number, b: number) {
    const count = arc.NbPoles();
    if (count < 2 || count > 26 || !(b > a)) throw new Error(ambiguous);
    const poles = [];
    for (let i = 1; i <= count; i++) {
      const w = arc.Weight(i);
      if (!(w > 0 && Number.isFinite(w))) throw new Error(ambiguous);
      const p = arc.Pole(i);
      poles.push(new Vector4(p.X() * w, p.Y() * w, p.Z() * w, w));
      p.delete();
    }
    visit(a, b, 0, poles);
  }

  return withHandles(own => {
    if (type === types.GeomAbs_Hyperbola || type === types.GeomAbs_Parabola) {
      visit(first, last, 0);
    } else if (type === types.GeomAbs_BezierCurve) {
      const bezier = own(curve.Bezier()).get();
      bezier.Segment(first, last);
      span(bezier, first, last);
    } else if (type === types.GeomAbs_BSplineCurve) {
      const spans = own(new oc.GeomConvert_BSplineCurveToBezierCurve_2(own(curve.BSpline()), first, last, 1e-12));
      const n = spans.NbArcs();
      if (n > budget) throw new Error(tooComplex);
      const knots = own(new oc.TColStd_Array1OfReal_2(1, n + 1));
      spans.Knots(knots);
      for (let i = 1; i <= n; i++) {
        const handle = spans.Arc(i);
        try {
          span(handle.get(), knots.Value(i), knots.Value(i + 1));
        } finally {
          handle.delete();
        }
      }
    } else throw new Error('Unsupported curve type in this section. Try a different plane.');
    return values;
  });
}
