/**
 * The sender's own question before a price leaves: is it still the newest price of its listing? (24 December 2026)
 *
 * The two doors that write a price take away the older rows that wait (`priceRowsReplacedBy`). A row that is on its way at that
 * moment stays, and it can fail after that: its retry would then come after the newer price, and buyers would see the older one.
 * The same for a row that the janitor puts back, or that somebody sends again. So the sender asks here, for every lane.
 *
 * A younger price row counts whatever became of it: it says that Nexus holds another price now. One that a person cancelled too:
 * they wanted the channel to keep what it has, not to get the price before. Only one that a price door itself took away for
 * another price does not count: that other price is the newer one, also when the clock of its server was a moment behind. Nor one
 * that Nexus refused itself (over the ceiling): it never can go, and without a failure the older one had gone out before it.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { AMAZON_PRICE_OUTSIDE_SELLER_BOUNDS } from '../amazon/offer-attributes.js'
import { runningShopSales } from '../pricing/sales/running-shop-sale.js'
import { storedCompareAt } from './compare-at-price.js'
import { priceRowsReplacedBy, REPLACED_PRICE_MESSAGE } from './follower-price.js'

export const PRICE_REPLACED_CODE = 'PRICE_REPLACED'
/** Nexus's own refusals of a price at the send: the floor and the ceiling, and the seller's own limits at Amazon. */
const REFUSED_BY_NEXUS = ['PRICE_OUT_OF_BOUNDS', AMAZON_PRICE_OUTSIDE_SELLER_BOUNDS]

type Payload = Record<string, unknown>
interface PriceRow { id: string; syncType: string; channelListingId: string | null; createdAt: Date; payload: unknown }

/** What an older row carries beside its price, and the newer one does not know of: the end of a sale (Amazon), a struck-through price (Shopify). */
function onlyInTheOlder(older: Payload, newer: Payload): Payload {
  return {
    ...(older.saleRemoved === true && newer.saleRemoved !== true && newer.salePrice == null ? { saleRemoved: true } : {}),
    ...(older.compareAtPrice !== undefined && newer.compareAtPrice === undefined ? { compareAtPrice: older.compareAtPrice } : {}),
  }
}

/**
 * The crossed-out price (Shopify) that Nexus asked for and the store has not got yet, by listing: a new price of the listing must say it too, or
 * the store keeps the crossed-out price of a sale that is over. The newest row that names one counts; when the store took that one, or it is on
 * its way now, there is nothing to carry. One that was refused for good still counts: the store never got it.
 *
 * Only while it is still what the listing holds (`storedCompareAt`; no note = none): a sale writes the row and that note together. Another note means
 * that the row is history: the sale ended since, and the clean-up took the good row of the end (it keeps refused ones for longer), or a person
 * wrote a crossed-out price in Shopify, and Nexus read it from there.
 */
export async function struckNotThereYet(db: Pick<Prisma.TransactionClient, '$queryRaw'>, listingIds: readonly string[]): Promise<Map<string, number | null>> {
  if (!listingIds.length) return new Map()
  const rows = await db.$queryRaw<Array<{ listingId: string; status: string; struck: unknown; bag: unknown }>>`
    SELECT DISTINCT ON (q."channelListingId") q."channelListingId" AS "listingId", q."syncStatus"::text AS status, q.payload->'compareAtPrice' AS struck, l."platformAttributes" AS bag
      FROM "OutboundSyncQueue" q JOIN "ChannelListing" l ON l.id = q."channelListingId"
     WHERE q."channelListingId" = ANY(${[...listingIds]}::text[]) AND q."syncType"::text = 'PRICE_UPDATE' AND q."syncStatus"::text <> 'CANCELLED' AND q.payload ? 'compareAtPrice'
     ORDER BY q."channelListingId", q."createdAt" DESC, q.id DESC`
  return new Map(rows.flatMap((r) => {
    const struck = r.struck === null ? null : Number(r.struck)
    return r.status === 'SUCCESS' || r.status === 'IN_PROGRESS' || storedCompareAt(r.bag).value !== struck ? [] : [[r.listingId, struck] as const]
  }))
}

/** The rows of new prices say it from the start. Asked before the rows they replace are taken away. */
export async function carryStruck(db: Pick<Prisma.TransactionClient, '$queryRaw'>, rows: ReadonlyArray<{ channelListingId?: string | null; targetChannel?: unknown; payload?: unknown }>): Promise<void> {
  const shop = rows.filter((row) => row.targetChannel === 'SHOPIFY' && row.channelListingId)
  const struck = await struckNotThereYet(db, shop.map((row) => row.channelListingId!))
  for (const row of shop) if (struck.has(row.channelListingId!)) (row as { payload: Payload }).payload = { ...(row.payload as Payload), compareAtPrice: struck.get(row.channelListingId!)! }
}

/** The newest price of the listing after this row, or null: this one is still the newest. */
export async function newerPriceThan(row: PriceRow): Promise<{ id: string; syncStatus: string; payload: unknown } | null> {
  if (row.syncType !== 'PRICE_UPDATE' || !row.channelListingId || (row.payload as Payload | null)?.price == null || !row.createdAt) return null
  return prisma.outboundSyncQueue.findFirst({
    // `gt: 0`: only a row with a number. A bulk "sync" row of this type can carry none, and hides no price.
    where: { channelListingId: row.channelListingId, syncType: 'PRICE_UPDATE', createdAt: { gt: row.createdAt }, payload: { path: ['price'], gt: 0 }, AND: [
      { OR: [{ syncStatus: { not: 'CANCELLED' } }, { errorMessage: null }, { errorMessage: { not: REPLACED_PRICE_MESSAGE } }] },
      { OR: [{ syncStatus: { not: 'FAILED' } }, { errorCode: null }, { errorCode: { notIn: REFUSED_BY_NEXUS } }] },
    ] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, syncStatus: true, payload: true },
  })
}

/**
 * A row that names a crossed-out price leaves with the one the listing holds now: a person can have written another one since (`struckNotThereYet`).
 * Not while a sale has the price: what is crossed out beside a sale price is the business of the sale alone.
 */
async function withStruckOfNow<T extends PriceRow>(row: T): Promise<T> {
  const payload = (row.payload ?? {}) as Payload
  if (payload.compareAtPrice === undefined || !row.channelListingId) return row
  const holds = storedCompareAt((await prisma.channelListing.findUnique({ where: { id: row.channelListingId }, select: { platformAttributes: true } }))?.platformAttributes)
  if (holds.state === 'inherited' || holds.value === payload.compareAtPrice || (await runningShopSales(prisma, [row.channelListingId])).size) return row
  return { ...row, payload: { ...payload, compareAtPrice: holds.value } }
}

/**
 * The row as it may leave now, or the words why it stays. What only the older row carries is handed to the newer one while that
 * one still waits; when it went already, the older row leaves once more with the NEWER price and what it carried.
 */
export async function priceToSend<T extends PriceRow>(asked: T): Promise<{ row: T } | { replaced: string }> {
  const [row, newest] = await Promise.all([withStruckOfNow(asked), newerPriceThan(asked)])
  const older = (row.payload ?? {}) as Payload
  if (!newest) return { row }
  const carried = onlyInTheOlder(older, newest.payload as Payload)
  if (newest.syncStatus === 'CANCELLED' || Object.keys(carried).length === 0) return { replaced: REPLACED_PRICE_MESSAGE }
  const payload = { ...(newest.payload as Payload), ...carried }
  const { count } = await prisma.outboundSyncQueue.updateMany({ where: { id: newest.id, ...priceRowsReplacedBy([row.channelListingId!]) }, data: { payload: payload as Prisma.InputJsonValue } })
  if (count === 1) return { replaced: REPLACED_PRICE_MESSAGE }
  await prisma.outboundSyncQueue.update({ where: { id: row.id }, data: { payload: payload as Prisma.InputJsonValue } })
  return { row: { ...row, payload } }
}
