import { atQuality, garmentsAtQuality, lotToPick } from './waits-inspection'
import type { Prisma } from '@nexus/factory-db'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { RELEASE_STATUSES } from '@nexus/factory-domain/quality/release/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { scanProgressOf } from '../../production/scans/progress'
import { workOrderWhere } from '../../production/work-orders/scope'
import { inspectorOf } from './access'
import { assigneeNames } from './assign'
import { closedWorkOrders } from './named-only'
import { releasedPerCell } from './store'

/**
 * The inspection bench's work orders (B-W1-45 part 2; A2 SCR-097, design floor.final "scan"): what a floor inspector (or
 * the office) can inspect or release now, or the one work order a scanned traveller names. The floor inspector's role
 * holds no production permission, so this is the bench's only way from a traveller's number to a work order. Within the
 * caller's companies and sites (scopeWhere; a floor device: its own site, row-level security too); highest priority,
 * then earliest due. A row is READY when its work order is released, in progress or completed and has finished garments
 * (good at the checked operation: the quality step before packing, or the last one) not yet released. No money and no person in any row.
 */

export interface BenchQuery {
  /** A scanned number (exact): that work order whatever its state, so the bench can say why it is not ready. */
  readonly number?: string | undefined
  readonly limit: number
}

/** How many work orders are looked at to fill a list of ready ones (each needs its scan progress). */
const CANDIDATES = 200

export async function benchWorkOrders(caller: CommandCaller, query: BenchQuery) {
  const { workOrders, closed } = await benchOf(caller, query)
  return { workOrders, onlyNamed: closed.length }
}

/** The same, with which work orders wait and are closed to this person (never sent: the queue counts each once). */
export async function benchOf(caller: CommandCaller, query: BenchQuery) {
  const context = inspectorOf(caller)
  const number = query.number?.trim()
  const where: Prisma.WorkOrderWhereInput = {
    AND: [
      // B-PR-06: the brand wall — B-PR-03's workOrderWhere (company, site and customer; a floor device reaches every
      // customer of its own site).
      workOrderWhere(actorOf(context), QUALITY_INSPECTIONS_VIEW),
      context.audience === 'floor' ? { siteId: context.siteId } : {},
      // A garment that came back has its own check, on its repair: it is released to nobody.
      number ? { number } : { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, kind: { not: 'REPAIR' } },
    ],
  }
  const found = await caller.withClient((db) =>
    db.workOrder.findMany({
      where,
      orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }, { number: 'asc' }],
      take: number ? 5 : CANDIDATES,
      select: { id: true, number: true, batchNumber: true, status: true, siteId: true, dueDate: true, priority: true, styleId: true, kind: true },
    }),
  )
  // A restricted order this person is not named for is no row: how many wait is said, so that nobody reads "nothing to check" (./named-only.ts).
  const closed = context.audience === 'floor' ? await closedWorkOrders(caller, context, found.map((order) => order.id)) : new Set<string>()
  const orders = found.filter((order) => !closed.has(order.id))
  return caller.withClient(async (db) => {
    const styles = new Map(
      (await db.style.findMany({ where: { id: { in: [...new Set(orders.map((order) => order.styleId))] } }, select: { id: true, code: true, name: true } })).map((style) => [style.id, { code: style.code, name: style.name }]),
    )
    const openRows = await db.inspection.findMany({
      where: { workOrderId: { in: orders.map((order) => order.id) }, status: 'OPEN' },
      select: { id: true, workOrderId: true, number: true, lotSize: true, lotBaskets: true, dueAt: true, assignedInspectorId: true, assignedInspectorWorkerId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const open = new Map(openRows.reverse().map((row) => [row.workOrderId, row.id]))
    const openOf = new Map(openRows.map((row) => [row.workOrderId, row]))
    // B-W2b-17 (B-W2a-67's gap): who the open inspection is assigned to. An office person by name; a floor inspector is
    // "mine" or another bench inspector, never named in a list (Owner answer W1).
    // (The floor's role reads no office users: a tablet sees "an office inspector", unnamed.)
    const officeNames = context.audience === 'office' ? await assigneeNames(db, openRows.map((row) => ({ assignedInspectorId: row.assignedInspectorId, assignedInspectorWorkerId: null }))) : new Map<string, string>()
    const me = context.audience === 'floor' ? { workerId: context.actorId, userId: null } : { workerId: null, userId: context.actorId }
    const now = new Date()
    const rows = []
    for (const order of orders) {
      const cells = await db.workOrderSize.findMany({ where: { workOrderId: order.id }, select: { id: true, quantity: true } })
      const pieces = cells.reduce((sum, cell) => sum + cell.quantity, 0)
      const progress = await scanProgressOf(db, order)
      const values = [...progress.values()].map((cell) => cell.checked)
      // Garments that stand at the quality step count: they wait for this inspection (./waits-inspection.ts).
      const finished = values.length === 0 ? 0 : values.some((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0) + (await garmentsAtQuality(db, order.id))
      const [waiting] = await atQuality(db, [order.id])
      const counts = await releasedPerCell(db, cells.map((cell) => cell.id))
      const released = [...counts.values()].reduce((sum, entry) => sum + entry.released - entry.reversed, 0)
      const ready = order.kind !== 'REPAIR' && (RELEASE_STATUSES as readonly string[]).includes(order.status) && finished !== null && finished > released
      if (!number && !ready) continue
      rows.push({
        id: order.id,
        number: order.number,
        batchNumber: order.batchNumber,
        status: order.status,
        siteId: order.siteId,
        dueDate: order.dueDate ? order.dueDate.toISOString().slice(0, 10) : null,
        priority: order.priority,
        style: styles.get(order.styleId) ?? { code: '', name: '' },
        pieces,
        finished,
        waiting: lotToPick(waiting, openRows.filter((row) => row.workOrderId === order.id)),
        released,
        openInspectionId: open.get(order.id) ?? null,
        openInspection: (() => {
          const row = openOf.get(order.id)
          if (!row) return null
          const kind = row.assignedInspectorId ? ('USER' as const) : row.assignedInspectorWorkerId ? ('WORKER' as const) : null
          const mine = (row.assignedInspectorId !== null && row.assignedInspectorId === me.userId) || (row.assignedInspectorWorkerId !== null && row.assignedInspectorWorkerId === me.workerId)
          return {
            id: row.id,
            number: row.number,
            dueAt: row.dueAt ? row.dueAt.toISOString() : null,
            overdue: row.dueAt !== null && row.dueAt.getTime() < now.getTime(),
            assigned: kind ? { kind, mine, name: kind === 'USER' ? (officeNames.get(row.assignedInspectorId!) ?? null) : null } : null,
          }
        })(),
        ready,
      })
      if (rows.length >= query.limit) break
    }
    return { workOrders: rows, closed: number ? [...closed] : (await atQuality(db, [...closed])).filter((order) => order.baskets.length + order.gone.length + order.toRelease.length > 0).map((order) => order.workOrderId) }
  })
}
