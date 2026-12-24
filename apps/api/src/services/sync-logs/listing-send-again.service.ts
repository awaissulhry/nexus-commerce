/**
 * "Send again" in the listing window of Sync Logs (`POST /api/sync-logs/failing-listings/retry`), for the listings a
 * person sees or ticks; and, with `stockOnly`, "Push now" of Stock › Push health (`POST /api/listings/bulk-action`,
 * action `resync`) and "Resync" of the drift panel.
 *
 * Before (2026-12-24) the button wrote one FULL_SYNC row per listing of the whole colour, with the listing's id only
 * inside the payload and no number. No sender could read the listing from it: Amazon refused every row, and the Shopify
 * sender read "no number" as 0 and could empty the shop.
 *
 * Now every listing goes the two ways its other pages use, and nothing else:
 *   stock  the cascade's own row (as the stock push heal and the Matrix's Push now): under the product's stock lock, a
 *          waiting stock row of the listing is replaced, ONE QUANTITY_UPDATE names the listing, its market and its
 *          account. The sender reads the number again and holds it to the routed stock. `listingStockNow` (stock push heal)
 *          decides who may: never FBA, never a paused, closed, ended or draft listing, never an uncounted product. A
 *          following listing that still holds an older number gets the counted one first, as the cascade writes it.
 *   price  the ONE price door's send mode (`writeChannelPrices` `resend`, as Pricing's Push price): the price the listing
 *          carries now, in its market's currency, inside the floor and the ceiling.
 *   Names, texts and photos are not sent from here: Publish in the product studio shows them first.
 *
 * `planSendAgain` reads and says, per listing, what goes and what does not (and why); `sendListingsAgain` does it and says
 * what was queued. Queued is not sent: the answer never says "sent".
 */
import type { Prisma } from '@prisma/client'
import { assertPushAllowed, isStillDraftListing } from '@nexus/shared/push-lock'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { listingStockNow, type SkipReason } from '../../jobs/stock-push-heal.job.js'
import { closedMarketSet } from '../amazon-market-offer.service.js'
import { createOutboundRowsAndReturn } from '../outbound-rows.js'
import { masterCurrency } from '../fx-rate.service.js'
import { listingMarketCurrency, listingSendPrice } from '../pim/follower-price.js'
import { allMarketCurrencyRows } from '../pim/market-currency.js'
import { priceBoundsOf, storedPriceReason, zeroPriceReason } from '../price-bounds.service.js'
import { coalescePendingQuantityRows } from '../sync-coalesce.js'
import { announceListingValues } from '../listing-values-events.js'
import { ledgerInputs, loadSyncLedgers, type ProductLedger } from '../stock-pool/sync-ledgers.js'
import { resolveMembershipIntended } from '../sync-control-core.js'
import { loadChannelPolicies, policyFor } from '../sync-control-policy.service.js'
import { lockProductStock } from '../stock-lock.js'
import { SEND_AGAIN_SOURCE, STOCK_PUSH_NOW_SOURCE } from '../stock-push-sources.js'

/** The window shows 50 rows; a page of it is at most 200 (GET /sync-logs/failing-listings). */
export const SEND_AGAIN_MAX = 200

/** One half (stock or price) of one listing: it goes, with the number Nexus holds now, or it does not, and why. */
export interface SendAgainPart {
  sends: boolean
  value: number | null
  /** The price's currency; null for stock. */
  currency: string | null
  reason: string | null
}
export interface SendAgainLine {
  channelListingId: string
  productId: string
  sku: string
  name: string | null
  channel: string
  marketplace: string
  /** The seller account's name: two accounts may sell one SKU in one market. */
  account: string | null
  stock: SendAgainPart
  /** The number the listing holds, when the one that goes is another. */
  stockWas: number | null
  price: SendAgainPart
}
export interface SendAgainOptions {
  /** Only the stock number: the price is not read, not sent and not spoken of. */
  stockOnly?: boolean
}
export interface SendAgainAnswer {
  lines: SendAgainLine[]
  /** Listings with at least one half that goes, and how many stock numbers, prices and listings with nothing to send. */
  totals: { listings: number; stock: number; prices: number; nothing: number }
}

const LISTING_SELECT = {
  id: true, productId: true, channel: true, marketplace: true, region: true, externalListingId: true, quantity: true, stockBuffer: true,
  followMasterQuantity: true, fulfillmentMethod: true, syncPaused: true, offerClosedAt: true, listingStatus: true, isPublished: true,
  sourceLocationCodes: true, channelConnectionId: true,
  followMasterPrice: true, priceOverride: true, price: true, pricingRule: true, priceAdjustmentPercent: true,
  product: { select: { sku: true, name: true, isParent: true, basePrice: true, minPrice: true, maxPrice: true, fulfillmentMethod: true, deletedAt: true } },
  channelConnection: { select: { isActive: true, authStatus: true, accountLabel: true, displayName: true } },
} satisfies Prisma.ChannelListingSelect
type Listing = Prisma.ChannelListingGetPayload<{ select: typeof LISTING_SELECT }>

const ACCOUNT_DOWN = 'The sign-in of this account ended, or the account is switched off. Sign in again in Connections first.'
const DELETED = 'The product is deleted. Restore the product first.'
const PARENT = 'A main product has no stock and no price of its own. Its sizes send theirs.'
const DRAFT = 'A draft that was never published. Publish sends it.'
const STOCK_WORDS: Partial<Record<SkipReason, string>> = {
  not_a_push_channel: 'Nexus does not send stock to this channel.',
  product_deleted: DELETED,
  still_draft: DRAFT,
  account_down: ACCOUNT_DOWN,
  fba: 'Amazon counts FBA stock itself. Nexus never sends it.',
  closed: 'Inactive here (selling is paused).',
  paused: 'The stock sync is paused here. Resume it first.',
  uncounted: 'The stock was never counted, so there is no number to send. Count it first.',
}
const EXCLUDED = 'This SKU is left out of the shared stock on eBay. Take it back in first.'
const ownNumberThere = (n: number) => `This SKU has its own number there (${n}) in the shared eBay listing. Change that number instead.`

const goes = (value: number, currency: string | null = null): SendAgainPart => ({ sends: true, value, currency, reason: null })
const stays = (reason: string): SendAgainPart => ({ sends: false, value: null, currency: null, reason })
const dot = (sentence: string) => (/[.!?]$/.test(sentence) ? sentence : `${sentence}.`)

const NOT_ASKED: SendAgainPart = { sends: false, value: null, currency: null, reason: null }

type Policies = Awaited<ReturnType<typeof loadChannelPolicies>>
type Shared = Prisma.SharedListingMembershipGetPayload<{ select: typeof SHARED_SELECT }>
const SHARED_SELECT = { productId: true, itemId: true, marketplace: true, followPool: true, pinnedQuantity: true, stockBuffer: true, channelConnectionId: true } satisfies Prisma.SharedListingMembershipSelect

/** The shared-stock lines of these listings' eBay items: the sender asks the same rows before it sends a quantity. */
async function sharedLines(db: Pick<Prisma.TransactionClient, 'sharedListingMembership'>, listings: readonly Pick<Listing, 'productId' | 'channel' | 'externalListingId'>[]): Promise<Shared[]> {
  const ebay = listings.filter((l) => l.channel === 'EBAY' && l.externalListingId)
  return ebay.length === 0 ? [] : db.sharedListingMembership.findMany({
    where: { status: 'ACTIVE', productId: { in: [...new Set(ebay.map((l) => l.productId))] }, itemId: { in: [...new Set(ebay.map((l) => l.externalListingId!))] } }, select: SHARED_SELECT,
  })
}

function stockPart(l: Listing, ledger: ProductLedger | undefined, ctx: { policies: Policies; pushMethod: Parameters<typeof listingStockNow>[3]; shared: readonly Shared[] }): SendAgainPart {
  if (l.product.isParent) return stays(PARENT)
  const { skip, quantity } = listingStockNow(l, ledger, ctx.policies, ctx.pushMethod)
  if (skip === 'push_locked') return stays(assertPushAllowed(l)?.sentence ?? 'Sending is paused here.')
  if (skip !== null && skip !== 'nexus_number_differs') return stays(STOCK_WORDS[skip] ?? 'The stock cannot be sent now.')
  if (quantity === null) return stays(STOCK_WORDS.uncounted!)
  // An eBay item of the shared stock: left out there = held here too; another number there is never written over.
  const there = (l.channel === 'EBAY' ? ctx.shared : []).filter((m) => m.productId === l.productId && m.itemId === l.externalListingId).map((m) => resolveMembershipIntended({
    marketplace: m.marketplace, followPool: m.followPool, pinnedQuantity: m.pinnedQuantity, stockBuffer: m.stockBuffer,
    channelPolicy: policyFor(ctx.policies, 'EBAY', m.marketplace, m.channelConnectionId ?? l.channelConnectionId), ...ledgerInputs(ledger),
  }))
  for (const one of there) if ((one.kind === 'FOLLOW' || one.kind === 'PINNED') && one.quantity !== null && one.quantity !== quantity) return stays(ownNumberThere(one.quantity))
  if (there.length > 0 && there.every((one) => one.kind === 'PAUSED')) return stays(EXCLUDED)
  return goes(quantity)
}

interface PriceContext { closed: Set<string>; currencyRows: Awaited<ReturnType<typeof allMarketCurrencyRows>>; master: string }

function pricePart(l: Listing, ctx: PriceContext): SendAgainPart {
  if (l.product.deletedAt) return stays(DELETED)
  if (l.product.isParent) return stays(PARENT)
  if (isStillDraftListing(l)) return stays(DRAFT)
  const lock = assertPushAllowed(l)
    ?? (l.channel === 'AMAZON' && ctx.closed.has(`${l.productId}|${l.marketplace.toUpperCase()}`) ? assertPushAllowed({ offerClosedAt: 'closed' }) : null)
  if (lock) return stays(lock.sentence)
  if (accountDown(l)) return stays(ACCOUNT_DOWN)
  const currency = listingMarketCurrency(l, ctx.currencyRows)
  const send = listingSendPrice(l, { masterPrice: l.product.basePrice, marketCurrency: currency, masterCurrency: ctx.master, where: `${l.channel} ${l.marketplace}` })
  if (send.price === null) return stays(send.reason)
  const why = currency === ctx.master ? storedPriceReason(send.price, priceBoundsOf(l.product)) : zeroPriceReason(send.price)
  if (why) return stays(dot(`Not sent: ${why}`))
  return goes(send.price, currency)
}

const accountDown = (l: Listing) => !!l.channelConnection
  && (!l.channelConnection.isActive || ['needs_reauth', 'revoked', 'disconnected'].includes(l.channelConnection.authStatus))

function totalsOf(lines: SendAgainLine[]): SendAgainAnswer['totals'] {
  const sending = lines.filter((l) => l.stock.sends || l.price.sends)
  return {
    listings: sending.length,
    stock: lines.filter((l) => l.stock.sends).length,
    prices: lines.filter((l) => l.price.sends).length,
    nothing: lines.length - sending.length,
  }
}

async function readPlan(listingIds: readonly string[], { stockOnly = false }: SendAgainOptions = {}) {
  const ids = [...new Set(listingIds)]
  const rows = await prisma.channelListing.findMany({ where: { id: { in: ids } }, select: LISTING_SELECT })
  const byId = new Map(rows.map((l) => [l.id, l]))
  const listings = ids.map((id) => byId.get(id)).filter((l): l is Listing => !!l)
  const [policies, ledgers, shared, prices, { resolveCascadePushMethod: pushMethod }] = await Promise.all([
    loadChannelPolicies(),
    loadSyncLedgers(prisma, listings.map((l) => l.productId)),
    sharedLines(prisma, listings),
    stockOnly ? null : (async (): Promise<PriceContext> => ({
      currencyRows: await allMarketCurrencyRows(), master: masterCurrency(),
      closed: await closedMarketSet([...new Set(listings.filter((l) => l.channel === 'AMAZON').map((l) => l.productId))]),
    }))(),
    import('../stock-movement.service.js'),
  ])
  const lines = listings.map((l): SendAgainLine => {
    const stock = stockPart(l, ledgers.get(l.productId), { policies, pushMethod, shared })
    return {
      channelListingId: l.id, productId: l.productId, sku: l.product.sku, name: l.product.name, channel: l.channel, marketplace: l.marketplace, account: l.channelConnection?.accountLabel || l.channelConnection?.displayName || null,
      stock, stockWas: stock.sends && stock.value !== l.quantity ? l.quantity : null,
      price: prices ? pricePart(l, prices) : NOT_ASKED,
    }
  })
  return { listings: byId, lines, policies, pushMethod }
}

/** What "Send again" does for these listings. Reads only. */
export async function planSendAgain(listingIds: readonly string[], options: SendAgainOptions = {}): Promise<SendAgainAnswer> {
  const { lines } = await readPlan(listingIds, options)
  return { lines, totals: totalsOf(lines) }
}

/**
 * Queue the stock number and the price (or, `stockOnly`, the stock number) of each listing that may go. The answer says, per
 * listing, what was queued. One short transaction per listing: a sale of another product never waits for the whole list.
 */
export async function sendListingsAgain(listingIds: readonly string[], actor: string, options: SendAgainOptions = {}): Promise<SendAgainAnswer> {
  const plan = await readPlan(listingIds, options)
  const source = options.stockOnly ? STOCK_PUSH_NOW_SOURCE : SEND_AGAIN_SOURCE
  const corrected: string[] = []
  const jobs: Array<{ id: string; productId: string | null; syncType: string | null; holdUntil: Date | null }> = []

  for (const line of plan.lines) {
    if (!line.stock.sends) continue
    const listing = plan.listings.get(line.channelListingId)!
    try {
      const queued = await prisma.$transaction(async (tx) => {
        // The cascade's lock, then everything read again under it: a sale or a pause since the plan wins.
        await lockProductStock(tx, [listing.productId])
        const now = await tx.channelListing.findUnique({ where: { id: listing.id }, select: LISTING_SELECT })
        const ledger = (await loadSyncLedgers(tx as never, [listing.productId])).get(listing.productId)
        const part = now ? stockPart(now, ledger, { policies: plan.policies, pushMethod: plan.pushMethod, shared: await sharedLines(tx, [now]) }) : stays('This listing is gone.')
        if (!now || !part.sends) return { part, was: null, rows: [] }
        const was = part.value !== now.quantity ? now.quantity : null
        if (part.value !== now.quantity) {
          // As the cascade writes it: the number, the drift snapshot, and a new version for open screens.
          await tx.channelListing.update({ where: { id: now.id }, data: {
            quantity: part.value, masterQuantity: ledger?.quantity, lastSyncedAt: null, version: { increment: 1 },
          } })
          corrected.push(now.id)
        }
        await coalescePendingQuantityRows(tx, [now.id])
        const rows = await createOutboundRowsAndReturn(tx, {
          data: [{
            productId: now.productId, channelListingId: now.id, channelConnectionId: now.channelConnectionId,
            targetChannel: now.channel as never, targetRegion: now.region, externalListingId: now.externalListingId,
            syncStatus: 'PENDING', syncType: 'QUANTITY_UPDATE', holdUntil: new Date(), maxRetries: 3,
            payload: { source, productId: now.productId, channel: now.channel, marketplace: now.marketplace, quantity: part.value, stockBuffer: now.stockBuffer ?? 0, actor },
          }],
          select: { id: true, productId: true, syncType: true, holdUntil: true },
        })
        return { part, was, rows }
      })
      line.stockWas = queued.was
      line.stock = queued.part.sends && queued.rows.length === 0
        ? stays('Another business sells this SKU through the same account.')
        : queued.part
      jobs.push(...queued.rows)
    } catch (error) {
      logger.warn('sync-logs: stock not queued by Send again', { listingId: listing.id, error: error instanceof Error ? error.message : String(error) })
      line.stock = stays(dot(error instanceof Error ? error.message : 'The stock could not be queued'))
    }
  }

  const priced = plan.lines.filter((l) => l.price.sends)
  if (priced.length > 0) {
    const { writeChannelPrices } = await import('../pim/channel-price-write.service.js')
    const written = await writeChannelPrices({
      targets: priced.map((l) => ({ listingId: l.channelListingId, resend: true, unguardedReason: 'pricing-push' })),
      actor, source: 'MANUAL_OVERRIDE', reason: 'Send again (Sync Logs)',
    })
    const outcomes = new Map(written.results.map((r) => [r.listingId, r]))
    for (const line of priced) {
      const outcome = outcomes.get(line.channelListingId)
      line.price = outcome?.outcome === 'applied' && outcome.queueId
        ? goes(outcome.sentPrice ?? line.price.value!, outcome.sentCurrency ?? line.price.currency)
        : stays(dot(outcome?.reason ?? 'The price was not queued'))
    }
  }

  const waiting = plan.lines.filter((l) => l.stock.sends || l.price.sends).map((l) => l.channelListingId)
  if (waiting.length > 0) {
    await prisma.channelListing.updateMany({ where: { id: { in: waiting } }, data: { syncRetryCount: 0, syncStatus: 'PENDING', lastSyncStatus: 'PENDING' } })
  }
  if (jobs.length > 0) {
    // After commit; the drain's one-minute loop sends any row whose job is lost.
    const { fireOutboundJobs } = await import('../outbound-enqueue.js')
    await fireOutboundJobs(jobs, { source })
  }
  if (corrected.length > 0) announceListingValues(corrected, ['quantity'], 'push-now')
  const totals = totalsOf(plan.lines)
  logger.info('sync-logs: Send again', { actor, source, asked: plan.lines.length, ...totals })
  return { lines: plan.lines, totals }
}
