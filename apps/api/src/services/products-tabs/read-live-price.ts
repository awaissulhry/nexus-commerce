/**
 * The price of "Read from the shop": the one that stands at the channel beside the one Nexus sends there. A person ticks it by itself.
 * Taken over it is only WRITTEN DOWN (`writeChannelPrices` with `recordOnly`): the channel has it already, nothing goes out. The
 * listing then keeps its own price; Undo gives it back to the price of the product when it followed it before.
 *
 *   the price of every day, never the price of a sale   Amazon says both; at eBay a sale hides it: when eBay says that one runs,
 *                                                       or Nexus knows of one, no price is read there
 *   the same money                                       another currency is never compared
 */
import prisma from '../../db.js'
import { ebayXmlList, ebayXmlObject, ebayXmlText, parseEbayItemDocument } from '../channel-drift/ebay-content-compare.js'
import { masterCurrency } from '../fx-rate.service.js'
import { listingSendPrice } from '../pim/follower-price.js'
import { writeChannelPrices } from '../pim/channel-price-write.service.js'
import { boundsApply, priceBoundsOf, storedPriceReason } from '../price-bounds.service.js'
import type { LiveLine } from './read-live-compare.js'

export const PRICE = '__price'
export interface PriceThere { amount: number; currency: string | null; sale: boolean }
type Json = Record<string, any>
const amount = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null }

/** The price for every buyer of one Amazon SKU (`our_price`): a sale stands beside it there and does not change it. */
export function amazonPrice(attributes: Json, marketplaceId: string): PriceThere | null {
  const offer = (Array.isArray(attributes.purchasable_offer) ? attributes.purchasable_offer as Json[] : []).find((o) => (!o.marketplace_id || o.marketplace_id === marketplaceId) && (!o.audience || o.audience === 'ALL'))
  const n = amount(offer?.our_price?.[0]?.schedule?.[0]?.value_with_tax)
  return n === null ? null : { amount: n, currency: typeof offer!.currency === 'string' ? offer!.currency : null, sale: false }
}
/** The prices of one eBay item by SKU; '' is the item itself, when it has no sizes. */
export function ebayPrices(item: Json | null): Map<string, PriceThere> {
  const of = (node: Json): PriceThere | null => {
    const price = ebayXmlObject(node.StartPrice), n = amount(ebayXmlText(node.StartPrice))
    return n === null ? null : { amount: n, currency: typeof price['@_currencyID'] === 'string' ? price['@_currencyID'] : null, sale: ebayXmlObject(node.SellingStatus).PromotionalSaleDetails !== undefined || node.DiscountPriceInfo !== undefined }
  }
  if (!item) return new Map()
  const sizes = ebayXmlList(ebayXmlObject(item.Variations).Variation).map(ebayXmlObject)
  const list: Array<readonly [string, PriceThere | null]> = sizes.length ? sizes.map((v) => [ebayXmlText(v.SKU) ?? '', of(v as Json)] as const).filter(([sku]) => sku) : [['', of(item)]]
  // A sale of the whole item is a sale of each size.
  const sale = ebayXmlObject(item.SellingStatus).PromotionalSaleDetails !== undefined || item.DiscountPriceInfo !== undefined
  return new Map(list.flatMap(([sku, p]) => (p ? [[sku, { ...p, sale: p.sale || sale }] as const] : [])))
}
export const ebayItemOf = (raw: unknown): Json | null => { const r = (raw ?? {}) as { xml?: string | null; item?: Json | null }; if (r.item) return r.item; try { return r.xml ? parseEbayItemDocument(r.xml) : null } catch { return null } }

export interface PriceAt { channel: string; market: string; accountId: string; currency: string }
export interface PriceHere { listingId: string; productId: string; version: number; /** What Nexus sends there now. */ now: number | null; follows: boolean; /** Its own price, when it has one. */ own: number | null; /** Nexus knows of a discount that runs on this eBay item now. */ sale: boolean; limits: ReturnType<typeof priceBoundsOf> }
/** The prices of the main listings of these products at one place. */
export async function pricesHere(productIds: readonly string[], at: PriceAt): Promise<Map<string, PriceHere>> {
  const rows = await prisma.channelListing.findMany({ where: { productId: { in: [...productIds] }, channel: at.channel, marketplace: at.market, channelConnectionId: at.accountId, aliasKey: '' }, select: { id: true, productId: true, version: true, externalListingId: true, price: true, priceOverride: true, followMasterPrice: true, pricingRule: true, priceAdjustmentPercent: true, product: { select: { basePrice: true, minPrice: true, maxPrice: true } } } })
  // All sizes of an eBay item share its discount. A day of room on both sides: the days of a sale are those of its market.
  const items = at.channel === 'EBAY' ? [...new Set(rows.flatMap((l) => l.externalListingId ?? []))] : [], day = 24 * 60 * 60_000, now = Date.now()
  const onSale = new Set(items.length ? (await prisma.priceSaleLine.findMany({ where: { way: 'EBAY', state: { in: ['SENT', 'ON'] }, channelListing: { externalListingId: { in: items } }, sale: { firstDay: { lte: new Date(now + day) }, OR: [{ lastDay: null }, { lastDay: { gte: new Date(now - 2 * day) } }] } }, select: { channelListing: { select: { externalListingId: true } } } })).map((x) => x.channelListing?.externalListingId) : [])
  return new Map(rows.map((l) => [l.productId, { listingId: l.id, sale: onSale.has(l.externalListingId), productId: l.productId, version: l.version, follows: l.followMasterPrice !== false, own: l.followMasterPrice === false ? amount(Number(l.priceOverride ?? l.price)) : null, limits: priceBoundsOf(l.product ?? {}),
    now: amount(listingSendPrice(l as never, { masterPrice: l.product?.basePrice, marketCurrency: at.currency }).price) }]))
}
const SALE = 'A sale runs there now, so Nexus cannot see the price of every day'
export const priceWords = (n: number | null) => (n === null ? '' : n.toFixed(2))
const outside = (n: number, here: PriceHere, at: PriceAt) => (boundsApply(at.currency, masterCurrency()) && storedPriceReason(n, here.limits) ? 'It is outside the lowest and the highest price of this product. Change it in Pricing' : null)

/** The line of one size; 'same' when Nexus sends that price already, null when there is nothing to compare. */
export function priceLine(here: PriceHere | undefined, there: PriceThere | null | undefined, at: PriceAt, mayPrice: boolean): Pick<LiveLine, 'fact' | 'kind' | 'label' | 'was' | 'there' | 'value' | 'stop' | 'note'> | 'same' | null {
  if (!here || !there) return null
  const line = { fact: PRICE, kind: 'price' as const, label: 'Price', was: priceWords(here.now), there: priceWords(there.amount), note: null }, stop = (why: string) => ({ ...line, value: null, stop: why })
  if (there.currency && there.currency !== at.currency) return stop(`It is in ${there.currency} there, and this market sells in ${at.currency}`)
  if (there.sale || here.sale) return stop(SALE)
  if (there.amount === here.now) return 'same'
  if (!mayPrice) return stop('You may not change prices')
  const why = outside(there.amount, here, at)
  return why ? stop(why) : { ...line, value: there.amount, stop: null, note: here.follows ? 'It follows the price of the product now. After this it keeps its own' : null }
}

export interface PriceTake { productId: string; was: string; value: number }
export interface PriceBefore { listingId: string; productId: string; follows: boolean; price: number | null; wrote: number }
const record = (targets: Parameters<typeof writeChannelPrices>[0]['targets'], actor: string | null, reason: string) => writeChannelPrices({ targets, recordOnly: 'channel-read', actor: actor ?? 'system', source: 'MANUAL_OVERRIDE', reason })
/** Writes the ticked prices down. Inside the caller's transaction: what was typed since the look is seen here, and it stays. */
export async function takePrices(list: readonly PriceTake[], at: PriceAt, actor: string | null, place: string): Promise<{ before: PriceBefore[]; already: string[]; problems: Array<{ productId: string; words: string }> }> {
  const all = await pricesHere(list.map((t) => t.productId), at), before: PriceBefore[] = [], already: string[] = [], problems: Array<{ productId: string; words: string }> = []
  for (const t of list) {
    const here = all.get(t.productId), value = amount(t.value), say = (words: string) => { problems.push({ productId: t.productId, words }) }
    if (!here || value === null) { say('This price cannot be written here.'); continue }
    if (here.now === value) { already.push(t.productId); continue }
    if (priceWords(here.now) !== t.was) { say('The price changed in Nexus while you looked. It stays.'); continue }
    const why = here.sale ? SALE : outside(value, here, at)
    if (why) { say(`${why}.`); continue }
    const [r] = (await record([{ listingId: here.listingId, price: value, expectedVersion: here.version, expectedPrice: here.follows ? null : here.own }], actor, `Read from ${place}`)).results
    if (r.outcome === 'applied') before.push({ listingId: here.listingId, productId: t.productId, follows: here.follows, price: here.now, wrote: value })
    else if (r.outcome === 'noop') already.push(t.productId)
    else say(/waiting to be sent/.test(r.reason ?? '') ? 'A new price waits to go out for this listing. It stays.' : r.reason ?? 'This price cannot be written here.')
  }
  return { before, already, problems }
}
/** Puts the prices back that still stand as they were written; answers the products whose price somebody changed since. */
export async function putPricesBack(list: readonly PriceBefore[], at: PriceAt, actor: string | null): Promise<string[]> {
  const all = await pricesHere(list.map((b) => b.productId), at), kept: string[] = []
  for (const b of list) {
    const here = all.get(b.productId)
    if (!here || here.listingId !== b.listingId || here.follows || here.own !== b.wrote || (!b.follows && b.price === null)) { kept.push(b.productId); continue }
    let version = here.version, ok = true
    // First the number, then the hand-back: in a market with other money a listing that follows keeps the number it holds.
    for (const price of [...(b.price !== null ? [b.price] : []), ...(b.follows ? [null] : [])]) {
      const [r] = (await record([{ listingId: b.listingId, price, expectedVersion: version }], actor, 'Taken back')).results
      if (r.outcome !== 'applied' && r.outcome !== 'noop') { ok = false; break }
      version = r.version
    }
    if (!ok) kept.push(b.productId)
  }
  return kept
}
