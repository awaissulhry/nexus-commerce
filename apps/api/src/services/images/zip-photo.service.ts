import { createHash } from 'node:crypto'
import prisma from '../../db.js'
import { fetchCatalogSource } from '../pim/catalog-source-fetch.js'
import { toAmazonJpeg, type JpegProfile } from './amazon-jpeg.js'
import { PHOTO_MAX_BYTES } from './photo-file.js'
import { crcOf } from './zip-stream.js'

/**
 * Images server (2026-12-24) — each photo of an Amazon ZIP is looked at (and, when it must be, made smaller) ONE time and
 * kept (`MediaZipPhoto`). A good JPEG is only measured: its bytes come from the photo store at the download. A copy's
 * bytes are kept here. So the size of a ZIP is known before the download, and the second ZIP costs nothing.
 */

export interface ZipPhoto { sourceKey: string; url: string; state: string; asIs: boolean; bytes: number | null; width: number | null; height: number | null; sourceBytes: number | null; sourceWidth: number | null; sourceHeight: number | null; crc32: string | null; error: string | null }
const FACTS = { sourceKey: true, sourceUrl: true, state: true, asIs: true, bytes: true, width: true, height: true, sourceBytes: true, sourceWidth: true, sourceHeight: true, crc32: true, error: true } as const
export const zipPhotoKey = (url: string, profile: JpegProfile) => createHash('sha256').update(`${profile}\n${url}`).digest('hex')
/** A photo that could not be read is tried again after this long (the photo store may have been away). */
const FAILED_AGAIN_MS = 30_000
export const ZIP_PHOTOS_AT_ONCE = 4

/** What is known of these photos, without reading any of them. */
export async function knownZipPhotos(urls: readonly string[], profile: JpegProfile): Promise<Map<string, ZipPhoto>> {
  const keys = [...new Set(urls)].map(url => zipPhotoKey(url, profile))
  const rows = keys.length ? await prisma.mediaZipPhoto.findMany({ where: { sourceKey: { in: keys } }, select: FACTS }) : []
  return new Map(rows.map(({ sourceUrl, ...row }) => [sourceUrl, { ...row, url: sourceUrl }]))
}

async function make(url: string, profile: JpegProfile) {
  const sourceKey = zipPhotoKey(url, profile)
  const data = await (async () => {
    const { buffer } = await fetchCatalogSource(url, PHOTO_MAX_BYTES)
    const jpeg = await toAmazonJpeg(buffer, profile)
    return { state: 'READY', asIs: jpeg.asIs, bytes: jpeg.buffer.length, width: jpeg.width, height: jpeg.height, sourceBytes: jpeg.source.bytes, sourceWidth: jpeg.source.width, sourceHeight: jpeg.source.height,
      crc32: crcOf(jpeg.buffer), data: jpeg.asIs ? null : new Uint8Array(jpeg.buffer), error: null }
  })().catch((error: unknown) => ({ state: 'FAILED', error: (error instanceof Error ? error.message : '').trim() || 'Image download failed.', data: null, asIs: false }))
  // Two ZIPs of one family may make the same photo at the same moment: the last one stands, both are the same bytes.
  if (!(await prisma.mediaZipPhoto.updateMany({ where: { sourceKey }, data })).count)
    await prisma.mediaZipPhoto.create({ data: { sourceKey, sourceUrl: url, profile, ...data } }).catch(async error => {
      if ((error as { code?: string }).code !== 'P2002') throw error
      await prisma.mediaZipPhoto.updateMany({ where: { sourceKey }, data })
    })
}

/**
 * Makes the photos that are not ready yet, four at a time, until all are done or `until` has passed. What is done stays
 * done: the next call goes on from there. Never throws for a photo (its row says why); answers what is known at the end.
 */
export async function prepareZipPhotos(urls: readonly string[], profile: JpegProfile, options: { until?: number; stopAtFirstFailure?: boolean } = {}): Promise<Map<string, ZipPhoto>> {
  const wanted = [...new Set(urls)]
  const known = await prisma.mediaZipPhoto.findMany({ where: { sourceKey: { in: wanted.map(url => zipPhotoKey(url, profile)) } }, select: { sourceUrl: true, state: true, updatedAt: true } })
  const settled = new Set(known.filter(r => r.state === 'READY' || r.updatedAt.getTime() > Date.now() - (options.stopAtFirstFailure ? 0 : FAILED_AGAIN_MS)).map(r => r.sourceUrl))
  const todo = wanted.filter(url => !settled.has(url))
  let next = 0, stop = false
  const past = () => options.until !== undefined && Date.now() >= options.until
  await Promise.all(Array.from({ length: Math.min(ZIP_PHOTOS_AT_ONCE, todo.length) }, async () => {
    while (!stop && !past() && next < todo.length) {
      const url = todo[next++]
      let timer: ReturnType<typeof setTimeout> | undefined
      // A slow photo does not hold the answer past the deadline; its work goes on and is kept.
      const work = make(url, profile)
      work.catch(() => undefined)
      await (options.until === undefined ? work : Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, options.until! - Date.now())) })]))
      clearTimeout(timer)
      if (options.stopAtFirstFailure && (await prisma.mediaZipPhoto.count({ where: { sourceKey: zipPhotoKey(url, profile), state: 'FAILED' } }))) stop = true
    }
  }))
  return knownZipPhotos(wanted, profile)
}

/** One photo's bytes for the ZIP: the kept copy, or the good JPEG from where it is stored (checked against its measure). */
export async function zipPhotoBytes(photo: ZipPhoto): Promise<Buffer> {
  if (!photo.asIs) {
    const row = await prisma.mediaZipPhoto.findFirst({ where: { sourceKey: photo.sourceKey }, select: { data: true } })
    if (!row?.data) throw new Error('A photo copy is gone. Make the ZIP again.')
    return Buffer.from(row.data)
  }
  const { buffer } = await fetchCatalogSource(photo.url, PHOTO_MAX_BYTES)
  if (buffer.length !== photo.bytes || crcOf(buffer) !== photo.crc32) {
    // The file behind the address changed: measure it again for the next ZIP.
    await prisma.mediaZipPhoto.deleteMany({ where: { sourceKey: photo.sourceKey } })
    throw new Error('A photo changed at its address while the ZIP was made. Make the ZIP again.')
  }
  return buffer
}
