/**
 * IB-1a — the admin recycle-bin purge for inbound shipments. As the Inbound bin's own delete: only binned shipments
 * older than the cutoff that received nothing go (receipts back stock movements and PO counts); one audit row each,
 * written before the rows go. Shipments with receipts are kept and counted.
 */
import prisma from '../../db.js'

export async function purgeBinnedInboundShipments(args: { cutoff: Date; olderThanDays: number; actor?: string | null }): Promise<{ purged: number; kept: number }> {
  return prisma.$transaction(async (tx) => {
    const binned = { deletedAt: { not: null, lt: args.cutoff } }
    const eligible = await tx.inboundShipment.findMany({
      where: { ...binned, items: { none: { quantityReceived: { not: 0 } } } },
      select: { id: true, reference: true, type: true, status: true, deletedAt: true },
    })
    const kept = await tx.inboundShipment.count({ where: { ...binned, items: { some: { quantityReceived: { not: 0 } } } } })
    if (eligible.length === 0) return { purged: 0, kept }
    await tx.auditLog.createMany({
      data: eligible.map((r) => ({
        userId: args.actor ?? null,
        entityType: 'InboundShipment',
        entityId: r.id,
        action: 'hard-delete',
        before: { reference: r.reference, type: r.type, status: r.status, deletedAt: r.deletedAt?.toISOString() ?? null },
        after: null as never,
        metadata: { source: 'admin-recycle-bin-purge', olderThanDays: args.olderThanDays },
      })),
    })
    const purged = await tx.inboundShipment.deleteMany({ where: { id: { in: eligible.map((r) => r.id) } } })
    return { purged: purged.count, kept }
  })
}
