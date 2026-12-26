import { Vector3 } from 'three';
import { BoundingBox } from '../types';
import type { Box, OpenCascade, Owned, Shape, ShapeRepresentation, StepModel } from '../types/opencascade';
import { calculateBoundingBox, stepBytes, validateStepFile } from './stepParser';

// Embind objects own native allocations. Release temporaries in reverse order,
// including on a failed transfer or a partially traversed face.
export function withHandles<T>(run: (own: <H extends Owned>(handle: H) => H) => T): T {
  const handles: Owned[] = [];
  try {
    return run(handle => { handles.push(handle); return handle; });
  } finally {
    while (handles.length) handles.pop()!.delete();
  }
}

export function forEachShape(oc: OpenCascade, shape: Shape, kind: keyof OpenCascade['TopAbs_ShapeEnum'],
                             visit: (item: Shape) => void) {
  const types = oc.TopAbs_ShapeEnum;
  withHandles(own => {
    const it = own(new oc.TopExp_Explorer_2(shape, types[kind], types.TopAbs_SHAPE));
    for (; it.More(); it.Next()) withHandles(take => visit(take(it.Current())));
  });
}

const unsupported = 'Expected a complete STEP model of closed, valid solids.';
const tooComplex = 'This model exceeds the preview limits. Export fewer or simpler solids.';
const invalidUnits = 'Expected one explicit STEP length unit per 3D representation.';

// The reader can silently default to millimetres even if the length unit is
// unassigned or names a different physical quantity. Inspect the units the
// representation actually references, including the SI base of inch files.
function checkUnits(oc: OpenCascade, representation: ShapeRepresentation, model: StepModel, lengthsById: Set<number>) {
  withHandles(own => {
    const handle = own(representation.ContextOfItems());
    if (handle.IsNull()) throw new Error(invalidUnits);
    const context = handle.get();
    if (context.CoordinateSpaceDimension?.() !== 3 || !context.NbUnits) throw new Error(invalidUnits);
    let lengths = 0;
    for (let i = 1; i <= context.NbUnits(); i++) {
      const current = own(context.UnitsValue(i));
      if (current.IsNull()) throw new Error(invalidUnits);
      let unit = current.get();
      if (unit instanceof oc.StepBasic_ConversionBasedUnitAndLengthUnit) {
        const measure = own(unit.ConversionFactor());
        if (measure.IsNull()) throw new Error(invalidUnits);
        const label = model.IdentLabel(own(new oc.Handle_Standard_Transient_2(measure.get())));
        if (!lengthsById.has(label)) throw new Error(invalidUnits);
        const factor = measure.get().ValueComponent();
        const base = own(own(measure.get().UnitComponent()).NamedUnit());
        if (!(factor > 0) || !Number.isFinite(factor) || base.IsNull()) throw new Error(invalidUnits);
        unit = base.get();
        if (!(unit instanceof oc.StepBasic_SiUnitAndLengthUnit)) throw new Error(invalidUnits);
      }
      if (unit instanceof oc.StepBasic_SiUnitAndLengthUnit) {
        if (unit.Name() !== oc.StepBasic_SiUnitName.StepBasic_sunMetre) throw new Error(invalidUnits);
        lengths++;
      }
    }
    if (lengths !== 1) throw new Error(invalidUnits);
  });
}

export interface SolidModel extends Owned {
  bodies: { shape: Shape; bounds: BoundingBox }[];
  boundingBox: BoundingBox;
}

export function prepareSolid(oc: OpenCascade, shape: Shape): SolidModel {
  const types = oc.TopAbs_ShapeEnum;
  return withHandles(own => {
    if (shape.IsNull() || !own(new oc.BRepCheck_Analyzer(shape, true)).IsValid_2()) throw new Error(unsupported);
    const bodies: { shape: Shape; box: Box }[] = [];
    function inspect(part: Shape, depth: number) {
      const kind = part.ShapeType();
      if (depth > 32 || !part.NbChildren()) throw new Error(unsupported);
      if (kind === types.TopAbs_COMPOUND || kind === types.TopAbs_COMPSOLID) {
        const it = own(new oc.TopoDS_Iterator_2(part, true, true));
        for (; it.More(); it.Next()) inspect(own(it.Value()), depth + 1);
        return;
      }
      if (kind !== types.TopAbs_SOLID) throw new Error(unsupported);
      if (bodies.length >= 256) throw new Error(tooComplex);
      forEachShape(oc, part, 'TopAbs_SHELL', shell => {
        if (!oc.BRep_Tool.IsClosed_1(shell)) throw new Error(unsupported);
      });
      const volume = own(new oc.GProp_GProps_1());
      oc.BRepGProp.VolumeProperties_1(part, volume, true, false, false);
      if (!(volume.Mass() > 0) || !Number.isFinite(volume.Mass())) throw new Error(unsupported);
      const box = own(new oc.Bnd_Box_1());
      oc.BRepBndLib.AddOptimal(part, box, false, false);
      if (box.IsVoid() || box.IsOpen()) throw new Error(unsupported);

      // Common on an overlapping compound can silently drop or duplicate
      // material. Bounds alone cannot distinguish an island inside a hole.
      for (const other of bodies) {
        if (box.Distance(other.box) > 1e-6) continue;
        withHandles(take => {
          const distance = take(new oc.BRepExtrema_DistShapeShape_1());
          distance.LoadS1(part);
          distance.LoadS2(other.shape);
          distance.Perform();
          if (!distance.IsDone() || distance.InnerSolution() || !(distance.Value() > 1e-6)) {
            throw new Error('Solids touch or overlap. Separate or fuse them before exporting STEP.');
          }
        });
      }
      bodies.push({ shape: part, box });
    }
    inspect(shape, 0);
    const bounds = bodies.map(({ box }) => {
      const corners = [own(box.CornerMin()), own(box.CornerMax())];
      const body = calculateBoundingBox(corners.map(p => ({ x: p.X(), y: p.Y(), z: p.Z() })));
      if (!Object.values(body.dimensions).every(d => Number.isFinite(d) && d > 0)) throw new Error(unsupported);
      return body;
    });
    const boundingBox = calculateBoundingBox(bounds.flatMap(b => [b.min, b.max]));
    // Keep only the placed solid handles alive after the reader is released.
    const parts = bodies.map(({ shape }, i) => ({ shape: shape.clone(), bounds: bounds[i] }));
    return { bodies: parts, boundingBox, delete() { parts.forEach(body => body.shape.delete()); } };
  });
}

// Reject malformed or truncated input before fetching the CAD kernel.
export function stepInput(source: Uint8Array) {
  const data = stepBytes(source);
  const content = new TextDecoder().decode(data);
  if (!validateStepFile(content)) throw new Error('Invalid STEP file format');
  if (!/GLOBAL_UNIT_ASSIGNED_CONTEXT/i.test(content)) throw new Error(invalidUnits);
  // The binding exposes the conversion value and base unit but cannot read
  // the measure's type name. Accept either an explicit length entity or a
  // typed LENGTH_MEASURE in a generic entity. Skip all quoted strings.
  const lengthsById = new Set<number>();
  if (/CONVERSION_BASED_UNIT/i.test(content)) {
    const records = /'[^']*'|#(\d{1,10})\s*=\s*(LENGTH_)?MEASURE_WITH_UNIT\s*\(\s*([A-Z_]+)?/gi;
    let record;
    while ((record = records.exec(content))) {
      const [, id, explicit, type] = record;
      if (id && (type ? /^(POSITIVE_|NON_NEGATIVE_)?LENGTH_MEASURE$/i.test(type) : explicit)) {
        lengthsById.add(Number(id));
      }
    }
  }
  return { data, lengthsById };
}

export function readSolid(oc: OpenCascade, { data, lengthsById }: ReturnType<typeof stepInput>) {
  // A short, fixed MEMFS name also avoids passing user filenames to the binding.
  const path = 's.step';
  oc.FS.writeFile(path, data);
  try {
    return withHandles(own => {
      const reader = own(new oc.STEPControl_Reader_1());
      if (reader.ReadFile(path) !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
        throw new Error('Invalid STEP file format');
      }
      // A nominally successful read can still contain invalid coordinates
      // or unit definitions. Do not let the translator guess missing values.
      const model = own(reader.StepModel()).get();
      const check = own(model.GlobalCheck(true));
      if (!check.IsNull() && check.get().HasFailed()) throw new Error(unsupported);
      // Unknown entities can be recorded only as load warnings on the model.
      const protocol = own(own(model.GTool()).get().Protocol()).get();
      const count = model.NbEntities();
      let representations = 0;
      for (let i = 1; i <= count; i++) {
        if (model.IsErrorEntity(i) || model.IsUnknownEntity(i)) throw new Error(unsupported);
        const value = model.Value(i);
        try {
          if (value.IsNull() || protocol.IsUnknownEntity(value)) throw new Error(unsupported);
          const entity = value.get();
          if (entity instanceof oc.StepGeom_Direction) {
            const count = entity.NbDirectionRatios();
            if (count !== 2 && count !== 3) throw new Error(unsupported);
            const magnitude = Math.hypot(entity.DirectionRatiosValue(1), entity.DirectionRatiosValue(2),
              count === 3 ? entity.DirectionRatiosValue(3) : 0);
            if (!Number.isFinite(magnitude) || !magnitude) throw new Error(unsupported);
          }
          if (entity instanceof oc.StepShape_ShapeRepresentation) {
            checkUnits(oc, entity, model, lengthsById);
            representations++;
          }
        } finally {
          value.delete();
        }
      }
      if (!representations) throw new Error(unsupported);
      const roots = reader.NbRootsForTransfer();
      if (!roots || reader.TransferRoots() !== roots) throw new Error(unsupported);
      const transfer = own(own(reader.WS()).get().TransferReader());
      if (!own(transfer.get().LastCheckList()).IsEmpty(true)) throw new Error(unsupported);
      return prepareSolid(oc, own(reader.OneShape()));
    });
  } finally {
    oc.FS.unlink(path);
  }
}

// Mesh the entire placed model for display only. Subtract the centre before
// converting to float32 so a distant part still has a useful local preview.
export function previewMesh(oc: OpenCascade, { bodies, boundingBox }: SolidModel) {
  const { center, dimensions } = boundingBox;
  const positions: number[] = [];
  const indices: number[] = [];
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const deflection = Math.min(0.1, Math.max(dimensions.x, dimensions.y, dimensions.z) / 1000);
  bodies.forEach(({ shape }) => withHandles(own => {
    const mesh = own(new oc.BRepMesh_IncrementalMesh_2(shape, deflection, false, 0.15, false));
    if (!mesh.IsDone()) throw new Error(unsupported);
    forEachShape(oc, shape, 'TopAbs_FACE', item => withHandles(take => {
      const face = take(oc.TopoDS.Face_1(item));
      const location = take(new oc.TopLoc_Location_1());
      const handle = take(oc.BRep_Tool.Triangulation(face, location));
      if (handle.IsNull()) throw new Error(unsupported);
      const triangles = handle.get();
      const transform = take(location.Transformation());
      const reversed = face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      const offset = positions.length / 3;
      const count = triangles.NbNodes();
      const faces = triangles.NbTriangles();
      if (!faces || count < 3) throw new Error(unsupported);
      if (offset + count > 500000 || indices.length / 3 + faces > 500000) throw new Error(tooComplex);
      for (let i = 1; i <= count; i++) {
        const node = triangles.Node(i);
        node.Transform(transform);
        positions.push(Math.fround(node.X() - center.x), Math.fround(node.Y() - center.y), Math.fround(node.Z() - center.z));
        node.delete();
      }
      const start = indices.length;
      for (let i = 1; i <= faces; i++) {
        const t = triangles.Triangle(i);
        const x = t.Value(1), y = t.Value(reversed ? 3 : 2), z = t.Value(reversed ? 2 : 3);
        t.delete();
        if (Math.min(x, y, z) < 1 || Math.max(x, y, z) > count) throw new Error(unsupported);
        // A pole of a spherical face can produce a zero-area triangle.
        // Cull it in display precision, but never silently lose a whole face.
        a.fromArray(positions, (offset + x - 1) * 3);
        b.fromArray(positions, (offset + y - 1) * 3);
        c.fromArray(positions, (offset + z - 1) * 3);
        if (a.sub(c).cross(b.sub(c)).lengthSq() > 0) indices.push(offset + x - 1, offset + y - 1, offset + z - 1);
      }
      if (indices.length === start) throw new Error(unsupported);
    }));
  }));
  const vertices = new Float32Array(positions);
  if (!indices.length || !vertices.every(Number.isFinite)) throw new Error(unsupported);
  return { vertices, indices: new Uint32Array(indices) };
}
