/** Downscales cover art so large embedded images never reach the UI. */
import { db } from '../../database/db';
import type { Artwork } from '../../types';
import { sha256, uid } from '../../utils/ids';

async function render(bitmap: ImageBitmap, max: number): Promise<{ blob: Blob; canvas: HTMLCanvasElement }> {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.86),
  );
  return { blob, canvas };
}

function dominantColor(source: HTMLCanvasElement): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, 8, 8);
  const { data } = ctx.getImageData(0, 0, 8, 8);
  let r = 0, g = 0, b = 0, total = 0;
  for (let i = 0; i < data.length; i += 4) {
    // Weight saturated pixels so greys do not wash the colour out.
    const w = 1 + Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    r += data[i]! * w; g += data[i + 1]! * w; b += data[i + 2]! * w; total += w;
  }
  return `${Math.round(r / total)} ${Math.round(g / total)} ${Math.round(b / total)}`;
}

/** Returns the artwork id, or null if the image cannot be decoded. */
export async function saveArtwork(image: Blob): Promise<string | null> {
  try {
    const bytes = await image.arrayBuffer();
    const id = (await sha256(bytes)) || uid();
    if (await db.artwork.get(id)) return id;
    const bitmap = await createImageBitmap(image);
    try {
      const full = await render(bitmap, 1000);
      const thumb = await render(bitmap, 320);
      const record: Artwork = { id, full: full.blob, thumb: thumb.blob, color: dominantColor(thumb.canvas) };
      await db.artwork.put(record);
      return id;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
