import { parseBlob, selectCover } from 'music-metadata';
import { sha256 } from '../../utils/ids';
import { tagSchema, type Tags } from './schema';

export interface Analysis {
  tags: Tags;
  hash: string;
  picture: { data: Uint8Array; type: string } | null;
  parseFailed: boolean;
}

export async function analyse(file: Blob): Promise<Analysis> {
  const hash = await sha256(await file.arrayBuffer());
  try {
    const { common, format } = await parseBlob(file, { duration: true });
    const cover = selectCover(common.picture);
    const lyrics = common.lyrics
      ?.map((l) => l.text || l.syncText?.map((s) => s.text).join('\n') || '')
      .join('\n');
    return {
      hash,
      parseFailed: false,
      picture: cover ? { data: cover.data, type: cover.format } : null,
      tags: tagSchema.parse({
        title: common.title, artist: common.artist, album: common.album, albumArtist: common.albumArtist,
        genre: common.genres?.[0], year: common.year, trackNo: common.trackNumber, discNo: common.discNumber,
        lyrics, duration: format.duration, bitrate: format.bitrate, sampleRate: format.sampleRate,
        codec: format.codec ?? format.container, lossless: format.lossless,
      }),
    };
  } catch {
    // Unreadable tags are not fatal: the browser may still be able to play the file.
    return { hash, parseFailed: true, picture: null, tags: tagSchema.parse({}) };
  }
}
