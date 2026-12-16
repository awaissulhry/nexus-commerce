/**
 * Claude tools for fulfilment, PR 10 — a label purchase whose carrier gave no clear answer. The label may have been paid,
 * so Claude asks for no other label for that shipment before the first purchase is checked.
 *
 * While the purchase is open, the shipment carries its claim (`labelAttemptId`, label-attempt.ts). Sendcloud is asked by
 * the reconcile job, which then clears the claim. Amazon Buy Shipping cannot be asked: the job clears the claim after 15
 * minutes and tells the business to look in Seller Central, and only a person can look there. The audit trail keeps that
 * fact, so it is read here: `label-purchase-unknown`, or a `label-purchase-cleared` that found nothing out (`found: null`).
 * A later purchase by a person in Nexus ends it.
 */
import prisma from '../../db.js'

const PURCHASE_ACTIONS = ['label-purchase-started', 'label-purchase-unknown', 'label-purchase-cleared', 'label-purchase-reconciled', 'print-label']

/** The ids, of the shipments given, whose last label purchase has no known outcome. */
export async function unclearLabelPurchases(shipmentIds: readonly string[]): Promise<Set<string>> {
  const unclear = new Set<string>()
  if (!shipmentIds.length) return unclear
  const rows = await prisma.auditLog.findMany({
    where: { entityType: 'Shipment', entityId: { in: [...shipmentIds] }, action: { in: PURCHASE_ACTIONS } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['entityId'],
    select: { entityId: true, action: true, metadata: true },
  })
  for (const row of rows) {
    const found = (row.metadata as { found?: unknown } | null)?.found
    if (row.action === 'label-purchase-unknown' || (row.action === 'label-purchase-cleared' && found === null)) unclear.add(row.entityId)
  }
  return unclear
}
