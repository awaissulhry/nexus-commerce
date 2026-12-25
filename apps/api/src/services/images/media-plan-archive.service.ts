import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import prisma from '../../db.js'
import { captureWorkspace, workspaceContext } from '../../lib/workspace-context.js'
import { AMAZON_ARCHIVE_MAX_BYTES, AMAZON_ARCHIVE_MAX_SIZE, planAmazonArchive, type AmazonArchiveKind } from '@nexus/shared/media-plan-archive'
import type { AmazonMediaLayout } from '@nexus/shared/media-plan-channels'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { marketLanguages } from '../pim/market-languages.js'
import { mediaLayoutFor } from './media-plan.service.js'
import { AMAZON_JPEG_MAX_BYTES, guessZipBytes, type JpegProfile } from './amazon-jpeg.js'
import { knownZipPhotos, prepareZipPhotos, zipPhotoBytes, type ZipPhoto } from './zip-photo.service.js'
import { zipSize, zipStream, type ZipEntry } from './zip-stream.js'

/**
 * Images rebuild P4d — the Amazon ZIPs for Seller Central, from the photo plan (PLAN.md §7.1). A preview lists every
 * file (`ASIN.SLOT.jpg`), its size and what is left out; the download rebuilds the same list, refuses when it changed since
 * the preview (a fingerprint of names and addresses), and sends the files. Nothing is sent to Amazon.
 *
 * Images server (2026-12-24) — small and known before: a good JPEG goes in as it is, a photo over Amazon's limit as a smaller
 * copy; each photo is made once and kept (zip-photo.service.ts); the ZIP is a stream with its size said first.
 */

/** Making the photos stops here, so the answer comes before a proxy in front gives up. What is made stays made. */
const PREPARE_MS = 90_000
const TOO_BIG = `This ZIP would be larger than ${AMAZON_ARCHIVE_MAX_SIZE}, the most Nexus makes in one ZIP. No ZIP was saved.`

/** `size`: SMALL = good and small (a photo over the limit becomes 2,500 px), MAX = as big as Amazon takes. */
export interface AmazonArchiveRequest { accountId: string; market: string; kind: AmazonArchiveKind; size?: JpegProfile }

async function archivePlan(productId: string, input: AmazonArchiveRequest) {
  const market = input.market.trim().toUpperCase()
  // A market with no content language is an operator setting, not a server fault: say so instead of failing.
  const languages = await marketLanguages('AMAZON', market).catch((error: { code?: string }) => { if (error?.code === 'market_languages_unconfigured') return [] as string[]; throw error })
  const language = languages[0]
  // `layout`: what the API sends to every market (All Amazon markets) — the bulk upload's photos and safety images.
  // `marketLayout`: what the market shows, as the Media page shows it in "Only <market>" — the country ZIP's photos.
  const media = await mediaLayoutFor({ productId, channel: 'AMAZON', marketplace: market, accountId: input.accountId, ...(input.kind === 'country' ? { amazonMarket: { market, languages } } : {}) })
  if (!media) throw new WorkspaceScopeError('This product does not use the photo plan yet. Start it on the Media page.', 409)
  if (!media.destination.listed || !media.destination.markets.includes(market)) throw new WorkspaceScopeError(`This Amazon account has no listing of this product on ${market}.`, 404)
  if (media.layout.channel !== 'AMAZON') throw new WorkspaceScopeError('This destination is not an Amazon listing.', 409)
  if (input.kind === 'country' && !language) throw new WorkspaceScopeError(`Amazon ${market} has no language set, so its country photos cannot be chosen. Set it in the marketplace settings.`, 422)
  const api = media.layout as unknown as AmazonMediaLayout
  const layout = input.kind === 'country' ? media.marketLayout as unknown as AmazonMediaLayout : api
  const productIds = [...(layout.parent ? [layout.parent.productId] : []), ...layout.items.map(i => i.productId)]
  const listings = await prisma.channelListing.findMany({ where: { productId: { in: productIds }, channel: 'AMAZON', marketplace: market, channelConnectionId: media.destination.accountId },
    select: { productId: true, externalListingId: true, platformProductId: true } })
  // The ASIN as the Amazon workspace reads it; a listing without one is told apart from no listing at all.
  const listed = new Map(listings.map(l => [l.productId, { asin: l.externalListingId || l.platformProductId || null }]))
  const plan = planAmazonArchive({ kind: input.kind, market, layout, assets: media.assets, listingOf: id => listed.get(id) ?? null, ...(input.kind === 'country' ? { api } : {}) })
  const files = plan.files.map(f => {
    const photo = media.assets.get(f.assetId)?.label ?? 'Photo'
    return { ...f, url: media.url(f.assetId), label: `${photo} (${f.asin} ${f.slot})`, photo }
  })
  const digest = createHash('sha256').update(JSON.stringify(files.map(f => [f.name, f.url]))).digest('hex')
  const kindName = input.kind === 'slots' ? 'photos' : input.kind
  // The API sends one version of each photo to every market of the account: its first market's language (PLAN.md §4.5).
  const apiLanguage = media.destination.languages.find(l => l !== 'mul') ?? media.mainLanguage
  // Whether the market has photos of its own (a row it changed), for the window's words.
  const ownPhotos = (await prisma.productMediaPlan.count({ where: { productId: media.rootId, layer: 'LISTING', channel: 'AMAZON', marketplace: market, channelConnectionId: media.destination.accountId } })) > 0
  return { market, language: language ?? null, apiLanguage, apiMarket: media.destination.markets[0] ?? market, ownPhotos, plan, files, digest,
    filename: `amazon-${market.replace(/[^A-Z0-9]/g, '')}-${kindName}-${digest.slice(0, 10)}.zip` }
}

type ArchivePlan = Awaited<ReturnType<typeof archivePlan>>

/** The files grouped by photo: each photo is read once and written to every file it fills. */
function photosOf(files: ArchivePlan['files']) {
  const byUrl = new Map<string, ArchivePlan['files']>()
  for (const file of files) byUrl.set(file.url, [...(byUrl.get(file.url) ?? []), file])
  return byUrl
}

/** The ZIP's size and its photos: measured where they were made, else about, from what the library knows. */
async function sizes(archive: ArchivePlan, profile: JpegProfile) {
  const photos = photosOf(archive.files), known = await knownZipPhotos([...photos.keys()], profile)
  const assets = new Map((await prisma.productImage.findMany({ where: { id: { in: [...new Set(archive.files.map(f => f.assetId))] } }, select: { id: true, mimeType: true, fileSize: true, width: true, height: true } })).map(a => [a.id, a]))
  const rows = [...photos].map(([url, files]) => {
    const made = known.get(url), asset = assets.get(files[0].assetId)
    const ready = made?.state === 'READY'
    const source = { bytes: made?.sourceBytes ?? asset?.fileSize ?? null, width: made?.sourceWidth ?? asset?.width ?? null, height: made?.sourceHeight ?? asset?.height ?? null }
    return { assetId: files[0].assetId, photo: files[0].photo, url, files: files.length, slots: [...new Set(files.map(f => f.slot))], state: made?.state === 'FAILED' ? 'FAILED' as const : ready ? 'READY' as const : 'WAITING' as const,
      asIs: ready ? made!.asIs : null, error: made?.state === 'FAILED' ? made.error : null, source,
      bytes: ready ? made!.bytes! : guessZipBytes({ mimeType: asset?.mimeType ?? null, fileSize: asset?.fileSize ?? null, width: asset?.width ?? null, height: asset?.height ?? null }, profile), width: ready ? made!.width : null, height: ready ? made!.height : null }
  })
  const entries = archive.files.map(f => ({ name: f.name, bytes: rows.find(r => r.url === f.url)!.bytes, crc32: '00000000' }))
  const ready = rows.filter(r => r.state === 'READY').length
  return { photos: rows, size: { bytes: archive.files.length ? zipSize(entries) : 0, exact: ready === rows.length, ready, photos: rows.length, files: archive.files.length, limitBytes: AMAZON_ARCHIVE_MAX_BYTES, photoLimitBytes: AMAZON_JPEG_MAX_BYTES } }
}

/** The list, the sizes and what is left out. Reads the database only, so it answers at once. */
export async function amazonArchivePreview(productId: string, input: AmazonArchiveRequest) {
  const archive = await archivePlan(productId, input)
  const { market, language, apiLanguage, apiMarket, ownPhotos, plan, files, digest, filename } = archive
  const { photos, size } = await sizes(archive, input.size ?? 'SMALL')
  return { market, kind: input.kind, language, apiLanguage, apiMarket, ownPhotos, sameAsApi: plan.sameAsApi, digest, filename, issues: plan.issues, warnings: plan.warnings, skipped: plan.skipped, size,
    photos: photos.map(({ url: _url, ...photo }) => photo),
    files: files.map(f => ({ name: f.name, asin: f.asin, slot: f.slot, skus: f.skus, assetId: f.assetId, photo: f.photo })) }
}

/** Makes this ZIP's photos ready (measure the good ones, make smaller copies of the others). Goes on where it stopped. */
export async function prepareAmazonArchive(productId: string, input: AmazonArchiveRequest, until?: number) {
  const archive = await archivePlan(productId, input)
  await prepareZipPhotos(archive.files.map(f => f.url), input.size ?? 'SMALL', { until })
  return sizes(archive, input.size ?? 'SMALL')
}

/** The ZIP itself: every photo is ready before the first byte is sent, then the files follow as a stream. */
export async function amazonArchiveDownload(productId: string, input: AmazonArchiveRequest & { digest: string }) {
  const profile = input.size ?? 'SMALL'
  const before = await archivePlan(productId, input)
  if (before.digest !== input.digest) throw new WorkspaceScopeError('The photos changed since the preview. Check the list again, then download.', 409)
  if (before.plan.issues.length) throw new WorkspaceScopeError(before.plan.issues.join('\n'), 422)
  if (!before.files.length) throw new WorkspaceScopeError('This ZIP has no photos, so none was made.', 422)
  const photos = photosOf(before.files)
  const made = await prepareZipPhotos([...photos.keys()], profile, { until: Date.now() + PREPARE_MS, stopAtFirstFailure: true })
  // All or nothing: one photo that cannot be read stops the ZIP and is named, so a ZIP never misses a file unseen.
  for (const [url, files] of photos) if (made.get(url)?.state === 'FAILED') {
    const reason = made.get(url)!.error ?? 'Image download failed.'
    throw new WorkspaceScopeError(`${files[0].label}: ${/[.!?]$/.test(reason) ? reason : `${reason}.`} No ZIP was saved.`, 422)
  }
  const ready = [...photos.keys()].filter(url => made.get(url)?.state === 'READY').length
  if (ready < photos.size) throw new WorkspaceScopeError(`Nexus made ${ready} of ${photos.size} photos ready and needs more time. Press Download again: it goes on from here.`, 503)
  const parts = [...photos].map(([url, files]) => { const photo = made.get(url) as ZipPhoto; return { photo, entries: files.map((f): ZipEntry => ({ name: f.name, bytes: photo.bytes!, crc32: photo.crc32! })) } })
  const bytes = zipSize(parts.flatMap(p => p.entries))
  if (bytes > AMAZON_ARCHIVE_MAX_BYTES) throw new WorkspaceScopeError(TOO_BIG, 422)
  // The photos must not have changed while they were made: the archive matches the preview exactly.
  const after = await archivePlan(productId, input)
  if (after.digest !== before.digest) throw new WorkspaceScopeError('The photos changed while the ZIP was made. Check the list again, then download.', 409)
  // The files are read while the browser downloads, after this call has answered: they keep this business's context.
  const inWorkspace = workspaceContext() ? captureWorkspace() : <T>(work: () => T) => work()
  // Two chunks at most wait for a slow reader; a photo that is gone in the middle breaks the download instead of the ZIP.
  const stream = Readable.from(zipStream(parts.map(p => ({ entries: p.entries, read: () => inWorkspace(() => zipPhotoBytes(p.photo)) }))), { objectMode: true, highWaterMark: 2 })
  return { stream, bytes, filename: before.filename, fileCount: before.files.length }
}
