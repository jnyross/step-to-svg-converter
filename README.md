# STEP to SVG Converter for Shaper Origin

Extract a planar section from a STEP solid and download its closed contours as blue SVG guides for Shaper Origin.

**Check the scale and assign operations separately.** A blind recess and a through-hole can have identical cross-sections. The converter never infers depth or cut type. See Shaper’s [cut type encoding](https://support.shapertools.com/hc/en-us/articles/115002721473-cut-type-encoding).

## Features

- Drag and drop one STEP file up to 100 MB.
- Inspect the solid and cutting plane in the interactive 3D viewer.
- Select an XY, XZ, YZ or custom plane and preview the 2D section.
- Export closed, unfilled blue guide paths in millimetres or inches.

## Technology Stack

React 18, TypeScript, Material UI and react-dropzone provide the interface. OpenCascade.js handles STEP geometry. Three.js and React Three Fiber display the 3D preview.

## Quick Start

```bash
# Install dependencies
npm install

# Start development server
npm start

# Open http://localhost:3000
```

## Usage

1. Select a STEP file. Check the loaded filename and the 3D preview. If a replacement fails, the previous part stays loaded.
2. Choose a cutting plane. XY, XZ and YZ use absolute Z, Y and X positions in millimetres. A custom position is a signed distance from the model centre along the normalized normal.
3. Select **Extract Profile** and check the contours, net area and perimeter. Moving the plane clears the section. Empty planes, contact only at a point or edge, and ambiguous seams do not produce a profile.
4. Check units, scale and precision before selecting **Export SVG**. Each file covers the current plane, including holes and disjoint regions. If rounding closes a gap, collapses a path or reverses its direction, increase precision.

## Development

### Available Scripts

```bash
npm start          # Start development server
npm test           # Run unit tests
npm run test:coverage  # Run tests with coverage report
npm run build      # Build for production
npm run typecheck  # TypeScript type checking
npm run cypress:open   # Open Cypress test runner
npm run validate   # Run all checks (types, tests, e2e)
```

### Testing

- **Unit Tests**: Jest with React Testing Library (≥90% coverage)
- **Integration Tests**: Cypress for end-to-end testing
- **Type Safety**: Full TypeScript coverage

### STEP File Support

Open CASCADE reads the file locally in a worker. The first file that passes initial validation loads the bundled WebAssembly kernel (about 66 MB before compression). The preview is a tessellation of the placed solids. The section comes directly from intersecting the solids with a plane, independent of preview resolution.

- Use closed, valid solids with one explicit length unit per 3D representation. SI lengths and conversions based directly on SI lengths, including inches, are converted to millimetres. Disjoint solids are supported, including an island inside a hole.
- Sheets, loose geometry, incomplete transfers, touching and overlapping bodies are unsupported. Some otherwise valid STEP files cannot be transferred by the bundled kernel.
- STEP entity numbers must fit the reader's signed 32-bit range and use at most ten decimal digits. Comments and quoted strings do not count as entity references.
- The worker limits each operation to 60 seconds and its WebAssembly heap to 512 MiB. Models are limited to 256 solids and 500,000 preview vertices and triangles. A section is limited to 50,000 points and a bounded intersection check. Export smaller parts if a limit is reached.

### SVG Export Features

- The named planes map the first axis to the right and the second upward. A custom plane uses a right-handed frame with its normal facing the viewer. Its horizontal axis follows the projection of X, or Y when the normal is close to X. SVG coordinates account for the downward screen axis.
- Area and length describe the CAD section. Width and height describe the sampled guides. The converter handles lines, conics, Bézier curves and B-splines. It stops on unsupported edge types. Curved edges become line segments at the selected tolerance (0.001 to 1 mm). Simplification removes redundant collinear points. Decimal precision applies after unit conversion and scaling.
- Output paths use only M, L and Z. Their blue strokes are guides. No tool operation, cut depth or cutter compensation is specified.

## Performance Targets

- **File Upload**: <10s for 50MB files
- **Processing**: <30s for typical parts, <2GB memory
- **3D Viewer**: 60fps rendering, WebGL optimization
- These are design targets. Processing time and achievable precision depend on the model, browser and export settings.

## Browser Compatibility

Use a current browser with WebGL, WebAssembly and dynamic imports in dedicated workers. Serve the bundled JavaScript and WebAssembly assets alongside the app.

## Architecture

```
src/
├── components/          # React UI components
│   ├── FileUpload.tsx   # Drag-drop file interface
│   ├── Viewer3D.tsx     # Three.js 3D viewer
│   ├── ProfilePanel.tsx # Profile configuration
│   └── ExportPanel.tsx  # SVG export controls
├── utils/               # Core processing logic
│   ├── stepClient.ts    # Browser worker requests and timeouts
│   ├── step.worker.ts   # Local WebAssembly kernel and model cache
│   ├── stepSolid.ts     # STEP transfer, validation and preview mesh
│   ├── profileExtractor.ts # 2D profile extraction
│   └── svgExporter.ts   # SVG generation
├── types/               # TypeScript definitions
└── __tests__/           # Test suites
```

## License

This project is built according to the Product Requirements Document specifications for STEP-to-SVG conversion optimized for Shaper Origin CNC machining workflows.
