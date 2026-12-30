/**
 * What the Shopify store itself shows for these listings right now: the price and the crossed-out price (compare-at). Nexus knows the
 * crossed-out price only when somebody typed or imported it here. A store can hold one of its own, and a sale of Nexus puts another in its
 * place: without this look the first one was gone after the sale. A look only, never a change; a store that does not answer is not in the answer.
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { storedCompareAt } from '../../pim/compare-at-price.js'
import { shopifyAdminReader } from '../../shopify/admin-client.js'
import { shopGid } from '../../shopify/shop-door.js'
import { getShopifyPublishMode } from '../../shopify-publish-gate.service.js'
import { cents } from '../prices/price-now.js'

export interface ShopListing { id: string; channelConnectionId: string | null; platformAttributes: unknown }
export interface ShopNow { priceCents: number | null; /** In the money of the store; null = there is none. */ compareAt: number | null; /** The clock of the store: "Europe/Rome". */ timezone: string | null }

const LOOK = 'query NexusSalePrices($ids: [ID!]!) { shop { ianaTimezone } nodes(ids: $ids) { ... on ProductVariant { id price compareAtPrice } } }'
const AT_ONCE = 100

export async function shopPricesNow(listings: readonly ShopListing[]): Promise<Map<string, ShopNow>> {
  const seen = new Map<string, ShopNow>(), byAccount = new Map<string, Array<{ id: string; gid: string }>>()
  for (const l of listings) {
    const variantId = (l.platformAttributes as { variantId?: unknown } | null)?.variantId
    if (!l.channelConnectionId || (typeof variantId !== 'string' && typeof variantId !== 'number')) continue
    byAccount.set(l.channelConnectionId, [...(byAccount.get(l.channelConnectionId) ?? []), { id: l.id, gid: shopGid('ProductVariant', String(variantId)) }])
  }
  for (const [accountId, wanted] of byAccount) {
    try {
      const { read } = await shopifyAdminReader(accountId)
      for (let i = 0; i < wanted.length; i += AT_ONCE) {
        const part = wanted.slice(i, i + AT_ONCE)
        const { data, errors } = await read<{ shop: { ianaTimezone?: string } | null; nodes: Array<{ id: string; price: string; compareAtPrice: string | null } | null> }>(LOOK, { ids: part.map((p) => p.gid) })
        if (!data?.nodes || errors.length) throw new Error(errors[0]?.message ?? 'Shopify returned no data.')
        const byId = new Map(data.nodes.flatMap((node) => (node?.id ? [[node.id, node] as const] : [])))
        for (const { id, gid } of part) {
          const node = byId.get(gid)
          if (node) seen.set(id, { priceCents: cents(node.price), compareAt: node.compareAtPrice === null || node.compareAtPrice === undefined ? null : Number(node.compareAtPrice), timezone: data.shop?.ianaTimezone ?? null })
        }
      }
    } catch (error) {
      logger.warn('[price-sales] the store did not say its prices', { accountId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return seen
}

/** `sure: false`: neither Nexus nor the store says if there is one. */
export interface CrossedOut { compareAt: number | null; sure: boolean }
/**
 * The crossed-out price a sale has to put back, for each listing with its normal price. The store is believed when Nexus never
 * wrote one (then it is surely the store's own), or when it shows that normal price and no price of Nexus is on its way to it; else it still
 * shows an older pair (a sale that has just ended), and what Nexus holds counts.
 */
export async function crossedOutBefore(listings: ReadonlyArray<ShopListing & { normalCents: number | null }>): Promise<Map<string, CrossedOut>> {
  // Nothing leaves this server, so nothing is lost in the store.
  const live = getShopifyPublishMode() === 'live'
  const [shown, waits] = live && listings.length ? await Promise.all([
    shopPricesNow(listings),
    prisma.outboundSyncQueue.findMany({ where: { channelListingId: { in: listings.map((l) => l.id) }, syncType: 'PRICE_UPDATE', isDead: false, OR: [{ syncStatus: { in: ['PENDING', 'IN_PROGRESS'] } }, { syncStatus: 'FAILED', nextRetryAt: { not: null } }] }, select: { channelListingId: true } }),
  ]) : [new Map<string, ShopNow>(), []]
  const onTheWay = new Set(waits.map((w) => w.channelListingId))
  return new Map(listings.map((l) => {
    const now = shown.get(l.id), known = storedCompareAt(l.platformAttributes)
    if (now && (known.state === 'inherited' || (now.priceCents === l.normalCents && !onTheWay.has(l.id)))) return [l.id, { compareAt: now.compareAt, sure: true }]
    return [l.id, { compareAt: known.value, sure: !live || known.state === 'stored' }]
  }))
}
export const NOT_SEEN = 'The store did not say if it had a crossed-out price of its own before the sale. After the sale it has none: look at it then.'
