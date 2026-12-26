import { fireEvent } from '@testing-library/react';
import { advance } from '@react-three/fiber';
import type * as THREE from 'three';
import { SVGRenderer } from 'three/examples/jsm/renderers/SVGRenderer';

const originalObserver = window.ResizeObserver;
afterEach(() => {
  window.ResizeObserver = originalObserver;
  jest.restoreAllMocks();
});

export function prepareScene() {
  // jsdom has no layout or WebGL. Use Three's CPU renderer for the scene,
  // keeping Fiber's canvas as the event target for the real controls.
  window.ResizeObserver = class {
    observe(target: Element) {
      const bounds = { ...target.getBoundingClientRect(), width: 800, height: 600 };
      jest.spyOn(target, 'getBoundingClientRect').mockReturnValue(bounds);
    }
    unobserve() {}
    disconnect() {}
  };
  const svg = new SVGRenderer();
  const draw = jest.spyOn(svg, 'render');
  const renderer = jest.spyOn(jest.requireActual<typeof THREE>('three'), 'WebGLRenderer')
    .mockImplementation(({ canvas } = {}) => ({ ...svg, domElement: canvas } as unknown as THREE.WebGLRenderer));

  return function firstFrame() {
    fireEvent(window, new Event('resize'));
    advance(0);
    const [scene, camera] = draw.mock.calls[0];
    const canvas = renderer.mock.calls[0][0]?.canvas as HTMLCanvasElement;
    return { svg, scene, camera, canvas };
  };
}
