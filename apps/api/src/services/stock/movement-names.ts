/**
 * The names behind the ids a stock movement stores, so no screen shows a record id.
 *
 *   referenceLabel  the transfer's number, the shipment's reference (else its PO number), the count's note, the channel's
 *                   order number; null when there is none (the screen then names the kind: "Hold", "Count")
 *   actorName       the person's name when `actor` is their profile id, "user:<id>" or e-mail; null otherwise
 *
 * Names only, read in one go for a page of rows. A failed read never fails the list: the labels are then null.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'

export interface NamedMovement { referenceType?: string | null; referenceId?: string | null; orderId?: string | null; actor?: string | null }
export interface MovementNames { referenceLabel: string | null; actorName: string | null }

const personKey = (actor: string) => (actor.startsWith('user:') ? actor.slice(5) : actor)
/** "StockTransfer", "STOCK_TRANSFER" and "stocktransfer" are one kind. */
const kindOf = (type: string | null | undefined) => (type ?? '').replace(/_/g, '').toUpperCase()
const said = (s: string | null | undefined) => s?.trim() || null

export async function withMovementNames<T extends NamedMovement>(rows: readonly T[]): Promise<Array<T & MovementNames>> {
  const refs = new Map<string, string>()
  const people = new Map<string, string>()
  const ids = (...kinds: string[]) => [...new Set(rows.filter((r) => r.referenceId && kinds.includes(kindOf(r.referenceType))).map((r) => r.referenceId!))]
  const actors = [...new Set(rows.map((r) => r.actor?.trim()).filter((a): a is string => !!a && !a.startsWith('system')).map(personKey))]
  const orderIds = [...new Set([...rows.map((r) => r.orderId).filter((o): o is string => !!o), ...ids('ORDER')])]
  const transfers = ids('STOCKTRANSFER', 'TRANSFER')
  const lines = ids('STOCKTRANSFERLINE')
  const shipments = ids('INBOUNDSHIPMENT')
  const counts = ids('CYCLECOUNT')
  try {
    const [t, l, s, c, o, u] = await Promise.all([
      transfers.length ? prisma.stockTransfer.findMany({ where: { id: { in: transfers } }, select: { id: true, number: true } }) : [],
      lines.length ? prisma.stockTransferLine.findMany({ where: { id: { in: lines } }, select: { id: true, transfer: { select: { number: true } } } }) : [],
      shipments.length ? prisma.inboundShipment.findMany({ where: { id: { in: shipments } }, select: { id: true, reference: true, purchaseOrder: { select: { poNumber: true } } } }) : [],
      counts.length ? prisma.cycleCount.findMany({ where: { id: { in: counts } }, select: { id: true, notes: true } }) : [],
      orderIds.length ? prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, channelOrderId: true } }) : [],
      actors.length ? prisma.userProfile.findMany({ where: { OR: [{ id: { in: actors } }, { email: { in: actors } }] }, select: { id: true, email: true, displayName: true } }) : [],
    ])
    const put = (id: string, label: string | null) => { if (label) refs.set(id, label) }
    for (const r of t) put(r.id, r.number)
    for (const r of l) put(r.id, r.transfer.number)
    for (const r of s) put(r.id, said(r.reference) ?? r.purchaseOrder?.poNumber ?? null)
    for (const r of c) put(r.id, said(r.notes))
    for (const r of o) put(r.id, r.channelOrderId)
    for (const r of u) { const name = said(r.displayName); if (name) { people.set(r.id, name); people.set(r.email, name) } }
  } catch (error) {
    logger.warn('[stock/movements] names not read', { error: (error as Error).message })
  }
  return rows.map((r) => ({
    ...r,
    referenceLabel: (r.orderId ? refs.get(r.orderId) : undefined) ?? (r.referenceId ? refs.get(r.referenceId) : undefined) ?? null,
    actorName: r.actor ? people.get(personKey(r.actor.trim())) ?? null : null,
  }))
}
