import { Vector3 } from 'three';
import { Curve2D, ExtractedProfile, ProfileConfig, Vector2 } from '../types';
import type { Curve, OpenCascade, Shape } from '../types/opencascade';
import { ambiguous, checkContours, cross, MAX_POINTS } from './contours';
import { cuttingPlane } from './cuttingPlane';
import { forEachShape, SolidModel, withHandles } from './stepSolid';

function sameEndpoint(a: Vector2, b: Vector2) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= 1e-6;
}

const tooComplex = 'Section too complex. Use fewer solids or a larger tolerance.';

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

// Intersect the actual B-rep with an unbounded planar face. The resulting
// material faces know their ordered outer and inner wires, including arcs.
export function extractProfile(oc: OpenCascade, { bodies }: SolidModel, config: ProfileConfig): ExtractedProfile {
  const { point, normal, u, v } = cuttingPlane(config);
  const { tolerance, simplification } = config;
  if (!(tolerance >= 0.001 && tolerance <= 1)) throw new Error('Enter a tolerance from 0.001 to 1 mm.');
  let remaining = MAX_POINTS;
  const curves: Curve2D[] = [];

  function readWire(wire: Shape, face: Shape) {
    if (!wire.Closed_1()) throw new Error(ambiguous);
    const points: Vector2[] = [];
    let edges = 0;
    withHandles(own => {
      const walk = own(new oc.BRepTools_WireExplorer_3(wire, face));
      const readEdge = () => withHandles(take => {
        const edge = take(walk.Current());
        const direction = edge.Orientation_1();
        const reverse = direction === oc.TopAbs_Orientation.TopAbs_REVERSED;
        if (!reverse && direction !== oc.TopAbs_Orientation.TopAbs_FORWARD) throw new Error(ambiguous);
        const curve = take(new oc.BRepAdaptor_Curve_2(edge));
        const angles = arcParameters(oc, curve, u, v, tolerance, remaining);
        const samples = angles ? undefined :
          take(new oc.GCPnts_QuasiUniformDeflection_2(curve, tolerance, oc.GeomAbs_Shape.GeomAbs_C1));
        if (samples && !samples.IsDone()) throw new Error(ambiguous);
        const count = angles?.length ?? samples!.NbPoints();
        if (count < 2) throw new Error(ambiguous);
        remaining -= count - 1;
        if (remaining < 0) throw new Error(tooComplex);
        for (let i = 0; i < count; i++) {
          const j = reverse ? count - i - 1 : i;
          const p = angles ? curve.Value(angles[j]) : samples!.Value(j + 1);
          const delta = new Vector3(p.X(), p.Y(), p.Z()).sub(point);
          p.delete();
          if (Math.abs(delta.dot(normal)) > 1e-6) throw new Error(ambiguous);
          const xy = { x: delta.dot(u), y: delta.dot(v) };
          // Never use curve sampling tolerance to join a gap or change topology.
          if (!i && edges) {
            if (!sameEndpoint(points[points.length - 1], xy)) throw new Error(ambiguous);
          } else points.push(xy);
        }
        edges++;
      });
      for (; walk.More(); walk.Next()) readEdge();
    });
    if (edges !== wire.NbChildren() || points.length < 4 || !sameEndpoint(points[0], points.pop()!)) {
      throw new Error(ambiguous);
    }
    const contour = simplification ? points.filter((p, i) => {
      const prev = points[(i + points.length - 1) % points.length];
      const next = points[(i + 1) % points.length];
      return cross(prev, p, next) !== 0 ||
        (p.x - prev.x) * (p.x - next.x) + (p.y - prev.y) * (p.y - next.y) >= 0;
    }) : points;
    curves.push({ type: 'line', points: contour, closed: true });
  }

  return withHandles(own => {
    const origin = own(new oc.gp_Pnt_3(point.x, point.y, point.z));
    const direction = own(new oc.gp_Dir_4(normal.x, normal.y, normal.z));
    const plane = own(new oc.gp_Pln_3(origin, direction));
    const make = own(new oc.BRepBuilderAPI_MakeFace_3(plane));
    if (!make.IsDone()) throw new Error(ambiguous);
    const tool = own(make.Face());
    let area = 0, length = 0;
    const height = normal.dot(point);
    bodies.forEach(({ shape, bounds: { min, max } }) => withHandles(keep => {
      // The projection of a box onto the normal can rule out a body. Only
      // the solid can establish material. STEP decimal conversion can put
      // a nominal 20 mm face at 19.9999999999962. Keep the actual limits
      // and their 10-decimal equivalents eligible for the kernel, without
      // expanding an exact face or moving the requested plane.
      const project = (a: typeof min, b: typeof min) =>
        normal.x * (normal.x < 0 ? b.x : a.x) +
        normal.y * (normal.y < 0 ? b.y : a.y) +
        normal.z * (normal.z < 0 ? b.z : a.z);
      const lo = project(min, max), hi = project(max, min);
      if ((height < lo && height < Number(lo.toFixed(10))) ||
          (height > hi && height > Number(hi.toFixed(10)))) return;

      const common = keep(new oc.BRepAlgoAPI_Common_3(shape, tool));
      if (!common.IsDone()) throw new Error(ambiguous);
      const section = keep(common.Shape());
      const before = curves.length;
      forEachShape(oc, section, 'TopAbs_FACE', item => withHandles(take => {
        const face = take(oc.TopoDS.Face_1(item));
        forEachShape(oc, face, 'TopAbs_WIRE', w => readWire(take(oc.TopoDS.Wire_1(w)), face));
      }));
      const surface = keep(new oc.GProp_GProps_1());
      const boundary = keep(new oc.GProp_GProps_1());
      const unique = keep(new oc.GProp_GProps_1());
      oc.BRepGProp.SurfaceProperties_1(section, surface, false, false);
      oc.BRepGProp.LinearProperties(section, boundary, false, false);
      oc.BRepGProp.LinearProperties(section, unique, true, false);
      const net = surface.Mass(), perimeter = boundary.Mass();
      if (curves.length === before && net === 0 && perimeter === 0) return;
      if (curves.length === before || !(net > 0 && perimeter > 0) ||
          Math.abs(perimeter - unique.Mass()) > 1e-6) throw new Error(ambiguous);
      area += net;
      length += perimeter;
    }));
    const boundingBox = checkContours(curves);
    if (!(area > 0 && length > 0 && Number.isFinite(area + length))) throw new Error(ambiguous);
    return { id: Date.now().toString(), curves, boundingBox, area, length };
  });
}
