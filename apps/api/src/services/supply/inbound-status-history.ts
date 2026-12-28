/**
 * Inbound A4 — every status change of an inbound shipment is one AuditLog row (R23: the existing table, no new one),
 * written in the same transaction as the change. entityType 'InboundShipment', action 'status', before / after
 * { status }, userId = the signed-in user when there is one, metadata { source, reason }.
 * Moves to and from the bin keep their own rows ('inbound-bulk', written by the bin routes).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

type Db = Prisma.TransactionClient | typeof prisma

export type StatusSource = 'transition' | 'auto' | 'close' | 'po-retired'

export async function recordStatusChanges(
  db: Db,
  changes: Array<{ shipmentId: string; from: string; to: string }>,
  ctx: { userId?: string | null; source: StatusSource; reason?: string | null },
): Promise<void> {
  const real = changes.filter((c) => c.from !== c.to)
  if (real.length === 0) return
  await db.auditLog.createMany({
    data: real.map((c) => ({
      userId: ctx.userId ?? null,
      entityType: 'InboundShipment',
      entityId: c.shipmentId,
      action: 'status',
      before: { status: c.from },
      after: { status: c.to },
      metadata: { source: ctx.source, ...(ctx.reason ? { reason: ctx.reason } : {}) },
    })),
  })
}

/** The newest 50 history rows of a shipment (status changes, bin moves, detail, expected-qty, cost and lot/expiry edits, late flags, files taken off), with the person's name. */
export async function readStatusHistory(shipmentId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { entityType: 'InboundShipment', entityId: shipmentId, action: { in: ['status', 'soft-delete', 'restore', 'details', 'expected-qty', 'cost-estimated', 'cost-set', 'costs', 'compliance', 'late-flag', 'file-removed'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
    select: { id: true, action: true, before: true, after: true, metadata: true, userId: true, createdAt: true },
  })
  const userIds = Array.from(new Set(rows.map((r) => r.userId).filter((x): x is string => !!x)))
  const users = userIds.length
    ? await prisma.userProfile.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, email: true } })
    : []
  const nameOf = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.email || u.id]))
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    before: r.before,
    after: r.after,
    source: (r.metadata as { source?: string } | null)?.source ?? null,
    reason: (r.metadata as { reason?: string } | null)?.reason ?? null,
    at: r.createdAt,
    by: r.userId ? { id: r.userId, name: nameOf.get(r.userId) ?? r.userId } : null,
  }))
}

/** What Quality check decided on this shipment, newest first (at most 200): the same rows as Quality check › Decided (inbound-qc-decided.ts). */
export async function readQcDecisions(shipmentId: string) {
  return prisma.inboundQcAction.findMany({
    where: { inboundShipmentItem: { inboundShipmentId: shipmentId } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 200,
    select: { id: true, action: true, fromBucket: true, quantity: true, reason: true, actor: true, createdAt: true, inboundShipmentItem: { select: { sku: true } } },
  })
}
