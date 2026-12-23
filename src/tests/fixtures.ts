import type { Track } from '../types';

export function track(id: string, over: Partial<Track> = {}): Track {
  return {
    id, title: `Title ${id}`, artist: 'Artist', album: 'Album', albumArtist: '', trackNo: null, discNo: null,
    genre: '', year: null, duration: 100, fileName: `${id}.mp3`, mimeType: 'audio/mpeg', fileSize: 10,
    contentHash: id, storageRef: `idb:${id}`, artworkId: null, lyrics: '', codec: '', bitrate: null,
    sampleRate: null, lossless: false, dateAdded: 1, lastPlayed: null, playCount: 0, ...over,
  };
}

/** A real, playable PCM WAV file. */
export function wav(seconds = 1, freq = 440, rate = 8000): Uint8Array {
  const samples = Math.round(seconds * rate);
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.sin((i / rate) * freq * 2 * Math.PI) * 8000, true);
  return new Uint8Array(view.buffer);
}
