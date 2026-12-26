import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_SVG_CONFIG, ProfileConfig } from '../types';
import { calculateBoundingBox } from '../utils/stepParser';
import ExportPanel from './ExportPanel';
import FileUpload from './FileUpload';
import ProfilePanel from './ProfilePanel';

afterEach(() => { jest.restoreAllMocks(); });

test('only a single STEP file within the size limit reaches the uploader', async () => {
  const upload = jest.fn();
  const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
  const { rerender } = render(<FileUpload onFileUpload={upload} />);
  const target = screen.getByTestId('file-upload');
  const file = (name: string, size: number) => Object.defineProperty(
    new File([], name, { type: 'application/step' }), 'size', { value: size }
  );
  const drop = (...files: File[]) => ({ dataTransfer: { files, types: ['Files'] } });
  const limit = 100 * 1024 * 1024;
  const accepted = file('part.STP', limit);
  fireEvent.dragEnter(target, drop(accepted));
  expect(await screen.findByText('Drop the STEP file here')).toBeInTheDocument();
  async function reject(message: RegExp, ...files: File[]) {
    alert.mockClear();
    fireEvent.drop(target, drop(...files));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringMatching(message)));
    expect(upload).not.toHaveBeenCalled();
  }
  await reject(/one STEP file/, accepted, file('extra.step', 1));
  expect(screen.getByText('Drag & drop STEP file here')).toBeInTheDocument();
  await reject(/100MB/, file('part.step', limit + 1));
  await reject(/\.step or \.stp/, file('part.txt', 1));
  await reject(/STEP/, new File(['notes'], 'notes.txt', { type: 'text/plain' }));

  fireEvent.drop(target, drop(accepted));
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  expect(upload.mock.calls[0][0]).toBe(accepted);
  rerender(<FileUpload onFileUpload={upload} disabled />);
  expect(target).not.toHaveAttribute('tabindex');
});

function choose(current: string, next: string) {
  fireEvent.mouseDown(screen.getByText(current));
  fireEvent.click(screen.getByRole('option', { name: next }));
}

function enter(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value: '' } });
  expect(field).toHaveValue(null);
  fireEvent.change(field, { target: { value } });
}

test('axis changes recenter on the part and custom extraction uses the edited normal and offset', () => {
  const box = calculateBoundingBox([{ x: -30, y: 1, z: 5 }, { x: 10, y: 7, z: 25 }]);
  const extract = jest.fn();
  function Panel() {
    const [config, setConfig] = useState<ProfileConfig>({
      planeType: 'XY', normal: { x: 0, y: 0, z: 1 }, origin: box.center,
      position: 15, tolerance: 0.01, simplification: true,
    });
    const [visible, setVisible] = useState(true);
    return <ProfilePanel config={config} onConfigChange={setConfig} boundingBox={box}
      onExtractProfile={() => extract(config)} showCuttingPlane={visible}
      onToggleCuttingPlane={() => setVisible(!visible)} />;
  }
  render(<Panel />);
  const slider = screen.getByRole('slider');
  for (const [axis, min, center, max] of [['XZ', '1', '4', '7'], ['YZ', '-30', '-10', '10'], ['XY', '5', '15', '25']]) {
    fireEvent.click(screen.getByText(axis));
    expect(slider).toHaveAttribute('min', min);
    expect(slider).toHaveValue(center);
    expect(slider).toHaveAttribute('max', max);
  }
  fireEvent.click(screen.getByTestId('RemoveIcon'));
  expect(slider).toHaveValue('5');
  fireEvent.click(screen.getByTestId('AddIcon'));
  expect(slider).toHaveValue('15');
  fireEvent.change(slider, { target: { value: '12.5' } });
  const position = screen.getByRole('spinbutton', { name: 'Plane position (mm)' });
  expect(position).toHaveValue(12.5);
  fireEvent.click(screen.getByRole('button', { name: 'Custom plane' }));
  expect(slider).toHaveValue('0');
  enter(position, '-1.5');
  enter(screen.getByLabelText('X'), '0.6');
  enter(screen.getByLabelText('Y'), '0.8');
  enter(screen.getByLabelText('Z'), '0.1');
  enter(screen.getByLabelText('Tolerance (mm)'), '0.03');
  choose('Enabled', 'Disabled');
  fireEvent.click(screen.getByText('Hide Cutting Plane'));
  expect(screen.getByText('Show Cutting Plane')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Extract Profile'));
  expect(extract).toHaveBeenCalledWith({
    planeType: 'CUSTOM', position: -1.5, origin: { x: -10, y: 4, z: 15 },
    normal: { x: 0.6, y: 0.8, z: 0.1 }, tolerance: 0.03, simplification: false,
  });
});

test('export settings retain edits until reset, without enabling an empty export', () => {
  const update = jest.fn();
  function Panel() {
    const [config, setConfig] = useState(DEFAULT_SVG_CONFIG);
    return <ExportPanel config={config} onConfigChange={next => { update(next); setConfig(next); }}
      profiles={[]} isExporting={false} onExport={jest.fn()} />;
  }
  render(<Panel />);
  choose('Millimeters', 'Inches');
  enter(screen.getByLabelText('Scale'), '1.5');
  fireEvent.click(screen.getByText('Settings'));
  enter(screen.getByLabelText('Line Weight (mm)'), '0.4');
  enter(screen.getByLabelText('Precision (decimal places)'), '5');
  choose('Yes', 'No');
  expect(update).toHaveBeenLastCalledWith({
    ...DEFAULT_SVG_CONFIG, units: 'inches', scale: 1.5, precision: 5, lineWeight: 0.4, includeMetadata: false,
  });
  fireEvent.click(screen.getByText('Reset Defaults'));
  expect(update).toHaveBeenLastCalledWith(DEFAULT_SVG_CONFIG);
  fireEvent.click(screen.getByText('Close'));
  expect(screen.queryByText('Export Settings')).not.toBeInTheDocument();
  expect(screen.getByText('Export SVG')).toBeDisabled();
});
