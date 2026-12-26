import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App';
import { downloadSvg } from './utils/svgExporter';

// Load the real lazy modules before timing interactions with the file reads.
import './utils/stepParser';
import './utils/profileExtractor';

// jsdom has no WebGL or native downloads.
jest.mock('./components/Viewer3D', () => () => null);
jest.mock('./utils/svgExporter', () => ({ downloadSvg: jest.fn() }));

function box(name: string, width: number, z: number) {
  const content = `ISO-10303-21;
    HEADER;
    FILE_DESCRIPTION(('Box'),'2;1');
    FILE_NAME('box');
    FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
    ENDSEC;
    DATA;
    #1=CARTESIAN_POINT('',(0,0,${z - 5}));
    #2=CARTESIAN_POINT('',(${width},10,${z + 5}));
    ENDSEC;
    END-ISO-10303-21;`;
  return Object.assign(new File([content], name, { type: 'application/step' }), {
    content,
    text: jest.fn(async () => content),
  });
}

function upload(file: File) {
  fireEvent.drop(screen.getByTestId('file-upload'), {
    dataTransfer: { files: [file], types: ['Files'] },
  });
}

function holdRead(file: ReturnType<typeof box>) {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  file.text.mockReturnValueOnce(new Promise((resolve, reject) => {
    finish = () => resolve(file.content);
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
  invalid.text.mockResolvedValueOnce('');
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
  await screen.findByText('2 profiles ready');

  upload(box('B.stp', 12, 60));
  await screen.findByText('Position (55.0 to 65.0 mm)');
  expect(screen.getByText('0 profiles ready')).toBeInTheDocument();
  expect(exportSvg()).toBeDisabled();
  expect(screen.getByText('Loaded B.stp')).toBeInTheDocument();
  fireEvent.click(extract());
  await screen.findByText('1 profile ready');
  await checkDownload('B.stp', 12);
});

test.each([1, 2])('pending or failed read %i cannot relabel the loaded part', async read => {
  await loadFirstPart();
  const next = box('B.step', 12, 60);
  if (read === 2) next.text.mockResolvedValueOnce(next.content);
  const blocked = holdRead(next);
  upload(next);
  await waitFor(() => expect(next.text).toHaveBeenCalledTimes(read));
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  expect(extract()).toBeDisabled();
  expect(exportSvg()).toBeDisabled();

  blocked.fail(new Error('Read failed'));
  await screen.findByText('Read failed');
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
  expect(older.text).toHaveBeenCalledTimes(1);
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
  await waitFor(() => expect(newer.text).toHaveBeenCalled());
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
