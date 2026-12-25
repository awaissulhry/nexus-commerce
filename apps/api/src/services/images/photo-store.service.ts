import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { deleteFromCloudinary, isCloudinaryConfigured, uploadBufferToCloudinary } from '../cloudinary.service.js'
import { publishListingEvent } from '../listing-events.service.js'
import { productEventService } from '../product-event.service.js'
import { DHASH256_NEAR_DUP_THRESHOLD, NEAR_DUP_HAMMING_THRESHOLD, aHashBuffer, dHash256Buffer, hammingHex, sha256Buffer } from './image-hash.service.js'
import { saveMediaFingerprint } from './media-fingerprint.service.js'
import { uploadDedupScope } from './media-plan-switch.js'
import { inspectPhotoFile, PhotoFileError, sizeWords, type PhotoFacts } from './photo-file.js'

/**
 * Images server (2026-12-24) — one photo into a product's library: the ONE way for the upload window, the old gallery, a
 * crop and "Replace everywhere". It says what is wrong with a file before it is stored, and it holds a lock for the same
 * file: two windows, or four uploads at the same time, that bring the same file store it once.
 *
 * The lock is a row (`MediaUpload.savingKey`, unique), not an open transaction: storing a photo takes seconds and no
 * database connection waits for it. A holder that died is let go after `LOCK_DEAD_MS`.
 */

const LOCK_DEAD_MS = 3 * 60_000
const LOCK_WAIT_MS = 90_000
const SHOPIFY_IMAGE_MAX = 20 * 1024 * 1024

export type LibraryPhoto = Awaited<ReturnType<typeof saveMediaFingerprint>>
export interface LookAlike { id: string; url: string; type: string; alt: string | null; width: number | null; height: number | null; aHash: number; dhash256: number }
export type SavedPhoto =
  | { kind: 'new'; image: LibraryPhoto; facts: PhotoFacts }
  /** The library holds this very file already: that photo is the answer. */
  | { kind: 'same'; image: LibraryPhoto; facts: PhotoFacts }
  /** It looks like a library photo: nothing is stored; the person decides (`force`). */
  | { kind: 'alike'; candidate: LookAlike; facts: PhotoFacts }

export interface SavePhotoInput {
  productId: string
  buffer: Buffer
  fileName: string
  type?: string
  alt?: string | null
  /** Store it although it looks like another photo. */
  force?: boolean
  derivedFromImageId?: string
  languageTag?: string
  source: string
  /** The upload record this file belongs to (else one is made for the lock and closed at once). */
  uploadId?: string
  actorId?: string | null
}

export async function familyRootOf(productId: string): Promise<string | null> {
  const product = await prisma.product.findFirst({ where: { id: productId }, select: { id: true, parentId: true } })
  return product ? product.parentId ?? product.id : null
}

/** Every screen of the family hears that its library changed (the page of the plan and the older ones). */
export function libraryChanged(rootId: string, productId: string, source: string, extra: Record<string, unknown> = {}) {
  publishListingEvent({ type: 'product.media.changed', productId: rootId, layer: 'LIBRARY', ts: Date.now() })
  void productEventService.emit({ aggregateId: productId, aggregateType: 'Product', eventType: 'IMAGES_UPDATED', data: { source, ...extra } })
}

const unique = (error: unknown) => (error as { code?: string })?.code === 'P2002'
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Runs `work` while this family's file is held by nobody else (see the head of this file). */
async function whileHeld<T>(row: { id: string }, key: string, work: () => Promise<T>): Promise<T> {
  const until = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try { await prisma.mediaUpload.update({ where: { id: row.id }, data: { savingKey: key } }); break } catch (error) {
      if (!unique(error)) throw error
      const holder = await prisma.mediaUpload.findFirst({ where: { savingKey: key }, select: { id: true, updatedAt: true } })
      if (holder && holder.updatedAt.getTime() < Date.now() - LOCK_DEAD_MS) {
        await prisma.mediaUpload.updateMany({ where: { id: holder.id, savingKey: key }, data: { savingKey: null, state: 'FAILED', message: 'Nexus stopped while it saved this file. Try again.' } })
        continue
      }
      if (Date.now() > until) throw new PhotoFileError('This file is being saved in another window. Try again in a minute.', 409, 'BUSY')
      await pause(holder ? 300 : 20)
    }
  }
  try { return await work() } finally {
    await prisma.mediaUpload.updateMany({ where: { id: row.id, savingKey: key }, data: { savingKey: null } })
      .catch(error => logger.warn('photo upload lock was not released', { uploadId: row.id, error: String(error) }))
  }
}

async function fingerprint(buffer: Buffer) {
  try { return { perceptualHash: await aHashBuffer(buffer), dhash256: await dHash256Buffer(buffer) } } catch { return { perceptualHash: null, dhash256: null } }
}

/** The closest library photo by the upload gate's calibrated rule (both hashes agree), or null. */
async function lookAlikeOf(scope: string[], hashes: { perceptualHash: string | null; dhash256: string | null }): Promise<LookAlike | null> {
  if (!hashes.perceptualHash || !hashes.dhash256) return null
  const rows = await prisma.productImage.findMany({ where: { productId: { in: scope }, perceptualHash: { not: null }, dhash256: { not: null } },
    select: { id: true, url: true, type: true, alt: true, perceptualHash: true, dhash256: true, width: true, height: true } })
  let best: LookAlike | null = null
  for (const row of rows) {
    const a = hammingHex(row.perceptualHash!, hashes.perceptualHash)
    if (a > NEAR_DUP_HAMMING_THRESHOLD) continue
    const d = hammingHex(row.dhash256!, hashes.dhash256)
    if (d > DHASH256_NEAR_DUP_THRESHOLD || (best && d >= best.dhash256)) continue
    best = { id: row.id, url: row.url, type: row.type, alt: row.alt, width: row.width, height: row.height, aHash: a, dhash256: d }
  }
  return best
}

/** The bytes at the business's photo store (its Shopify store when one is connected, else Cloudinary) and the library row. */
async function store(input: SavePhotoInput, facts: PhotoFacts, hashes: { contentHash: string; perceptualHash: string | null; dhash256: string | null }): Promise<{ image: LibraryPhoto; reused: boolean }> {
  const extra = { ...(input.derivedFromImageId ? { derivedFromImageId: input.derivedFromImageId } : {}), ...(input.languageTag ? { languageTag: input.languageTag } : {}),
    // The name of an uploaded file, apart from the alt text: a file's name is never sent to a shop as the photo's words.
    ...(input.source === 'upload' ? { fileName: input.fileName.slice(0, 300) } : {}) }
  const { defaultShopifyMediaAccount, uploadReadyShopifyAsset, attachShopifyImage, ShopifyMediaError } = await import('../shopify/media-library.service.js')
  let accountId: string | null
  try {
    accountId = await defaultShopifyMediaAccount()
    if (accountId) {
      if (facts.bytes > SHOPIFY_IMAGE_MAX) throw new PhotoFileError(`This file is ${sizeWords(facts.bytes)}. Your Shopify store keeps the photos, and it takes up to 20 MB for one photo. Save it smaller, then try again.`, 413, 'TOO_BIG')
      const { asset } = await uploadReadyShopifyAsset(accountId, input.buffer, input.fileName)
      const result = await attachShopifyImage(input.productId, asset, input.type ?? 'ALT', input.alt)
      const image = await saveMediaFingerprint(result.image.id, hashes)
      if (Object.keys(extra).length && !result.reused) return { image: await prisma.productImage.update({ where: { id: image.id }, data: extra }), reused: false }
      return { image, reused: result.reused }
    }
  } catch (error) {
    if (error instanceof ShopifyMediaError) throw new PhotoFileError(error.message, error.statusCode, 'STORE')
    throw error
  }
  if (!isCloudinaryConfigured()) throw new PhotoFileError('Connect a Shopify store or configure Cloudinary to upload images.', 503, 'NO_STORE')
  const stored = await uploadBufferToCloudinary(input.buffer, { folder: `product-images/${input.productId}` })
  const last = await prisma.productImage.aggregate({ where: { productId: input.productId }, _max: { sortOrder: true } })
  try {
    return { reused: false, image: await prisma.productImage.create({ data: { productId: input.productId, url: stored.url, publicId: stored.publicId, type: input.type ?? 'ALT', alt: input.alt ?? null,
      sortOrder: (last._max.sortOrder ?? -1) + 1, width: stored.width, height: stored.height, fileSize: stored.bytes, mimeType: facts.mimeType, ...hashes, ...extra } }) }
  } catch (error) {
    // The row was not written: do not keep a file that nothing shows.
    void deleteFromCloudinary(stored.publicId, 'image').catch(() => undefined)
    throw error
  }
}

/**
 * Saves one photo. It goes on when the browser closes after the file arrived; a photo that was stored stays in the
 * library. Throws `PhotoFileError` with the reason for a person.
 */
export async function savePhoto(input: SavePhotoInput): Promise<SavedPhoto> {
  const facts = await inspectPhotoFile(input.buffer)
  const rootId = await familyRootOf(input.productId)
  if (!rootId) throw new PhotoFileError('This product is not available any more.', 404, 'PRODUCT_NOT_FOUND')
  const contentHash = sha256Buffer(input.buffer)
  const row = input.uploadId ? { id: input.uploadId } : await prisma.mediaUpload.create({ data: { productId: rootId, fileName: input.fileName.slice(0, 300), fileSize: input.buffer.length, contentHash,
    state: 'SAVING', actorId: input.actorId ?? null, closedAt: new Date() }, select: { id: true } })
  const answer = await whileHeld(row, `${rootId}:${contentHash}`, async (): Promise<SavedPhoto> => {
    const scope = await uploadDedupScope(input.productId)
    const exact = await prisma.productImage.findFirst({ where: { productId: { in: scope }, contentHash } })
    if (exact) return { kind: 'same', image: exact, facts }
    const hashes = await fingerprint(input.buffer)
    if (!input.force) {
      const candidate = await lookAlikeOf(scope, hashes)
      if (candidate) return { kind: 'alike', candidate, facts }
    }
    const { image, reused } = await store(input, facts, { contentHash, ...hashes })
    return { kind: reused ? 'same' : 'new', image, facts }
  }).catch(async error => {
    if (!input.uploadId) await prisma.mediaUpload.updateMany({ where: { id: row.id }, data: { state: 'FAILED', message: error instanceof PhotoFileError ? error.message : 'Not saved.' } }).catch(() => undefined)
    throw error
  })
  if (!input.uploadId) await prisma.mediaUpload.updateMany({ where: { id: row.id }, data: answer.kind === 'alike' ? { state: 'LOOKS_ALIKE', candidateId: answer.candidate.id }
    : { state: answer.kind === 'new' ? 'READY' : 'SAME', assetId: answer.image.id } })
  if (answer.kind === 'new') libraryChanged(rootId, input.productId, input.source, { imageId: answer.image.id, type: input.type ?? 'ALT' })
  return answer
}
