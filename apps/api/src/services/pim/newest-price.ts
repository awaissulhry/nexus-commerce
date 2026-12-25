/**
 * The sender's own question before a price leaves: is it still the newest price of its listing? (24 December 2026)
 *
 * The two doors that write a price take away the older rows that wait (`priceRowsReplacedBy`). A row that is on its way at that
 * moment stays, and it can fail after that: its retry would then come after the newer price, and buyers would see the older one.
 * The same for a row that the janitor puts back, or that somebody sends again. So the sender asks here, for every lane.
 *
 * A younger price row counts whatever became of it: it says that Nexus holds another price now. One that a person cancelled too:
 * they wanted the channel to keep what it has, not to get the price before. Only one that a price door itself took away for
 * another price does not count: that other price is the newer one, also when the clock of its server was a moment behind.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { priceRowsReplacedBy, REPLACED_PRICE_MESSAGE } from './follower-price.js'

export const PRICE_REPLACED_CODE = 'PRICE_REPLACED'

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
 * The row as it may leave now, or the words why it stays. What only the older row carries is handed to the newer one while that
 * one still waits; when it went already, the older row leaves once more with the NEWER price and what it carried.
 */
export async function priceToSend<T extends PriceRow>(row: T): Promise<{ row: T } | { replaced: string }> {
  const older = (row.payload ?? {}) as Payload
  if (row.syncType !== 'PRICE_UPDATE' || !row.channelListingId || older.price == null || !row.createdAt) return { row }
  const newest = await prisma.outboundSyncQueue.findFirst({
    // `gt: 0`: only a row with a number. A bulk "sync" row of this type can carry none, and hides no price.
    where: { channelListingId: row.channelListingId, syncType: 'PRICE_UPDATE', createdAt: { gt: row.createdAt }, payload: { path: ['price'], gt: 0 },
      OR: [{ syncStatus: { not: 'CANCELLED' } }, { errorMessage: null }, { errorMessage: { not: REPLACED_PRICE_MESSAGE } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, syncStatus: true, payload: true },
  })
  if (!newest) return { row }
  const carried = onlyInTheOlder(older, newest.payload as Payload)
  if (newest.syncStatus === 'CANCELLED' || Object.keys(carried).length === 0) return { replaced: REPLACED_PRICE_MESSAGE }
  const payload = { ...(newest.payload as Payload), ...carried }
  const { count } = await prisma.outboundSyncQueue.updateMany({ where: { id: newest.id, ...priceRowsReplacedBy([row.channelListingId]) }, data: { payload: payload as Prisma.InputJsonValue } })
  if (count === 1) return { replaced: REPLACED_PRICE_MESSAGE }
  await prisma.outboundSyncQueue.update({ where: { id: row.id }, data: { payload: payload as Prisma.InputJsonValue } })
  return { row: { ...row, payload } }
}
