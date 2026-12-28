/**
 * IB-2a — POST /fulfillment/inbound, the body of the route (moved out of routes/fulfillment.routes.ts).
 *
 * A sent purchase order is already Expected on Inbound (Inbound A3: ensureExpectedShipment), so "create with this PO"
 * never makes a second shipment for its lines (bug B3: units were counted twice until the next ensure):
 *   - a sent PO  → 409 EXPECTED_EXISTS { shipmentId }: its expected shipment (made now when missing); the page opens it.
 *   - a PO not sent (draft, in review, approved) → 400 PO_NOT_SENT; received or cancelled → 400 PO_NOT_OPEN.
 *   - a line that names a PO line takes at most what that line still has open (as the A5 expected-qty edit): 409 OVER_PO.
 *   - a delivery without a PO may name its supplier (`supplierId`): one of this business; our own manufacturing has none.
 * The person who made it is the signed-in user, never the body.
 */
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { ensureExpectedShipment, SENT_PO_STATUSES } from './inbound-shipment.service.js'

export type InboundCreateCode = 'PO_NOT_FOUND' | 'PO_NOT_SENT' | 'PO_NOT_OPEN' | 'EXPECTED_EXISTS' | 'OVER_PO' | 'BAD_INPUT'
const STATUS: Record<InboundCreateCode, number> = { PO_NOT_FOUND: 404, PO_NOT_SENT: 400, PO_NOT_OPEN: 400, EXPECTED_EXISTS: 409, OVER_PO: 409, BAD_INPUT: 400 }

export class InboundCreateError extends Error {
  readonly status: number
  constructor(readonly code: InboundCreateCode, message: string, readonly detail?: Record<string, unknown>) {
    super(message)
    this.name = 'InboundCreateError'
    this.status = STATUS[code]
  }
}

const NOT_SENT_PO_STATUSES = ['DRAFT', 'REVIEW', 'APPROVED']

export interface InboundCreateInput {
  type: 'SUPPLIER' | 'MANUFACTURING'
  warehouseId?: string
  purchaseOrderId?: string
  /** The supplier of a delivery without a purchase order. */
  supplierId?: string | null
  workOrderId?: string
  fbaShipmentId?: string
  reference?: string
  expectedAt?: string
  notes?: string
  asnNumber?: string
  asnFileUrl?: string
  carrierCode?: string
  trackingNumber?: string
  trackingUrl?: string
  currencyCode?: string
  exchangeRate?: number
  shippingCostCents?: number
  customsCostCents?: number
  dutiesCostCents?: number
  insuranceCostCents?: number
  items?: Array<{ productId?: string; sku: string; quantityExpected: number; purchaseOrderItemId?: string; unitCostCents?: number }>
  /** IB-5 — the key of the create tap. A retry with the same key returns the shipment the first try made. */
  idempotencyKey?: string
}

/** The shipment a create tap with this key already made, in this business (row security scopes the read). */
function madeByKey(key: string) {
  return prisma.inboundShipment.findFirst({ where: { createKey: key }, include: { items: true } })
}

function createKeyOf(body: InboundCreateInput): string | null {
  if (body.idempotencyKey == null) return null
  const key = String(body.idempotencyKey).trim()
  if (!key) return null
  if (key.length > 200) throw new InboundCreateError('BAD_INPUT', 'idempotencyKey must be at most 200 characters')
  return key
}

/** A sent PO is already expected: make sure its expected shipment stands, and name it. */
async function refuseSentPo(poId: string, poNumber: string): Promise<never> {
  const ensured = await prisma.$transaction((tx) => ensureExpectedShipment(tx, poId))
  if (ensured.created && ensured.shipmentId) publishInboundEvent({ type: 'inbound.created', shipmentId: ensured.shipmentId, ts: Date.now() })
  // Every unit already on its way: the PO's newest live shipment is the one to open.
  const shipmentId = ensured.shipmentId ?? (await prisma.inboundShipment.findFirst({
    where: { purchaseOrderId: poId, deletedAt: null, status: { not: 'CANCELLED' } },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  }))?.id ?? null
  throw new InboundCreateError('EXPECTED_EXISTS', `${poNumber} is already expected on Inbound: open its shipment instead of making a new one.`, { shipmentId })
}

/** The supplier the delivery names, checked: of this business (row security scopes the read), and never beside our own manufacturing. */
async function supplierFor(body: Pick<InboundCreateInput, 'supplierId' | 'type'>): Promise<string | null> {
  const id = typeof body.supplierId === 'string' ? body.supplierId.trim() : ''
  if (!id) return null
  if (body.type !== 'SUPPLIER') throw new InboundCreateError('BAD_INPUT', 'Our own manufacturing has no supplier.')
  if (!(await prisma.supplier.findFirst({ where: { id }, select: { id: true } }))) throw new InboundCreateError('BAD_INPUT', 'This supplier is not there any more. Choose another one.')
  return id
}

export async function createInboundShipment(body: InboundCreateInput, actor?: string | null) {
  const items = Array.isArray(body.items) ? body.items : []
  for (const it of items) {
    if (!Number.isInteger(it.quantityExpected) || it.quantityExpected < 0) throw new InboundCreateError('BAD_INPUT', `${it.sku ?? 'A line'}: quantityExpected must be a whole number from 0`)
  }
  // IB-5 — a retried tap (its first answer lost) gets the shipment it already made; nothing is made twice.
  const createKey = createKeyOf(body)
  if (createKey) {
    const made = await madeByKey(createKey)
    if (made) return made
  }

  if (body.purchaseOrderId) {
    const po = await prisma.purchaseOrder.findFirst({ where: { id: body.purchaseOrderId, deletedAt: null }, select: { id: true, poNumber: true, status: true } })
    if (!po) throw new InboundCreateError('PO_NOT_FOUND', 'Purchase order not found')
    if ((SENT_PO_STATUSES as readonly string[]).includes(po.status)) return refuseSentPo(po.id, po.poNumber)
    if (NOT_SENT_PO_STATUSES.includes(po.status)) throw new InboundCreateError('PO_NOT_SENT', `${po.poNumber} is not sent yet: send it, and it is expected on Inbound by itself.`)
    throw new InboundCreateError('PO_NOT_OPEN', `${po.poNumber} is ${po.status.toLowerCase()}: nothing more is expected from it.`)
  }

  const supplierId = await supplierFor(body)
  const warehouseId = body.warehouseId ?? (await prisma.warehouse.findFirst({ where: { isDefault: true } }))?.id

  let shipment
  try {
    shipment = await prisma.$transaction(async (tx) => {
      // OVER_PO — a line on a PO line takes at most what that line still has open (lock the PO as ensureExpectedShipment does).
      const asked = new Map<string, number>()
      for (const it of items) if (it.purchaseOrderItemId) asked.set(it.purchaseOrderItemId, (asked.get(it.purchaseOrderItemId) ?? 0) + it.quantityExpected)
      for (const [poItemId, qty] of asked) {
        const poItem = await tx.purchaseOrderItem.findUnique({ where: { id: poItemId }, select: { purchaseOrderId: true, quantityOrdered: true, quantityCancelled: true, sku: true } })
        if (!poItem) throw new InboundCreateError('BAD_INPUT', `PO line ${poItemId} not found`)
        await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${poItem.purchaseOrderId} FOR UPDATE`
        const others = await tx.inboundShipmentItem.findMany({
          where: { purchaseOrderItemId: poItemId, inboundShipment: { status: { not: 'CANCELLED' }, deletedAt: null } },
          select: { quantityExpected: true, quantityReceived: true, inboundShipment: { select: { status: true } } },
        })
        const covered = others.reduce((n, l) => n + (['CLOSED', 'RECONCILED'].includes(l.inboundShipment.status) ? l.quantityReceived : l.quantityExpected), 0)
        const open = Math.max(poItem.quantityOrdered - (poItem.quantityCancelled ?? 0) - covered, 0)
        if (qty > open) throw new InboundCreateError('OVER_PO', `${poItem.sku}: the PO line has ${open} unit(s) open, so ${qty} cannot be expected. Change the PO first.`, { purchaseOrderItemId: poItemId, open })
      }
      return tx.inboundShipment.create({
        data: {
          type: body.type,
          status: 'DRAFT',
          warehouseId,
          purchaseOrderId: null,
          supplierId,
          workOrderId: body.workOrderId ?? null,
          fbaShipmentId: body.fbaShipmentId ?? null,
          reference: body.reference ?? null,
          expectedAt: body.expectedAt ? new Date(body.expectedAt) : null,
          notes: body.notes ?? null,
          // H.1 — pass-through. defaults handle currencyCode + photoUrls.
          asnNumber: body.asnNumber ?? null,
          asnFileUrl: body.asnFileUrl ?? null,
          carrierCode: body.carrierCode ?? null,
          trackingNumber: body.trackingNumber ?? null,
          trackingUrl: body.trackingUrl ?? null,
          ...(body.currencyCode ? { currencyCode: body.currencyCode } : {}),
          exchangeRate: body.exchangeRate != null ? body.exchangeRate : null,
          shippingCostCents: body.shippingCostCents ?? null,
          customsCostCents: body.customsCostCents ?? null,
          dutiesCostCents: body.dutiesCostCents ?? null,
          insuranceCostCents: body.insuranceCostCents ?? null,
          createdById: actor ?? null,
          createKey,
          items: {
            create: items.map((it) => ({
              productId: it.productId ?? null,
              sku: it.sku,
              quantityExpected: it.quantityExpected,
              purchaseOrderItemId: it.purchaseOrderItemId ?? null,
              unitCostCents: it.unitCostCents ?? null,
            })),
          },
        },
        include: { items: true },
      })
    })
  } catch (error: any) {
    // Two tries with one key at the same moment: the partial unique index lets one in; the other returns that one.
    if (createKey && error?.code === 'P2002') {
      const made = await madeByKey(createKey)
      if (made) return made
    }
    throw error
  }
  publishInboundEvent({ type: 'inbound.created', shipmentId: shipment.id, ts: Date.now() })
  return shipment
}
