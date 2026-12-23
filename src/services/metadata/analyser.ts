/** Runs hashing and tag parsing off the main thread, with a main-thread fallback. */
import type { Analysis } from './parse';

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const waiting = new Map<number, { resolve: (a: Analysis) => void; reject: (e: Error) => void }>();

const inline = async (file: Blob) => (await import('./parse')).analyse(file);

function reset(reason: string): void {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error(reason));
  waiting.clear();
}

export function analyseFile(file: Blob): Promise<Analysis> {
  if (broken || typeof Worker === 'undefined') return inline(file);
  try {
    if (!worker) {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) w?.reject(new Error(data.error));
        else w?.resolve(data.result);
      };
      worker.onerror = () => { broken = true; reset('worker failed'); };
    }
    const id = ++seq;
    const promise = new Promise<Analysis>((resolve, reject) => waiting.set(id, { resolve, reject }));
    worker.postMessage({ id, file });
    return promise.catch(() => inline(file));
  } catch {
    broken = true;
    return inline(file);
  }
}
