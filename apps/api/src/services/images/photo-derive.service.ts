import { safeFetch, SafeFetchError } from '../net/safe-fetch.js'
import { changePhoto, PHOTO_MAX_BYTES, PhotoFileError, type PhotoChange } from './photo-file.js'
import { savePhoto, type SavedPhoto } from './photo-store.service.js'

/**
 * Images server (2026-12-24) — crop, turn, mirror or square a photo: the result is a new photo in the same library, a file
 * of its own at the photo store. The original is not touched.
 */

/** A library photo's own bytes, from its public address. */
export async function readPhotoBytes(url: string, maxBytes = PHOTO_MAX_BYTES): Promise<Buffer> {
  try { return (await safeFetch(url, { maxBytes, timeoutMs: 30_000, maxRedirects: 2 })).buffer } catch (error) {
    if (error instanceof SafeFetchError && error.reason === 'too_large') throw new PhotoFileError(`This photo is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413, 'TOO_BIG')
    throw new PhotoFileError(`The photo could not be read from where it is kept: ${error instanceof Error ? error.message : String(error)}`, 502, 'NOT_READ')
  }
}

const stem = (url: string, alt: string | null) => {
  const name = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '').replace(/\.[a-z0-9]{2,5}$/i, '')
  return (name || alt || 'photo').slice(0, 80)
}

export async function derivePhoto(source: { id: string; productId: string; url: string; alt: string | null; type: string; languageTag?: string | null }, change: PhotoChange,
  options: { type?: string; alt?: string | null; actorId?: string | null } = {}): Promise<SavedPhoto> {
  const { buffer, extension } = await changePhoto(await readPhotoBytes(source.url), change)
  // `force`: a changed copy looks like its original on purpose.
  return savePhoto({ productId: source.productId, buffer, fileName: `${stem(source.url, source.alt)}-edited.${extension}`, type: options.type ?? source.type,
    alt: options.alt !== undefined ? options.alt : source.alt, force: true, derivedFromImageId: source.id, ...(source.languageTag ? { languageTag: source.languageTag } : {}),
    source: 'derive', actorId: options.actorId ?? null })
}
