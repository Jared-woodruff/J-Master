// What the open song's own file says about it, next to what was typed. A
// name typed by hand stays for every song that follows; one that came out of
// a file goes with that file, and the next song brings its own.
import type { SongTags } from '../audio/tags';

export interface CoverArt {
  mime: string;
  data: Uint8Array;
  width: number;
  height: number;
  name: string;
  /** It came with the song: the next song brings its own, or none. */
  ofFile?: true;
}

/** What was taken from the file. A field typed over is no longer the file's. */
export interface FromFile { title?: string; artist?: string; album?: string }
type Fields = { artist: string; album: string };
export const FILE_FIELDS = ['artist', 'album'] as const;

const ofFile = (meta: Fields, from: FromFile, key: (typeof FILE_FIELDS)[number]): boolean => !!meta[key] && meta[key] === from[key];

/** The details that hold for every song: those the open one's file brought are left out. */
export function typedMeta<T extends Fields>(meta: T, from: FromFile): T {
  const out = { ...meta };
  for (const key of FILE_FIELDS) if (ofFile(meta, from, key)) out[key] = '';
  return out;
}
export const typedCover = (cover: CoverArt | null): CoverArt | null => (cover?.ofFile ? null : cover);

/** The details for another song: what was typed, and for the rest what its own file says. */
export function metaWith<T extends Fields>(meta: T, from: FromFile, tags: SongTags): { meta: T; fromFile: FromFile } {
  const out = typedMeta(meta, from), fromFile: FromFile = { title: tags.title };
  for (const key of FILE_FIELDS) {
    const said = tags[key];
    if (!out[key] && said) { out[key] = said; fromFile[key] = said; }
  }
  return { meta: out, fromFile };
}

/** Which details a project keeps as the song's own, and those read back. */
export const fileFieldsOf = (meta: Fields, from: FromFile): string[] => FILE_FIELDS.filter((key) => ofFile(meta, from, key));
export function fromFileOf(meta: Fields, saved: unknown): FromFile {
  const out: FromFile = {};
  for (const key of FILE_FIELDS) if (Array.isArray(saved) && saved.includes(key) && meta[key]) out[key] = meta[key];
  return out;
}

/** A picture as every player shows it: a JPEG no larger than 1000 pixels. */
export async function coverFrom(picture: Blob, name: string): Promise<CoverArt> {
  const bmp = await createImageBitmap(picture);
  const scale = Math.min(1, 1000 / Math.max(bmp.width, bmp.height));
  const width = Math.max(1, Math.round(bmp.width * scale)), height = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('encode failed');
  return { mime: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()), width, height, name };
}

/** The picture in a song's file; null when there is none, or none that can be read. */
export async function coverOf(tags: SongTags): Promise<CoverArt | null> {
  if (!tags.picture) return null;
  try {
    return { ...await coverFrom(new Blob([tags.picture.data as Uint8Array<ArrayBuffer>], { type: tags.picture.mime }), 'The cover in the song’s file'), ofFile: true };
  } catch {
    return null;
  }
}
