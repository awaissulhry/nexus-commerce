import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { getAmazonPublishMode } from '../amazon-publish-gate.service.js'
import { getEbayPublishMode } from '../ebay-publish-gate.service.js'
import { publishListingEvent } from '../listing-events.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { assertPublishAllowed } from '@nexus/shared/push-lock'
import { listingShopifyProductId } from '../shopify/product-owner-row.js'
import { getShopifyPublishMode } from '../shopify-publish-gate.service.js'
import { digestOf, familyPrints, knownShopifyMedia, liveReadOf, readLivePlace, refreshLivePlace, type LiveRow } from './media-live.service.js'
import { matchSlot, notMine, type MyPhoto } from './live-photo-match.js'
import { placeRows, type PlaceRow } from './media-place-rows.js'
import { familyRoot, loadMediaContext, projectDestination, type Destination, type MediaContext } from './media-plan.service.js'
import { ebayOutcome, sendAmazonLine, sendEbayLine, sendShopifyLine, type LineOutcome, type SendLine, type ShopifyTarget } from './media-publish-channels.js'
import { placeWords } from './photo-use.service.js'

/**
 * Images server (2026-12-24) — "Publish photos" as a job. The press writes a run with one line per SKU and place and answers
 * at once; the worker does the work, also when the page is closed. A line is sent only with the photos of the press: when the
 * plan changed after it, the line fails and nothing goes out. The same press twice is one run, and a listing has one open
 * send at a time (`openKey`). Nothing starts by itself: the worker only finishes what a person pressed, and a line that waited
 * longer than `STALE_MS` is not sent any more.
 */

const STALE_MS = 30 * 60_000
const MANY_WAIT_MS = 6 * 3_600_000
const LEASE_MS = 2 * 60_000
const SKUS_AT_ONCE = 3
const PLACES_AT_ONCE = 3
/** After a send Nexus reads the place again, until it sees the photos (minutes after the send). Reads only. */
const LOOK_AGAIN_MIN = [2, 10, 30, 120, 480, 1440]

export type LineStatus = 'WAITING' | 'SENDING' | 'SENT' | 'LIVE' | 'SAME' | 'FAILED' | 'UNKNOWN' | 'STOPPED'
const OPEN: LineStatus[] = ['WAITING', 'SENDING']
export interface PublishLineView { id: string; place: string; key: string; channel: string; market: string; sku: string; status: LineStatus; message: string | null; attempts: number; sentAt: string | null; checkedAt: string | null; canRetry: boolean }
export interface PublishRunView { id: string; status: 'WAITING' | 'WORKING' | 'DONE' | 'STOPPED'; startedAt: string; finishedAt: string | null; counts: Record<LineStatus, number>; total: number; lines: PublishLineView[]; refused?: Array<{ key: string; place: string; reason: string }> }

/** "Send only the photos" of many products (`photos-many.service.ts`): each family is a run of its own, and its key names the press. */
export const MANY = 'many:'
/** Refusals after which a second try alone would send something nobody saw: the person looks again first. */
export const LOOK_FIRST = { plan: 'The photos changed after you pressed Publish, so nothing was sent. Look at the place again, then try again.',
  shop: 'The photos in the shop changed after you looked, so nothing was sent. Press "Read again", look, then try again.',
  late: 'Nexus could not send this in time, so it was not sent: the photos may be old by now. Look, then try again.' } as const

const json = (value: unknown) => value as Prisma.InputJsonValue
/** The database keeps an object's keys in its own order: two photo lists are compared slot by slot. */
const samePhotos = (a: unknown, b: unknown) => { const list = (v: unknown) => JSON.stringify(Object.entries((v ?? {}) as Record<string, string>).sort(([x], [y]) => x < y ? -1 : 1)); return !!a && !!b && list(a) === list(b) }
type Line = Awaited<ReturnType<typeof prisma.mediaPublishLine.findFirstOrThrow>>
type Run = Awaited<ReturnType<typeof prisma.mediaPublishRun.findFirstOrThrow>>

function viewOf(run: Run, lines: Line[], names: ReadonlyMap<string, string>): PublishRunView {
  const counts = Object.fromEntries((['WAITING', 'SENDING', 'SENT', 'LIVE', 'SAME', 'FAILED', 'UNKNOWN', 'STOPPED'] as const).map(s => [s, lines.filter(l => l.status === s).length])) as Record<LineStatus, number>
  return { id: run.id, status: run.status as PublishRunView['status'], startedAt: run.createdAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null, counts, total: lines.length,
    lines: lines.map(l => ({ id: l.id, place: names.get(l.placeKey) ?? placeWords({ channel: l.channel, marketplace: l.marketplace }), key: l.placeKey, channel: l.channel, market: l.marketplace, sku: l.sku, status: l.status as LineStatus, message: l.message, attempts: l.attempts,
      sentAt: l.sentAt?.toISOString() ?? null, checkedAt: l.checkedAt?.toISOString() ?? null, canRetry: ['FAILED', 'STOPPED', 'UNKNOWN'].includes(l.status) })) }
}
const linesOf = (runId: string) => prisma.mediaPublishLine.findMany({ where: { runId }, orderBy: [{ placeKey: 'asc' }, { sku: 'asc' }] })
const namesOf = (ctx: Pick<MediaContext, 'destinations'>) => new Map(ctx.destinations.map(d => [d.key, placeWords(d)]))

/** Why this place cannot be sent photos, or null. The same words on the place, in the window and at the send. */
export function cannotSend(d: Destination, layout: { checks: Array<{ severity: string; message: string }> } | null): string | null {
  if (!d.targetable) return d.refusal ?? 'This place cannot receive photos.'
  if (!d.accountActive) return 'This account is paused. Connect it again in Channels, then publish.'
  if (d.channel === 'ETSY') return 'Nexus does not send photos to Etsy yet. Change them in the Etsy shop.'
  const mode = d.channel === 'AMAZON' ? getAmazonPublishMode() : d.channel === 'EBAY' ? getEbayPublishMode() : getShopifyPublishMode()
  if (mode !== 'live') return `Sending to ${placeWords({ channel: d.channel, marketplace: 'GLOBAL' }).split(' · ')[0]} is turned off on this server. Nothing can be sent.`
  const errors = [...new Set((layout?.checks ?? []).filter(c => c.severity === 'error').map(c => c.message))]
  return errors.length ? errors.slice(0, 3).join(' ') + (errors.length > 3 ? ` (${errors.length - 3} more)` : '') : null
}

interface Planned { lineKey: string; sku: string; marketplace: string; photos: Record<string, string> }
const photosOf = (ctx: MediaContext, rows: readonly PlaceRow[], named: boolean) => Object.fromEntries(rows.flatMap(r => r.slots.map(s => [named ? `${r.row}|${s.slot}` : s.slot, ctx.assets.get(s.assetId)?.url ?? ''])))

/** What a place sends now: a line per SKU on Amazon, one line for an eBay or Shopify listing. */
export async function plannedLines(ctx: MediaContext, d: Destination): Promise<{ lines: Planned[]; reason: string | null }> {
  const layout = projectDestination(ctx, d), rows = placeRows(ctx, d, layout), family = [ctx.root.id, ...ctx.root.children.map(c => c.id)]
  const listings = await prisma.channelListing.findMany({ where: { productId: { in: family }, channel: d.channel, channelConnectionId: d.accountId, aliasKey: d.alias?.id ?? '', ...(d.channel === 'EBAY' ? { marketplace: d.marketplace } : {}) },
    select: { id: true, productId: true, marketplace: true, externalListingId: true, platformProductId: true, platformAttributes: true, syncPaused: true, offerClosedAt: true, listingStatus: true, isPublished: true } })
  if (d.channel === 'AMAZON') {
    // Amazon keeps one photo set per ASIN: each SKU goes once, through the first market where it has an ASIN and may be sent
    // (an ended or inactive market does not hold back the others; when none may be sent, the line says why).
    const lines = rows.flatMap((row): Planned[] => {
      const known = d.markets.flatMap(m => listings.filter(l => l.productId === row.productId && l.marketplace === m && (l.externalListingId || l.platformProductId)))
      const listing = known.find(l => !assertPublishAllowed(l)) ?? known[0]
      return listing ? [{ lineKey: listing.id, sku: row.sku ?? row.label, marketplace: listing.marketplace, photos: photosOf(ctx, [row], false) }] : []
    })
    return { lines, reason: lines.length ? null : 'No SKU of this product is on Amazon yet. Its photos go with its first publish.' }
  }
  const onChannel = d.channel === 'SHOPIFY' ? listings.some(l => listingShopifyProductId(l)) || !!d.shopifyProducts?.length : listings.some(l => l.externalListingId)
  if (!onChannel) return { lines: [], reason: `This listing is not on ${placeWords({ channel: d.channel, marketplace: 'GLOBAL' })} yet. Its photos go with its first publish.` }
  if (d.channel === 'SHOPIFY' && !rows.some(r => r.slots.length)) return { lines: [], reason: 'This place has no photos to send.' }
  return { lines: [{ lineKey: d.key, sku: ctx.root.sku, marketplace: d.marketplace, photos: photosOf(ctx, rows, true) }], reason: null }
}

export interface PublishPress { requestKey: string; places: Array<{ key: string; /** The live read the person looked at (its `digest`). */ seen?: string | null
  /** "Take them off": photos the channel has and the plan does not know go too. Without it they stay. */ takeOff?: boolean }> }

export async function startPhotoPublish(productId: string, press: PublishPress, actorId: string | null): Promise<PublishRunView> {
  const rootId = await familyRoot(productId)
  const again = await prisma.mediaPublishRun.findFirst({ where: { requestKey: press.requestKey } })
  const ctx = await loadMediaContext(rootId, { pictures: false }), names = namesOf(ctx)
  if (again) {
    if (again.productId !== rootId) throw new WorkspaceScopeError('This press belongs to another product. Reload the page.', 409)
    return viewOf(again, await linesOf(again.id), names)
  }
  if (!ctx.byKey.has('SHARED')) throw new WorkspaceScopeError('This product does not use the photo plan yet.', 409)
  const refused: NonNullable<PublishRunView['refused']> = [], rows: Array<Planned & { d: Destination; seen: string | null; takeOff: boolean }> = []
  for (const place of press.places) {
    const d = ctx.destinations.find(x => x.key === place.key)
    if (!d) { refused.push({ key: place.key, place: 'A place', reason: 'This place is not one of the product\'s places any more. Reload the page.' }); continue }
    const refuse = (reason: string) => refused.push({ key: d.key, place: placeWords(d), reason })
    const stop = cannotSend(d, projectDestination(ctx, d))
    if (stop) { refuse(stop); continue }
    // Shopify's gallery is replaced as a whole: the person must have seen what is there now.
    if (d.channel === 'SHOPIFY') {
      const kept = liveReadOf(await prisma.mediaLiveRead.findFirst({ where: { productId: rootId, placeKey: d.key, market: '' } }))
      if (!kept?.readAt || !kept.digest || kept.digest !== place.seen) { refuse('Read the photos on sale first: this send replaces all photos in the shop. Press "Read again", look, then publish.'); continue }
    }
    const { lines, reason } = await plannedLines(ctx, d)
    if (reason) { refuse(reason); continue }
    rows.push(...lines.map(l => ({ ...l, d, seen: place.seen ?? null, takeOff: !!place.takeOff })))
  }
  if (!rows.length) throw Object.assign(new WorkspaceScopeError(refused.map(r => `${r.place}: ${r.reason}`).join('\n') || 'Choose a place first.', 422), { refused })
  const runId = randomUUID()
  try {
    await prisma.$transaction(async tx => {
      await tx.mediaPublishRun.create({ data: { id: runId, productId: rootId, requestKey: press.requestKey, actorId } })
      await tx.mediaPublishLine.createMany({ skipDuplicates: true, data: rows.map(r => ({ runId, productId: rootId, placeKey: r.d.key, channel: r.d.channel, marketplace: r.marketplace, accountId: r.d.accountId, aliasKey: r.d.alias?.id ?? '', lineKey: r.lineKey, sku: r.sku,
        photos: json(r.photos), openKey: `${rootId}|${r.d.key}|${r.lineKey}`, ...(r.seen || r.takeOff ? { reference: json({ ...(r.seen ? { seen: r.seen } : {}), ...(r.takeOff ? { takeOff: true } : {}) }) } : {}) })) })
      // Every listing asked for is being sent already: this press starts nothing.
      if (!(await tx.mediaPublishLine.count({ where: { runId } }))) throw new AlreadySending()
    })
  } catch (error) {
    if (error instanceof AlreadySending) {
      const open = await prisma.mediaPublishLine.findFirst({ where: { productId: rootId, openKey: { in: rows.map(r => `${rootId}|${r.d.key}|${r.lineKey}`) } }, orderBy: { createdAt: 'desc' }, select: { runId: true } })
      if (open) return { ...await readPhotoPublish(rootId, open.runId), refused }
    }
    // The same press at the same moment: the other request made the run.
    if ((error as { code?: string }).code === 'P2002') { const other = await prisma.mediaPublishRun.findFirst({ where: { requestKey: press.requestKey, productId: rootId } }); if (other) return viewOf(other, await linesOf(other.id), names) }
    throw error
  }
  announce(rootId, runId)
  return { ...viewOf(await prisma.mediaPublishRun.findFirstOrThrow({ where: { id: runId } }), await linesOf(runId), names), refused }
}
class AlreadySending extends Error {}
const announce = (rootId: string, runId: string) => publishListingEvent({ type: 'product.media.changed', productId: rootId, layer: `PUBLISH:${runId}`, ts: Date.now() })

export async function readPhotoPublish(productId: string, runId: string): Promise<PublishRunView> {
  const rootId = await familyRoot(productId)
  const run = await prisma.mediaPublishRun.findFirst({ where: { id: runId, productId: rootId } })
  if (!run) throw new WorkspaceScopeError('This send is not one of this product\'s. Reload the page.', 404)
  return viewOf(run, await linesOf(run.id), namesOf(await loadMediaContext(rootId, { pictures: false })))
}
/** The tab "Sent": the last sends of the family, newest first. */
export async function listPhotoPublishes(productId: string, take = 20): Promise<PublishRunView[]> {
  const rootId = await familyRoot(productId)
  const runs = await prisma.mediaPublishRun.findMany({ where: { productId: rootId }, orderBy: { createdAt: 'desc' }, take })
  const lines = await prisma.mediaPublishLine.findMany({ where: { runId: { in: runs.map(r => r.id) } }, orderBy: [{ placeKey: 'asc' }, { sku: 'asc' }] }), names = namesOf(await loadMediaContext(rootId, { pictures: false }))
  return runs.map(run => viewOf(run, lines.filter(l => l.runId === run.id), names))
}

/** "Stop the rest": what waits is not sent. What is being sent at this moment ends by itself. */
export async function stopPhotoPublish(productId: string, runId: string): Promise<PublishRunView> {
  await stopRuns([(await readPhotoPublish(productId, runId)).id])
  return readPhotoPublish(productId, runId)
}
/** The same for all runs of one press. */
export async function stopRuns(runIds: string[]): Promise<void> {
  await prisma.mediaPublishRun.updateMany({ where: { id: { in: runIds }, status: { in: ['WAITING', 'WORKING'] } }, data: { stopRequestedAt: new Date() } })
  await prisma.mediaPublishLine.updateMany({ where: { runId: { in: runIds }, status: 'WAITING' }, data: { status: 'STOPPED', message: 'Stopped before it was sent.', openKey: null } })
  for (const id of runIds) await settleRun(id)
}

/** "Try again": only lines that failed, were stopped or got no answer, with the photos the plan holds NOW. `sameOnly`: where no page
 *  shows them (many products in one press), a line whose photos changed since the press is left for a new look. */
export async function retryPhotoPublish(productId: string, runId: string, input: { lineIds?: string[]; sameOnly?: boolean } = {}): Promise<PublishRunView> {
  const rootId = await familyRoot(productId)
  await readPhotoPublish(rootId, runId)
  const lines = (await linesOf(runId)).filter(l => ['FAILED', 'STOPPED', 'UNKNOWN'].includes(l.status) && (!input.lineIds || input.lineIds.includes(l.id)))
  if (!lines.length) throw new WorkspaceScopeError('There is nothing to try again here.', 409)
  const ctx = await loadMediaContext(rootId, { pictures: false }), now = new Map<string, Planned[]>()
  let started = 0, reason: string | null = null
  for (const line of lines) {
    const d = ctx.destinations.find(x => x.key === line.placeKey)
    const stop = !d ? 'This place is not one of the product\'s places any more.' : cannotSend(d, projectDestination(ctx, d))
    if (stop || !d) { reason = stop; continue }
    if (!now.has(d.key)) now.set(d.key, (await plannedLines(ctx, d)).lines)
    const planned = now.get(d.key)!.find(p => p.lineKey === line.lineKey) ?? now.get(d.key)!.find(p => p.sku === line.sku)
    if (!planned) { reason = 'This listing has no photos to send any more.'; continue }
    if (input.sameOnly && !samePhotos(planned.photos, line.photos)) { reason = LOOK_FIRST.plan; await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: line.status }, data: { message: LOOK_FIRST.plan } }); continue }
    // eBay and Shopify remember what a lost try did; a send that was refused starts clean.
    const kept = (line.reference ?? {}) as Record<string, unknown>, live = d.channel === 'SHOPIFY' ? liveReadOf(await prisma.mediaLiveRead.findFirst({ where: { productId: rootId, placeKey: d.key, market: '' } })) : null
    const reference = { ...(kept.takeOff ? { takeOff: true } : {}), ...(d.channel === 'SHOPIFY' ? { ...(live?.digest ? { seen: live.digest } : {}), ...(samePhotos(line.photos, planned.photos) && kept.shopify ? { shopify: kept.shopify } : {}) } : {}) }
    try { started += (await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: line.status }, data: { status: 'WAITING', message: null, photos: json(planned.photos), lineKey: planned.lineKey, marketplace: planned.marketplace, reference: json(reference), sentAt: null, checkedAt: null, openKey: `${rootId}|${d.key}|${planned.lineKey}` } })).count } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error
      reason = 'This listing is being sent already.'
    }
  }
  if (!started) throw new WorkspaceScopeError(reason ?? 'There is nothing to try again here.', 409)
  await prisma.mediaPublishRun.updateMany({ where: { id: runId }, data: { status: 'WAITING', stopRequestedAt: null, finishedAt: null } })
  announce(rootId, runId)
  return readPhotoPublish(rootId, runId)
}

// ── The worker ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The run is over when nothing waits and nothing is being sent. */
async function settleRun(runId: string) {
  const open = await prisma.mediaPublishLine.count({ where: { runId, status: { in: OPEN } } })
  if (open) return false
  const stopped = await prisma.mediaPublishLine.count({ where: { runId, status: 'STOPPED' } })
  const ended = await prisma.mediaPublishRun.updateMany({ where: { id: runId, status: { in: ['WAITING', 'WORKING'] } }, data: { status: stopped ? 'STOPPED' : 'DONE', finishedAt: new Date(), leaseToken: null, leaseUntil: null } })
  if (ended.count) { const run = await prisma.mediaPublishRun.findFirst({ where: { id: runId }, select: { productId: true } }); if (run) announce(run.productId, runId) }
  return true
}

/** The Shopify galleries of a place, with the Shopify ids Nexus holds for them. */
async function shopifyTargets(ctx: MediaContext, d: Destination): Promise<ShopifyTarget[]> {
  const rows = placeRows(ctx, d, projectDestination(ctx, d)), family = [ctx.root.id, ...ctx.root.children.map(c => c.id)]
  const listings = await prisma.channelListing.findMany({ where: { productId: { in: family }, channel: 'SHOPIFY', channelConnectionId: d.accountId, aliasKey: d.alias?.id ?? '' }, select: { id: true, productId: true, externalListingId: true, platformAttributes: true } })
  const root = listings.find(l => l.productId === ctx.root.id) ?? listings[0]
  if (!root) return []
  if (d.shopifyProducts?.length) return rows.flatMap(r => { const product = d.shopifyProducts!.find(p => `value:${p.valueKey}` === r.row), owner = listings.find(l => listingShopifyProductId(l) === product?.productId) ?? root
    return product && r.slots.length ? [{ row: r.row, label: r.label, listingId: owner.id, nexusProductId: owner.productId, productGid: product.productId, assetIds: r.slots.map(s => s.assetId) }] : [] })
  const gid = listingShopifyProductId(root) ?? listings.map(l => listingShopifyProductId(l)).find(Boolean)
  if (!gid) return []
  return rows.flatMap((r): ShopifyTarget[] => {
    if (!r.slots.length) return []
    if (r.row === 'gallery') return [{ row: r.row, label: ctx.root.sku, listingId: root.id, nexusProductId: root.productId, productGid: gid, assetIds: r.slots.map(s => s.assetId) }]
    const listing = listings.find(l => l.productId === r.productId), variant = (listing?.platformAttributes as { variantId?: unknown } | null)?.variantId
    // A variant Nexus holds no Shopify id for keeps the photo it has.
    return listing && variant ? [{ row: r.row, label: r.label, listingId: listing.id, nexusProductId: listing.productId, productGid: gid, variantGid: String(variant).startsWith('gid:') ? String(variant) : `gid://shopify/ProductVariant/${variant}`, assetIds: r.slots.map(s => s.assetId) }] : []
  })
}

/** Photos on sale that are none of the family's own, as far as Nexus can prove. */
function unknownPhotos(ctx: MediaContext, rows: readonly LiveRow[], prints: Record<string, string>, known: ReadonlySet<string>) {
  const library = ctx.library.filter(p => (p.mediaType ?? 'IMAGE') === 'IMAGE') as MyPhoto[]
  return rows.filter(r => !r.row.startsWith('sku:')).flatMap(r => r.slots.filter(photo => !(photo.id && known.has(photo.id)) && notMine(photo, library, prints)).map(photo => ({ row: r.row, photo })))
}
/** The place read from its channel now, with the prints of every photo, and kept for the page. */
async function freshRead(ctx: MediaContext, d: Destination) {
  const where = { productId: ctx.root.id, placeKey: d.key, market: '' }
  if (!(await prisma.mediaLiveRead.updateMany({ where, data: { state: 'READING', askedAt: new Date() } })).count) await prisma.mediaLiveRead.create({ data: { ...where, state: 'READING', askedAt: new Date() } }).catch(() => undefined)
  return refreshLivePlace(ctx.root.id, d.key, '')
}

async function sendOne(run: Run, line: Line, ctx: MediaContext): Promise<LineOutcome> {
  const d = ctx.destinations.find(x => x.key === line.placeKey)
  if (!d) return { status: 'FAILED', message: 'This place is not one of the product\'s places any more.' }
  const stop = cannotSend(d, projectDestination(ctx, d))
  if (stop) return { status: 'FAILED', message: stop }
  const reference = (line.reference ?? {}) as Record<string, unknown>
  const now = (await plannedLines(ctx, d)).lines, planned = now.find(p => p.lineKey === line.lineKey) ?? now.find(p => p.sku === line.sku)
  if (!samePhotos(planned?.photos, line.photos)) return { status: 'FAILED', message: LOOK_FIRST.plan }
  const send: SendLine = { id: line.id, productId: line.productId, placeKey: line.placeKey, marketplace: line.marketplace, accountId: line.accountId, aliasKey: line.aliasKey, lineKey: line.lineKey, sku: line.sku, photos: line.photos as Record<string, string>, reference }
  const keep = async (extra: Record<string, unknown>, sentAt?: Date) => { Object.assign(reference, extra); await prisma.mediaPublishLine.update({ where: { id: line.id }, data: { reference: json(reference), ...(sentAt ? { sentAt } : {}) } }) }
  const context = { actorId: run.actorId, beforeWrite: (extra?: Record<string, unknown>) => keep(extra ?? {}, new Date()), checkpoint: (extra: Record<string, unknown>) => keep(extra) }
  if (d.channel === 'AMAZON') return sendAmazonLine(send, context)
  // eBay takes one whole list: a photo there that Nexus does not know would be gone with the send. So it is read first, and a
  // person says it: bring it in, or take it off.
  if (d.channel === 'EBAY') {
    if (!reference.takeOff && !reference.reviewId) {
      const live = await freshRead(ctx, d)
      if (live.state !== 'OK') return { status: 'FAILED', message: `eBay could not be read before the send, so nothing was sent: ${live.error ?? 'no answer came.'}` }
      const strange = unknownPhotos(ctx, live.rows, await familyPrints(ctx.root.id), new Set()).length
      if (strange) return { status: 'FAILED', message: `eBay shows ${strange} photo${strange === 1 ? '' : 's'} that Nexus does not know, and this send would take ${strange === 1 ? 'it' : 'them'} off. Nothing was sent. Bring ${strange === 1 ? 'it' : 'them'} in from eBay, or tick "Take ${strange === 1 ? 'it' : 'them'} off" and publish again.` }
    }
    return sendEbayLine(send, context)
  }
  // Shopify: what is in the shop at this moment must be what the person saw, unless this very send has started to change it.
  let shop: LiveRow[] = []
  if (!reference.shopify) {
    const rows = await readLivePlace(ctx, d, '').catch((error: Error) => error)
    if (rows instanceof Error) return { status: 'FAILED', message: `Shopify could not be read before the send: ${rows.message}` }
    if (digestOf(rows) !== reference.seen) return { status: 'FAILED', message: LOOK_FIRST.shop }
    shop = rows
  }
  const targets = await shopifyTargets(ctx, d)
  // What the shop has and Nexus does not know stays after the plan's photos, unless the person took it off.
  if (!reference.takeOff && !reference.shopify) {
    const strange = unknownPhotos(ctx, shop, await familyPrints(ctx.root.id), await knownShopifyMedia(ctx, d))
    for (const target of targets.filter(t => !t.variantGid)) target.keep = strange.filter(x => x.row === target.row && x.photo.id).map(x => x.photo.id!)
  }
  return targets.length ? sendShopifyLine(send, targets, context) : { status: 'FAILED', message: 'Nexus has no Shopify id for this product yet.' }
}

/** A line that waited too long is not sent any more. The products of one big press wait for each other: they are late only when Nexus
 *  sent nothing at all in that time (it stood still), or after some hours. */
async function tooLate(run: Run, line: Line): Promise<boolean> {
  const waited = Date.now() - line.updatedAt.getTime()
  if (waited <= STALE_MS) return false
  if (!run.requestKey.startsWith(MANY) || waited > MANY_WAIT_MS) return true
  const since = new Date(Date.now() - STALE_MS)
  return !(await prisma.mediaPublishLine.count({ where: { OR: [{ sentAt: { gt: since } }, { status: 'SAME', checkedAt: { gt: since } }] } }))
}

async function workLine(run: Run, line: Line, ctx: () => Promise<MediaContext>): Promise<void> {
  // Claimed one by one: a stop that arrived meanwhile has turned the waiting ones to STOPPED.
  const claimed = await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: 'WAITING' }, data: { status: 'SENDING', attempts: { increment: 1 } } })
  if (!claimed.count) return
  const outcome = await tooLate(run, line) ? { status: 'FAILED' as const, message: LOOK_FIRST.late }
    : await sendOne(run, line, await ctx()).catch((error: Error): LineOutcome => { logger.error('photo publish line failed', { lineId: line.id, error: error.message }); return { status: 'FAILED', message: error.message } })
  const kept = (await prisma.mediaPublishLine.findFirst({ where: { id: line.id }, select: { reference: true } }))?.reference as Record<string, unknown> | null
  await prisma.mediaPublishLine.update({ where: { id: line.id }, data: { status: outcome.status, message: outcome.message, openKey: null, reference: json({ ...(kept ?? {}), ...(outcome.reference ?? {}) }), ...(outcome.status === 'SAME' ? { checkedAt: new Date() } : {}) } })
}

const inPool = async <T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>) => { let next = 0; await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) await work(items[next++]) })) }

async function workRun(run: Run, token: string) {
  const beat = setInterval(() => { void prisma.mediaPublishRun.updateMany({ where: { id: run.id, leaseToken: token }, data: { leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => undefined) }, LEASE_MS / 4)
  try {
    // A worker that died: what had not left waits again; what had left has no known answer (eBay and Shopify remember enough to go on).
    for (const line of (await linesOf(run.id)).filter(l => l.status === 'SENDING')) {
      const goesOn = !line.sentAt || !!(line.reference as Record<string, unknown> | null)?.reviewId || !!(line.reference as Record<string, unknown> | null)?.shopify
      await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: 'SENDING' }, data: goesOn ? { status: 'WAITING' } : { status: 'UNKNOWN', openKey: null, message: 'Nexus stopped before the channel answered. Read again to see what is on sale.' } })
    }
    const waiting = (await linesOf(run.id)).filter(l => l.status === 'WAITING'), places = [...new Set(waiting.map(l => l.placeKey))]
    // One family read serves a moment of work; it is read again so that a change made meanwhile is seen before the next SKU.
    let read: { at: number; ctx: Promise<MediaContext> } | null = null
    const ctx = () => { if (!read || Date.now() - read.at > 2_000) read = { at: Date.now(), ctx: loadMediaContext(run.productId, { pictures: false }) }; return read.ctx }
    await inPool(places, PLACES_AT_ONCE, key => inPool(waiting.filter(l => l.placeKey === key), SKUS_AT_ONCE, line => workLine(run, line, ctx)))
  } finally {
    clearInterval(beat)
    if (!(await settleRun(run.id))) await prisma.mediaPublishRun.updateMany({ where: { id: run.id, leaseToken: token }, data: { status: 'WAITING', leaseToken: null, leaseUntil: null } })
  }
}

/** One tick: takes the runs that wait (or whose worker died) and finishes them. Answers how many it worked on. A press for one
 *  product goes before the next product of a press for many. */
export async function processPhotoPublishes(limit = 3): Promise<number> {
  const done: string[] = []
  let worked = 0
  while (done.length < limit) {
    const now = new Date(), free = { OR: [{ status: 'WAITING' }, { status: 'WORKING', leaseUntil: { lt: now } }] }, next = (many: Prisma.MediaPublishRunWhereInput) => prisma.mediaPublishRun.findFirst({ where: { AND: [free, many, { id: { notIn: done } }] }, orderBy: { createdAt: 'asc' } })
    const run = await next({ NOT: { requestKey: { startsWith: MANY } } }) ?? await next({ requestKey: { startsWith: MANY } })
    if (!run) break
    done.push(run.id)
    const token = randomUUID()
    const taken = await prisma.mediaPublishRun.updateMany({ where: { id: run.id, ...free }, data: { status: 'WORKING', leaseToken: token, leaseUntil: new Date(Date.now() + LEASE_MS), startedAt: run.startedAt ?? now } })
    if (!taken.count) continue
    worked++
    await workRun(run, token).catch(error => logger.error('photo publish run failed', { runId: run.id, error: error instanceof Error ? error.message : String(error) }))
  }
  return worked
}

/** Reads the places that were sent, some minutes after the send, and says LIVE only for a line whose every photo was seen there. */
export async function confirmSentPhotos(limit = 2): Promise<number> {
  // Only lines whose next look is due: hundreds that wait for a later look, or had their last one, must not hide the others.
  const dueAt = (min: number, looks: Prisma.MediaPublishLineWhereInput): Prisma.MediaPublishLineWhereInput => ({ sentAt: { gt: new Date(Date.now() - 26 * 3_600_000), lte: new Date(Date.now() - min * 60_000) }, ...looks })
  const sent = await prisma.mediaPublishLine.findMany({ where: { status: { in: ['SENT', 'UNKNOWN'] }, OR: [dueAt(LOOK_AGAIN_MIN[0], { OR: [{ reference: { equals: Prisma.DbNull } }, { reference: { path: ['looks'], equals: Prisma.AnyNull } }] }),
    ...LOOK_AGAIN_MIN.slice(1).map((min, i) => dueAt(min, { reference: { path: ['looks'], equals: i + 1 } }))] }, orderBy: { sentAt: 'asc' }, take: 300 })
  const due = sent.filter(l => { const looks = Number((l.reference as { looks?: number } | null)?.looks ?? 0); return looks < LOOK_AGAIN_MIN.length && Date.now() >= l.sentAt!.getTime() + LOOK_AGAIN_MIN[looks] * 60_000 })
  const places = [...new Map(due.map(l => [`${l.productId}|${l.placeKey}|${l.channel === 'AMAZON' ? l.marketplace : ''}`, l])).values()].slice(0, limit)
  for (const place of places) {
    const market = place.channel === 'AMAZON' ? place.marketplace : '', where = { productId: place.productId, placeKey: place.placeKey, market }
    if (!(await prisma.mediaLiveRead.updateMany({ where, data: { state: 'READING', askedAt: new Date() } })).count) await prisma.mediaLiveRead.create({ data: { ...where, state: 'READING', askedAt: new Date() } }).catch(() => undefined)
    const live = await refreshLivePlace(place.productId, place.placeKey, market), prints = await familyPrints(place.productId), ctx = await loadMediaContext(place.productId, { pictures: false })
    const byUrl = new Map(ctx.library.map(p => [p.url, p as MyPhoto]))
    for (const line of due.filter(l => l.productId === place.productId && l.placeKey === place.placeKey && (l.channel !== 'AMAZON' || l.marketplace === place.marketplace))) {
      // eBay's last word on a send that was still being checked: a refusal that came later is said, in eBay's words.
      const kept = (line.reference ?? {}) as Record<string, unknown>
      if (line.channel === 'EBAY' && kept.pending && typeof kept.reviewId === 'string') {
        const { studioPublicationResult } = await import('../pim/studio-publication.service.js')
        const run = await prisma.mediaPublishRun.findFirst({ where: { id: line.runId }, select: { actorId: true } })
        const last = await studioPublicationResult(line.productId, kept.reviewId, run?.actorId ?? null).then(r => ebayOutcome(r, kept.reviewId as string), () => null)
        if (last?.status === 'FAILED') { await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: line.status }, data: { status: 'FAILED', message: last.message, reference: json({ ...kept, ...last.reference }) } }); continue }
      }
      const photos = line.photos as Record<string, string>, listing = line.channel === 'AMAZON' ? await prisma.channelListing.findFirst({ where: { id: line.lineKey }, select: { productId: true } }) : null
      const seen = live.state === 'OK' && Object.entries(photos).every(([slot, url]) => {
        const [row, at] = slot.includes('|') ? [slot.slice(0, slot.lastIndexOf('|')), slot.slice(slot.lastIndexOf('|') + 1)] : [listing?.productId === ctx.root.id ? 'common' : `sku:${listing?.productId}`, slot]
        // Amazon does not show the swatch as a photo of the page.
        if (at === 'SWCH') return true
        const shown = live.rows.find(r => r.row === row)?.slots.find(s => s.slot === at) ?? null, mine = byUrl.get(url)
        return !!mine && matchSlot(mine, shown, [], prints)?.state === 'SAME'
      })
      const reference = { ...((line.reference ?? {}) as Record<string, unknown>), looks: Number((line.reference as { looks?: number } | null)?.looks ?? 0) + 1 }
      await prisma.mediaPublishLine.updateMany({ where: { id: line.id, status: line.status }, data: { reference: json(reference), ...(live.state === 'OK' ? { checkedAt: new Date() } : {}), ...(seen ? { status: 'LIVE', message: null } : {}) } })
    }
  }
  return places.length
}

/** An open photo job on this account and family: the older Amazon photo tool must not send at the same time. */
export async function photoJobOpen(rootId: string, channel: string, accountId: string): Promise<boolean> {
  return (await prisma.mediaPublishLine.count({ where: { productId: rootId, channel, accountId, status: { in: OPEN } } })) > 0
}
