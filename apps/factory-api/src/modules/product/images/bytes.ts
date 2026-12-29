import type { FastifyRequest } from 'fastify'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { isPictureType } from '@nexus/factory-domain/product/images/rules'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { actorOf } from '../../../core/context'
import { startsShared } from '../../../core/only-tell'
import { KIND_RULES } from '../../../platform/files/rules'
import { readStoredFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { contextOf, filesCaller } from './store'

/**
 * A picture's bytes (B-W2b-236): `GET /product/pictures/:fileId` (office, product.styles.view over the style's company) —
 * only the file of a style's picture (a StyleImage names it) of a style the caller may see, AVAILABLE, a JPEG, PNG or WebP.
 * The section, the gallery and the lightbox draw it with a plain <img> (the session cookie goes along; no company header is
 * needed for a read). Read once from the store (one gateway `files.read` as the tenant's system holding files.read over the
 * style's company), then kept in this process and in the browser: a stored file never changes (a new picture is a new
 * file), so a gallery of sixty styles costs the store nothing after the first look — where a presigned address per
 * picture and per read would spend the store account's rate limit.
 */

const CACHE_BYTES = 64 * 1024 * 1024
const cache = new Map<string, { bytes: Buffer; contentType: string }>()
let cachedBytes = 0
/** PR-13: the reads on their way, by picture: the same picture asked again meanwhile waits for the same read (one store call). */
const reading = new Map<string, Promise<{ bytes: Buffer; contentType: string }>>()

/**
 * PR-13: how long a picture's read may wait for its turn in the store account's rate limit. A browser asks a page's pictures all at
 * once; out of tokens, each read waits for its own turn (the gateway's queue) and is drawn when it comes, where a job's read waits
 * the gateway's 2 s and retries later. PR-18: a wait this long queues in the account's WAIT LANE (gateway/limits.ts: ⅔ of the
 * account's burst and rate, so every other call on the store account keeps the rest), so on the default bucket a page of new
 * pictures is read 6 at once, then one every 1.5 s: 75 s holds a page of 50 (the last at ~65 s), and stays inside the proxies'
 * patience (Cloudflare's 100 s). A turn further away is still a 503 in words.
 */
export const PICTURE_TURN_WAIT_MS = 75_000

function remember(key: string, entry: { bytes: Buffer; contentType: string }) {
  const before = cache.get(key)
  if (before) {
    cache.delete(key)
    cachedBytes -= before.bytes.length
  }
  if (entry.bytes.length > CACHE_BYTES / 4) return entry
  cache.set(key, entry)
  cachedBytes += entry.bytes.length
  while (cachedBytes > CACHE_BYTES) {
    const [oldest, value] = cache.entries().next().value as [string, { bytes: Buffer }]
    cache.delete(oldest)
    cachedBytes -= value.bytes.length
  }
  return entry
}

/** Forget every kept picture (tests). */
export function forgetPictureBytes(): void {
  cache.clear()
  reading.clear()
  cachedBytes = 0
}

export async function pictureBytes(request: FastifyRequest, fileId: string): Promise<{ bytes: Buffer; contentType: string; name: string }> {
  const context = contextOf(request)
  const found = isUuid(fileId)
    ? await request.withClient(async (client) => {
        const picture = await client.styleImage.findFirst({ where: { fileId }, select: { styleId: true } })
        if (!picture) return null
        const style = await client.style.findUnique({ where: { id: picture.styleId }, select: { companyId: true, brandPartyId: true } })
        const file = await client.storedFile.findUnique({ where: { id: fileId }, select: { id: true, status: true, contentType: true, originalName: true, storeAccountId: true, storageKey: true, sizeBytes: true } })
        return style && file ? { companyId: style.companyId, partyId: style.brandPartyId, file } : null
      })
    : null
  if (!found || !can(actorOf(context), PRODUCT_STYLES_VIEW, { companyId: found.companyId, partyId: found.partyId }) || // B-PR-10: its brand too
    found.file.status !== 'AVAILABLE' || !isPictureType(found.file.contentType)) {
    throw new NotFoundError('Picture not found.', 'L’immagine non si trova.')
  }
  return storedPictureBytes(request, found)
}

/** A stored picture the caller was found to see, AVAILABLE and a picture type: from this process's cache, else read once from the store. */
export interface StoredPicture {
  readonly companyId: string | null
  readonly file: { readonly id: string; readonly contentType: string; readonly originalName: string; readonly storeAccountId: string; readonly storageKey: string; readonly sizeBytes: number }
}

/**
 * The bytes of a picture the caller's module has checked (B-W2b-247: a library colour's photo and a branding set's logo or
 * artwork reuse it): kept in this process; read through the gateway as the tenant's system holding files.read over the
 * file's company. A store refusal is a 503 in words, never a 500; no object under the key is a 404 (B-W2b-F56).
 */
export async function storedPictureBytes(request: FastifyRequest, found: StoredPicture): Promise<{ bytes: Buffer; contentType: string; name: string }> {
  const context = contextOf(request)
  const fileId = found.file.id
  const key = `${'tenantId' in context ? context.tenantId : ''}:${fileId}`
  const kept = cache.get(key)
  if (kept) return { ...remember(key, kept), name: found.file.originalName }
  let read = reading.get(key)
  if (!read) {
    // B-W2b-F56: through the files platform's one reader: no object under the key is 404 "missing from the store" (the screen
    // shows its placeholder), the store not answering stays 503 in words (try again). PR-13: it waits for its turn (above).
    read = readStoredFile(processFiles(), filesCaller(request, found.companyId, [FILES_READ]), found.file, Math.max(found.file.sizeBytes, KIND_RULES.PHOTO.maxBytes), {
      maxRateWaitMs: PICTURE_TURN_WAIT_MS,
    })
      .then((bytes) => remember(key, { bytes, contentType: found.file.contentType }))
    if (startsShared()) {
      read = read.finally(() => reading.delete(key))
      reading.set(key, read)
    }
  }
  return { ...(await read), name: found.file.originalName }
}
