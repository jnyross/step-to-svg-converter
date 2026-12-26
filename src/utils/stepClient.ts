import { BufferAttribute, BufferGeometry } from 'three';
import type { BoundingBox, ExtractedProfile, ProfileConfig, StepFile } from '../types';

export interface StepRequest {
  id: string;
  source: File;
  config?: ProfileConfig;
}
interface Preview {
  boundingBox: BoundingBox;
  vertices: Float32Array;
  indices: Uint32Array;
}

let nextId = 0;
let worker: Worker | undefined;
let cancel: (() => void) | undefined;

// Only one CAD operation can be active. Terminating a wedged worker also
// releases its entire WASM heap. A retry can reload the same immutable File.
function request<T>(message: StepRequest): Promise<T> {
  cancel?.();
  const active = worker ??= new Worker(new URL('./step.worker.ts', import.meta.url));
  return new Promise((resolve, reject) => {
    function finish() {
      clearTimeout(timer);
      cancel = undefined;
      active.onmessage = active.onerror = active.onmessageerror = null;
    }
    function stop(reason: string) {
      finish();
      active.terminate();
      worker = undefined;
      reject(new Error(reason));
    }
    const timer = setTimeout(() => stop('STEP processing timed out. Try a simpler model.'), 60000);
    cancel = () => stop('STEP request superseded.');
    active.onerror = active.onmessageerror = () => stop('STEP processing failed. Reload the file or try a simpler model.');
    active.onmessage = ({ data }) => {
      if (data.fatal) return stop(data.error);
      finish();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    try {
      active.postMessage(message);
    } catch {
      stop('Failed to send the STEP file for processing.');
    }
  });
}

export async function parseStepFile(source: File): Promise<StepFile> {
  if (source.size > 100 * 1024 * 1024) throw new Error('File size exceeds 100MB limit');
  const id = String(++nextId);
  const { boundingBox, vertices, indices } = await request<Preview>({ id, source });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(vertices, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return { id, filename: source.name, source, geometry, boundingBox };
}

export function sectionStepFile({ id, source }: StepFile, config: ProfileConfig) {
  return request<ExtractedProfile>({ id, source, config });
}
