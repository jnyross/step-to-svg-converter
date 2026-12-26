// The pinned OpenCascade.js build ships Embind overloads, but no declarations.
// Declare only the API we use. Values returned by handle.get() are borrowed.
export interface Owned { delete(): void }
interface EnumValue { value: number }
interface Point extends Owned {
  X(): number; Y(): number; Z(): number;
  Transform(transform: Owned): void;
}
interface Conic extends Owned {
  Position(): Owned & { XDirection(): Point; YDirection(): Point };
}
export interface Bezier {
  NbPoles(): number;
  Pole(index: number): Point;
  Weight(index: number): number;
  Segment(first: number, last: number): void;
}
interface KnotArray extends Owned { Value(index: number): number }
export interface Curve extends Owned {
  GetType(): EnumValue;
  FirstParameter(): number;
  LastParameter(): number;
  Value(parameter: number): Point;
  Circle(): Conic & { Radius(): number };
  Ellipse(): Conic & { MajorRadius(): number; MinorRadius(): number };
  BSpline(): Handle<unknown>;
  Bezier(): Handle<Bezier>;
}
export interface Shape extends Owned {
  clone(): Shape;
  IsNull(): boolean;
  ShapeType(): EnumValue;
  Orientation_1(): EnumValue;
  Closed_1(): boolean;
  NbChildren(): number;
}
interface Explorer extends Owned { More(): boolean; Next(): void; Current(): Shape }
interface Properties extends Owned { Mass(): number }
interface Location extends Owned { Transformation(): Owned }
export interface ShapeRepresentation {
  ContextOfItems(): Handle<{
    CoordinateSpaceDimension?(): number;
    NbUnits?(): number;
    UnitsValue(index: number): Handle<unknown>;
  }>;
}
export interface StepModel {
  NbEntities(): number;
  GlobalCheck(load: boolean): Handle<{ HasFailed(): boolean }>;
  GTool(): Handle<{ Protocol(): Handle<{ IsUnknownEntity(item: Handle<unknown>): boolean }> }>;
  IdentLabel(item: Handle<unknown>): number;
  Value(index: number): Handle<unknown>;
  IsErrorEntity(index: number): boolean;
  IsUnknownEntity(index: number): boolean;
}
interface Reader extends Owned {
  ReadFile(name: string): EnumValue;
  StepModel(): Handle<StepModel>;
  NbRootsForTransfer(): number;
  TransferRoots(): number;
  WS(): Handle<{
    TransferReader(): Handle<{ LastCheckList(): Owned & { IsEmpty(failuresOnly: boolean): boolean } }>;
  }>;
  OneShape(): Shape;
}
interface Triangulation {
  NbNodes(): number;
  NbTriangles(): number;
  Node(index: number): Point;
  Triangle(index: number): Owned & { Value(corner: number): number };
}
interface Handle<T> extends Owned { IsNull(): boolean; get(): T }
export interface Box extends Owned {
  Distance(other: Box): number;
  IsVoid(): boolean;
  IsOpen(): boolean;
  CornerMin(): Point;
  CornerMax(): Point;
}

export interface OpenCascade {
  FS: { writeFile(name: string, data: Uint8Array): void; unlink(name: string): void };
  IFSelect_ReturnStatus: { IFSelect_RetDone: EnumValue };
  STEPControl_Reader_1: new () => Reader;
  StepShape_ShapeRepresentation: new () => ShapeRepresentation;
  StepGeom_Direction: new () => { NbDirectionRatios(): number; DirectionRatiosValue(index: number): number };
  Handle_Standard_Transient_2: new (entity: object) => Handle<unknown>;
  StepBasic_SiUnitAndLengthUnit: new () => { Name(): EnumValue };
  StepBasic_SiUnitName: { StepBasic_sunMetre: EnumValue };
  StepBasic_ConversionBasedUnitAndLengthUnit: new () => {
    ConversionFactor(): Handle<{
      ValueComponent(): number;
      UnitComponent(): Owned & { NamedUnit(): Handle<unknown> };
    }>;
  };
  TopAbs_ShapeEnum: Record<'TopAbs_SOLID' | 'TopAbs_COMPOUND' | 'TopAbs_COMPSOLID' |
    'TopAbs_FACE' | 'TopAbs_SHELL' | 'TopAbs_WIRE' | 'TopAbs_SHAPE', EnumValue>;
  TopAbs_Orientation: { TopAbs_REVERSED: EnumValue; TopAbs_FORWARD: EnumValue };
  TopExp_Explorer_2: new (shape: Shape, kind: EnumValue, skip: EnumValue) => Explorer;
  TopoDS: { Face_1(value: Shape): Shape; Wire_1(value: Shape): Shape };
  TopoDS_Iterator_2: new (shape: Shape, orientation: boolean, location: boolean) =>
    Owned & { More(): boolean; Next(): void; Value(): Shape };
  BRepCheck_Analyzer: new (shape: Shape, geometry: boolean) => Owned & { IsValid_2(): boolean };
  Bnd_Box_1: new () => Box;
  BRepExtrema_DistShapeShape_1: new () => Owned & {
    LoadS1(a: Shape): void; LoadS2(b: Shape): void; Perform(): void;
    IsDone(): boolean; InnerSolution(): boolean; Value(): number;
  };
  BRepBndLib: { AddOptimal(shape: Shape, box: Box, mesh: boolean, tolerances: boolean): void };
  BRepMesh_IncrementalMesh_2: new (shape: Shape, deflection: number, relative: boolean,
    angle: number, parallel: boolean) => Owned & { IsDone(): boolean };
  TopLoc_Location_1: new () => Location;
  BRep_Tool: {
    IsClosed_1(shape: Shape): boolean;
    Triangulation(face: Shape, location: Location): Handle<Triangulation>;
  };
  gp_Pnt_3: new (x: number, y: number, z: number) => Point;
  gp_Dir_4: new (x: number, y: number, z: number) => Owned;
  gp_Pln_3: new (point: Point, direction: Owned) => Owned;
  BRepBuilderAPI_MakeFace_3: new (plane: Owned) => Owned & { IsDone(): boolean; Face(): Shape };
  BRepAlgoAPI_Common_3: new (solid: Shape, plane: Shape) => Owned & { IsDone(): boolean; Shape(): Shape };
  BRepTools_WireExplorer_3: new (wire: Shape, face: Shape) => Explorer;
  GeomAbs_CurveType: Record<'GeomAbs_Line' | 'GeomAbs_Circle' | 'GeomAbs_Ellipse' |
    'GeomAbs_Hyperbola' | 'GeomAbs_Parabola' | 'GeomAbs_BSplineCurve' | 'GeomAbs_BezierCurve', EnumValue>;
  BRepAdaptor_Curve_2: new (edge: Shape) => Curve;
  GCPnts_AbscissaPoint: { Length_3(curve: Curve, tolerance: number): number };
  TColStd_Array1OfReal_2: new (lower: number, upper: number) => KnotArray;
  GeomConvert_BSplineCurveToBezierCurve_2: new (curve: Handle<unknown>, first: number, last: number, tolerance: number) =>
    Owned & { NbArcs(): number; Knots(values: KnotArray): void; Arc(index: number): Handle<Bezier> };
  GProp_GProps_1: new () => Properties;
  BRepGProp: {
    SurfaceProperties_2(shape: Shape, props: Properties, epsilon: number, skipShared: boolean): number;
    LinearProperties(shape: Shape, props: Properties, skipShared: boolean, mesh: boolean): void;
    VolumeProperties_1(shape: Shape, props: Properties, closed: boolean, skipShared: boolean, mesh: boolean): void;
  };
}
