/**
 * Inbound A5 — edit a shipment's details and a line's expected quantity after create (issue 14: they were write-once
 * on the page; only Claude could edit details, without checks or history).
 *
 *   updateInboundDetails   PATCH /fulfillment/inbound/:id               and Claude's update-inbound-shipment (details)
 *   updateExpectedQuantity PATCH /fulfillment/inbound/:id/items/:itemId
 *
 * A shipment without a purchase order can name or change its supplier (`supplierId`); with one, the supplier is the order's.
 * Both are version-checked (the version the screen or Claude saw), refuse a closed, cancelled or binned shipment, bump
 * the version, and write one AuditLog row (action 'details' / 'expected-qty', before / after of what changed, the user)
 * in the same transaction. The live event is sent after the commit.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { afterBooking, maybeAutoTransition } from '../inbound.service.js'

export const DETAIL_FIELDS = ['reference', 'asnNumber', 'carrierCode', 'trackingNumber', 'trackingUrl', 'expectedAt', 'notes'] as const
export type DetailField = (typeof DETAIL_FIELDS)[number]
export type DetailChanges = Partial<Record<DetailField, string | null>>

const NOT_EDITABLE = ['CLOSED', 'CANCELLED'] as const
const MAX = { notes: 2000, trackingUrl: 500 } as Partial<Record<DetailField, number>>

export type InboundEditCode = 'NOT_FOUND' | 'VERSION_MOVED' | 'NOT_EDITABLE' | 'BAD_INPUT' | 'BELOW_RECEIVED' | 'OVER_PO'
export class InboundEditError extends Error {
  constructor(readonly code: InboundEditCode, message: string, readonly detail?: Record<string, unknown>) {
    super(message)
    this.name = 'InboundEditError'
  }
}

/** Clean one field: trimmed text (empty = clear), a real date for expectedAt. Throws BAD_INPUT. */
function clean(field: DetailField, value: unknown): string | Date | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' && !(field === 'expectedAt' && value instanceof Date)) throw new InboundEditError('BAD_INPUT', `${field} must be text`)
  if (field === 'expectedAt') {
    if (value === '') return null
    const at = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(at.getTime())) throw new InboundEditError('BAD_INPUT', 'expectedAt must be a date')
    return at
  }
  const text = (value as string).trim()
  const max = MAX[field] ?? 120
  if (text.length > max) throw new InboundEditError('BAD_INPUT', `${field}: at most ${max} characters`)
  return text === '' ? null : text
}

const plain = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null)

/** Why a version-checked write found nothing: the shipment is gone, closed / cancelled / binned, or moved on. */
async function whyRefused(tx: Prisma.TransactionClient, shipmentId: string, expectedVersion: number): Promise<never> {
  const now = await tx.inboundShipment.findUnique({ where: { id: shipmentId }, select: { status: true, deletedAt: true, version: true } })
  if (!now) throw new InboundEditError('NOT_FOUND', 'Inbound shipment not found')
  if (now.deletedAt || (NOT_EDITABLE as readonly string[]).includes(now.status)) {
    throw new InboundEditError('NOT_EDITABLE', now.deletedAt ? 'This shipment is in the bin. Restore it first.' : `A ${now.status.toLowerCase()} shipment cannot be edited.`)
  }
  throw new InboundEditError('VERSION_MOVED', 'This shipment changed since you opened it. Reload it and try again.', { version: now.version, expectedVersion })
}

const editable = (shipmentId: string, expectedVersion: number) => ({
  id: shipmentId, version: expectedVersion, deletedAt: null, status: { notIn: [...NOT_EDITABLE] },
}) as Prisma.InboundShipmentWhereInput

/** The new supplier of a shipment without a purchase order; null = it is the one that stands there. */
async function supplierChange(tx: Prisma.TransactionClient, now: { type: string; purchaseOrderId: string | null; supplier: { id: string } | null }, asked: unknown): Promise<{ id: string | null; name: string | null } | null> {
  if (asked !== null && typeof asked !== 'string') throw new InboundEditError('BAD_INPUT', 'supplierId must be text')
  const id = typeof asked === 'string' ? asked.trim() || null : null
  if (id === (now.supplier?.id ?? null)) return null
  if (now.purchaseOrderId) throw new InboundEditError('BAD_INPUT', 'The supplier of this shipment is the one of its purchase order. Change it there.')
  if (now.type !== 'SUPPLIER') throw new InboundEditError('BAD_INPUT', 'Our own manufacturing has no supplier.')
  if (!id) return { id: null, name: null }
  const supplier = await tx.supplier.findFirst({ where: { id }, select: { id: true, name: true } })
  if (!supplier) throw new InboundEditError('BAD_INPUT', 'This supplier is not there any more. Choose another one.')
  return supplier
}

export async function updateInboundDetails(args: {
  shipmentId: string
  expectedVersion: number
  changes: Record<string, unknown>
  actor?: string | null
  source?: 'page' | 'claude'
}): Promise<{ shipmentId: string; version: number; changed: Array<DetailField | 'supplier'> }> {
  const asked = DETAIL_FIELDS.filter((f) => f in args.changes)
  if (asked.length === 0 && !('supplierId' in args.changes)) throw new InboundEditError('BAD_INPUT', `Nothing to change: send one of ${DETAIL_FIELDS.join(', ')}`)
  const next = Object.fromEntries(asked.map((f) => [f, clean(f, args.changes[f])])) as Record<DetailField, string | Date | null>

  const done = await prisma.$transaction(async (tx) => {
    const before = await tx.inboundShipment.findFirst({ where: editable(args.shipmentId, args.expectedVersion), select: { ...(Object.fromEntries(DETAIL_FIELDS.map((f) => [f, true])) as Record<DetailField, true>), type: true, purchaseOrderId: true, supplier: { select: { id: true, name: true } } } })
    if (!before) return whyRefused(tx, args.shipmentId, args.expectedVersion)
    const changed = asked.filter((f) => plain(next[f]) !== plain((before as Record<string, unknown>)[f]))
    const supplier = 'supplierId' in args.changes ? await supplierChange(tx, before, args.changes.supplierId) : null
    const data = { ...Object.fromEntries(changed.map((f) => [f, next[f]])), ...(supplier ? { supplierId: supplier.id } : {}) }
    const claimed = await tx.inboundShipment.updateMany({ where: editable(args.shipmentId, args.expectedVersion), data: { ...data, version: { increment: 1 } } })
    if (claimed.count === 0) return whyRefused(tx, args.shipmentId, args.expectedVersion)
    if (changed.length > 0 || supplier) {
      await tx.auditLog.create({
        data: {
          userId: args.actor ?? null, entityType: 'InboundShipment', entityId: args.shipmentId, action: 'details',
          // The supplier stands there by its name: an id says nothing to a person who reads the history.
          before: { ...Object.fromEntries(changed.map((f) => [f, plain((before as Record<string, unknown>)[f])])), ...(supplier ? { supplier: before.supplier?.name ?? null } : {}) } as Prisma.InputJsonValue,
          after: { ...Object.fromEntries(changed.map((f) => [f, plain(next[f])])), ...(supplier ? { supplier: supplier.name } : {}) } as Prisma.InputJsonValue,
          metadata: { source: args.source ?? 'page' },
        },
      })
    }
    return { shipmentId: args.shipmentId, version: args.expectedVersion + 1, changed: supplier ? [...changed, 'supplier' as const] : changed }
  })
  publishInboundEvent({ type: 'inbound.updated', shipmentId: args.shipmentId, reason: 'details', ts: Date.now() })
  return done
}

export async function updateExpectedQuantity(args: {
  shipmentId: string
  itemId: string
  expectedVersion: number
  quantityExpected: number
  actor?: string | null
}): Promise<{ shipmentId: string; itemId: string; version: number; quantityExpected: number }> {
  const qty = args.quantityExpected
  if (!Number.isInteger(qty) || qty < 0 || qty > 1_000_000) throw new InboundEditError('BAD_INPUT', 'quantityExpected must be a whole number from 0')

  const done = await prisma.$transaction(async (tx) => {
    const line = await tx.inboundShipmentItem.findFirst({
      where: { id: args.itemId, inboundShipmentId: args.shipmentId },
      select: { id: true, sku: true, quantityExpected: true, quantityReceived: true, purchaseOrderItemId: true },
    })
    if (!line) throw new InboundEditError('NOT_FOUND', 'Line not found on this shipment')
    if (qty < line.quantityReceived) {
      throw new InboundEditError('BELOW_RECEIVED', `${line.sku}: ${line.quantityReceived} already received, so expected cannot be ${qty}.`, { received: line.quantityReceived })
    }
    if (line.purchaseOrderItemId) {
      // The PO line is covered once (A3): lock the PO as ensureExpectedShipment does, then count its other shipments.
      const poItem = await tx.purchaseOrderItem.findUniqueOrThrow({ where: { id: line.purchaseOrderItemId }, select: { purchaseOrderId: true, quantityOrdered: true, quantityCancelled: true } })
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${poItem.purchaseOrderId} FOR UPDATE`
      const others = await tx.inboundShipmentItem.findMany({
        where: { purchaseOrderItemId: line.purchaseOrderItemId, id: { not: line.id }, inboundShipment: { status: { not: 'CANCELLED' }, deletedAt: null } },
        select: { quantityExpected: true, quantityReceived: true, inboundShipment: { select: { status: true } } },
      })
      const covered = others.reduce((n, l) => n + (['CLOSED', 'RECONCILED'].includes(l.inboundShipment.status) ? l.quantityReceived : l.quantityExpected), 0)
      const open = poItem.quantityOrdered - (poItem.quantityCancelled ?? 0) - covered
      if (qty > open) {
        throw new InboundEditError('OVER_PO', `${line.sku}: the PO line has ${Math.max(open, 0)} unit(s) open for this shipment, so expected cannot be ${qty}. Change the PO first.`, { open: Math.max(open, 0) })
      }
    }
    const claimed = await tx.inboundShipment.updateMany({ where: editable(args.shipmentId, args.expectedVersion), data: { version: { increment: 1 } } })
    if (claimed.count === 0) return whyRefused(tx, args.shipmentId, args.expectedVersion)
    if (qty !== line.quantityExpected) {
      await tx.inboundShipmentItem.update({ where: { id: line.id }, data: { quantityExpected: qty } })
      await tx.auditLog.create({
        data: {
          userId: args.actor ?? null, entityType: 'InboundShipment', entityId: args.shipmentId, action: 'expected-qty',
          before: { itemId: line.id, sku: line.sku, quantityExpected: line.quantityExpected },
          after: { itemId: line.id, sku: line.sku, quantityExpected: qty },
          metadata: { source: 'page' },
        },
      })
    }
    return { answer: { shipmentId: args.shipmentId, itemId: line.id, version: args.expectedVersion + 1, quantityExpected: qty }, lowered: qty < line.quantityExpected }
  })
  // Expected lowered to what came: nothing more is to come, so the shipment is received. The version moves with the status.
  if (done.lowered) await afterBooking('shipment status', args.shipmentId, () => maybeAutoTransition(args.shipmentId))
  const now = done.lowered ? await prisma.inboundShipment.findUnique({ where: { id: args.shipmentId }, select: { version: true } }) : null
  publishInboundEvent({ type: 'inbound.updated', shipmentId: args.shipmentId, reason: 'details', ts: Date.now() })
  return { ...done.answer, version: now?.version ?? done.answer.version }
}
