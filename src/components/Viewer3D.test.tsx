import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { advance } from '@react-three/fiber';
import * as THREE from 'three';
import Viewer3D from './Viewer3D';
import { prepareScene } from '../../test/threeRenderer';
import { ProfileConfig } from '../types';
import { calculateBoundingBox } from '../utils/stepParser';

const boundingBox = calculateBoundingBox([
  { x: 22, y: 12, z: -30.5 }, { x: 26, y: 14, z: -29.5 },
]);
const config: ProfileConfig = {
  planeType: 'XY', normal: { x: 0, y: 0, z: 1 }, position: -29.75,
  origin: boundingBox.center, tolerance: 0.01, simplification: true,
};

function renderViewer() {
  const firstFrame = prepareScene();
  const geometry = new THREE.BoxGeometry(4, 2, 1);
  const plane = { ...config, visible: true };
  const props = { geometry, boundingBox, cuttingPlane: plane };
  const { rerender, unmount } = render(<Viewer3D {...props} renderMode="solid" />);
  return { ...firstFrame(), rerender, unmount, props };
}

test('OrbitControls zoom a rendered model, enforce camera limits and detach on unmount', () => {
  const { svg, canvas, camera, unmount } = renderViewer();
  expect(screen.getByTestId('3d-viewer')).toContainElement(canvas);
  expect(svg.info.render.faces).toBeGreaterThan(2); // More than the plane alone.
  const distance = camera.position.length();
  const projection = svg.domElement.innerHTML;
  fireEvent.wheel(canvas, { deltaY: -120 });
  advance(16);
  expect(camera.position.length()).toBeLessThan(distance);
  expect(svg.domElement.innerHTML).not.toBe(projection);
  camera.position.setLength(150);
  advance(32);
  expect(camera.position.length()).toBeCloseTo(100);
  camera.position.setLength(0.01);
  advance(48);
  expect(camera.position.length()).toBeCloseTo(0.1);
  unmount();
  fireEvent.wheel(canvas, { deltaY: 120 });
  expect(camera.position.length()).toBeCloseTo(0.1, 6);
});

test('dragging orbits at a fixed distance and eases to a stop on subsequent frames', () => {
  const { canvas, camera } = renderViewer();
  // jsdom has no pointer capture. Dispatch each event to the captured canvas.
  Object.defineProperty(canvas, 'clientHeight', { value: 600 });
  Object.assign(canvas, { setPointerCapture() {}, releasePointerCapture() {} });
  const pointer = (type: string, clientX: number) => fireEvent(canvas, Object.assign(
    new MouseEvent(type, { bubbles: true, clientX, clientY: 100 }), { pointerType: 'mouse', pointerId: 1 }
  ));
  const start = camera.position.clone();
  pointer('pointerdown', 100);
  pointer('pointermove', 220);
  pointer('pointerup', 220);
  const dragged = camera.position.clone();
  expect(dragged.angleTo(start)).toBeGreaterThan(0.01);
  advance(16);
  const drift = camera.position.angleTo(dragged);
  expect(drift).toBeGreaterThan(0.001);
  expect(drift).toBeLessThan(dragged.angleTo(start));
  expect(camera.position.length()).toBeCloseTo(start.length(), 6);
});

test('the cutting plane follows the selected axis and offset independently of the model material', () => {
  const { scene, rerender, props } = renderViewer();
  const { geometry, cuttingPlane: plane } = props;
  const meshes = () => scene.getObjectsByProperty('type', 'Mesh') as THREE.Mesh[];
  const model = () => meshes().find(mesh => mesh.geometry === geometry)!;
  expect(model().material).toMatchObject({ wireframe: false, transparent: false });
  // Standard positions are absolute. Custom offsets start at the model centre.
  for (const [planeType, x, y, z, position, offset] of [
    ['XY', 0, 0, 1, -29.75, 0.25], ['XZ', 0, 1, 0, 12.5, -0.5],
    ['YZ', 1, 0, 0, 25, 1], ['CUSTOM', 3, 4, 0, -0.25, -0.25],
  ] as const) {
    const cuttingPlane = { ...plane, planeType, normal: { x, y, z }, position };
    rerender(<Viewer3D {...props} cuttingPlane={cuttingPlane} renderMode="translucent" />);
    expect(model().material).toMatchObject({ transparent: true, opacity: 0.7 });
    const section = meshes().find(mesh => mesh.geometry instanceof THREE.PlaneGeometry)!;
    const normal = new THREE.Vector3(x, y, z).normalize();
    expect(section.getWorldDirection(new THREE.Vector3()).dot(normal)).toBeCloseTo(1);
    const local = model().worldToLocal(section.getWorldPosition(new THREE.Vector3()));
    expect(local.distanceTo(normal.multiplyScalar(offset))).toBeCloseTo(0, 6);
  }
  const invalid = { ...plane, planeType: 'CUSTOM' as const, normal: { x: 0, y: 0, z: 0 } };
  rerender(<Viewer3D {...props} cuttingPlane={invalid} renderMode="solid" />);
  expect(meshes()).toHaveLength(1);
  rerender(<Viewer3D {...props} cuttingPlane={{ ...plane, visible: false }} renderMode="wireframe" />);
  expect(meshes()).toHaveLength(1);
  expect(model().material).toMatchObject({ wireframe: true });
});

test('replacing and unmounting a model releases each geometry', () => {
  const { props, rerender, unmount } = renderViewer();
  const next = props.geometry.clone();
  const previousDisposed = jest.fn(), nextDisposed = jest.fn();
  props.geometry.addEventListener('dispose', previousDisposed);
  next.addEventListener('dispose', nextDisposed);
  rerender(<Viewer3D {...props} geometry={next} renderMode="solid" />);
  expect(previousDisposed).toHaveBeenCalledTimes(1);
  expect(nextDisposed).not.toHaveBeenCalled();
  unmount();
  expect(nextDisposed).toHaveBeenCalledTimes(1);
});
