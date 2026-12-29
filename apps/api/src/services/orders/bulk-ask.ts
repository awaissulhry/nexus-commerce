/**
 * What a button for many orders must ask before it works: each ticked order that waits for a person, with its reason in words. "Release"
 * and "Mark shipped" of Orders. READ ONLY: one set of reads for all of them; nothing is refused here, a person decides.
 *
 * No rule of its own: the hold, the blocked buyer and an open cancel are fulfillment/order-wait.ts, the wishes of the buyer are `askFirst`
 * (order-facts.ts), the goods are fulfillment/ship-readiness.ts, and what "Mark shipped" refuses is mark-shipped.ts.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { blockOf, hasPrintedLabel, openAtChannel, openHoldOf, waitOf, WAIT_SELECT } from '../fulfillment/order-wait.js'
import { WAITING_FOR_STOCK } from '../fulfillment/part-shipment.service.js'
import { loadShipReadiness, type ShipReadiness, type ShortLine } from '../fulfillment/ship-readiness.js'
import { LEFT_STATUSES, shipsWithoutLabel } from '../fulfillment/ship-shipment.service.js'
import { pendingOrdersWhere } from '../fulfillment/shipment-read.service.js'
import { holdsUnrecordedLabel } from '../fulfillment/shipment.service.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { notNow } from './mark-shipped.js'
import { amazonShipsOrder, askFirst, shortBuyer } from './order-facts.js'
import { openPayments } from './unpaid.js'

export const ASK_ACTS = ['release', 'shipped'] as const
export type AskAct = (typeof ASK_ACTS)[number]
export interface AskLine { id: string; number: string; buyer: string | null; why: string; /** false = the press cannot do it, whatever a person says. */ can: boolean }
export interface AskAnswer {
  lines: AskLine[]
  /** The orders the press works on without a question. */
  go: string[]
  /** They left, or they are cancelled: the press has nothing to do there. */
  closed: number
  /** false = the stock could not be read, so no order is said to miss its goods. */
  stockKnown: boolean
}

const SELECT = {
  id: true, channel: true, fulfillmentMethod: true, status: true, deletedAt: true, channelOrderId: true, customerName: true, ...WAIT_SELECT,
  shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' as const } }, select: { status: true, heldReason: true, labelUrl: true, sendcloudParcelId: true, labelPrintedAt: true, carrierCode: true, trackingNumber: true, carrierShipmentId: true } },
  mcfShipments: { where: { status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } }, select: { id: true, status: true } },
  items: { select: { productId: true, product: { select: { variantAttributes: true, categoryAttributes: true } } } },
} satisfies Prisma.OrderSelect
type Row = Awaited<ReturnType<typeof rowsOf>>[number]
const rowsOf = (ids: readonly string[]) => prisma.order.findMany({ where: { id: { in: [...ids] } }, select: SELECT })

const bare = (words: string) => words.trim().replace(/[.\s]+$/, '')
const held = (reason: string | null) => `On hold: ${bare(reason ?? '') || 'no reason written'}`
/** The wait of the order in words; null = it does not wait. */
function waitWords(order: Row, now: Date): string | null {
  const open = openHoldOf(order)
  if (open) return held(open.reason)
  const wait = waitOf(order, now)
  return wait && (wait.kind === 'HOLD' ? held(wait.reason) : bare(wait.reason))
}
/** "Size 43 is not here", "TEST-SKU is not here: 1 of 2". */
function missing(line: ShortLine, order: Row): string {
  if (line.reason === 'UNLINKED') return `Nexus does not know the product ${line.sku}`
  const product = order.items.find((item) => item.productId === line.productId)?.product
  const size = product && sizeOfVariant(product)
  return `${size ? `Size ${size}` : line.sku} is not here${line.have > 0 ? `: ${line.have} of ${line.need}` : ''}`
}
/** The stock as the Ship queue shares it out; null = it could not be read. */
async function readStock(now: Date) {
  try { return (await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, now)).readiness } catch (error) {
    logger.error('orders: the stock could not be read for a question', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
const said = (...words: Array<string | false | null | undefined>) => words.filter(Boolean).join('. ')

export async function bulkAsk(act: AskAct, ids: readonly string[], now = new Date()): Promise<AskAnswer> {
  const wanted = [...new Set(ids)]
  const [rows, asks, payments] = await Promise.all([rowsOf(wanted), askFirst(wanted, now), act === 'shipped' ? openPayments() : null])
  const byId = new Map(rows.filter((row) => !row.deletedAt).map((row) => [row.id, row]))
  const needsStock = [...byId.values()].some((row) => (act === 'shipped' ? !row.shipments.length : row.shipments.some((s) => s.status === 'ON_HOLD' && s.heldReason === WAITING_FOR_STOCK)))
  const stock = needsStock ? await readStock(now) : new Map<string, ShipReadiness>()
  const answer: AskAnswer = { lines: [], go: [], closed: 0, stockKnown: stock !== null }
  const line = (row: Row, why: string, can: boolean) => answer.lines.push({ id: row.id, number: row.channelOrderId, buyer: shortBuyer(row.customerName), why, can })

  for (const id of wanted) {
    const row = byId.get(id)
    if (act === 'release') {
      if (!row) continue
      const parcels = row.shipments.filter((s) => s.status === 'ON_HOLD')
      const waits = waitWords(row, now)
      // Not held, or the press refuses it with its own words (a blocked buyer, a paid label that is not in Nexus): nothing to ask.
      if ((!waits && !parcels.length) || blockOf(row) || parcels.some((s) => holdsUnrecordedLabel(s.heldReason))) continue
      const person = parcels.find((s) => s.heldReason !== WAITING_FOR_STOCK)
      const noGoods = !person && parcels.length > 0 && stock?.get(id)?.stockState !== 'READY'
      const why = said(waits, person && held(person.heldReason), noGoods && WAITING_FOR_STOCK, asks.get(id))
      if (why) line(row, why, true); else answer.go.push(id)
      continue
    }
    const no = notNow(row, row?.shipments ?? [])
    if (no?.over || !row) { answer.closed++; continue }
    const open = row.shipments.filter((s) => !(LEFT_STATUSES as readonly string[]).includes(s.status))
    const printed = open.length > 0 && open.every(hasPrintedLabel)
    const onHold = open.length > 0 && open.every((s) => s.status === 'ON_HOLD')
    const never = openAtChannel(row)?.reason ?? (printed ? null : blockOf(row)?.reason) ?? waitWords(row, now)
      ?? (onHold ? (open[0].heldReason === WAITING_FOR_STOCK ? WAITING_FOR_STOCK : held(open[0].heldReason)) : null)
      ?? (amazonShipsOrder(row) ? 'Amazon ships this order' : null) ?? (no && bare(no.reason))
      ?? (open.length > 0 && !open.some((s) => s.status === 'LABEL_PRINTED' || shipsWithoutLabel(s)) ? 'Its parcel has no label yet' : null)
    if (never) { line(row, never, false); continue }
    const why = said(asks.get(id), payments?.get(id) === 'NOT_PAID' && 'Not paid yet, says the channel', !row.shipments.length && stock?.get(id)?.shortLines.slice(0, 2).map((one) => missing(one, row)).join(', '))
    if (why) line(row, why, true); else answer.go.push(id)
  }
  return answer
}
