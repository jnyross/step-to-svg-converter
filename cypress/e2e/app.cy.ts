/// <reference types="cypress" />

const dropZone = '[data-testid=file-upload]';
const picker = 'input[type=file]';
const viewer = '[data-testid="3d-viewer"] canvas';
const preview = '[data-testid=profile-preview]';
const position = 'input[aria-label="Plane position (mm)"]';
const slider = 'input[type=range]';
const fixture = 'cypress/fixtures/solids.step';
const MiB = 1024 * 1024;
const exportButton = () => cy.contains('button', 'Export SVG');
const field = (label: string) => cy.contains('label', label).parent().find('input');

let started: number;
beforeEach(() => {
  started = performance.now();
  cy.visit('/');
});

function invalidStep(contents = 'not a STEP file') {
  cy.get(picker).selectFile({
    contents: Cypress.Buffer.from(contents), fileName: 'broken.step'
  }, { force: true });
  cy.contains('[role=alert]', 'Invalid STEP file format', { timeout: 30000 }).should('be.visible');
}

// Add legal whitespace between STEP records. Blob slices keep large files out of
// the Cypress command log and exercise the real File.size and drop handler.
function dropSizedFile(bytes: number) {
  cy.fixture('solids.step', 'utf8').then((step: string) => {
    const start = step.indexOf('DATA;') + 5;
    const block = new Blob([(' '.repeat(1023) + '\n').repeat(1024)]);
    const padding = new Blob(Array(Math.ceil(bytes / MiB)).fill(block)).slice(0, bytes - step.length);
    const file = new File([step.slice(0, start), padding, step.slice(start)], 'large.step');
    expect(file.size).to.equal(bytes);
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    cy.get(dropZone).trigger('drop', { dataTransfer });
  });
}

describe('STEP upload', () => {
  it('starts with the file picker and no model, error or export action', () => {
    cy.contains('STEP to SVG Converter for Shaper Origin').should('be.visible');
    cy.get(dropZone).should('be.visible').and('contain', 'Drag & drop STEP file here')
      .and('contain', 'or click to select (max 100MB)');
    cy.get(picker).should('be.enabled');
    cy.get('[role=alert], [data-testid=main-grid]').should('not.exist');
    exportButton().should('not.exist');
  });

  it('opens an uppercase .STP dropped on the upload area', () => {
    cy.get(dropZone).selectFile({ contents: fixture, fileName: 'part.STP' }, { action: 'drag-drop' });
    cy.contains('Loaded part.STP', { timeout: 30000 }).should('be.visible');
    cy.get(viewer).should('be.visible');
  });

  it('enables guide export only after extracting a profile from the selected file', () => {
    cy.uploadStepFile();
    cy.contains('Profile Selection').should('be.visible');
    cy.contains('button', 'Extract Profile').should('be.enabled');
    cy.contains('0 profiles ready').should('be.visible');
    exportButton().should('be.disabled');
    cy.extractProfile();
    cy.contains('Blue guides only').should('be.visible');
    exportButton().should('be.enabled');
  });

  for (const mimeType of ['text/plain', 'application/step']) {
    it(`rejects a .txt drop with type ${mimeType} and explains why`, () => {
      cy.on('window:alert', cy.stub().as('feedback'));
      cy.get(dropZone).selectFile({ contents: fixture, fileName: 'part.txt', mimeType }, { action: 'drag-drop' });
      cy.get('@feedback').should('have.been.calledOnceWith', 'Please upload a STEP file (.step or .stp)');
      cy.get('[data-testid=main-grid]').should('not.exist');
    });
  }

  it('rejects a drop containing two parts', () => {
    cy.on('window:alert', cy.stub().as('feedback'));
    cy.get(dropZone).selectFile([fixture, { contents: fixture, fileName: 'second.stp' }], { action: 'drag-drop' });
    cy.get('@feedback').should('have.been.calledOnceWith', 'Please upload one STEP file at a time');
    cy.get('[data-testid=main-grid]').should('not.exist');
  });

  it('rejects one byte over the 100 MiB limit before processing', () => {
    cy.on('window:alert', cy.stub().as('feedback'));
    dropSizedFile(100 * MiB + 1);
    cy.get('@feedback').should('have.been.calledOnceWith', 'File size exceeds 100MB limit');
    cy.get('[role=progressbar], [data-testid=main-grid]').should('not.exist');
  });

  it('keeps the viewer and extraction controls usable on tablet and desktop', () => {
    cy.uploadStepFile();
    for (const [width, height] of [[768, 1024], [1200, 800]]) {
      cy.viewport(width, height);
      cy.get('[data-testid=main-grid]').should('be.visible');
      cy.get(viewer).should('be.visible').and(canvas => {
        expect(canvas[0].getBoundingClientRect().right).to.be.at.most(width);
      });
      cy.contains('button', 'XZ').click();
      cy.get(slider).should('have.attr', 'max', '6');
    }
  });

  it('clears the old section when a replacement succeeds', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    cy.fixture('solids.step', 'utf8').then((step: string) => {
      // Move the sphere's centre and pole 7 mm to the right.
      const moved = step.replace(/\(11\.,0\.,/g, '(18.,0.,');
      cy.uploadStepFile('replacement.stp', Cypress.Buffer.from(moved));
    });
    cy.contains('replacement.stp').should('be.visible');
    cy.contains('0 profiles ready').should('be.visible');
    cy.get(preview).should('not.exist');
    exportButton().should('be.disabled');
    cy.extractProfile();
    cy.exportSvg().then(doc => {
      checkBothCircles(doc, 31);
      expect(doc.querySelector('description')?.textContent).to.include('replacement.stp');
    });
  });

  it('retains the original section and download name after a truncated replacement', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    cy.fixture('solids.step', 'utf8').then((step: string) => {
      invalidStep(step.slice(0, step.indexOf('END-ISO-10303-21')));
    });
    cy.exportSvg().then(doc => {
      expect(doc.querySelector('description')?.textContent).to.include('solids.step');
      checkBothCircles(doc);
    });
  });
});

describe('Profile extraction', () => {
  it('sets plane limits from the solid and normalizes a custom plane', () => {
    cy.uploadStepFile();
    for (const [plane, limit] of [['XY', '5'], ['XZ', '6'], ['YZ', '13']]) {
      cy.contains('button', plane).click();
      cy.get(slider).should('have.attr', 'min', '-' + limit);
      cy.get(slider).should('have.attr', 'max', limit);
      cy.get(position).should('have.value', '0');
    }
    cy.get('button[aria-label="Custom plane"]').click();
    cy.contains('Custom Normal Vector').should('be.visible');
    field('Y').clear().type('0');
    cy.contains('button', 'Extract Profile').click();
    cy.contains('[role=alert]', 'nonzero cutting plane normal').should('be.visible');
    exportButton().should('be.disabled');
    field('Z').clear().type('2');
    cy.get(position).clear().type('2.5');
    cy.extractProfile();
    cy.get(preview).should('contain', '6.000 × 6.000 mm');
  });

  it('previews both outlines and downloads the two circles at the measured size', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    // At z = 0 the frustum and sphere give two circles of radius 4 and 2 mm.
    cy.get(preview).should('be.visible').and('contain', '24.000 × 8.000 mm')
      .and('contain', `Area ${(20 * Math.PI).toFixed(3)} mm²`)
      .and('contain', `Length ${(12 * Math.PI).toFixed(3)} mm`);
    cy.get(`${preview} svg path`).should('have.length', 2);
    cy.contains('Profile 1').should('be.visible');
    cy.exportSvg().then(doc => checkBothCircles(doc));
  });

  it('rejects an invalid tolerance and extracts an XZ section after correction', () => {
    cy.uploadStepFile();
    field('Tolerance (mm)').clear().type('2');
    cy.contains('button', 'Extract Profile').click();
    cy.contains('[role=alert]', /tolerance/i).should('be.visible');
    exportButton().should('be.disabled');
    cy.contains('button', 'XZ').click();
    field('Tolerance (mm)').clear().type('0.005').should('have.value', '0.005');
    cy.contains('[role=combobox]', 'Enabled').click();
    cy.contains('[role=option]', 'Disabled').click();
    cy.extractProfile();
    cy.get('[role=alert]').should('not.exist');
    cy.get(preview).should('contain', '26.000 × 10.000 mm')
      .and('contain', 'Area 92.566 mm²').and('contain', 'Length 50.107 mm');
  });

  it('replaces the first profile after moving the plane past the sphere', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    cy.get(`${preview} path`).should('have.length', 2);
    cy.get(position).clear().type('2.5');
    cy.get(slider).should('have.value', '2.5');
    cy.get(preview).should('not.exist');
    exportButton().should('be.disabled');
    cy.extractProfile();
    cy.get(preview).should('contain', '6.000 × 6.000 mm');
    cy.get(`${preview} path`).should('have.length', 1);
    cy.exportSvg().then(doc => {
      const paths = drawing(doc, 6, 6);
      expect(paths).to.have.length(1);
      checkCircle(paths[0], 3, 3, 3);
    });
  });

  it('cannot export the gap between the solids or reuse a previous result', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    cy.contains('button', 'YZ').click();
    cy.contains('button', 'Extract Profile').click();
    cy.contains('[role=alert]', 'No material').should('be.visible');
    cy.get(preview).should('not.exist');
    cy.contains('0 profiles ready').should('be.visible');
    exportButton().should('be.disabled');
    cy.get(position).clear().type('-7');
    cy.extractProfile();
    cy.get('[role=alert]').should('not.exist');
    cy.get(preview).should('contain', 'Area 80.000 mm²');
  });
});

function drawing(doc: Document, width: number, height: number, unit = 'mm') {
  const svg = doc.documentElement;
  expect(svg.getAttribute('width')).to.equal(width.toFixed(3) + unit);
  expect(svg.getAttribute('height')).to.equal(height.toFixed(3) + unit);
  expect(svg.getAttribute('viewBox')?.split(/\s+/).map(Number)).to.deep.equal([0, 0, width, height]);
  // Path measurements are local. An ancestor transform or another shape could
  // change the drawing without changing the path coordinates below.
  expect(doc.querySelector('[transform], use, rect, circle, ellipse, line, polygon, polyline')).to.equal(null);
  const paths = Array.from(doc.querySelectorAll('path'));
  const point = String.raw`\d+\.\d{3} \d+\.\d{3}`;
  for (const path of paths) {
    expect(path.getAttribute('d')).to.match(new RegExp(`^M ${point}( L ${point}){2,} Z$`));
    expect(path.getAttribute('fill')).to.equal('none');
    expect(path.getAttribute('stroke')?.toUpperCase()).to.equal('#0000FF');
    const weight = Number(path.getAttribute('stroke-width')) * (unit === 'in' ? 25.4 : 1);
    expect(weight, 'guide stroke in mm').to.be.closeTo(0.25, 0.0001);
    expect(path.getAttribute('class')).to.equal('guideLine');
  }
  return paths;
}

function checkCircle(path: SVGPathElement, cx: number, cy: number, radius: number, scale = 1) {
  // Check the polyline itself, including the chords between vertices.
  const length = path.getTotalLength();
  const circumference = 2 * Math.PI * radius;
  expect(length).to.be.closeTo(circumference, 0.03 * scale);
  const points = Array.from({ length: 256 }, (_, i) => path.getPointAtLength(length * i / 256));
  const errors = points.map(({ x, y }) => Math.abs(Math.hypot(x - cx, y - cy) - radius));
  const tolerance = 0.01 * scale + 0.001; // Section tolerance plus rounding to three decimal places.
  expect(Math.max(...errors), 'radial error in mm').to.be.lessThan(tolerance);
  // A semicircle traced out and back has the right radius and length but zero area.
  const twiceArea = points.reduce((sum, { x, y }, i) => {
    const next = points[(i + 1) % points.length];
    return sum + x * next.y - y * next.x;
  }, 0);
  expect(Math.abs(twiceArea) / 2).to.be.closeTo(Math.PI * radius ** 2, circumference * tolerance);
}

function checkBothCircles(doc: Document, width = 24) {
  const paths = drawing(doc, width, 8).sort((a, b) => b.getTotalLength() - a.getTotalLength());
  expect(paths).to.have.length(2);
  checkCircle(paths[0], 4, 4, 4);
  checkCircle(paths[1], width - 2, 4, 2);
}

describe('SVG export', () => {
  it('edits and restores export settings without enabling inferred cuts', () => {
    cy.uploadStepFile();
    cy.contains('[role=combobox]', 'Millimeters').should('be.visible');
    cy.contains('button', 'Settings').click();
    cy.contains('Export Settings').should('be.visible');
    cy.get('input[type=color]').should('not.exist');
    field('Line Weight').clear().type('0.5').should('have.value', '0.5');
    field('Precision').clear().type('5').should('have.value', '5');
    cy.contains('[role=combobox]', 'Yes').click();
    cy.contains('[role=option]', 'No').click();
    cy.contains('[role=combobox]', 'No').should('be.visible');
    cy.contains('button', 'Reset Defaults').click();
    field('Line Weight').should('have.value', '0.25');
    field('Precision').should('have.value', '3');
    cy.contains('[role=combobox]', 'Yes').should('be.visible');
    cy.contains('button', 'Close').click();
    cy.contains('Export Settings').should('not.exist');
  });

  it('writes well-formed SVG metadata even with an ampersand in the filename', () => {
    cy.uploadStepFile('A&B.stp');
    cy.extractProfile();
    cy.exportSvg().then(doc => {
      checkBothCircles(doc);
      expect(doc.querySelector('metadata description')?.textContent).to.include('A&B.stp');
      expect(doc.querySelector('metadata profiles')?.textContent).to.equal('1');
      expect(doc.querySelector('metadata units')?.textContent).to.equal('mm');
      expect(doc.querySelector('metadata scale')?.textContent).to.equal('1');
    });
  });

  it('converts the YZ trapezoid and the page to inches at 2× scale', () => {
    cy.uploadStepFile();
    cy.contains('button', 'YZ').click();
    cy.get(position).clear().type('-7');
    cy.extractProfile();
    cy.contains('[role=combobox]', 'Millimeters').click();
    cy.contains('[role=option]', 'Inches').click();
    field('Scale').clear().type('2');
    cy.exportSvg().then(doc => {
      // The top edge is 4 mm, the base 12 mm and the height 10 mm.
      const paths = drawing(doc, 0.945, 0.787, 'in');
      expect(paths).to.have.length(1);
      const points = paths[0].getAttribute('d')!.slice(2, -2).split(' L ');
      expect(points).to.have.members(['0.315 0.000', '0.630 0.000', '0.945 0.787', '0.000 0.787']);
      expect(paths[0].getTotalLength()).to.be.closeTo(37.540659 * 2 / 25.4, 0.002);
    });
  });

  it('scales before rounding coordinates and omits disabled metadata', () => {
    cy.uploadStepFile();
    cy.get(position).clear().type('2.501');
    cy.extractProfile();
    field('Scale').clear().type('10');
    cy.contains('button', 'Settings').click();
    cy.contains('[role=combobox]', 'Yes').click();
    cy.contains('[role=option]', 'No').click();
    cy.contains('button', 'Close').click();
    cy.exportSvg().then(doc => {
      // Radius at z = 2.501 is 4 - 0.4 × 2.501 = 2.9996 mm.
      const paths = drawing(doc, 59.992, 59.992);
      expect(paths).to.have.length(1);
      checkCircle(paths[0], 29.996, 29.996, 29.996, 10);
      expect(paths[0].getAttribute('d')).to.include('59.992 29.996');
      expect(doc.querySelector('metadata')).to.equal(null);
    });
  });

  it('blocks an invalid scale and allows a corrected download', () => {
    cy.uploadStepFile();
    cy.extractProfile();
    cy.window().then(win => cy.spy(win.HTMLAnchorElement.prototype, 'click').as('download'));
    field('Scale').clear().type('11');
    exportButton().click();
    cy.contains('[role=alert]', /scale/i).should('be.visible');
    cy.get('@download').should('not.have.been.called');
    field('Scale').clear().type('1');
    cy.exportSvg().then(doc => checkBothCircles(doc));
    cy.get('[role=alert]').should('not.exist');
  });
});

describe('Error handling', () => {
  it('shows and dismisses a parser error, then accepts a valid upload', () => {
    invalidStep();
    cy.get('[data-testid=main-grid]').should('not.exist');
    cy.get('[role=alert] button[aria-label=Close]').click();
    cy.get('[role=alert]').should('not.exist');
    cy.uploadStepFile();
    cy.get(viewer).should('be.visible');
  });

  it('rejects a STEP file without length units instead of guessing its scale', () => {
    cy.fixture('solids.step', 'utf8').then((text: string) => {
      // Remove only the length unit from the representation's assignment.
      cy.get(picker).selectFile({
        contents: Cypress.Buffer.from(text.replace('(#16,#17,#18)', '(#17,#18)')),
        fileName: 'unitless.step'
      }, { force: true });
    });
    cy.contains('[role=alert]', /length unit/i, { timeout: 30000 }).should('be.visible');
    cy.get('[data-testid=main-grid]').should('not.exist');
  });

  it('accepts exactly 100 MiB, times out a stalled worker and permits a retry', () => {
    cy.clock(Date.now(), ['setTimeout', 'clearTimeout']);
    cy.window().then(win => {
      const stalled = cy.stub(win.Worker.prototype, 'postMessage');
      dropSizedFile(100 * MiB);
      cy.get('[role=progressbar]').should('be.visible');
      cy.tick(59999);
      cy.get('[role=progressbar]').should('be.visible');
      cy.tick(1);
      cy.contains('[role=alert]', 'STEP processing timed out').should('be.visible');
      cy.get('[role=progressbar]').should('not.exist');
      cy.then(() => stalled.restore());
    });
    cy.clock().invoke('restore');
    cy.uploadStepFile();
    cy.get('[role=alert]').should('not.exist');
  });

  it('reports a network failure loading the worker and recovers on retry', () => {
    // A cached script never reaches cy.intercept. Give just the first real
    // worker request a unique URL and restore the constructor for the retry.
    const outage = String(Date.now());
    cy.intercept({ query: { outage } }, { forceNetworkError: true }).as('offline');
    cy.window().then(win => {
      win.Worker = new Proxy(win.Worker, {
        construct(Worker, [url, options]) {
          win.Worker = Worker;
          const script = new URL(url, win.location.href);
          script.searchParams.set('outage', outage);
          return new Worker(script, options);
        }
      });
    });
    cy.get(picker).selectFile(fixture, { force: true });
    cy.wait('@offline').should('have.property', 'error');
    cy.contains('[role=alert]', 'STEP processing failed').should('be.visible');
    cy.get('[role=progressbar], [data-testid=main-grid]').should('not.exist');
    cy.uploadStepFile();
    cy.get('[role=alert]').should('not.exist');
  });
});

// Observe real draws without logging every WebGL call in the Cypress runner.
function observeDraws(canvas: HTMLCanvasElement, observe: () => void) {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl) throw new Error('The viewer has no WebGL context');
  const draw = gl.drawElements;
  gl.drawElements = (...args) => {
    draw.apply(gl, args);
    observe();
  };
  return () => { gl.drawElements = draw; };
}

// The browser clears WebGL's buffer after compositing. Sample the next real
// render in a microtask, after all meshes have drawn but before that clear.
function frame() {
  return cy.get<HTMLCanvasElement>(viewer).should('be.visible').and(([canvas]) => {
    expect(canvas.height).to.be.at.least(canvas.clientHeight);
  }).then(([canvas]) => {
    const win = canvas.ownerDocument.defaultView!;
    const sample = win.document.createElement('canvas');
    sample.width = 100;
    sample.height = 75;
    const ctx = sample.getContext('2d')!;
    return new Cypress.Promise<{ model: Set<number>; plane: number; silhouettes: number }>(resolve => {
      const restore = observeDraws(canvas, () => {
        restore();
        win.queueMicrotask(() => {
          ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
          const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
          const model = new Set<number>();
          let plane = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] > data[i + 1] + 10) plane++;
            else if (data[i + 3]) model.add(i / 4);
          }
          // The two solids have a visible gap in the starting camera view.
          const columns = new Set(Array.from(model, pixel => pixel % sample.width));
          const silhouettes = Array.from(columns).filter(x => !columns.has(x - 1)).length;
          resolve({ model, plane, silhouettes });
        });
      });
    });
  });
}

describe('3D viewer', () => {
  it('shows both solids separately when the plane is hidden and redraws it when shown', () => {
    cy.uploadStepFile();
    frame().then(({ plane }) => expect(plane).to.be.greaterThan(0));
    cy.contains('button', 'Hide Cutting Plane').click();
    frame().then(({ model, plane, silhouettes }) => {
      expect(model.size).to.be.greaterThan(0);
      expect(plane).to.equal(0);
      expect(silhouettes).to.equal(2);
    });
    cy.contains('button', 'Show Cutting Plane').click();
    frame().then(({ plane }) => expect(plane).to.be.greaterThan(0));
  });

  it('zooms and orbits the rendered part with the camera controls', () => {
    cy.uploadStepFile();
    cy.contains('button', 'Hide Cutting Plane').click();
    frame().then(before => {
      cy.get(viewer).trigger('wheel', { eventConstructor: 'WheelEvent', deltaY: -100 });
      frame().then(after => expect(after.model.size).to.be.greaterThan(before.model.size));
    });
    frame().then(before => {
      const pointer = { eventConstructor: 'PointerEvent', pointerId: 1, pointerType: 'mouse', button: 0 };
      cy.get(viewer).trigger('pointerdown', { ...pointer, buttons: 1, clientX: 240, clientY: 240 });
      cy.get(viewer).trigger('pointermove', { ...pointer, buttons: 1, clientX: 390, clientY: 270 });
      cy.get(viewer).trigger('pointerup', { ...pointer, buttons: 0, clientX: 390, clientY: 270 });
      // An orbit can change the silhouette while preserving its pixel count.
      frame().then(after => expect(after.model).not.to.deep.equal(before.model));
    });
  });

  it('keeps the position field and slider synchronized in both directions', () => {
    cy.uploadStepFile();
    cy.get(position).clear().type('2.5');
    cy.get(slider).should('have.value', '2.5');
    cy.get('.MuiSlider-root').click('right');
    cy.get(position).should(input => expect(Number(input.val())).to.be.greaterThan(4.9));
  });
});

describe('Performance', () => {
  it('shows the upload area within five seconds', () => {
    cy.get(dropZone).should('be.visible').then(() => {
      expect(performance.now() - started).to.be.lessThan(5000);
    });
  });

  it('draws the model on every one of 60 browser frames while zooming', () => {
    cy.uploadStepFile();
    cy.contains('button', 'Hide Cutting Plane').click();
    frame().then(({ model }) => expect(model.size).to.be.greaterThan(0));
    // Software rendering can deliver fewer than 60 refreshes per second.
    // Measure the rate and require a real draw on every available refresh.
    cy.get<HTMLCanvasElement>(viewer).then({ timeout: 30000 }, ([canvas]) => {
      const win = canvas.ownerDocument.defaultView!;
      let count = 0;
      const restore = observeDraws(canvas, () => count++);
      return new Cypress.Promise<number[]>(resolve => {
        const draws: number[] = [];
        let start = 0;
        function zoom(time: number) {
          if (!draws.length) start = time;
          draws.push(count);
          if (draws.length === 61) {
            restore();
            Cypress.log({ name: 'WebGL', message: `${(60000 / (time - start)).toFixed(1)} fps` });
            resolve(draws);
          } else {
            canvas.dispatchEvent(new win.WheelEvent('wheel', { deltaY: draws.length % 2 ? 100 : -100 }));
            win.requestAnimationFrame(zoom);
          }
        }
        win.requestAnimationFrame(zoom);
      });
    }).then(draws => {
      expect(draws.slice(1).every((count, i) => count > draws[i])).to.equal(true);
    });
  });

  it('processes a valid 50 MiB STEP file within 30 seconds', () => {
    const start = performance.now();
    dropSizedFile(50 * MiB);
    cy.get('[role=progressbar]').should('be.visible').then(() => {
      expect(performance.now() - start, 'upload accepted (ms)').to.be.lessThan(10000);
    });
    cy.get(viewer, { timeout: 30000 }).should('be.visible').then(() => {
      expect(performance.now() - start, 'model ready (ms)').to.be.lessThan(30000);
    });
    cy.extractProfile();
    cy.get(preview).should('contain', '24.000 × 8.000 mm');
  });
});
