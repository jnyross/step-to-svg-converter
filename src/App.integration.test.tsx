import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getRootState } from '@react-three/fiber';
import * as THREE from 'three';
import { readFileSync } from 'fs';
import { Blob, resolveObjectURL } from 'buffer';
import { URL as NodeURL } from 'url';
import { MessageChannel } from 'worker_threads';
import { TextDecoder, TextEncoder } from 'util';
import App from './App';
import { parseStepFile } from './utils/stepClient';
import { expectCircularGuide } from '../test/svgGuide';
import { prepareScene } from '../test/threeRenderer';

// jsdom has no Worker. Run the production handler in this process, using
// actual message ports for structured cloning and transfer of the mesh.
let terminateWorker: (() => void) | undefined;
const transferred: ArrayBuffer[] = [];
class LocalWorker {
  constructor({ href }: URL) {
    const { port1, port2 } = new MessageChannel();
    terminateWorker = () => { port1.close(); port2.close(); terminateWorker = undefined; };
    require(href);
    const scope = globalThis as unknown as DedicatedWorkerGlobalScope;
    Object.assign(scope, {
      postMessage(data: unknown, buffers: ArrayBuffer[] = []) {
        port2.postMessage(data, buffers);
        transferred.push(...buffers);
      },
    });
    port2.on('message', data => scope.onmessage!({ data } as MessageEvent));
    return Object.assign(port1, { terminate: terminateWorker });
  }
}

// Ensure Emscripten loads the actual WASM file from disk via Node.
Object.assign(globalThis, { Worker: LocalWorker, TextDecoder, TextEncoder, Blob, URL: NodeURL, fetch: undefined });
afterAll(() => terminateWorker?.());

function file(name: string, data: string) {
  return Object.assign(new Blob([data], { type: 'application/step' }), { name }) as unknown as File;
}
const pair = readFileSync('cypress/fixtures/pair.step', 'utf8');
const part = file('pair.step', pair);

function drop(source: File) {
  fireEvent.drop(screen.getByTestId('file-upload'), { dataTransfer: { files: [source], types: ['Files'] } });
}

test('loads a real solid, renders its transferred mesh and downloads only an intersecting section', async () => {
  const firstFrame = prepareScene();
  render(<App />);
  const wasm = globalThis.WebAssembly;
  try {
    Object.assign(globalThis, { WebAssembly: undefined });
    drop(file('truncated.step', pair.replace('END-ISO-10303-21;', '')));
    await screen.findByText(/Invalid STEP file format/, {}, { timeout: 10000 });
    expect(terminateWorker).toBeDefined();
    drop(part);
    await screen.findByText(/Failed to load the STEP processor/, {}, { timeout: 60000 });
    expect(terminateWorker).toBeUndefined();
    expect(screen.queryByTestId('3d-viewer')).not.toBeInTheDocument();
  } finally {
    Object.assign(globalThis, { WebAssembly: wasm });
  }

  drop(part);
  await screen.findByText('Loaded pair.step', {}, { timeout: 60000 });
  expect(transferred.map(buffer => buffer.byteLength)).toEqual([0, 0]);
  const { scene, camera, canvas, svg } = firstFrame();
  // OrbitControls handles wheel events synchronously. A single SVG frame
  // is enough to check the imported mesh while later requests run.
  act(() => { getRootState(scene)?.setFrameloop('never'); });
  expect(svg.info.render.faces).toBeGreaterThan(2);
  const meshes = scene.getObjectsByProperty('type', 'Mesh') as THREE.Mesh[];
  const model = meshes.find(mesh => !(mesh.geometry instanceof THREE.PlaneGeometry))!;
  const positions = model.geometry.getAttribute('position');
  expect(positions.count).toBeGreaterThan(0);
  expect(model.geometry.getAttribute('normal').count).toBe(positions.count);
  expect(model.geometry.index!.count).toBeGreaterThan(0);
  expect(model.geometry.index!.count % 3).toBe(0);
  const distance = camera.position.length();
  fireEvent.wheel(canvas, { deltaY: -120 });
  expect(camera.position.length()).toBeLessThan(distance);

  fireEvent.click(screen.getByText('YZ'));
  fireEvent.click(screen.getByText('Extract Profile'));
  await screen.findByText(/No material/, {}, { timeout: 10000 });
  expect(screen.getByText('Export SVG')).toBeDisabled();
  // A complete exchange with invalid units makes the worker discard its cached model.
  drop(file('bad-units.step', pair.replace('.METRE.', '.GRAM.')));
  await screen.findByText(/length unit/, {}, { timeout: 10000 });
  expect(screen.getByText('Loaded pair.step')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Plane position (mm)'), { target: { value: '-12' } });
  fireEvent.click(screen.getByText('Extract Profile'));
  const preview = await screen.findByTestId('profile-preview', {}, { timeout: 10000 });
  expect(preview).toHaveTextContent('12.000 × 12.000 mm');
  expect(preview).toHaveTextContent('Area 113.097 mm²'); // π × 6²

  let link!: HTMLAnchorElement;
  let blob: Blob | undefined;
  function capture(event: MouseEvent) {
    if (!(event.target instanceof HTMLAnchorElement)) return;
    event.preventDefault();
    link = event.target;
    blob = resolveObjectURL(link.href);
  }
  document.addEventListener('click', capture);
  try {
    fireEvent.click(screen.getByText('Export SVG'));
    await waitFor(() => expect(blob).toBeDefined());
  } finally {
    document.removeEventListener('click', capture);
  }
  expect(link.download).toBe('pair_profile.svg');
  expect(link.isConnected).toBe(false);
  expect(resolveObjectURL(link.href)).toBeUndefined();
  expect(blob?.type).toMatch(/^image\/svg\+xml/);
  expectCircularGuide(await blob!.text(), 6);
}, 120000);

test('rejects oversized inputs before posting bytes', async () => {
  const huge = Object.defineProperty(file('huge.step', ''), 'size', { value: 100 * 1024 * 1024 + 1 });
  await expect(parseStepFile(huge)).rejects.toThrow(/100MB/);
});

test('reports a structured clone failure when posting a proxied file', async () => {
  await expect(parseStepFile(new Proxy(part, {}))).rejects.toThrow(/Failed to send/);
});

test('superseding and timeout both reject outstanding work', async () => {
  jest.useFakeTimers();
  try {
    const first = parseStepFile(part);
    const next = parseStepFile(part);
    jest.advanceTimersByTime(60000);
    await expect(first).rejects.toThrow(/superseded/);
    await expect(next).rejects.toThrow(/timed out/);
  } finally {
    jest.useRealTimers();
  }
});
