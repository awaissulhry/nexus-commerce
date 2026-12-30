import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { wayDays, type WayStep } from '@nexus/factory-domain/planning/way'
import { departmentOfStep } from '@nexus/factory-domain/production/baskets/steps'
import { addWorkingDaysFor } from '../../../platform/calendars/service'
import { departmentLooks } from '../../production/baskets/store'
import type { CommandTx } from '../../../core/command'
import { dayOf, type Reader } from '../store'

/**
 * THE DAY THE MATERIAL HAS TO BE HERE, for the order window. The plan dates a need on the day the garments are promised; the leather of a suit that
 * leaves on the 28th is not needed on the 28th. So the days of its way (factory-domain planning/way: the departments of its style from Cutting on,
 * and the days outside) are taken off, in the plant's own working days. A day a planner set by hand is theirs and stays; a need nobody makes a
 * garment for (stock to keep, a person's own request) stays too.
 */
export interface NeedDay {
  readonly day: BusinessDate
  /** The day the garments are promised, and the working days their making takes. */
  readonly promised: BusinessDate
  readonly days: number
}

export async function needDaysOf(db: Reader, siteId: string, needs: readonly { readonly requirementId: string; readonly day: BusinessDate }[]): Promise<Map<string, NeedDay>> {
  const found = new Map<string, NeedDay>()
  if (needs.length === 0) return found
  const rows = await db.materialRequirement.findMany({ where: { id: { in: needs.map((need) => need.requirementId) }, siteId, firmDate: null }, select: { id: true } })
  const ids = rows.map((row) => row.id)
  const pegs = ids.length === 0 ? [] : await db.requirementPegging.findMany({
    // Only the garments that miss it: what the shelf, a reservation or an order on its way gives to others pulls no day.
    where: { requirementId: { in: ids }, supplyKind: 'PLANNED', OR: [{ workOrderId: { not: null } }, { salesOrderLineId: { not: null } }] },
    select: { requirementId: true, demandDate: true, workOrder: { select: { styleId: true, styleRevisionId: true, dueDate: true } }, salesOrderLine: { select: { styleId: true, styleRevisionId: true, promiseDate: true, requestedDate: true, order: { select: { promiseDate: true, requestedDate: true } } } } },
    orderBy: [{ demandDate: 'asc' }, { seq: 'asc' }],
  })
  if (pegs.length === 0) return found
  const madeOf = (peg: (typeof pegs)[number]) => peg.workOrder ?? peg.salesOrderLine!
  /** An order without any day is planned for today: nothing is promised, so nothing is counted back from it. */
  const dated = ({ workOrder, salesOrderLine: line }: (typeof pegs)[number]): boolean =>
    workOrder ? workOrder.dueDate !== null : (line!.promiseDate ?? line!.requestedDate ?? line!.order.promiseDate ?? line!.order.requestedDate) !== null
  const ways = await waysOf(db, pegs.map(madeOf))
  const known = new Map<string, BusinessDate>()
  /** The days outside by the calendar, those here in the plant's working days. */
  const backFrom = async (promised: BusinessDate, way: ReturnType<typeof wayDays>): Promise<BusinessDate> => {
    const key = `${promised}|${way.work}|${way.outside}`
    if (!known.has(key)) {
      const away = plusDays(promised, -way.outside)
      known.set(key, way.work === 0 ? away : ((await addWorkingDaysFor(db as CommandTx, { scope: 'SITE', id: siteId }, away, -way.work)).date ?? away))
    }
    return known.get(key)!
  }
  for (const need of needs) {
    // One line of the plan is for all garments that miss it: each one's own day less its own way, and the earliest of those. A garment that leaves later
    // and is long outside may need it first.
    for (const peg of pegs.filter((row) => row.requirementId === need.requirementId && dated(row) && dayOf(row.demandDate)! >= need.day)) {
      const way = ways.get(keyOf(madeOf(peg)))
      if (!way || way.work + way.outside === 0) continue
      const promised = dayOf(peg.demandDate)!
      const day = await backFrom(promised, way)
      const first = found.get(need.requirementId)
      if (day < need.day && (!first || day < first.day)) found.set(need.requirementId, { day, promised, days: way.work + way.outside })
    }
  }
  return found
}

interface Made {
  readonly styleId: string
  readonly styleRevisionId: string | null
}
const keyOf = (made: Made): string => made.styleRevisionId ?? `newest|${made.styleId}`

/** The way of each style version: the one it is made to, else the newest that is released. */
async function waysOf(db: Reader, made: readonly Made[]): Promise<Map<string, ReturnType<typeof wayDays>>> {
  const open = [...new Set(made.filter((row) => row.styleRevisionId === null).map((row) => row.styleId))]
  const released = open.length === 0 ? [] : await db.styleRevision.findMany({ where: { styleId: { in: open }, status: 'RELEASED' }, select: { id: true, styleId: true }, orderBy: { revision: 'desc' } })
  const versionOf = new Map(made.map((row) => [keyOf(row), row.styleRevisionId ?? released.find((version) => version.styleId === row.styleId)?.id ?? null]))
  const ids = [...new Set([...versionOf.values()].flatMap((id) => (id ? [id] : [])))]
  const steps = ids.length === 0 ? [] : await db.routingOperation.findMany({
    where: { revisionId: { in: ids } },
    select: { revisionId: true, seq: true, workCentreKind: true, supplierId: true, transitDays: true, departmentId: true, operation: { select: { departmentId: true } } },
  })
  const departments = await departmentLooks(db)
  const stepOf = (row: (typeof steps)[number]): WayStep => ({
    seq: row.seq,
    department: departmentOfStep({ routingDepartmentId: row.departmentId, operationDepartmentId: row.operation?.departmentId ?? null, workCentreKind: row.workCentreKind }, departments)?.number ?? null,
    outsideDays: row.supplierId === null && row.workCentreKind !== 'SUBCONTRACT' ? null : (row.transitDays ?? 1),
  })
  return new Map([...versionOf].map(([key, id]) => [key, wayDays(steps.filter((row) => row.revisionId === id).map(stepOf))]))
}
