import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { finalInspectionWords } from '@nexus/factory-domain/insights/words'
import { QUALITY_INSPECTIONS_RECORD, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { finalWaitOf } from '@nexus/factory-domain/quality/release/final-waits'
import { LIVE_WORK } from '../../production/baskets/board-store'
import { finalChecksOf } from '../../production/baskets/final-inspection'
import { systemView } from '../../production/scans/access'
import { workOrderWhere } from '../../production/work-orders/scope'
import { capped, dayOrNull, SOURCE_LIMIT, type Source } from './common'

/**
 * Garments that stand at the quality step or past it and are checked with a check of the whole order (a sampling plan): nothing of them leaves
 * before that check is signed, and the basket's own "Done" does not sign it. One row for each work order, for whoever may do the check
 * (quality.inspections.record over its company, site and customer); it opens Quality check at that order. The same question as that page's
 * list (production/baskets/final-inspection), so the two never disagree. Which work orders: the viewer's own (the customer wall included).
 */
/** The most work orders on the floor one read looks at. */
const MAX_WORK = 2000

export const finalInspections: Source = async ({ caller, viewer }) => {
  const scope = workOrderWhere(viewer.actor, QUALITY_INSPECTIONS_VIEW)
  return systemView(caller).withClient(async (db) => {
    const live = await db.workOrder.findMany({ where: { AND: [scope, { status: { in: [...LIVE_WORK] } }] }, orderBy: { id: 'asc' }, take: MAX_WORK, select: { id: true } })
    const waits = [...(await finalChecksOf(db, live.map((order) => order.id)))].filter(([, check]) => finalWaitOf(check) === 'INSPECTION')
    if (waits.length === 0) return { kind: 'FINAL_INSPECTION', candidates: [], complete: live.length < MAX_WORK }
    const checkOf = new Map(waits)
    const bundles = await db.bundle.findMany({
      where: { id: { in: [...checkOf.keys()] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, quantity: true, createdAt: true, workOrder: { select: { id: true, number: true, companyId: true, siteId: true, partyId: true, dueDate: true, style: { select: { name: true } } } } },
    })
    const last = new Map((await db.operationScan.groupBy({ by: ['bundleId'], where: { bundleId: { in: [...checkOf.keys()] }, kind: 'REPORT' }, _max: { serverTime: true } })).map((row) => [row.bundleId, row._max.serverTime]))
    const orders = new Map<string, (typeof bundles)[number][]>()
    for (const bundle of bundles) orders.set(bundle.workOrder.id, [...(orders.get(bundle.workOrder.id) ?? []), bundle])
    const { rows, complete } = capped([...orders.values()], SOURCE_LIMIT)
    const candidates: AttentionCandidate[] = rows.map((members) => {
      const order = members[0]!.workOrder
      const open = members.some((bundle) => checkOf.get(bundle.id)!.why === 'OPEN_CHECK')
      return {
        kind: 'FINAL_INSPECTION',
        state: open ? 'OPEN' : 'NOT_STARTED',
        severity: 'MEDIUM',
        record: { type: 'WorkOrder', id: order.id, label: order.number },
        scope: { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId },
        ...finalInspectionWords({ number: order.number, style: order.style.name, count: members.reduce((sum, bundle) => sum + bundle.quantity, 0), open }),
        due: dayOrNull(order.dueDate),
        since: members.map((bundle) => last.get(bundle.id) ?? bundle.createdAt).reduce((first, at) => (at < first ? at : first)),
        act: [QUALITY_INSPECTIONS_RECORD],
      }
    })
    return { kind: 'FINAL_INSPECTION', candidates, complete: complete && live.length < MAX_WORK }
  })
}
