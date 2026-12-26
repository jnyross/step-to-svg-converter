/** @jest-environment node */
import { readFileSync } from 'fs';
import { Vector3 } from 'three';
import type { OpenCascade, Owned, Shape } from '../../types/opencascade';
import { DEFAULT_SVG_CONFIG, ProfileConfig, Vector2 } from '../../types';
import { cuttingPlane } from '../cuttingPlane';
import { edgeParameters } from '../curveSampling';
import { extractProfile } from '../profileExtractor';
import { stepBytes } from '../stepParser';
import { prepareSolid, readSolid, previewMesh, SolidModel, stepInput, withHandles } from '../stepSolid';
import { exportToSvg } from '../svgExporter';

type Builder = Owned & { Shape(): Shape };
let oc: OpenCascade & {
  TopoDS_Shape: new () => Shape;
  BRepPrimAPI_MakeBox_2: new (point: Owned, x: number, y: number, z: number) => Builder;
  BRepPrimAPI_MakeCone_1: new (base: number, top: number, height: number) => Builder;
  BRepPrimAPI_MakeCylinder_1: new (radius: number, height: number) => Builder;
  BRepPrimAPI_MakeTorus_1: new (major: number, minor: number) => Builder;
  TColgp_Array1OfPnt_2: new (first: number, last: number) => Owned & { SetValue(i: number, p: Owned): void };
  Geom_BezierCurve_1: new (points: Owned) => object;
  Handle_Geom_Curve_2: new (curve: object) => Owned;
  GeomAdaptor_Curve_2: new (handle: Owned) => import('../../types/opencascade').Curve;
  BRepAlgoAPI_Cut_3: new (solid: Shape, tool: Shape) => Builder;
};
const pair = readFileSync('cypress/fixtures/pair.step');
const inchPair = pair.toString().replace(
  '#28=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));',
  `#28=(CONVERSION_BASED_UNIT('INCH',#46) LENGTH_UNIT() NAMED_UNIT(#45));
   #45=DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);
   #46=LENGTH_MEASURE_WITH_UNIT(25.4,#47);
   #47=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));`
);
const xy: ProfileConfig = {
  planeType: 'XY', normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 0 },
  position: 0, tolerance: 0.01, simplification: true
};

beforeAll(async () => {
  const initialize = require('opencascade.js/dist/opencascade.wasm.js').default;
  const wasmBinary = readFileSync(require.resolve('opencascade.js/dist/opencascade.wasm.wasm'));
  oc = await initialize({ wasmBinary, print() {}, printErr() {} });
}, 60000);

function load(bytes: Uint8Array) {
  return readSolid(oc, stepInput(bytes));
}

function withBox(run: (box: SolidModel) => void) {
  withHandles(own => {
    const corner = own(new oc.gp_Pnt_3(-20, -10, -5));
    const box = own(new oc.BRepPrimAPI_MakeBox_2(corner, 40, 20, 10));
    run(own(prepareSolid(oc, own(box.Shape()))));
  });
}

function polygonArea(points: Vector2[]) {
  return Math.abs(points.reduce((sum, p, i) => {
    const next = points[(i + 1) % points.length];
    return sum + p.x * next.y - p.y * next.x;
  }, 0)) / 2;
}

it.each([0.001, 0.01, 0.1, 1])('preserves a closed rectangle and triangle at tolerance %s', tolerance => {
  withBox(box => {
    for (const simplification of [true, false]) {
      const config = { ...xy, tolerance, simplification };
      const mid = extractProfile(oc, box, config);
      expect(mid.curves).toHaveLength(1);
      expect(mid.curves[0].points).toHaveLength(4);
      expect(polygonArea(mid.curves[0].points)).toBeCloseTo(800);
      expect(mid.area).toBeCloseTo(800);
      expect(mid.length).toBeCloseTo(120);
      const triangle = extractProfile(oc, box, {
        ...config, planeType: 'CUSTOM', normal: { x: 1, y: 1, z: 1 }, position: 31 / Math.sqrt(3)
      });
      expect(triangle.curves[0].points).toHaveLength(3);
      expect(polygonArea(triangle.curves[0].points)).toBeCloseTo(8 * Math.sqrt(3));
      expect(triangle.area).toBeCloseTo(8 * Math.sqrt(3));
    }
  });
}, 30000);

it.each([
  ['XY', 5, 800], ['XZ', 10, 400], ['YZ', 20, 200]
] as const)('uses absolute %s positions and preserves face contacts', (planeType, half, area) => {
  withBox(box => {
    const cfg = { ...xy, planeType, origin: { x: 6, y: -7, z: 3 } };
    expect(extractProfile(oc, box, { ...cfg, position: half }).area).toBeCloseTo(area);
    expect(() => extractProfile(oc, box, { ...cfg, position: half + 0.001 })).toThrow(/No material/);
    expect(() => extractProfile(oc, box, { ...cfg, position: half + 1e-12 })).toThrow(/No material/);
  });
}, 30000);

it('rejects invalid plane and tolerance inputs', () => {
  withBox(box => {
    const empty = { ...xy, planeType: 'CUSTOM' as const, normal: { x: 0, y: 0, z: 0 } };
    expect(() => extractProfile(oc, box, empty)).toThrow(/normal/);
    expect(() => extractProfile(oc, box, { ...xy, tolerance: 0 })).toThrow(/tolerance/);
  });
}, 30000);

it('retains the nominal face when inch conversion loses the last decimal places', () => {
  withHandles(own => {
    const half = 0.787401574803 * 25.4;
    expect(half).toBeLessThan(20);
    const corner = own(new oc.gp_Pnt_3(-half, -10, -5));
    const box = own(new oc.BRepPrimAPI_MakeBox_2(corner, 2 * half, 20, 10));
    const model = own(prepareSolid(oc, own(box.Shape())));
    [-20, 20].forEach(position => {
      const config = { ...xy, planeType: 'YZ' as const, position };
      expect(extractProfile(oc, model, config).area).toBeCloseTo(200);
      expect(() => extractProfile(oc, model, { ...config, position: position * 1.000000001 })).toThrow(/No material/);
    });
  });
}, 30000);

it('refuses to sample beyond the section point budget', () => {
  withHandles(own => {
    const cylinder = own(new oc.BRepPrimAPI_MakeCylinder_1(1000000, 10));
    const model = own(prepareSolid(oc, own(cylinder.Shape())));
    expect(() => extractProfile(oc, model, { ...xy, position: 5, tolerance: 0.001 })).toThrow(/too complex/);
  });
}, 30000);

it('preserves both extrema of an oblique cylindrical section', () => {
  withHandles(own => {
    const cylinder = own(new oc.BRepPrimAPI_MakeCylinder_1(6, 10));
    const model = own(prepareSolid(oc, own(cylinder.Shape())));
    // z = 5 - ax - by on a cylinder of radius 6. The first drawing axis
    // is the projection of world X, the second is parallel to (0, 1, -b).
    const a = 0.4, b = 0.15;
    for (const tolerance of [0.01, 1]) {
      const profile = extractProfile(oc, model, {
        ...xy, planeType: 'CUSTOM', origin: model.boundingBox.center, normal: { x: a, y: b, z: 1 }, tolerance
      });
      const { x, y } = profile.boundingBox.dimensions;
      expect(x).toBeCloseTo(12 * Math.sqrt(1 + a * a / (1 + b * b)), 6);
      expect(y).toBeCloseTo(12 * Math.hypot(Math.hypot(1, b), a * b / Math.hypot(1, b)), 6);
      expect(profile.area).toBeCloseTo(36 * Math.PI * Math.hypot(1, a, b), 6);
    }
  });
}, 30000);

it('retains both lobes when the midpoint of a cubic lies on the chord', () => {
  withHandles(own => {
    const poles = own(new oc.TColgp_Array1OfPnt_2(1, 4));
    [0, 30, -30, 0].forEach((y, i) => poles.SetValue(i + 1, own(new oc.gp_Pnt_3(10 * i, y, 0))));
    const handle = own(new oc.Handle_Geom_Curve_2(new oc.Geom_BezierCurve_1(poles)));
    const curve = own(new oc.GeomAdaptor_Curve_2(handle));
    const { u, v } = cuttingPlane(xy);
    const parameters = edgeParameters(oc, curve, u, v, 0.01, 500);
    const heights = parameters.map(t => 90 * t * (1 - t) * (1 - 2 * t));
    expect(Math.max(...heights)).toBeCloseTo(5 * Math.sqrt(3), 2);
    expect(Math.min(...heights)).toBeCloseTo(-5 * Math.sqrt(3), 2);
    expect(() => edgeParameters(oc, curve, u, v, 0.01, 4)).toThrow(/too complex/);
  });
});

it('samples oblique torus sections on both sides and rejects tangential contact', () => {
  withHandles(own => {
    const torus = own(new oc.BRepPrimAPI_MakeTorus_1(9, 3));
    const model = own(prepareSolid(oc, own(torus.Shape())));
    const config = { ...xy, planeType: 'CUSTOM' as const, normal: { x: 1, y: 1, z: 1 } };
    const { u, v } = cuttingPlane(config);
    const section = extractProfile(oc, model, config);
    expect(section.curves).toHaveLength(2);
    for (const { points } of section.curves) {
      const deviations = points.map((a, i) => {
        const b = points[(i + 1) % points.length];
        const p = u.clone().multiplyScalar((a.x + b.x) / 2).addScaledVector(v, (a.y + b.y) / 2);
        return Math.abs(Math.hypot(Math.hypot(p.x, p.y) - 9, p.z) - 3);
      });
      expect(Math.max(...deviations)).toBeLessThan(config.tolerance);
    }
    expect(() => extractProfile(oc, model, { ...xy, position: 3 })).toThrow(/No material/);
  });
}, 30000);

it('subtracts holes and rejects a shared floor without inferring operation or depth', () => {
  withBox(box => withHandles(own => {
    const tool = own(new oc.BRepPrimAPI_MakeCylinder_1(3, 10));
    const cut = own(new oc.BRepAlgoAPI_Cut_3(box.bodies[0].shape, own(tool.Shape())));
    const pocket = own(prepareSolid(oc, own(cut.Shape())));
    expect(() => extractProfile(oc, pocket, xy)).toThrow(/ambiguous/);
    expect(extractProfile(oc, pocket, { ...xy, position: -1 }).curves).toHaveLength(1);
    const section = extractProfile(oc, pocket, { ...xy, position: 1 });
    expect(section.curves).toHaveLength(2);
    expect(section.area).toBeCloseTo(800 - 9 * Math.PI);
    expect(section.length).toBeCloseTo(120 + 6 * Math.PI);
    const svg = exportToSvg([section], DEFAULT_SVG_CONFIG);
    expect(svg.match(/class="guideLine"/g)).toHaveLength(2);
    expect(svg).not.toContain('throughCut');
  }));
}, 30000);

it('loads placed STEP solids, centres their preview, and keeps the air between them empty', () => {
  const model = load(pair);
  const { boundingBox } = model;
  try {
    expect(boundingBox.center).toEqual({ x: 0, y: 20, z: -30 });
    expect(boundingBox.dimensions).toEqual({ x: 36, y: 12, z: 12 });
    const mesh = previewMesh(oc, model);
    expect(mesh.indices.length).toBeGreaterThan(30);
    expect(mesh.vertices.every((v, i) => Math.abs(v) <= (i % 3 ? 6.001 : 18.001))).toBe(true);
    const config = { ...xy, origin: boundingBox.center, position: -30 };
    const middle = extractProfile(oc, model, config);
    expect(middle.curves).toHaveLength(2);
    expect(middle.area).toBeCloseTo(72 * Math.PI);
    expect(middle.boundingBox.dimensions.x).toBeCloseTo(36);
    for (const tolerance of [0.001, 0.005, 0.1, 1]) {
      const vertical = extractProfile(oc, model, { ...config, tolerance, planeType: 'XZ', position: 20 });
      expect(vertical.boundingBox.dimensions.x).toBeCloseTo(36, 6);
      expect(vertical.boundingBox.dimensions.y).toBeCloseTo(12, 6);
      for (const { points } of vertical.curves) {
        const x = Math.sign(points[0].x) * 12;
        const distances = points.map((a, i) => {
          const b = points[(i + 1) % points.length];
          return Math.hypot((a.x + b.x) / 2 - x, (a.y + b.y) / 2);
        });
        expect(Math.min(...distances)).toBeGreaterThanOrEqual(6 - tolerance - 1e-8);
      }
    }
    expect(() => extractProfile(oc, model, { ...config, planeType: 'YZ', position: 0 })).toThrow(/No material/);
    expect(() => extractProfile(oc, model, { ...config, position: -24 })).toThrow(/No material/);
    const shifted = extractProfile(oc, model, {
      ...config, planeType: 'CUSTOM', normal: { x: 0, y: 0, z: -4 }, position: 3
    });
    expect(shifted.area).toBeCloseTo(54 * Math.PI);
  } finally {
    model.delete();
  }
}, 30000);

it('rejects invalid data, missing units and duplicate or touching bodies', () => {
  const change = (a: string, b: string) => () => load(Buffer.from(pair.toString().replaceAll(a, b)));
  expect(() => load(Buffer.from('not a model'))).toThrow(/Invalid STEP/);
  expect(change('GLOBAL_UNIT_ASSIGNED_CONTEXT', 'UNASSIGNED')).toThrow(/unit/);
  expect(change('(#28,#29,#30)', '(#29,#30)')).toThrow(/unit/);
  expect(change('(#28,#29,#30)', '(#28,#28,#29,#30)')).toThrow(/unit/);
  expect(change('.METRE.', '.GRAM.')).toThrow(/unit/);
  expect(() => load(Buffer.from(inchPair.replace('25.4,#47', '0.,#47')))).toThrow(/unit/);
  expect(() => load(Buffer.from(inchPair.replace('LENGTH_MEASURE_WITH_UNIT', 'PLANE_ANGLE_MEASURE_WITH_UNIT'))))
    .toThrow(/unit/);
  expect(change('.METRE.', '.BADUNIT.')).toThrow(/valid solids/);
  expect(change('#14=DIRECTION', "#13=DIRECTION('',(0.,0.,1.));\n#14=DIRECTION")).toThrow(/valid solids/);
  expect(change("#13=DIRECTION('',(0.,0.,1.))", "#13=DIRECTION('',(0.,0.,0.))")).toThrow(/valid solids/);
  expect(change('ENDSEC;\nEND-ISO', "#50=UNKNOWN_BODY('',#36);\nENDSEC;\nEND-ISO")).toThrow(/valid solids/);
  expect(change('(12.,20.', '(-12.,20.')).toThrow(/overlap/);
  expect(change('(12.,20.', '(0.,20.')).toThrow(/touch/);
}, 30000);

it('rejects a surface representation even when the surface encloses space', () => {
  const sheet = pair.toString()
    .replace("ADVANCED_BREP_SHAPE_REPRESENTATION('',(#11,#15,#35)", "MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',(#11,#35)")
    .replace("MANIFOLD_SOLID_BREP('Right',#36)", "SHELL_BASED_SURFACE_MODEL('Right',(#36))")
    .replace('#36=CLOSED_SHELL', '#36=OPEN_SHELL');
  expect(() => load(Buffer.from(sheet))).toThrow(/valid solids/);
}, 30000);

it('uses the STEP conversion factor and scales once on export', () => {
  withHandles(own => {
    const model = own(load(Buffer.from(inchPair)));
    const { center, dimensions } = model.boundingBox;
    expect(dimensions.x).toBeCloseTo(36 * 25.4);
    const section = extractProfile(oc, model, { ...xy, origin: center, position: center.z });
    const svg = exportToSvg([section], { ...DEFAULT_SVG_CONFIG, units: 'inches', scale: 0.5 });
    expect(svg).toContain('width="18.000in" height="6.000in"');
  });
}, 30000);

it('recognizes typed length measures and ignores fake unit declarations in text', () => {
  const typed = inchPair.replace('LENGTH_MEASURE_WITH_UNIT(25.4,', 'MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),');
  withHandles(own => {
    const model = own(load(Buffer.from(typed)));
    expect(model.boundingBox.dimensions.x).toBeCloseTo(36 * 25.4);
  });
  const wrong = typed.replace('LENGTH_MEASURE(25.4)', 'PLANE_ANGLE_MEASURE(25.4)')
    .replace('pair.step', "fake''s #46=LENGTH_MEASURE_WITH_UNIT(25.4,#47);");
  expect(() => load(Buffer.from(wrong))).toThrow(/unit/);
}, 30000);

it('keeps positive Z up in XZ and YZ, and normalizes signed custom offsets', () => {
  withHandles(own => {
    const cone = own(new oc.BRepPrimAPI_MakeCone_1(6, 2, 10));
    const part = own(prepareSolid(oc, own(cone.Shape())));
    const config = { ...xy, origin: part.boundingBox.center };
    for (const planeType of ['XZ', 'YZ'] as const) {
      const section = extractProfile(oc, part, { ...config, planeType });
      expect(section.area).toBeCloseTo(80);
      const svg = exportToSvg([section], DEFAULT_SVG_CONFIG);
      for (const point of ['0.000 10.000', '12.000 10.000', '4.000 0.000', '8.000 0.000']) {
        expect(svg).toContain(point);
      }
    }
    const offAxis = extractProfile(oc, part, { ...config, planeType: 'YZ', position: 3 });
    expect(offAxis.boundingBox.dimensions.x).toBeCloseTo(2 * Math.sqrt(27), 6);
    expect(offAxis.boundingBox.dimensions.y).toBeCloseTo(7.5, 6);
    const oblique = extractProfile(oc, part, {
      ...config, planeType: 'CUSTOM', position: 2, normal: { x: 0, y: 0, z: -4 }
    });
    expect(oblique.area).toBeCloseTo(Math.PI * 4.8 ** 2);
  });
}, 30000);

it('ignores face-like comment text and oversized IDs in comments', () => {
  const comment = '/*' + '#987654321=FACE_BOUND('.repeat(8000) + "\n#3=ADVANCED_FACE('',(#" +
    '9'.repeat(32768) + '),#8,.T.);*/';
  withHandles(own => {
    const bytes = Buffer.from(pair.toString().replace('HEADER;', comment + '\nHEADER;'));
    const model = own(load(bytes));
    const profile = extractProfile(oc, model, { ...xy, position: -30 });
    expect(profile.area).toBeCloseTo(72 * Math.PI);
  });
}, 30000);

it('distinguishes comments, string data and entity IDs without changing the source', () => {
  expect(Buffer.from(stepBytes(Buffer.from('\ufeffISO-10303-21;'))).toString()).toBe('ISO-10303-21;');
  const source = Buffer.from("/*'*/#1=NAME('a''b/*keep*/#4294967296');/*x*/#2=#1;");
  const copy = Buffer.from(source);
  expect(Buffer.from(stepBytes(source)).toString()).toBe(" #1=NAME('a''b/*keep*/#4294967296'); #2=#1;");
  expect(source).toEqual(copy);
  expect(() => stepBytes(Buffer.from('#' + '9'.repeat(32768)))).toThrow(/entity ID/);
  expect(() => stepBytes(Buffer.from('#2147483648'))).toThrow(/entity ID/);
  expect(() => stepBytes(Buffer.from('/*missing'))).toThrow(/comment/);
  expect(() => stepBytes(Buffer.from("'missing"))).toThrow(/string/);
});

it('requires a complete STEP envelope before loading the kernel', () => {
  const text = pair.toString().replace('pair.step', 'END-ISO-10303-21;');
  for (const damaged of [text.slice(15), text.slice(0, -20), text.replace('ENDSEC;\nEND-ISO', 'END-ISO'), text + '\0']) {
    expect(() => stepInput(Buffer.from(damaged))).toThrow(/Invalid STEP/);
  }
  expect(() => stepInput(Buffer.from(text.replace('DATA;', 'DATA;\nBROKEN;')))).toThrow(/Invalid STEP/);
});

it('orients all box preview triangles outwards, including reversed faces', () => {
  withBox(model => {
    const { indices, vertices } = previewMesh(oc, model);
    const vertex = (i: number) => new Vector3().fromArray(vertices, 3 * indices[i]);
    expect(indices.length).toBeGreaterThan(0);
    expect(indices.length % 3).toBe(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
      expect(b.sub(a).cross(c.sub(a)).dot(a)).toBeGreaterThan(0);
    }
  });
});

it('keeps neighbouring bodies whose bounding boxes overlap without material contact', () => {
  const diagonal = pair.toString().replaceAll('(12.,20.', '(-2.,30.');
  withHandles(own => {
    const part = own(load(Buffer.from(diagonal)));
    const section = extractProfile(oc, part, { ...xy, position: -30 });
    expect(section.curves).toHaveLength(2);
    expect(section.area).toBeCloseTo(72 * Math.PI);
    expect(section.boundingBox.dimensions).toEqual({ x: 22, y: 22 });
  });
});

it('rejects a malformed exchange, units without a shape and a 2D context', () => {
  const data = pair.toString();
  const header = data.slice(0, data.indexOf('#1='));
  const units = data.slice(data.indexOf('#27='), data.indexOf('#35='));
  const read = (text: string) => () => load(Buffer.from(text));
  expect(read(data.replace('ISO-10303-21;', 'ISO-10303-21 INVALID;'))).toThrow(/Invalid STEP/);
  expect(read(header + units + 'ENDSEC;\nEND-ISO-10303-21;')).toThrow(/valid solids/);
  expect(read(data.replace('CONTEXT(3)', 'CONTEXT(2)'))).toThrow(/unit/);
  expect(read(inchPair.replace('25.4,#47', '25.4,#29'))).toThrow(/unit/);
});

it('refuses a null shape, a face or an inside-out solid in place of a closed volume', () => {
  withBox(({ bodies: [{ shape }] }) => withHandles(own => {
    const empty = own(new oc.TopoDS_Shape());
    expect(() => prepareSolid(oc, empty)).toThrow(/valid solids/);
    const faces = own(new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    const face = own(faces.Current());
    expect(() => prepareSolid(oc, face)).toThrow(/valid solids/);
    const insideOut = own((shape as Shape & { Reversed(): Shape }).Reversed());
    expect(() => prepareSolid(oc, insideOut)).toThrow(/valid solids/);
  }));
});

it('retains the corner section when both horizontal normal components are negative', () => {
  withBox(box => {
    // x + y = -25 clips a 5√2 by 10 mm rectangle from the box.
    const plane = { ...xy, planeType: 'CUSTOM' as const, normal: { x: -1, y: -1, z: 0 } };
    const section = extractProfile(oc, box, { ...plane, position: 25 / Math.sqrt(2) });
    expect(section.area).toBeCloseTo(50 * Math.sqrt(2));
    expect(section.length).toBeCloseTo(20 + 10 * Math.sqrt(2));
    expect(() => extractProfile(oc, box, { ...plane, position: 31 / Math.sqrt(2) })).toThrow(/No material/);
  });
});

it('traces a parabolic cut parallel to the side of a cone', () => {
  withHandles(own => {
    const cone = own(new oc.BRepPrimAPI_MakeCone_1(6, 2, 10));
    const part = own(prepareSolid(oc, own(cone.Shape())));
    // r = 6 - 0.4z. Intersecting x = 0.4z - 1 gives y² = 35 - 4z.
    const slant = Math.hypot(1, 0.4);
    const section = extractProfile(oc, part, {
      ...xy, planeType: 'CUSTOM', normal: { x: 1, y: 0, z: -0.4 }, position: -1 / slant
    });
    const area = 35 ** 1.5 * slant / 3;
    expect(section.area).toBeCloseTo(area, 5);
    expect(Math.abs(polygonArea(section.curves[0].points) - area)).toBeLessThan(section.length * xy.tolerance);
  });
}, 30000);
