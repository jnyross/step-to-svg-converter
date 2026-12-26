import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BufferGeometry } from 'three';
import App from './App';
import { downloadSvg } from './utils/svgExporter';
import { calculateBoundingBox } from './utils/stepParser';
import { checkContours } from './utils/contours';
import { sectionStepFile } from './utils/stepClient';

// jsdom has no Worker or WebGL. Control worker completion for the UI tests.
// The kernel tests exercise import, preview and extraction with real solids.
jest.mock('./components/Viewer3D', () => () => null);
jest.mock('./utils/stepClient', () => ({
  parseStepFile: (file: ReturnType<typeof box>) => file.load(),
  sectionStepFile: jest.fn()
}));
jest.mock('./utils/svgExporter', () => ({
  ...jest.requireActual('./utils/svgExporter'), downloadSvg: jest.fn()
}));

beforeEach(() => {
  jest.mocked(sectionStepFile).mockImplementation(async ({ id, boundingBox }) => {
    const { x, y } = boundingBox.dimensions;
    const points = [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }, { x: 0, y }];
    const curves = [{ type: 'line' as const, closed: true, points }];
    return { id, curves, boundingBox: checkContours(curves).boundingBox, area: x * y, length: 2 * (x + y) };
  });
});

function box(name: string, width: number, z: number) {
  const source = new File([], name, { type: 'application/step' });
  const boundingBox = calculateBoundingBox([{ x: 0, y: 0, z: z - 5 }, { x: width, y: 10, z: z + 5 }]);
  const model = { id: String(width), source, filename: name, geometry: new BufferGeometry(), boundingBox };
  return Object.assign(source, { model, load: jest.fn(async () => model) });
}

function upload(file: File) {
  fireEvent.drop(screen.getByTestId('file-upload'), {
    dataTransfer: { files: [file], types: ['Files'] },
  });
}

function holdRead(file: ReturnType<typeof box>) {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  file.load.mockReturnValueOnce(new Promise((resolve, reject) => {
    finish = () => resolve(file.model);
    fail = reject;
  }));
  return { finish, fail };
}

const extract = () => screen.getByText('Extract Profile', { selector: 'button' });
const exportSvg = () => screen.getByText('Export SVG', { selector: 'button' });

async function loadFirstPart() {
  render(<App />);
  upload(box('A.step', 40, 20));
  await screen.findByText('Position (15.0 to 25.0 mm)');
  fireEvent.click(extract());
  await screen.findByText('1 profile ready');
}

async function checkDownload(filename: string, width: number) {
  fireEvent.click(exportSvg());
  await waitFor(() => expect(downloadSvg).toHaveBeenCalledTimes(1));
  const [profiles, , name] = jest.mocked(downloadSvg).mock.calls[0];
  expect(name).toBe(filename);
  expect(profiles).toHaveLength(1);
  expect(profiles[0].boundingBox.dimensions.x).toBe(width);
}

test('a failed first upload leaves the converter empty and ready to retry', async () => {
  render(<App />);
  const invalid = box('empty.step', 12, 60);
  invalid.load.mockRejectedValueOnce(new Error('Invalid STEP file format'));
  upload(invalid);
  await screen.findByText('Invalid STEP file format');
  expect(screen.queryByText('Extract Profile')).not.toBeInTheDocument();
  expect(screen.queryByText('Export SVG')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  upload(box('A.step', 40, 20));
  await screen.findByText('Position (15.0 to 25.0 mm)');
  expect(exportSvg()).toBeDisabled();
});

test('a replacement starts with no profiles, even after multiple extractions', async () => {
  await loadFirstPart();
  fireEvent.click(extract());
  await screen.findByText('1 profile ready');
  expect(sectionStepFile).toHaveBeenCalledTimes(2);

  upload(box('B.stp', 12, 60));
  await screen.findByText('Position (55.0 to 65.0 mm)');
  expect(screen.getByText('0 profiles ready')).toBeInTheDocument();
  expect(exportSvg()).toBeDisabled();
  expect(screen.getByText('Loaded B.stp')).toBeInTheDocument();
  fireEvent.click(extract());
  await screen.findByText('1 profile ready');
  await checkDownload('B.stp', 12);
});

test.each(['Read failed', 'Invalid geometry'])('a pending or failed import cannot relabel the part (%s)', async message => {
  await loadFirstPart();
  const next = box('B.step', 12, 60);
  const blocked = holdRead(next);
  upload(next);
  await waitFor(() => expect(next.load).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  expect(extract()).toBeDisabled();
  expect(exportSvg()).toBeDisabled();

  blocked.fail(new Error(message));
  await screen.findByText(message);
  expect(screen.getByText('Loaded A.step')).toBeInTheDocument();
  expect(screen.getByText('Position (15.0 to 25.0 mm)')).toBeInTheDocument();
  await checkDownload('A.step', 40);
});

test('an older upload finishing last cannot replace the latest part', async () => {
  render(<App />);
  const older = box('A.step', 40, 20);
  const blocked = holdRead(older);
  // Both drop events can be accepted before the disabled state renders.
  upload(older);
  upload(box('B.step', 12, 60));
  await screen.findByText('Position (55.0 to 65.0 mm)');
  expect(older.load).toHaveBeenCalledTimes(1);
  await act(async () => { blocked.finish(); });
  expect(screen.getByText('Position (55.0 to 65.0 mm)')).toBeInTheDocument();
  fireEvent.click(extract());
  await screen.findByText('1 profile ready');
  await checkDownload('B.step', 12);
});

test('a late failure cannot clear the loading indicator or report a stale error', async () => {
  render(<App />);
  const older = box('A.step', 40, 20);
  const newer = box('B.step', 12, 60);
  const first = holdRead(older);
  const second = holdRead(newer);
  upload(older);
  upload(newer);
  await waitFor(() => expect(newer.load).toHaveBeenCalled());
  await act(async () => { first.fail(new Error('Stale error')); });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  second.finish();
  await screen.findByText('Loaded B.step');
});

test('reloading the same filename recenters the selected plane on the new geometry', async () => {
  await loadFirstPart();
  fireEvent.click(screen.getByText('YZ', { selector: 'button' }));
  fireEvent.click(screen.getByText('Hide Cutting Plane'));
  upload(box('A.step', 12, 60));
  await screen.findByText('Position (0.0 to 12.0 mm)');
  expect(screen.getByRole('slider')).toHaveValue('6');
  expect(screen.getByText('Show Cutting Plane')).toBeInTheDocument();
  expect(exportSvg()).toBeDisabled();
});

test('changing the plane or failing to extract it clears the previous download', async () => {
  await loadFirstPart();
  fireEvent.click(screen.getByText('XZ', { selector: 'button' }));
  expect(exportSvg()).toBeDisabled();
  expect(screen.queryByTestId('profile-preview')).not.toBeInTheDocument();
  jest.mocked(sectionStepFile).mockRejectedValueOnce(new Error('No material at this plane.'));
  fireEvent.click(extract());
  await screen.findByText('No material at this plane.');
  expect(exportSvg()).toBeDisabled();
  expect(downloadSvg).not.toHaveBeenCalled();
});
