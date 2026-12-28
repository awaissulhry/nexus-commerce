/**
 * What people marked for write-off on Stock › Insights (GET /api/stock/write-off-marks). A mark is the notice that "Mark for write-off"
 * leaves (type `write-off-candidate`); it books nothing. Reads only.
 *
 * One mark per product, the newest. A product whose units were written off after its mark is done and leaves the list; so does one
 * whose notice somebody deleted.
 */
import prisma from '../../db.js'

export interface WriteOffMark { productId: string; at: Date; by: string | null; reason: string | null }

export async function writeOffMarks(): Promise<WriteOffMark[]> {
  const notices = await prisma.notification.findMany({
    where: { type: 'write-off-candidate', entityType: 'Product', entityId: { not: null } },
    orderBy: { createdAt: 'desc' }, distinct: ['entityId'], take: 1000,
    select: { entityId: true, userId: true, createdAt: true, meta: true },
  })
  if (!notices.length) return []
  const [done, people] = await Promise.all([
    prisma.stockMovement.groupBy({ by: ['productId'], where: { reason: 'WRITE_OFF', productId: { in: notices.map((n) => n.entityId!) } }, _max: { createdAt: true } }),
    prisma.userProfile.findMany({ where: { id: { in: [...new Set(notices.map((n) => n.userId))] } }, select: { id: true, displayName: true } }),
  ])
  const writtenOff = new Map(done.map((d) => [d.productId, d._max.createdAt]))
  const names = new Map(people.map((p) => [p.id, p.displayName?.trim() || null]))
  return notices.filter((n) => !(writtenOff.get(n.entityId!)! > n.createdAt)).map((n) => {
    const reason = (n.meta as { reason?: unknown } | null)?.reason
    return { productId: n.entityId!, at: n.createdAt, by: names.get(n.userId) ?? null, reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null }
  })
}
