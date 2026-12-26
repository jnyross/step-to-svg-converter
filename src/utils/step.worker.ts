/// <reference lib="webworker" />
import type { OpenCascade } from '../types/opencascade';
import type { StepRequest } from './stepClient';
import { stepInput, readSolid, previewMesh } from './stepSolid';
import { extractProfile } from './profileExtractor';

// Load the package's browser build as an asset, without bundling its Node
// entry points. Both assets are served locally and only requested on upload.
async function initialize(): Promise<OpenCascade> {
  const script = new URL('opencascade.js/dist/opencascade.wasm.js', import.meta.url);
  const binary = new URL('opencascade.js/dist/opencascade.wasm.wasm', import.meta.url);
  const module = await import(/* webpackIgnore: true */ script.href);
  return module.default({
    locateFile: () => binary.href,
    wasmMemory: new WebAssembly.Memory({ initial: 1024, maximum: 8192 }),
    print() {}, printErr() {}
  });
}

const worker = globalThis as unknown as DedicatedWorkerGlobalScope;
let kernel: OpenCascade | undefined;
let model: (ReturnType<typeof readSolid> & { id: string }) | undefined;

worker.onmessage = async ({ data: { id, source, config } }: MessageEvent<StepRequest>) => {
  try {
    if (!kernel || model?.id !== id) {
      const input = stepInput(new Uint8Array(await source.arrayBuffer()));
      if (!kernel) {
        try {
          kernel = await initialize();
        } catch {
          worker.postMessage({ error: 'Failed to load the STEP processor. Please retry.', fatal: true });
          return;
        }
      }
      model?.delete();
      model = undefined;
      model = { id, ...readSolid(kernel, input) };
    }
    if (config) {
      worker.postMessage({ result: extractProfile(kernel, model, config) });
    } else {
      const { boundingBox } = model;
      const { vertices, indices } = previewMesh(kernel, model);
      worker.postMessage({ result: { boundingBox, vertices, indices } }, [vertices.buffer, indices.buffer]);
    }
  } catch (error) {
    const fatal = !(error instanceof Error) || error.name !== 'Error';
    const message = fatal ? 'Unable to verify this STEP geometry. Try a simpler model.' : error.message;
    worker.postMessage({ error: message, fatal });
  }
};
