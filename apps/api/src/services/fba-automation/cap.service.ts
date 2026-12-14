/**
 * FBA v3 FB-13a — the PO that refills a capped proposal line: per SKU, the earliest open purchase order or inbound (its
 * expected date; none = last) that still brings units to our own warehouses. Read through resolveAtp (the same open PO
 * and inbound rules as the stock pages: decided POs only, drafts never; transfers and FBA inbound never). Read only.
 */
import type { FbaCapRefill } from '@nexus/shared/fba-cap-reason'
import prisma from '../../db.js'
import { resolveAtp } from '../atp.service.js'

export type Refill = Omit<FbaCapRefill, 'words'>

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
const later = (a: Refill, b: Refill) => (a.eta ?? '9999') > (b.eta ?? '9999')

/** The earliest refill per product id; a product with none is left out. */
export async function readRefills(products: ReadonlyArray<{ id: string; sku: string }>): Promise<Map<string, Refill>> {
  const out = new Map<string, Refill>()
  if (products.length === 0) return out
  const atp = await resolveAtp({ products: products.map((p) => ({ id: p.id, sku: p.sku })) })
  const inboundOf = new Map<string, string>()
  for (const p of products) {
    const row = atp.get(p.id)
    if (!row) continue
    const options: Refill[] = [
      ...row.openPurchaseOrders.filter((po) => po.countsAsSupply && po.remainingUnits > 0)
        .map((po) => ({ poId: po.purchaseOrderId, poNumber: po.poNumber, inboundId: null, eta: day(po.expectedAt), units: po.remainingUnits })),
      ...row.openShipments.filter((s) => s.countsAsSupply && s.remainingUnits > 0)
        .map((s) => ({ poId: null, poNumber: s.reference, inboundId: s.shipmentId, eta: day(s.expectedAt), units: s.remainingUnits })),
    ]
    // Earliest first; on the same day the PO before the inbound (the list keeps POs first).
    const best = options.reduce<Refill | null>((pick, o) => (!pick || later(pick, o) ? o : pick), null)
    if (!best) continue
    out.set(p.id, best)
    if (best.inboundId) inboundOf.set(p.id, best.inboundId)
  }
  // An inbound names its PO when it has one.
  if (inboundOf.size) {
    const shipments = await prisma.inboundShipment.findMany({
      where: { id: { in: [...new Set(inboundOf.values())] } },
      select: { id: true, purchaseOrderId: true, purchaseOrder: { select: { poNumber: true } } },
    })
    const byId = new Map(shipments.map((s) => [s.id, s]))
    for (const [productId, inboundId] of inboundOf) {
      const s = byId.get(inboundId)
      const refill = out.get(productId)!
      if (s?.purchaseOrderId) out.set(productId, { ...refill, poId: s.purchaseOrderId, poNumber: s.purchaseOrder?.poNumber ?? refill.poNumber })
    }
  }
  return out
}
