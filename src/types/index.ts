export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNo: number | null;
  discNo: number | null;
  genre: string;
  year: number | null;
  duration: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  /** SHA-256 of the file bytes; empty when Web Crypto is unavailable. */
  contentHash: string;
  /** "idb:<id>" or "opfs:<id>" */
  storageRef: string;
  artworkId: string | null;
  lyrics: string;
  codec: string;
  bitrate: number | null;
  sampleRate: number | null;
  lossless: boolean;
  dateAdded: number;
  lastPlayed: number | null;
  playCount: number;
}

export interface Artwork {
  id: string;
  full: Blob;
  thumb: Blob;
  /** Dominant colour as "r g b", used for the player backdrop. */
  color: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  artworkId: string | null;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type EntityType = 'song' | 'album' | 'artist' | 'playlist';

export interface Favourite {
  /** `${entityType}:${entityId}` - the primary key makes duplicates impossible. */
  id: string;
  entityType: EntityType;
  entityId: string;
  createdAt: number;
}

export interface Recent {
  id: string;
  entityType: 'song' | 'album' | 'playlist' | 'artist';
  entityId: string;
  playedAt: number;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artworkId: string | null;
  year: number | null;
  trackIds: string[];
  duration: number;
  dateAdded: number;
}

export interface Artist {
  id: string;
  name: string;
  artworkId: string | null;
  albumIds: string[];
  trackIds: string[];
}

export type RepeatMode = 'off' | 'all' | 'one';

export type PlaybackStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export interface PlayContext {
  type: 'album' | 'playlist' | 'artist';
  id: string;
}
