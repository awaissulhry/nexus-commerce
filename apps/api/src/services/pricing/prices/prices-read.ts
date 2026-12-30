/**
 * Pricing › Prices: every price of the business, each with why it is so, what it leaves, its floor and ceiling, what is on
 * the channel and what waits. One read for all of it (nine questions to the database, side by side), whatever the number
 * of products: nothing is asked again for a row. Kept for 15 seconds, so a filter or a second page costs nothing.
 *
 * Money is whole cents in the money of the market. null = not known, never 0.
 */
import { Prisma } from '@prisma/client'
import { FLOOR_MARGIN, keepOf, LOW_MARGIN, lowestPriceFor, type PriceParts } from '@nexus/shared/price-keep'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import prisma from '../../../db.js'
import { WorkspaceCache } from '../../../lib/workspace-cache.js'
import { masterCurrency } from '../../fx-rate.service.js'
import { countryName } from '../../numbers/vat.js'
import { readProducts, sharedSku, type ProductInfo } from '../../numbers/products.js'
import { HELD_PRICE_CODES, listingMarketCurrency } from '../../pim/follower-price.js'
import { limitsToday, limitWords, rateOn } from '../../pim/floor-today.js'
import { PRICE_REPLACED_CODE } from '../../pim/newest-price.js'
import { saleWindowColumnsExist } from '../../pim/sale-window.js'
import { compareSizes } from '../../reviews/review-fit.js'
import { saleWhen, todayIn } from '../sale-days.js'
import { cents, normalPrice, type Why } from './price-now.js'
import { partsOf, priceBook, type PartsHow, type PriceBook } from './price-book.js'

export const NEEDS = ['LOST', 'UNDER', 'LOW', 'WRONG', 'NO_COST', 'SALE_ENDED', 'SALE_HIGH', 'REFUSED'] as const
export type Need = (typeof NEEDS)[number]
export const CHANNEL_NAMES: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
const CHANNELS = Object.keys(CHANNEL_NAMES)

/** What happens to the last price that was sent. No state = the channel took it. */
export type SendState = 'WAITS' | 'SENDING' | 'AGAIN' | 'REFUSED' | 'HELD'
export interface PriceSend { state: SendState; priceCents: number | null; at: string; words: string | null }

export interface PriceCell {
  listingId: string
  /** The version of the listing: sent back with a new price, so that nobody writes over somebody. */
  v: number
  /** What a buyer pays today. */
  priceCents: number | null
  why: Why
  /** The price without the sale; the same as `priceCents` when none runs. */
  normalCents: number | null
  whyNormal: Why
  /** It follows the master price (also when it keeps a price of its own because the market has other money). */
  follows: boolean
  /** An own price: what the master price would make of it. Absent when it follows, or when the market has other money. */
  masterCents?: number
  /** RULE: +10 = master and 10 %. */
  percent?: number
  sale?: { priceCents: number; from: string | null; until: string | null; name: string | null; saleId: string | null }
  /** The next sale that waits for its day. */
  next?: { priceCents: number; from: string; until: string | null; name: string | null }
  keepCents: number | null
  margin: number | null
  /** Which of `parts` counts here: the page works out the same sum while a person types. */
  parts: number | null
  floorCents: number | null
  /**
   * TYPED: the floor of the product. MARGIN: worked out with the smallest margin a person gave the product. Both are walls (but see
   * `limitsAsk`), and the higher one counts. COSTS: nobody said a floor; worked out with 15 %: Nexus asks once and then does as told. A price that
   * loses money is asked about whatever the floor says (`losesMoney`).
   * A floor and a ceiling typed in euro count in a market with other money too, with the rate of the day.
   */
  floorHow: 'TYPED' | 'MARGIN' | 'COSTS' | null
  ceilingCents: number | null
  /** The typed floor and ceiling of this cell are in other money: a question, not a wall, because the rate moves (`pim/floor-today.ts`). */
  limitsAsk?: true
  /** With `limitsAsk`, when a typed floor counts: the smallest margin of the product, worked out in this money. That one stays a wall. */
  marginCents?: number
  /** A floor or a ceiling is typed, and there is no rate for the money of this market: it cannot be looked at. */
  noRate?: true
  buyBox?: 'WON' | 'LOST'
  /** Lost: the price of the other seller, and ours that should win it back (null = the price is not the reason). */
  sellerCents?: number
  winCents?: number | null
  /** The channel shows another price than ours. */
  liveCents?: number
  send?: PriceSend
  suggestion?: { id: string; priceCents: number }
  needs?: Need[]
  /** Not on sale there now. A price can still be set. */
  off?: 'DRAFT' | 'PAUSED' | 'ENDED'
  /** Extra listings of this product in the same account and market. */
  more?: Array<{ listingId: string; v: number; label: string | null; priceCents: number | null }>
}
export interface PriceSize {
  productId: string
  sku: string
  size: string | null
  sold: number
  costCents: number | null
  masterCents: number | null
  floorCents: number | null
  ceilingCents: number | null
  /** The smallest margin of this product; its worked-out floors leave this. `marginTyped`: a person gave it. */
  minMargin: number
  marginTyped: boolean
  cells: Record<string, PriceCell>
}
export interface PriceRow { key: string; familyId: string; name: string; colour: string | null; sku: string; photo: string | null; type: string | null; brand: string | null; sold: number; sizes: PriceSize[] }
export interface PriceColumn { key: string; channel: string; channelName: string; market: string; name: string; currency: string; account: string | null; /** Only where it sells in other money than the master price: how much of it one euro is today; null = no rate. */ rate?: number | null }
export interface PartsRow extends PriceParts { how: PartsHow }
export interface PriceTable { /** The money of the master price, the floor and the ceiling. */ master: string; columns: PriceColumn[]; parts: PartsRow[]; rows: PriceRow[]; counts: PriceCounts; types: string[]; at: string; returnsKnown: boolean }
export interface PriceCounts { families: number; sizes: number; prices: number; onSale: number; costKnown: number; needs: Record<Need, number>; buyBox: { won: number; seen: number } }

interface ListingRow {
  id: string; productId: string; channel: string; marketplace: string; accountId: string | null; aliasKey: string; aliasLabel: string | null; version: number
  price: unknown; priceOverride: unknown; followMasterPrice: boolean; pricingRule: string | null; priceAdjustmentPercent: unknown
  salePrice: unknown; saleStart: string | null; saleEnd: string | null
  listingStatus: string; isPublished: boolean; externalListingId: string | null; syncPaused: boolean; offerActive: boolean; closed: boolean
  method: string | null; referral: number | null; fbaFee: number | null
}

async function listingRows(only?: readonly string[]): Promise<ListingRow[]> {
  const windows = await saleWindowColumnsExist(prisma as never)
  const days = windows ? Prisma.sql`to_char(l."salePriceStart", 'YYYY-MM-DD') AS "saleStart", to_char(l."salePriceEnd", 'YYYY-MM-DD') AS "saleEnd"` : Prisma.sql`NULL AS "saleStart", NULL AS "saleEnd"`
  return prisma.$queryRaw<ListingRow[]>`
    SELECT l.id, l."productId", l.channel, l.marketplace, l."channelConnectionId" AS "accountId", l."aliasKey", a.label AS "aliasLabel", l.version,
           l.price::float8 AS price, l."priceOverride"::float8 AS "priceOverride", l."followMasterPrice", l."pricingRule"::text AS "pricingRule", l."priceAdjustmentPercent"::float8 AS "priceAdjustmentPercent",
           l."salePrice"::float8 AS "salePrice", ${days}, l."listingStatus", l."isPublished", l."externalListingId", l."syncPaused", l."offerActive", (l."offerClosedAt" IS NOT NULL) AS closed,
           COALESCE(l."fulfillmentMethod"::text, p."fulfillmentMethod"::text) AS method, l."referralFeePercent"::float8 AS referral, l."estimatedFbaFee"::float8 AS "fbaFee"
      FROM "ChannelListing" l
      JOIN "Product" p ON p.id = l."productId" AND p."deletedAt" IS NULL AND p."isParent" = false
      LEFT JOIN "ProductListingAlias" a ON a.id = l."aliasId"
     WHERE ${only ? Prisma.sql`l.id IN (${Prisma.join([...only])})` : Prisma.sql`l.channel IN (${Prisma.join(CHANNELS)})`} AND NOT EXISTS (SELECT 1 FROM "Product" c WHERE c."parentId" = p.id AND c."deletedAt" IS NULL)`
}

const later = <T>(rows: readonly T[], key: (row: T) => string) => new Map(rows.map((r) => [key(r), r]))

/** `only`: these listings and nothing else (a price that is saved is checked on its own, whatever the size of the shop). */
export async function readPriceTable(now = new Date(), opts: { book?: PriceBook; only?: readonly string[] } = {}): Promise<PriceTable> {
  const [book, listings, markets, accounts, sends, boxes, wrong, waiting, taken, sales] = await Promise.all([
    opts.book ?? priceBook(now),
    opts.only && !opts.only.length ? [] : listingRows(opts.only),
    prisma.marketplace.findMany({ select: { channel: true, code: true, currency: true } }),
    prisma.channelConnection.findMany({ select: { id: true, channelType: true, displayName: true, accountLabel: true, isPrimary: true, createdAt: true } }),
    // The newest price row of a listing says what happens to its price; one the channel took needs no words.
    prisma.$queryRaw<Array<{ listingId: string; status: string; code: string | null; words: string | null; price: number | null; hold: Date | null; at: Date; sentAt: Date | null; again: Date | null; dead: boolean }>>`
      SELECT DISTINCT ON (q."channelListingId") q."channelListingId" AS "listingId", q."syncStatus"::text AS status, q."errorCode" AS code, q."errorMessage" AS words,
             CASE WHEN jsonb_typeof(q.payload->'price') = 'number' THEN (q.payload->>'price')::float8 END AS price, q."holdUntil" AS hold, q."createdAt" AS at, q."syncedAt" AS "sentAt", q."nextRetryAt" AS again, q."isDead" AS dead
        FROM "OutboundSyncQueue" q
       WHERE q."syncType" = 'PRICE_UPDATE' AND q."syncStatus"::text <> 'CANCELLED' AND q."errorCode" IS DISTINCT FROM ${PRICE_REPLACED_CODE} AND q."channelListingId" IS NOT NULL AND q."createdAt" > ${new Date(now.getTime() - 90 * 86_400_000)}
       ORDER BY q."channelListingId", q."createdAt" DESC`,
    prisma.$queryRaw<Array<{ productId: string; marketplace: string; ours: boolean; box: number | null; lowest: number | null }>>`
      SELECT DISTINCT ON (b."productId", b.marketplace) b."productId", b.marketplace, b."isOurOffer" AS ours, b."buyBoxPrice"::float8 AS box, b."lowestCompetitorPrice"::float8 AS lowest
        FROM "BuyBoxHistory" b WHERE b.channel = 'AMAZON' AND b."observedAt" > ${new Date(now.getTime() - 3 * 86_400_000)}
       ORDER BY b."productId", b.marketplace, b."observedAt" DESC`,
    prisma.syncHealthLog.findMany({
      where: { conflictType: 'CHANNEL_PRICE_READBACK', resolutionStatus: 'UNRESOLVED', productId: { not: null }, createdAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } },
      select: { productId: true, channel: true, conflictData: true, createdAt: true }, orderBy: { createdAt: 'asc' },
    }),
    prisma.repricingDecision.findMany({ where: { state: 'WAITS', waitsFor: { not: null } }, select: { id: true, waitsFor: true, newPrice: true } }),
    prisma.$queryRaw<Array<{ listingId: string; price: number }>>`
      SELECT DISTINCT ON (d."channelListingId") d."channelListingId" AS "listingId", d."newPrice"::float8 AS price FROM "RepricingDecision" d
       WHERE d.state = 'USED' AND d."channelListingId" IS NOT NULL ORDER BY d."channelListingId", d."decidedAt" DESC`,
    prisma.priceSaleLine.findMany({
      where: { state: { in: ['PLANNED', 'SENT', 'ON', 'NOT_BACK'] }, channelListingId: { not: null } },
      select: { channelListingId: true, state: true, way: true, salePrice: true, wasPrice: true, putBack: true, markdownId: true, channelListing: { select: { externalListingId: true } }, sale: { select: { id: true, name: true, firstDay: true, lastDay: true } } },
    }),
  ])
  const productIds = [...new Set(listings.map((l) => l.productId))]
  const [products, limits] = await Promise.all([
    readProducts(productIds),
    prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, basePrice: true, minPrice: true, maxPrice: true, minMargin: true, parentId: true } }),
  ])
  const limitOf = later(limits, (p) => p.id)
  const sendOf = later(sends, (q) => q.listingId)
  const boxOf = later(boxes, (b) => `${b.productId}|${b.marketplace}`)
  const waitsOf = new Map(waiting.map((d) => [d.waitsFor!, d]))
  const takenOf = new Map(taken.map((d) => [d.listingId, cents(d.price)]))
  const wrongOf = new Map(wrong.map((w) => [wrongKey(w), w]))
  const salesOf = new Map<string, typeof sales>()
  for (const line of sales) salesOf.set(line.channelListingId!, [...(salesOf.get(line.channelListingId!) ?? []), line])
  const along = await ebayAlong(sales)
  const master = masterCurrency()

  const { columns, columnOf } = columnsOf(listings, markets, accounts, book.ctx.home)
  for (const c of columns) if (c.currency !== master) c.rate = perMaster(book, master, c.currency)
  const parts: PartsRow[] = []
  const partIndex = new Map<string, number>()
  const partsIn = (row: PartsRow): number => {
    const key = JSON.stringify(row)
    let at = partIndex.get(key)
    if (at === undefined) { at = parts.push(row) - 1; partIndex.set(key, at) }
    return at
  }

  const todays = new Map<string, string>()
  const today = (marketplace: string) => {
    if (!todays.has(marketplace)) todays.set(marketplace, todayIn(marketplace, now, book.ctx.place.timeZone))
    return todays.get(marketplace)!
  }

  const sizes = new Map<string, PriceSize>()
  for (const id of productIds) {
    const info = products.get(id)
    const own = limitOf.get(id)
    if (!info || !own) continue
    const minMargin = Number(own.minMargin ?? 0)
    sizes.set(id, {
      productId: id, sku: info.sku, size: info.size, sold: book.sold.get(id) ?? 0, costCents: info.costCents, masterCents: positive(cents(own.basePrice)),
      floorCents: positive(cents(own.minPrice)), ceilingCents: positive(cents(own.maxPrice)), minMargin: minMargin > 0 ? minMargin : FLOOR_MARGIN, marginTyped: minMargin > 0, cells: {},
    })
  }

  /** Extra listings: put under their main one at the end, whichever came first in the read. */
  const extras: Array<{ size: PriceSize; key: string; extra: NonNullable<PriceCell['more']>[number] }> = []
  for (const l of listings) {
    const size = sizes.get(l.productId)
    const column = columnOf(l)
    if (!size || !column) continue
    const normal = normalPrice(l, { master: size.masterCents === null ? null : size.masterCents / 100, currency: column.currency, masterCurrency: master, autoCents: takenOf.get(l.id) })
    // Asked for by name, an extra listing is a price like any other.
    if (l.aliasKey !== '' && !opts.only) {
      extras.push({ size, key: column.key, extra: { listingId: l.id, v: l.version, label: l.aliasLabel, priceCents: normal.priceCents } })
      continue
    }
    const fba = l.channel === 'AMAZON' && l.method === 'FBA'
    const worked = partsOf(book, { channel: l.channel, marketplace: l.marketplace, currency: column.currency, fba, costCents: size.costCents, referralPercent: l.channel === 'AMAZON' ? l.referral : null, fbaFeeCents: cents(l.fbaFee) })
    // Only a listing that sells in the money of the master price can follow it.
    const typed = column.currency === master
    const limits = limitsOf(size, worked?.parts ?? null, typed ? 1 : perMaster(book, master, column.currency), !typed)
    const cell: PriceCell = {
      listingId: l.id, v: l.version, priceCents: normal.priceCents, why: normal.why, normalCents: normal.priceCents, whyNormal: normal.why, follows: l.followMasterPrice !== false, ...(normal.percent ? { percent: normal.percent } : {}),
      keepCents: null, margin: null, parts: worked ? partsIn({ ...worked.parts, how: worked.how }) : null,
      ...limits,
      ...offOf(l),
    }
    if (!cell.follows && typed) {
      const back = normalPrice({ ...l, followMasterPrice: true }, { master: size.masterCents === null ? null : size.masterCents / 100, currency: column.currency, masterCurrency: master })
      if (back.priceCents !== null && back.why !== 'OWN') cell.masterCents = back.priceCents
    }
    const needs: Need[] = []

    // ── the sale ──
    const lines = salesOf.get(l.id) ?? (l.channel === 'EBAY' && l.externalListingId && normal.priceCents !== null ? along(l.externalListingId, normal.priceCents) : [])
    const day = today(l.marketplace)
    const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
    const running = lines.find((s) => s.state === 'ON' || (s.state === 'SENT' && dayText(s.sale.firstDay)! <= day && (s.sale.lastDay === null || day <= dayText(s.sale.lastDay)!)))
    const planned = lines.find((s) => s.state !== 'NOT_BACK' && s !== running && dayText(s.sale.firstDay)! > day)
    // The sale price of a listing goes to Amazon only: on another channel no buyer ever sees it.
    const own = l.salePrice !== null && l.channel === 'AMAZON' ? saleWhen({ start: l.saleStart, end: l.saleEnd }, day) : null
    if (own === 'RUNNING' || (running && running.way !== 'AMAZON')) {
      const salePrice = own === 'RUNNING' ? cents(l.salePrice)! : cents(running!.salePrice)!
      // Shopify knows no sale: Nexus put the sale price in, so the price of before stands on the line. A listing that followed the master goes
      // back to the master price of the day, which can have moved since.
      if (running?.way === 'SHOPIFY') { const follows = (running.putBack as { follow?: boolean } | null)?.follow === true; cell.normalCents = (follows ? cell.masterCents : undefined) ?? cents(running.wasPrice); cell.whyNormal = 'OWN' }
      cell.sale = { priceCents: salePrice, from: own === 'RUNNING' ? l.saleStart : dayText(running!.sale.firstDay), until: own === 'RUNNING' ? l.saleEnd : dayText(running!.sale.lastDay), name: running?.sale.name ?? null, saleId: running?.sale.id ?? null }
      cell.priceCents = salePrice
      cell.why = 'SALE'
    }
    if (own === 'PLANNED') cell.next = { priceCents: cents(l.salePrice)!, from: l.saleStart!, until: l.saleEnd, name: planned?.sale.name ?? null }
    else if (planned) cell.next = { priceCents: cents(planned.salePrice)!, from: dayText(planned.sale.firstDay)!, until: dayText(planned.sale.lastDay), name: planned.sale.name }
    if (lines.some((s) => s.state === 'NOT_BACK')) needs.push('SALE_ENDED')
    // The master price fell under a sale that runs or waits: a buyer pays more in the "sale". Nexus says it; a person decides.
    const onOffer = cell.sale ?? cell.next
    if (!cell.off && onOffer && cell.normalCents !== null && onOffer.priceCents >= cell.normalCents) needs.push('SALE_HIGH')

    // ── what it leaves ──
    const keep = worked && cell.priceCents !== null ? keepOf(cell.priceCents, worked.parts) : null
    if (keep) { cell.keepCents = keep.keepCents; cell.margin = keep.margin }
    const live = !cell.off
    if (live && cell.priceCents !== null) {
      if ((cell.floorCents !== null && cell.priceCents < cell.floorCents) || losesMoney(keep)) needs.push('UNDER')
      else if (keep && keep.margin < LOW_MARGIN) needs.push('LOW')
    }

    // ── the Buy Box, the channel, what waits ──
    const box = live && l.channel === 'AMAZON' ? boxOf.get(`${l.productId}|${l.marketplace}`) : undefined
    if (box) {
      cell.buyBox = box.ours ? 'WON' : 'LOST'
      const other = [box.box, box.lowest].map(cents).filter((v): v is number => v !== null && v > 0)
      if (!box.ours) {
        needs.push('LOST')
        if (other.length) {
          cell.sellerCents = Math.min(...other)
          cell.winCents = cell.priceCents !== null && cell.sellerCents <= cell.priceCents ? cell.sellerCents - 1 : null
        }
      }
    }
    const q = sendOf.get(l.id)
    const send = q ? sendOfRow(q) : null
    if (send) { cell.send = send; if (send.state === 'REFUSED') needs.push('REFUSED') }
    const seen = wrongOf.get(`${l.channel}|${l.productId}|${l.marketplace}`) ?? wrongOf.get(`${l.channel}|${l.id}`)
    const seenCents = seen ? liveCentsOf(seen.conflictData) : null
    // Seen before the last price went out: it says nothing about that one.
    if (live && seen && seenCents !== null && (!q || (q.sentAt ?? q.at) < seen.createdAt) && seenCents !== cell.normalCents && seenCents !== cell.priceCents) { cell.liveCents = seenCents; needs.push('WRONG') }
    const waits = waitsOf.get(l.id)
    if (waits) cell.suggestion = { id: waits.id, priceCents: cents(waits.newPrice)! }
    if (needs.length) cell.needs = needs
    // Two listings of one size in one market, asked by name: each keeps its own place.
    size.cells[size.cells[column.key] ? `${column.key}#${l.id}` : column.key] = cell
  }
  for (const { size, key, extra } of extras) if (size.cells[key]) (size.cells[key].more ??= []).push(extra)

  const rows = rowsOf([...sizes.values()].filter((s) => Object.keys(s.cells).length), products)
  return { master, columns, parts, rows, counts: countsOf(rows), types: [...new Set(rows.map((r) => r.type).filter((t): t is string => !!t))].sort(), at: now.toISOString(), returnsKnown: book.returnsKnown }
}

type SaleLine = { state: string; way: string; salePrice: unknown; wasPrice: unknown; putBack?: unknown; markdownId: string | null; channelListing: { externalListingId: string | null } | null; sale: { id: string; name: string; firstDay: Date; lastDay: Date | null } }
/** eBay discounts a listing as a whole: a size that is not in the sale gets the discount of its listing all the same, and buyers pay that price. */
async function ebayAlong(sales: readonly SaleLine[]) {
  const open = sales.filter((s) => s.way === 'EBAY' && s.markdownId && s.channelListing?.externalListingId && s.state !== 'NOT_BACK')
  const cuts = open.length ? new Map((await prisma.ebayMarkdown.findMany({ where: { id: { in: [...new Set(open.map((s) => s.markdownId!))] } }, select: { id: true, discountType: true, discountValue: true } })).map((m) => [m.id, m])) : new Map()
  // One line for each discount of a listing; its price is worked out from the price of the size that goes along.
  const byItem = new Map<string, Map<string, SaleLine>>()
  for (const s of open) { const item = s.channelListing!.externalListingId!; byItem.set(item, (byItem.get(item) ?? new Map()).set(s.markdownId!, s)) }
  return (item: string, priceCents: number): SaleLine[] => [...(byItem.get(item)?.values() ?? [])].flatMap((s) => {
    const cut = cuts.get(s.markdownId!)
    const saleCents = cut?.discountType === 'PERCENTAGE' ? Math.round(priceCents * (1 - Number(cut.discountValue) / 100)) : priceCents - (cents(s.wasPrice)! - cents(s.salePrice)!)
    return cut && saleCents > 0 ? [{ ...s, salePrice: saleCents / 100, wasPrice: priceCents / 100 }] : []
  })
}
/** Less than nothing is left of the price: that is asked about once, also when a floor was typed that is lower than the costs. */
export const losesMoney = (keep: { keepCents: number } | null | undefined): boolean => !!keep && keep.keepCents < 0
/** How much of the market's money one euro (the money of the master price) is today; null = no rate. */
const perMaster = (book: PriceBook, master: string, currency: string): number | null => rateOn(book.ctx.perEuro, master, currency, book.today)
/** The floor that nobody goes under with a yes; null = there is none (the worked-out floor and a floor in other money only ask). */
export const wallOf = (cell: Pick<PriceCell, 'floorCents' | 'floorHow' | 'limitsAsk' | 'marginCents'>): number | null =>
  cell.floorHow === null || cell.floorHow === 'COSTS' ? null : cell.floorHow === 'TYPED' && cell.limitsAsk ? cell.marginCents ?? null : cell.floorCents
/** What the typed floor and ceiling of a cell in other money say about a price; null = nothing. */
export const typedLimitWords = (cents: number, size: Pick<PriceSize, 'floorCents' | 'ceilingCents'>, cell: PriceCell, currency: string, master: string): string | null =>
  (cell.limitsAsk ? limitWords(cents, size, { floorCents: cell.floorHow === 'TYPED' ? cell.floorCents : null, ceilingCents: cell.ceilingCents }, currency, master) : null)
/** The floor and the ceiling of one price: what a person typed, in the money of the market, and what the costs ask for. `other`: the market has other money than the master price. */
export function limitsOf(size: Pick<PriceSize, 'floorCents' | 'ceilingCents' | 'minMargin' | 'marginTyped'>, parts: PriceParts | null, rate: number | null, other = false): Pick<PriceCell, 'floorCents' | 'floorHow' | 'ceilingCents' | 'noRate' | 'limitsAsk' | 'marginCents'> {
  const { floorCents: typed, ceilingCents } = rate === null ? { floorCents: null, ceilingCents: null } : limitsToday(size, rate)
  const worked = parts ? lowestPriceFor(parts, size.minMargin) : null
  const margin = size.marginTyped ? worked : null
  const [floorCents, floorHow] = typed !== null && (margin === null || typed >= margin) ? [typed, 'TYPED' as const] : margin !== null ? [margin, 'MARGIN' as const] : worked !== null ? [worked, 'COSTS' as const] : [null, null]
  const asks = other && (floorHow === 'TYPED' || ceilingCents !== null)
  return { floorCents, floorHow, ceilingCents, ...(asks ? { limitsAsk: true as const, ...(floorHow === 'TYPED' && margin !== null ? { marginCents: margin } : {}) } : {}), ...(rate === null && (size.floorCents !== null || size.ceilingCents !== null) ? { noRate: true as const } : {}) }
}

const positive = (value: number | null) => (value !== null && value > 0 ? value : null)

function offOf(l: ListingRow): { off?: PriceCell['off'] } {
  if (isStillDraftListing(l)) return { off: 'DRAFT' }
  if (l.closed || ['ENDED', 'INACTIVE', 'DELETED'].includes(l.listingStatus) || !l.offerActive) return { off: 'ENDED' }
  return l.syncPaused ? { off: 'PAUSED' } : {}
}

function sendOfRow(q: { status: string; code: string | null; words: string | null; price: number | null; hold: Date | null; at: Date; again: Date | null; dead: boolean }): PriceSend | null {
  const row = (state: SendState, at: Date, words: string | null = null): PriceSend => ({ state, priceCents: cents(q.price), at: at.toISOString(), words })
  switch (q.status) {
    case 'SUCCESS': return null
    case 'PENDING': return row('WAITS', q.hold ?? q.at)
    case 'IN_PROGRESS': return row('SENDING', q.at)
    case 'SKIPPED': return (HELD_PRICE_CODES as readonly string[]).includes(q.code ?? '') ? row('HELD', q.at, q.words) : row('REFUSED', q.at, q.words)
    default: return q.again && !q.dead ? row('AGAIN', q.again, q.words) : row('REFUSED', q.at, q.words)
  }
}

/** A finding names its market (Amazon, eBay) or its listing (Shopify). */
function wrongKey(w: { channel: string; productId: string | null; conflictData: unknown }): string {
  const remote = ((w.conflictData ?? {}) as { remote?: Record<string, unknown> }).remote ?? {}
  if (typeof remote.listingId === 'string') return `${w.channel}|${remote.listingId}`
  const market = String(remote.marketplace ?? '').toUpperCase().replace(/^EBAY_/, '')
  return `${w.channel}|${w.productId}|${market === 'GB' ? 'UK' : market}`
}
function liveCentsOf(data: unknown): number | null {
  const remote = ((data ?? {}) as { remote?: Record<string, unknown> }).remote ?? {}
  return cents(remote.amazonPrice ?? remote.shopifyPrice ?? remote.ebayPrice ?? remote.etsyPrice)
}

type Account = { id: string; channelType: string; displayName: string | null; accountLabel: string | null; isPrimary: boolean; createdAt: Date }
/** One column for each market; a second account of a channel has its own. The home market of Amazon stands first. */
function columnsOf(listings: readonly ListingRow[], markets: ReadonlyArray<{ channel: string; code: string; currency: string }>, accounts: readonly Account[], home: string) {
  const main = new Map<string, string | null>()
  for (const channel of CHANNELS) {
    const own = accounts.filter((a) => a.channelType === channel).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.getTime() - b.createdAt.getTime())
    const count = (id: string | null) => listings.filter((l) => l.channel === channel && l.accountId === id).length
    const [first] = own.some((a) => a.isPrimary) ? own : [...own].sort((a, b) => count(b.id) - count(a.id))
    main.set(channel, first?.id ?? null)
  }
  const name = later(accounts, (a) => a.id)
  const byKey = new Map<string, PriceColumn & { count: number }>()
  const keyOf = (l: ListingRow) => (l.accountId === null || l.accountId === main.get(l.channel) ? `${l.channel}:${l.marketplace}` : `${l.channel}:${l.marketplace}:${l.accountId}`)
  for (const l of listings) {
    const key = keyOf(l)
    const known = byKey.get(key)
    if (known) { known.count++; continue }
    const currency = listingMarketCurrency(l, markets)
    // A market without a currency has no price anybody could read.
    if (!currency) continue
    const account = key.split(':').length > 2 ? name.get(l.accountId!) : null
    byKey.set(key, {
      key, channel: l.channel, channelName: CHANNEL_NAMES[l.channel] ?? l.channel, market: l.marketplace,
      name: /^[A-Z]{2}$/.test(l.marketplace) ? (l.marketplace === 'UK' ? 'UK' : countryName(l.marketplace)) : 'All countries', currency, account: account ? account.displayName ?? account.accountLabel ?? 'Second account' : null, count: 1,
    })
  }
  const columns = [...byKey.values()].sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel) || Number(a.account !== null) - Number(b.account !== null)
    || Number(b.market === home) - Number(a.market === home) || b.count - a.count || a.key.localeCompare(b.key))
  return { columns: columns.map(({ count: _count, ...c }): PriceColumn => c), columnOf: (l: ListingRow) => byKey.get(keyOf(l)) }
}

function rowsOf(sizes: readonly PriceSize[], products: ReadonlyMap<string, ProductInfo>): PriceRow[] {
  const groups = new Map<string, PriceSize[]>()
  for (const s of sizes) { const key = products.get(s.productId)!.groupId; const all = groups.get(key); if (all) all.push(s); else groups.set(key, [s]) }
  return [...groups].map(([key, own]): PriceRow => {
    const infos = own.map((s) => products.get(s.productId)!)
    const [first] = infos
    return {
      key, familyId: first.parentId ?? first.id, name: first.name, colour: first.colour, sku: sharedSku(own.map((s) => s.sku)), photo: infos.find((p) => p.photo)?.photo ?? null, type: first.type, brand: first.brand,
      sold: own.reduce((n, s) => n + s.sold, 0), sizes: own.sort((a, b) => (a.size && b.size ? compareSizes(a.size, b.size) : a.sku.localeCompare(b.sku))),
    }
  }).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name) || (a.colour ?? '').localeCompare(b.colour ?? ''))
}

/** Every number counts prices (one size on one market); "No cost" counts sizes. */
function countsOf(rows: readonly PriceRow[]): PriceCounts {
  const needs = Object.fromEntries(NEEDS.map((n) => [n, 0])) as Record<Need, number>
  const counts: PriceCounts = { families: rows.length, sizes: 0, prices: 0, onSale: 0, costKnown: 0, needs, buyBox: { won: 0, seen: 0 } }
  for (const size of rows.flatMap((r) => r.sizes)) {
    counts.sizes++
    if (size.costCents === null) needs.NO_COST++
    else counts.costKnown++
    for (const cell of Object.values(size.cells)) {
      if (cell.off) continue
      counts.prices++
      if (cell.sale) counts.onSale++
      if (cell.buyBox) { counts.buyBox.seen++; if (cell.buyBox === 'WON') counts.buyBox.won++ }
      for (const need of cell.needs ?? []) needs[need]++
    }
  }
  return counts
}

// ── one read for everybody who looks at the same moment ──
const KEEP_MS = 15_000
const tables = new WorkspaceCache<'table', { at: number; table: Promise<PriceTable> }>(1)
export function priceTable(opts: { fresh?: boolean; now?: Date } = {}): Promise<PriceTable> {
  const now = opts.now ?? new Date()
  const held = tables.get('table')
  if (held && !opts.fresh && now.getTime() - held.at < KEEP_MS) return held.table
  const table = readPriceTable(now)
  tables.set('table', { at: now.getTime(), table })
  table.catch(() => { if (tables.get('table')?.table === table) tables.delete('table') })
  return table
}
/** After a price was changed here, the next read is a new one. */
export const forgetPrices = () => { tables.clear() }

// ── the question of the page ──
export interface PricesAsk { search?: string; channels?: string[]; types?: string[]; why?: string[]; need?: string; from?: number; take?: number }
export function pageOf(table: PriceTable, ask: PricesAsk, money: boolean): Omit<PriceTable, 'rows'> & { rows: PriceRow[]; found: number; from: number; money: boolean } {
  const words = (ask.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const channels = new Set(ask.channels?.map((c) => c.toUpperCase()))
  const columns = channels.size ? table.columns.filter((c) => channels.has(c.channel)) : table.columns
  const keys = new Set(columns.map((c) => c.key))
  const why = new Set(ask.why?.map((w) => w.toUpperCase()))
  const need = NEEDS.find((n) => n === ask.need?.toUpperCase())
  const cellFits = (cell: PriceCell) => (!why.size || why.has(cell.why)) && (!need || need === 'NO_COST' || !!cell.needs?.includes(need))
  const found = table.rows.flatMap((row): PriceRow[] => {
    if (ask.types?.length && !ask.types.includes(row.type ?? '')) return []
    const inRow = `${row.name} ${row.colour ?? ''} ${row.sku} ${row.brand ?? ''}`.toLowerCase()
    // "storm m": a word that is a size of this product means that size, not the letter in the name.
    const named = new Set(row.sizes.flatMap((x) => x.size?.toLowerCase() ?? []))
    const sizes = row.sizes.flatMap((size): PriceSize[] => {
      if (!words.every((w) => (named.has(w) ? size.size?.toLowerCase() === w : inRow.includes(w) || size.sku.toLowerCase().includes(w)))) return []
      const cells = channels.size ? Object.fromEntries(Object.entries(size.cells).filter(([key]) => keys.has(key))) : size.cells
      if (!Object.keys(cells).length) return []
      if (need === 'NO_COST' && size.costCents !== null) return []
      if ((why.size || need) && need !== 'NO_COST' && !Object.values(cells).some(cellFits)) return []
      return [cells === size.cells ? size : { ...size, cells }]
    })
    return sizes.length ? [sizes.length === row.sizes.length && !channels.size ? row : { ...row, sizes }] : []
  })
  const from = Math.max(0, Math.floor(ask.from ?? 0))
  const rows = found.slice(from, from + Math.min(500, Math.max(1, Math.floor(ask.take ?? 100))))
  const page = { ...table, columns, rows, found: found.length, from, money }
  return money ? page : withoutMoney(page)
}

/** Who may not see costs sees prices, sales, the Buy Box and what waits; nothing that is worked out from a cost. */
function withoutMoney<T extends { rows: PriceRow[]; parts: PartsRow[]; counts: PriceCounts }>(page: T): T {
  const hidden: Need[] = ['UNDER', 'LOW', 'NO_COST']
  return {
    ...page, parts: [], counts: { ...page.counts, costKnown: 0, needs: { ...page.counts.needs, UNDER: 0, LOW: 0, NO_COST: 0 } },
    rows: page.rows.map((r) => ({ ...r, sizes: r.sizes.map((s) => ({
      ...s, costCents: null,
      cells: Object.fromEntries(Object.entries(s.cells).map(([key, c]) => {
        const needs = c.needs?.filter((n) => !hidden.includes(n))
        return [key, { ...c, keepCents: null, margin: null, parts: null, ...(c.floorHow !== 'TYPED' ? { floorCents: null, floorHow: null } : {}), needs: needs?.length ? needs : undefined }]
      })),
    })) })),
  }
}
