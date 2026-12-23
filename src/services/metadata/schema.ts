import { z } from 'zod';

const text = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : ''), z.string());
const int = (min: number, max: number) =>
  z.preprocess((v) => {
    const n = typeof v === 'string' ? parseInt(v, 10) : v;
    return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
  }, z.number().nullable());
const positive = z.preprocess(
  (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null),
  z.number().nullable(),
);

/** Tags come from untrusted files, so everything is bounded before it is stored. */
export const tagSchema = z.object({
  title: text(300),
  artist: text(300),
  album: text(300),
  albumArtist: text(300),
  genre: text(100),
  lyrics: text(20000),
  codec: text(60),
  year: int(1000, 3000),
  trackNo: int(1, 9999),
  discNo: int(1, 999),
  duration: positive,
  bitrate: positive,
  sampleRate: positive,
  lossless: z.preprocess((v) => v === true, z.boolean()),
});

export type Tags = z.infer<typeof tagSchema>;

/** Derive a title (and artist / track number) from names like "03 - Artist - Title.mp3". */
export function fromFileName(fileName: string): { title: string; artist: string; trackNo: number | null } {
  let base = fileName.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  let trackNo: number | null = null;
  const numbered = /^(\d{1,3})\s*[.\-)]\s*(.+)$/.exec(base) ?? /^(0\d)\s+(.+)$/.exec(base);
  if (numbered) { trackNo = Number(numbered[1]) || null; base = numbered[2]!; }
  const parts = base.split(/\s+[-–—]\s+/);
  const artist = parts.length > 1 ? parts.shift()! : '';
  return { title: parts.join(' - ') || fileName, artist, trackNo };
}
