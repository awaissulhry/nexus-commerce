/**
 * "Set price" for many listings (`POST /api/listings/bulk-action`), its Undo, and what every bulk job of Listings says.
 *
 * Until 24 December 2026 the job pinned each listing through the price door alone and kept nothing of before: the page could
 * only say "there is no undo". Now the job changes the prices the way Pricing does (`pricing/prices/price-change.ts`): the
 * same walls (floor, smallest margin, ceiling, a sale that runs), the same record of the price before, the same Undo. The
 * job's id is the id of the change, so Listings, Pricing and Settings › Change history all take back the same thing, once.
 * "Follow master" takes own prices away: they are written down in the same record.
 *
 * Each listing is its own unit: one that breaks is named, with "Try again", and the others are done and can be taken back. The
 * job runs in parts: the progress moves. No question is asked here (a job has nobody to ask): the page asks before it sends.
 *
 * What a job says stays in its log, which many people read. So a refusal never says what a price leaves.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { countryName } from '../numbers/vat.js'
import { BROKEN_PRICE } from '../pim/channel-price-write.service.js'
import { keepRecord } from '../pim/price-write-each.js'
import { listingMarketCurrency } from '../pim/follower-price.js'
import { allMarketCurrencyRows } from '../pim/market-currency.js'
import { CHANGE, changePrices, QUESTIONS, undoPrices, type ChangeLine } from '../pricing/prices/price-change.js'
import { ListingPricingError } from './listing-pricing-edit.service.js'

/** Prices in one part of the job. */
export const PRICE_PART = 50

/** Why one listing stayed as it was. `again`: nothing is wrong with the change, it can be tried once more. `saleId`: a sale holds the price. */
export interface BulkFailure { words: string; again?: true; saleId?: string }
/** What became of one listing. `failed`: the reason it kept its price. `note`: saved, and not sent. */
export interface BulkPriceLine { failed?: BulkFailure; note?: string; changed?: true }

/** A listing in words: "RV-1 on Amazon Italy", and its money. */
export interface ListingName { sku: string; where: string; currency: string }
const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export async function nameListings(ids: readonly string[]): Promise<Map<string, ListingName>> {
  const [listings, currencies] = await Promise.all([
    prisma.channelListing.findMany({ where: { id: { in: [...ids] } }, select: { id: true, channel: true, marketplace: true, product: { select: { sku: true } }, channelConnection: { select: { isPrimary: true, accountLabel: true, displayName: true } } } }),
    allMarketCurrencyRows(),
  ])
  return new Map(listings.map((l) => {
    const account = l.channelConnection && !l.channelConnection.isPrimary ? l.channelConnection.accountLabel ?? l.channelConnection.displayName : null
    const market = /^[A-Z]{2}$/.test(l.marketplace) ? (l.marketplace === 'UK' ? 'UK' : countryName(l.marketplace)) : ''
    return [l.id, { sku: l.product?.sku ?? '', where: [CHANNEL[l.channel] ?? l.channel, market, account ? `(${account})` : ''].filter(Boolean).join(' '), currency: listingMarketCurrency(l, currencies) ?? '' }]
  }))
}

/** Words of ours go to the person as they are; an error of the database or the code does not: it is logged, and the listing can be tried again. */
export class BulkLineError extends Error { constructor(readonly failure: BulkFailure) { super(failure.words) } }
export const BROKEN_LINE = 'Nexus could not save this one. Nothing was changed on it. Try it again.'
const MOVED = 'Somebody changed this listing at the same moment. Try it again.'
export function failureOf(error: unknown): BulkFailure {
  if (error instanceof BulkLineError) return error.failure
  if (error instanceof ListingPricingError && error.statusCode < 500) {
    const saleId = error.details.saleId
    return error.details.currentVersion !== undefined ? { words: MOVED, again: true } : { words: error.message, ...(typeof saleId === 'string' ? { saleId } : {}) }
  }
  logger.error('listings bulk: one listing could not be changed', { error: error instanceof Error ? error.message : String(error) })
  return { words: BROKEN_LINE, again: true }
}

/** One line of a job's log. `reason` is the whole sentence (the log's readers); the page puts the parts together itself. */
export const failureLine = (listingId: string, f: BulkFailure, name: ListingName | undefined) => ({
  listingId, reason: name?.sku && !f.words.startsWith(name.sku) ? `${name.sku} on ${name.where}: ${f.words}` : f.words,
  ...(name?.sku ? { sku: name.sku, where: name.where, words: f.words } : {}), ...(f.again ? { again: true } : {}), ...(f.saleId ? { saleId: f.saleId } : {}),
})

export async function setPricePart(input: { jobId: string; listingIds: readonly string[]; price: number; actor: string | null }): Promise<Map<string, BulkPriceLine>> {
  const priceCents = Math.round(input.price * 100)
  const { answer, changed } = await changePrices(input.listingIds.map((listingId) => ({ listingId, priceCents, own: true as const })), {
    by: input.actor, yes: QUESTIONS, what: 'Set price on Listings', source: 'BULK_OVERRIDE', changeId: input.jobId,
  })
  const lines = new Map<string, BulkPriceLine>(input.listingIds.map((id) => [id, {}]))
  for (const id of changed) lines.set(id, { changed: true })
  for (const h of answer.held) lines.set(h.listingId, { changed: true, note: h.words })
  for (const r of answer.refused) {
    const again = r.no === 'CHANGED' || r.words === BROKEN_PRICE
    lines.set(r.listingId, { failed: { words: r.no === 'CHANGED' ? MOVED : r.words === BROKEN_PRICE ? BROKEN_LINE : r.plain ?? r.words ?? 'The price was not changed.', ...(again ? { again: true as const } : {}), ...(r.saleId ? { saleId: r.saleId } : {}) } })
  }
  return lines
}

export async function undoPricePart(input: { jobId: string; listingIds: readonly string[]; actor: string | null }): Promise<Map<string, BulkPriceLine>> {
  const answer = await undoPrices(input.jobId, input.actor, new Date(), input.listingIds)
  const lines = new Map<string, BulkPriceLine>(input.listingIds.map((id) => [id, answer ? {} : { failed: { words: 'The price before was not kept.' } }]))
  for (const l of answer?.left ?? []) lines.set(l.listingId, { failed: { words: l.words } })
  return lines
}

/** The own prices that "Follow master" took away, in the record that Settings › Change history reads and takes back. */
export function keepFollowed(jobId: string, taken: ReadonlyArray<{ listingId: string; price: number }>, names: ReadonlyMap<string, ListingName>, by: string | null): Promise<boolean> {
  const lines = taken.flatMap(({ listingId, price }): ChangeLine[] => {
    const name = names.get(listingId)
    return name ? [{ listingId, ...name, follow: false, priceCents: Math.round(price * 100), nextCents: null }] : []
  })
  return lines.length ? keepRecord({ userId: by, entityType: CHANGE, entityId: jobId, action: 'set-prices', before: { lines } as never, after: { count: lines.length }, metadata: { what: 'Follow master on Listings' } }) : Promise.resolve(true)
}

/** The listings whose price a job changed (`rollbackData.prices`), read with care. */
export function bulkPriceChangesOf(rollbackData: unknown): string[] {
  const list = rollbackData && typeof rollbackData === 'object' ? (rollbackData as { prices?: unknown }).prices : undefined
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []
}
