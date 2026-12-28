/**
 * The supplier of a delivery: the supplier of its purchase order, or the one the delivery names itself when it has no order
 * (InboundShipment.supplierId). With an order the order alone counts, so the two can never say different things.
 */
import type { Prisma } from '@prisma/client'

type Named = { id: string; name: string }
export const SUPPLIER_NAME = { select: { id: true, name: true } } as const

export const deliverySupplier = <S extends Named = Named>(s: { purchaseOrder?: { supplier?: S | null } | null; supplier?: S | null }): S | null =>
  (s.purchaseOrder ? s.purchaseOrder.supplier : s.supplier) ?? null

/** The deliveries of these suppliers, with an order or without one. */
export const fromSuppliers = (ids: string[]): Prisma.InboundShipmentWhereInput =>
  ({ OR: [{ purchaseOrder: { supplierId: { in: ids } } }, { purchaseOrderId: null, supplierId: { in: ids } }] })
