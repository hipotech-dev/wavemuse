import { analyse } from './parse';

const scope = self as unknown as {
  onmessage: (e: MessageEvent<{ id: number; file: Blob }>) => void;
  postMessage: (m: unknown) => void;
};

scope.onmessage = async ({ data }) => {
  try {
    scope.postMessage({ id: data.id, result: await analyse(data.file) });
  } catch (error) {
    scope.postMessage({ id: data.id, error: String(error) });
  }
};
