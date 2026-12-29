import type { ReadinessVerdict } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { marketLanguages } from '../pim/market-languages.js'
import { summarizeReadinessIndex, type ScopeState } from '../pim/scope-readiness.service.js'
import { scopeVerdict } from '../pim/readiness-verdict.js'
import { listingShopifyProductId } from '../shopify/product-owner-row.js'
import { familyPrints, knownShopifyMedia, liveReadOf, type LiveRead } from './media-live.service.js'
import { matchSlot, notMine, type MyPhoto, type SlotMatch } from './live-photo-match.js'
import { placeRows, type PlaceRow } from './media-place-rows.js'
import { amazonMarketKey, familyRoot, loadMediaContext, projectDestination, type Destination, type MediaContext } from './media-plan.service.js'
import { cannotSend, type LineStatus } from './media-publish.service.js'
import { placeWords } from './photo-use.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'

/**
 * Images server (2026-12-24) — the places of a product and what each shows. `mediaPlaces` is the list on the left (a photo and
 * a state for each); `mediaPlace` is one place, asked at a click: a small answer, read from the database only. No channel is
 * called here. The words of the dot are the dot's own (`readiness-verdict.ts`); the photo state is about photos alone.
 */

export type PhotoTone = 'live' | 'changed' | 'sending' | 'failed' | 'draft' | 'unknown' | 'neutral'
export interface PhotoState { tone: PhotoTone; words: string; /** Photos that are not the same as on sale (one of a colour counts once, not once for each size). */ changed: number }
export interface PlaceSummary { key: string; market: string | null; channel: string; name: string; account: string | null; mark: number | null; /** Its first photo. */ photo: string | null; photos: PhotoState; ownPhotos: boolean; canSend: boolean; why: string | null; readAt: string | null }
export interface PlaceDot { state: ScopeState; summary: string; headline: string }
export interface LiveSlot { slot: string; url: string | null; width: number | null; height: number | null; match: SlotMatch['state'] | null; words: string | null
  /** The channel has this photo and the plan does not know it: a publish leaves it unless a person takes it off. On Amazon a
   *  slot my plan leaves empty; in a gallery (eBay, Shopify) a photo that is none of the family's own. */
  extra?: true }

const LINE = { placeKey: true, marketplace: true, status: true, sku: true, message: true, updatedAt: true, sentAt: true, lineKey: true } as const
type LastLine = { placeKey: string; marketplace: string; status: string; sku: string; message: string | null; updatedAt: Date; sentAt: Date | null; lineKey: string }

/** Each listing's newest line: a failed SKU that went out later is no failure any more. */
async function lastLines(rootId: string): Promise<LastLine[]> {
  const rows = await prisma.mediaPublishLine.findMany({ where: { productId: rootId }, orderBy: { createdAt: 'desc' }, take: 1000, select: LINE })
  return [...new Map(rows.reverse().map(l => [`${l.placeKey}|${l.lineKey}`, l])).values()]
}

/** My photos next to the ones on sale, slot by slot. A row the channel could not answer has no comparison. */
export function compareRows(ctx: Pick<MediaContext, 'library'>, mine: readonly PlaceRow[], live: LiveRead | null, prints: Readonly<Record<string, string>>, options: { /** Amazon: photos live in named slots. */ bySlot?: boolean; /** The shop's ids of media that are known. */ known?: ReadonlySet<string> } = {}): Array<{ row: string; label: string; productId: string | null; sku: string | null; value: string | null; error: string | null; slots: LiveSlot[] }> {
  if (!live?.readAt) return []
  const byId = new Map(ctx.library.map(p => [p.id, p as MyPhoto])), library = ctx.library.filter(p => (p.mediaType ?? 'IMAGE') === 'IMAGE') as MyPhoto[]
  const order = (slot: string) => slot === 'MAIN' ? 0 : slot === 'SWCH' ? 99 : Number(slot.replace(/\D/g, '')) || 98
  const rows = [...mine.map(r => r.row), ...live.rows.map(r => r.row).filter(row => !mine.some(m => m.row === row))]
  return rows.map(row => {
    const own = mine.find(r => r.row === row), on = live.rows.find(r => r.row === row)
    const slots = [...new Set([...(own?.slots.map(s => s.slot) ?? []), ...(on?.slots.map(s => s.slot) ?? [])])].sort((a, b) => order(a) - order(b))
    const base = { row, label: own?.label ?? on!.label, productId: own?.productId ?? on?.productId ?? null, sku: own?.sku ?? on?.sku ?? null, value: own?.value ?? null }
    // A row that was not read (an SKU without a listing there, or an error) is not known. It is never "Not on sale yet".
    if (!on || on.error) return { ...base, error: on?.error ?? null, slots: slots.map(slot => ({ slot, url: null, width: null, height: null, match: 'NOT_KNOWN' as const, words: 'Not known' })) }
    return { ...base, error: null, slots: slots.flatMap(slot => {
      const photo = on.slots.find(s => s.slot === slot) ?? null, wanted = own?.slots.find(s => s.slot === slot), asset = wanted ? byId.get(wanted.assetId) ?? null : null
      // Amazon does not show a swatch among its photos: its absence says nothing.
      if (slot === 'SWCH' && (!photo || wanted)) return []
      const match = matchSlot(asset, photo, library, prints), extra = !!photo && (options.bySlot ? !wanted : photo.slot !== 'Variant' && !(photo.id && options.known?.has(photo.id)) && notMine(photo, library, prints))
      return [{ slot, url: photo?.url || null, width: photo?.width ?? null, height: photo?.height ?? null, match: extra && !wanted ? 'EXTRA' as const : match?.state ?? null, words: match?.reason ?? null, ...(extra ? { extra } : {}) }]
    }) }
  })
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/**
 * How many photos are in this state, as a person counts them: Amazon answers per SKU, and one photo of a colour with six
 * sizes is one photo, not six. A size that shows another photo in that slot counts by itself.
 */
export const photosIn = (rows: ReturnType<typeof compareRows>, state: SlotMatch['state']) => new Set(rows.flatMap(r => r.slots.filter(s => s.match === state).map(s => `${r.value ?? r.row}|${s.slot}|${s.words}`))).size

function photoState(input: { d: Destination; market: string | null; own: boolean; lines: readonly LastLine[]; onChannel: boolean; live: LiveRead | null; rows: ReturnType<typeof compareRows> }): PhotoState {
  // A market with its own photos gets them only by the ZIP: a send of "all markets" says nothing about it.
  const lines = input.market && input.own ? [] : input.lines.filter(l => l.placeKey === input.d.key), of = (...states: LineStatus[]) => lines.filter(l => states.includes(l.status as LineStatus)).length
  const changed = photosIn(input.rows, 'DIFFERENT'), unknown = photosIn(input.rows, 'NOT_KNOWN')
  const open = of('WAITING', 'SENDING')
  if (open) return { tone: 'sending', words: `Sending ${lines.length - open} of ${lines.length}`, changed }
  const failed = of('FAILED', 'UNKNOWN')
  if (failed) return { tone: 'failed', words: input.d.channel === 'AMAZON' ? `${plural(failed, 'SKU')} failed` : 'Send failed', changed }
  if (!input.onChannel) return { tone: 'draft', words: 'Draft', changed: 0 }
  if (!input.live?.readAt) return { tone: 'unknown', words: input.live?.state === 'READING' ? 'Reading what is on sale' : input.live?.state === 'FAILED' ? 'Could not be read' : input.own && input.market ? 'Own photos, by ZIP' : 'Not read yet', changed: 0 }
  if (changed) return { tone: 'changed', words: input.own && input.market ? `${changed} ${changed === 1 ? 'waits' : 'wait'} for the ZIP` : `${changed} changed`, changed }
  const more = photosIn(input.rows, 'EXTRA')
  return unknown ? { tone: 'unknown', words: `${unknown} not known`, changed: 0 } : { tone: 'live', words: more ? `Live, and ${more} more there` : 'Live', changed: 0 }
}

export interface Loaded { ctx: MediaContext; lines: LastLine[]; reads: Array<{ placeKey: string; market: string; live: LiveRead }>; prints: Record<string, string>; onChannel(d: Destination, market?: string | null): boolean }
/** What every place of a family needs, read once (also for many products in one press: `photos-many.service.ts`). */
export async function load(productId: string): Promise<Loaded> {
  const rootId = await familyRoot(productId)
  const [ctx, lines, reads, prints, listings] = await Promise.all([loadMediaContext(rootId, { pictures: false }), lastLines(rootId), prisma.mediaLiveRead.findMany({ where: { productId: rootId } }), familyPrints(rootId),
    prisma.channelListing.findMany({ where: { product: { OR: [{ id: rootId }, { parentId: rootId }], deletedAt: null }, OR: [{ externalListingId: { not: null } }, { platformProductId: { not: null } }, { channel: 'SHOPIFY' }] }, select: { channel: true, marketplace: true, channelConnectionId: true, aliasKey: true, externalListingId: true, platformProductId: true } })])
  return { ctx, lines, prints, reads: reads.map(r => ({ placeKey: r.placeKey, market: r.market, live: liveReadOf(r)! })),
    onChannel: (d, market) => !!d.shopifyProducts?.length || listings.some(l => l.channel === d.channel && l.channelConnectionId === d.accountId && (d.channel === 'AMAZON' || l.aliasKey === (d.alias?.id ?? '')) && (d.channel !== 'EBAY' || l.marketplace === d.marketplace) && (!market || l.marketplace === market)
      && (d.channel === 'SHOPIFY' ? !!listingShopifyProductId(l) || !!l.externalListingId : !!(l.externalListingId || l.platformProductId))) }
}

/** An Amazon market, as its buyers see it: its own photos below the account's, in its language. */
async function marketView(d: Destination, market: string) { return { market, languages: await marketLanguages('AMAZON', market).catch(() => d.languages) } }

export async function summary(at: Loaded, d: Destination, market: string | null): Promise<{ place: PlaceSummary; rows: PlaceRow[]; layout: ReturnType<typeof projectDestination>; live: LiveRead | null; compared: ReturnType<typeof compareRows> }> {
  const own = market ? at.ctx.byKey.has(amazonMarketKey(d.accountId, market)) : at.ctx.byKey.has(d.key)
  const layout = projectDestination(at.ctx, d, {}, market && own ? await marketView(d, market) : undefined), rows = placeRows(at.ctx, d, layout)
  const live = at.reads.find(r => r.placeKey === d.key && r.market === (d.channel === 'AMAZON' ? market ?? d.markets[0] ?? '' : ''))?.live ?? null, compared = compareRows(at.ctx, rows, live, at.prints, { bySlot: d.channel === 'AMAZON', ...(d.channel === 'SHOPIFY' && live?.readAt ? { known: await knownShopifyMedia(at.ctx, d) } : {}) })
  const why = market && own ? 'Amazon takes photos of one market only by hand: get the ZIP.' : cannotSend(d, layout), first = rows.find(r => r.slots.length)?.slots[0].assetId
  return { rows, layout, live, compared, place: { key: d.key, market, channel: d.channel, name: placeWords({ ...d, market }), account: d.accountLabel, mark: d.listingMark, photo: first ? at.ctx.assets.get(first)?.url ?? null : null,
    photos: photoState({ d, market, own, lines: at.lines, onChannel: at.onChannel(d, market), live, rows: compared }), ownPhotos: own, canSend: !why, why, readAt: live?.readAt ?? null } }
}

/** Every place with its photo and its state: Shared, each account and market, each listing. */
export async function mediaPlaces(productId: string): Promise<{ rootId: string; shared: { photo: string | null; words: string }; places: PlaceSummary[]; canPublish: number }> {
  const at = await load(productId), places: PlaceSummary[] = []
  for (const d of at.ctx.destinations) {
    places.push((await summary(at, d, null)).place)
    if (d.channel === 'AMAZON' && d.targetable) for (const market of d.markets) places.push((await summary(at, d, market)).place)
  }
  const plan = at.ctx.byKey.get('SHARED')?.plan.sets, first = plan?.common?.[0]?.assetId ?? Object.values(plan?.values ?? {}).find(v => v.length)?.[0]?.assetId
  // "Publish photos · 3": the photos Nexus can send now and that are not on sale. A place that was never read is not counted.
  return { rootId: at.ctx.root.id, shared: { photo: first ? at.ctx.assets.get(first)?.url ?? null : null, words: 'For every place' }, places, canPublish: places.filter(p => p.canSend && !p.market).reduce((n, p) => n + p.photos.changed, 0) }
}

/** The index the dot is drawn from: the family's rows for the channel and account a place's key names. */
const readDotRows = (productId: string, key: string) => { const [, channel, , accountId] = key.split(':')
  return prisma.readinessIndex.findMany({ where: { product: { OR: [{ id: productId }, { parentId: productId }, { children: { some: { id: productId } } }, { parent: { children: { some: { id: productId } } } }], deletedAt: null }, channel, accountId }, include: { product: { select: { sku: true } } } }) }
/** The dot of this place, in its own words. */
async function dotOf(d: Destination, market: string, language: string, all: Awaited<ReturnType<typeof readDotRows>>): Promise<PlaceDot & Pick<ReadinessVerdict, 'details' | 'items' | 'more'>> {
  const code = d.marketplace === 'GLOBAL' && d.channel !== 'AMAZON' ? undefined : market
  const rows = all.filter(r => (!code || r.market === code) && (d.channel === 'AMAZON' || r.aliasId === (d.alias?.id ?? null)))
  const spoken = rows.some(r => r.language === language) ? language : rows[0]?.language ?? language, own = rows.filter(r => r.language === spoken)
  const coordinate = { channel: d.channel, market: code ?? rows[0]?.market ?? null, accountId: d.accountId, aliasId: d.alias?.id ?? null }
  const { state } = summarizeReadinessIndex(own, coordinate, spoken, placeWords(d))
  const verdict = scopeVerdict(own.map(r => ({ ...r, sku: r.product?.sku })), coordinate, state, spoken)
  return { state, summary: verdict.summary, headline: verdict.headline, details: verdict.details, items: verdict.items, more: verdict.more }
}

/** One place: its rows and slots, its state, what is on sale, and why it can or cannot be sent. */
export async function mediaPlace(productId: string, input: { key: string; market?: string | null }) {
  const [at, index] = await Promise.all([load(productId), readDotRows(productId, input.key)])
  const d = at.ctx.destinations.find(x => x.key === input.key)
  if (!d) throw new WorkspaceScopeError('This place is not one of the product\'s places any more. Reload the page.', 404)
  const market = d.channel === 'AMAZON' && input.market ? input.market.toUpperCase() : null
  if (market && !d.markets.includes(market)) throw new WorkspaceScopeError(`This Amazon account has no listing of this product on ${market}.`, 404)
  const { place, rows, layout, live, compared } = await summary(at, d, market)
  const shown = market ?? (d.marketplace === 'GLOBAL' ? d.markets[0] ?? '' : d.marketplace), language = (await marketLanguages(d.channel, shown).catch(() => [] as string[]))[0] ?? d.languages.find(l => l !== 'mul') ?? at.ctx.mainLanguage
  const checks = [...new Map(layout.checks.map(c => [`${c.severity}|${c.message}`, c])).values()]
  return { ...place, revisions: layout.revisions, language, dot: await dotOf(d, shown, language, index), rows, checks,
    live: { state: live?.state ?? 'NEVER', readAt: live?.readAt ?? null, error: live?.error ?? null, digest: live?.digest ?? null, different: photosIn(compared, 'DIFFERENT'), rows: compared },
    failed: at.lines.filter(l => l.placeKey === d.key && ['FAILED', 'UNKNOWN'].includes(l.status)).map(l => ({ sku: l.sku, status: l.status, message: l.message })) }
}
