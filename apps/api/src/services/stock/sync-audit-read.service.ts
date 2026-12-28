/**
 * Stock sync › History: what is read of `SyncControlAudit` (GET /api/stock/sync-control/audit and …/audit/facets). Reads only.
 *
 * The filters, all on the server because the list is paged there:
 *   scope, field   one of each
 *   actor          one or several of the names as they are stored, comma separated (an e-mail, `excel:<e-mail>`, `system:…`)
 *   from, to       calendar days YYYY-MM-DD in the business's zone, both inclusive
 *   q              the target or the reason contains it (case ignored): a SKU, an eBay item, a location, a file's name
 *
 *   listSyncAudit    one page, newest first, with the number of all that match
 *   syncAuditFacets  who made changes (for the Actor filter), and the changes of each of the last 14 days for the same filters
 *                    without the days: the chart shows where to look, so a picked day does not empty it
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lastDays, listOf } from './day-counts.js'
import { dayBounds } from './stock-as-of.service.js'

type Query = Record<string, unknown>
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The filters as one where; `days: false` leaves from and to out. A bad day throws StockQueryError. */
function auditWhere(q: Query, opts: { days: boolean }): Prisma.SyncControlAuditWhereInput {
  const and: Prisma.SyncControlAuditWhereInput[] = []
  const [scope, field, find] = [text(q.scope), text(q.field), text(q.q)]
  const actors = listOf(q.actor)
  if (scope) and.push({ scopeType: scope.toUpperCase() })
  if (field) and.push({ field })
  if (actors.length) and.push({ actor: { in: actors } })
  if (find) and.push({ OR: [{ scopeName: { contains: find, mode: 'insensitive' } }, { reason: { contains: find, mode: 'insensitive' } }] })
  if (opts.days && text(q.from)) and.push({ createdAt: { gte: dayBounds(text(q.from), 'from').start } })
  if (opts.days && text(q.to)) and.push({ createdAt: { lt: dayBounds(text(q.to), 'to').end } })
  return and.length ? { AND: and } : {}
}

export async function listSyncAudit(q: Query) {
  const page = Math.max(1, Number.parseInt(text(q.page) || '1', 10) || 1)
  const pageSize = Math.min(500, Math.max(10, Number.parseInt(text(q.pageSize) || '50', 10) || 50))
  const where = auditWhere(q, { days: true })
  const [total, rows] = await Promise.all([
    prisma.syncControlAudit.count({ where }),
    // One write books many rows with one time: the id decides between them, or a row could stand on two pages.
    prisma.syncControlAudit.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
  ])
  return { total, page, pageSize, rows }
}

export async function syncAuditFacets(q: Query, now: Date = new Date()) {
  const days = lastDays(now)
  const [people, times] = await Promise.all([
    prisma.syncControlAudit.groupBy({ by: ['actor'], _count: { _all: true }, orderBy: { actor: 'asc' } }),
    prisma.syncControlAudit.groupBy({ by: ['createdAt'], where: { AND: [auditWhere(q, { days: false }), { createdAt: { gte: days.start } }] }, _count: { _all: true } }),
  ])
  for (const t of times) days.add(t.createdAt, { changes: t._count._all })
  return {
    people: people.map((p) => ({ actor: p.actor, changes: p._count._all })),
    days: days.list((sum) => ({ changes: sum.changes ?? 0 })),
  }
}
