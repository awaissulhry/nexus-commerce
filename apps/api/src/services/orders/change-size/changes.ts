/**
 * Another size is sent in place of the ordered one: every try is a row (`OrderLineChange`), and this file is the one place that
 * reads and names them. The work is in swap.ts (stock, line, parcels), the steps in change-size.service.ts.
 *
 *   way HERE   only Nexus knows it: the order on the channel keeps its size (Amazon, eBay, Etsy; Shopify too, when a person
 *              changed it there by hand)
 *   way SHOP   the order itself changes, at Shopify
 *
 *   ASKING     Shopify is being called right now        NOT_SURE   nobody knows what came of it; both sizes are kept
 *   DONE       the other size is sent                   UNDONE     a person took it back       REFUSED   nothing changed
 *
 * At most one try is open per order (`openOrderId` is unique in the database). While it is, `Order.changeOpen` stops every new
 * label (fulfillment/order-wait.ts).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'

type Db = Prisma.TransactionClient | typeof prisma

/** The one switch of "Change size", off by default. */
export const CHANGE_SIZE_SWITCH = 'NEXUS_ENABLE_CHANGE_SIZE'
export const changeSizeIsOn = (): boolean => process.env[CHANGE_SIZE_SWITCH] === 'true'
export const CHANGE_SIZE_OFF = 'Changing a size is switched off on this server. Answer the buyer first.'

export type ChangeWay = 'HERE' | 'SHOP'
export type ChangeState = 'ASKING' | 'NOT_SURE' | 'REFUSED' | 'DONE' | 'UNDONE'
/** A press never needs this long: its calls end after a minute each. After it, nobody knows. */
export const ASKING_DEAD_MS = 5 * 60_000

export const CHANGE_SELECT = {
  id: true, orderId: true, orderItemId: true, openOrderId: true, channel: true, way: true, state: true, fromProductId: true, fromSku: true, fromSize: true, toProductId: true, toSku: true, toSize: true, quantity: true, reason: true,
  fromLineRef: true, toLineRef: true, channelWords: true, undoOfId: true, askedBy: true, askedAt: true, settledAt: true, settledBy: true,
} as const
export type SizeChangeRow = Prisma.OrderLineChangeGetPayload<{ select: typeof CHANGE_SELECT }>

/** Every try of an order, the newest first. */
export const changesOf = (orderId: string, db: Db = prisma): Promise<SizeChangeRow[]> => db.orderLineChange.findMany({ where: { orderId }, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }], take: 50, select: CHANGE_SELECT })

/** The change a person can still take back on this line: its newest one, when it is done and is not an Undo itself. */
export function undoable(changes: readonly SizeChangeRow[], lineId: string): SizeChangeRow | null {
  const last = changes.find((c) => c.orderItemId === lineId && c.state !== 'REFUSED')
  return last?.state === 'DONE' && !last.undoOfId ? last : null
}

/** What the buyer ordered on this line, as the channel and the invoice have it. */
export const orderedSkuOf = (line: { sku: string; orderedSku?: string | null }): string => line.orderedSku?.trim() || line.sku

/**
 * The line somebody means by a SKU. The CHANNEL names what the buyer ordered; a person with the piece in the HAND names what was
 * sent. Both are tried, their own word first: with 42 and 43 swapped on two lines the other order would find the wrong piece.
 * The piece that comes back is always the one that was sent: `line.productId`, also when the channel says the old size.
 */
export function lineBySku<T extends { sku: string; orderedSku?: string | null }>(lines: readonly T[], sku: string | null | undefined, by: 'CHANNEL' | 'HAND'): T | undefined {
  const name = sku?.trim().toLowerCase()
  if (!name) return undefined
  const is = (text: string | null | undefined) => text?.trim().toLowerCase() === name
  const [ordered, sent] = [(l: T) => is(orderedSkuOf(l)), (l: T) => is(l.sku)]
  return by === 'CHANNEL' ? lines.find(ordered) ?? lines.find(sent) : lines.find(sent) ?? lines.find(ordered)
}

/**
 * A reader writes the SKU and the product of a line it read: only while the line is sent as ordered. Asked in the write itself,
 * so a change that commits at this moment is not written over.
 */
export const writeReadLine = (orderId: string, externalLineItemId: string, data: { sku: string; productId?: string }) => prisma.orderItem.updateMany({ where: { orderId, externalLineItemId, orderedSku: null }, data })
/** The lines as they are now, for a hold: what is sent, not what a read says. */
export const linesNow = (orderId: string) => prisma.orderItem.findMany({ where: { orderId }, select: { productId: true, quantity: true, sku: true } })
/** The lines of an order that are sent in another size than ordered. */
export const swappedLines = (orderId: string) => prisma.orderItem.findMany({ where: { orderId, orderedSku: { not: null } }, select: { id: true, sku: true, orderedSku: true, productId: true, externalLineItemId: true } })

const sizeWord = (size: string | null, sku: string) => size ?? sku
/** "Size 43 is sent in place of 42". */
export const changeWords = (c: Pick<SizeChangeRow, 'fromSize' | 'fromSku' | 'toSize' | 'toSku' | 'way' | 'state' | 'undoOfId'>): string => {
  const [from, to] = [sizeWord(c.fromSize, c.fromSku), sizeWord(c.toSize, c.toSku)]
  if (c.state === 'ASKING') return `Shopify is asked to change size ${from} to ${to}`
  if (c.state === 'NOT_SURE') return `Not sure if Shopify changed size ${from} to ${to}`
  if (c.state === 'REFUSED') return `Size ${from} was not changed to ${to}`
  return c.undoOfId ? `Taken back: size ${to} is sent again` : c.way === 'SHOP' ? `Size ${from} is now ${to} in the order` : `Size ${to} is sent in place of ${from}`
}

/**
 * For the Shopify importer. `open`: Shopify is being asked right now, so the lines of a new read may be the old or the new ones:
 * they are left alone. `gone`: lines of Shopify that another line took the place of; an old read must not bring them back.
 */
export async function shopLineChanges(orderId: string, db: Db = prisma): Promise<{ open: boolean; gone: ReadonlySet<string> }> {
  const rows = await db.orderLineChange.findMany({ where: { orderId, way: 'SHOP', state: { in: ['ASKING', 'NOT_SURE', 'DONE', 'UNDONE'] } }, select: { state: true, fromLineRef: true, openOrderId: true } })
  return { open: rows.some((r) => r.openOrderId !== null), gone: new Set(rows.filter((r) => r.openOrderId === null).flatMap((r) => r.fromLineRef ?? [])) }
}
