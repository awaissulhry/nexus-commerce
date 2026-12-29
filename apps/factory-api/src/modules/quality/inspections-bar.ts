import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { QUALITY_INCOMING_VIEW } from '@nexus/factory-domain/quality/incoming/permissions'
import { QUALITY_INPROCESS_VIEW } from '@nexus/factory-domain/quality/inprocess/permissions'
import { PASSING_OUTCOMES, type InProcessOutcome } from '@nexus/factory-domain/quality/inprocess/rules'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import { HELD_LOT_FIELDS, INSPECTION_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import type { DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { actorOf, type FloorContext, type OfficeContext } from '../../core/context'
import { type GroupToday, onItsClock } from '../../core/today'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../platform/list-filters/where'
import { workOrderWhere } from '../production/work-orders/scope'
import { incomingLotWhere, ownLotWhere } from './incoming/lot-wall'

/**
 * N33 — the filter bar of Quality › Inspections, whose one list is three reads (final, incoming, in-line) joined by the page, and the
 * releases taken back. ONE term for all of them: each read answers it in its own where, before its own cut, so the newest rows of
 * the three together are the newest rows of the filtered list. A kind that has no such field (an incoming lot names no customer) has
 * no row for it; nothing is left out in silence: the page says which kinds answer.
 */

const NONE: { id: { in: string[] } } = { id: { in: [] } }
type Spec = typeof INSPECTION_FILTERS

/** A tablet reads these lists too (its own site) and has no bar: its term would tell it a supplier or a customer by trial. */
const asks = (context: FloorContext | OfficeContext, term: string | undefined) => {
  if (term && context.audience !== 'office') throw new ForbiddenError()
  return asksOf(actorOf(context), INSPECTION_FILTERS, term)
}
const days = <Where extends object>(clock: GroupToday, ask: DayAsk, column: (value: { gte?: Date; lte?: Date; lt?: Date } | null) => Where, open?: Where): Where =>
  onItsClock<Where>(clock, (today, zone) => dayWhere<Where>(ask, { today, zone, column, ...(open ? { open } : {}) }) as Where)
/** The wheres of the states asked, any of them. */
const any = <Where extends object>(values: readonly string[], of: Readonly<Record<string, Where>>): Where => ({ OR: values.map((value) => of[value] ?? NONE) }) as unknown as Where
const ofWorkOrder = {
  customer: ({ values }: { readonly values: readonly string[] }) => ({ workOrder: { is: { partyId: { in: [...values] } } } }),
  workOrder: ({ values }: { readonly values: readonly string[] }) => ({ workOrderId: { in: [...values] } }),
  product: ({ values }: { readonly values: readonly string[] }) => ({ workOrder: { is: { styleId: { in: [...values] } } } }),
}
const site = ({ values }: { readonly values: readonly string[] }) => ({ siteId: { in: [...values] } })

/** Final inspections. `inspector`: who it is assigned to, as the Assigned column names them (an office inspector; a bench worker never by name). */
export const finalBar = (context: OfficeContext, term: string | undefined, clock: GroupToday): Prisma.InspectionWhereInput =>
  filterWhere<Spec, Prisma.InspectionWhereInput>(INSPECTION_FILTERS, asks(context, term), {
    kind: ({ values }) => (values.includes('FINAL') ? {} : NONE),
    status: ({ values }) => any<Prisma.InspectionWhereInput>(values, { OPEN: { status: 'OPEN' }, PASSED: { status: 'PASSED' }, FAILED: { status: 'FAILED' }, CANCELLED: { status: 'CANCELLED' } }),
    ...ofWorkOrder,
    supplier: () => NONE,
    inspector: ({ values }) => ({
      OR: [{ assignedInspectorId: { in: values.filter(isUuid) } }, ...(values.includes('bench') ? [{ assignedInspectorWorkerId: { not: null } }] : []), ...(values.includes('none') ? [{ assignedInspectorId: null, assignedInspectorWorkerId: null }] : [])],
    }),
    due: (ask) => days<Prisma.InspectionWhereInput>(clock, ask, (dueAt) => ({ dueAt }), { status: 'OPEN' }),
    decided: (ask) => days<Prisma.InspectionWhereInput>(clock, ask, (decidedAt) => ({ decidedAt })),
    site,
  })

/** Incoming lots and goods back from a workshop: they name no customer, work order or product, and no assigned inspector. */
export const incomingBar = (context: FloorContext | OfficeContext, term: string | undefined, clock: GroupToday): Prisma.IncomingInspectionWhereInput =>
  filterWhere<Spec, Prisma.IncomingInspectionWhereInput>(INSPECTION_FILTERS, asks(context, term), {
    kind: ({ values }) => (values.includes('INCOMING') ? {} : NONE),
    status: ({ values }) =>
      any<Prisma.IncomingInspectionWhereInput>(values, {
        OPEN: { status: 'OPEN' },
        PASSED: { status: 'DECIDED', OR: [{ computedResult: null }, { computedResult: { not: 'FAIL' } }] },
        FAILED: { status: 'DECIDED', computedResult: 'FAIL' },
        CANCELLED: { status: 'CANCELLED' },
      }),
    customer: () => NONE,
    workOrder: () => NONE,
    product: () => NONE,
    supplier: ({ values }) => ({ lot: { is: { supplierId: { in: [...values] } } } }),
    inspector: () => NONE,
    due: (ask) => days<Prisma.IncomingInspectionWhereInput>(clock, ask, (dueAt) => ({ dueAt }), { status: 'OPEN' }),
    decided: (ask) => days<Prisma.IncomingInspectionWhereInput>(clock, ask, (decidedAt) => ({ decidedAt })),
    site,
  })

const outcomes = (...outcome: InProcessOutcome[]): Prisma.InProcessCheckWhereInput => ({ status: 'DECIDED', outcome: { in: outcome } })

/** In-line checks. Never the operator whose piece was looked at, nor who looked. */
export const inprocessBar = (context: FloorContext | OfficeContext, term: string | undefined, clock: GroupToday): Prisma.InProcessCheckWhereInput =>
  filterWhere<Spec, Prisma.InProcessCheckWhereInput>(INSPECTION_FILTERS, asks(context, term), {
    kind: ({ values }) => (values.includes('INLINE') ? {} : NONE),
    status: ({ values }) => any<Prisma.InProcessCheckWhereInput>(values, { OPEN: { status: 'OPEN' }, PASSED: outcomes(...PASSING_OUTCOMES), AMBER: outcomes('AMBER'), FAILED: outcomes('REJECTED', 'FAIL', 'RED'), CANCELLED: { status: 'CANCELLED' } }),
    ...ofWorkOrder,
    supplier: () => NONE,
    inspector: () => NONE,
    due: (ask) => days<Prisma.InProcessCheckWhereInput>(clock, ask, (dueAt) => ({ dueAt }), { status: 'OPEN' }),
    decided: (ask) => days<Prisma.InProcessCheckWhereInput>(clock, ask, (decidedAt) => ({ decidedAt })),
    site,
  })

/** The releases taken back: their work order's customer and product, and their site (`RELEASE_FIELDS`). */
export const releaseBar = (context: OfficeContext, term: string | undefined): Prisma.QualityReleaseWhereInput => {
  const ofCell = (workOrder: Prisma.WorkOrderWhereInput): Prisma.QualityReleaseWhereInput => ({ workOrderSize: { is: { workOrder: { is: workOrder } } } })
  return filterWhere<Spec, Prisma.QualityReleaseWhereInput>(INSPECTION_FILTERS, asks(context, term), {
    kind: () => NONE,
    status: () => NONE,
    customer: ({ values }) => ofCell({ partyId: { in: [...values] } }),
    workOrder: ({ values }) => ({ workOrderId: { in: [...values] } }),
    product: ({ values }) => ofCell({ styleId: { in: [...values] } }),
    supplier: () => NONE,
    inspector: () => NONE,
    due: () => NONE,
    decided: () => NONE,
    site,
  })
}

/** The lots on hold have a read of their own (Compliance › Lots is its page): the bar's two fields they have, as its terms. Null: another field is asked, no lot answers. */
export function heldLotsBar(context: OfficeContext, term: string | undefined): { supplierIds?: readonly string[]; siteIds?: readonly string[] } | null {
  const asked = asks(context, term)
  if ([...asked.keys()].some((key) => !(HELD_LOT_FIELDS as readonly string[]).includes(key))) return null
  const [supplierIds, siteIds] = [choiceOf(asked, 'supplier'), choiceOf(asked, 'site')]
  return { ...(supplierIds ? { supplierIds } : {}), ...(siteIds ? { siteIds } : {}) }
}

// ---- the choices ------------------------------------------------------------------------------------------------------------

const placed = (actor: Actor, permission: typeof QUALITY_INSPECTIONS_VIEW | typeof QUALITY_INCOMING_VIEW | typeof QUALITY_INPROCESS_VIEW | typeof QUALITY_LOTS_VIEW) => scopeWhere(actor, permission, { company: 'companyId', site: 'siteId' })

/** The work orders of the final inspections and in-line checks the person reads (the lists' own walls). */
export const inspectedWorkOrders = (actor: Actor): Prisma.WorkOrderWhereInput => ({
  OR: [
    { AND: [workOrderWhere(actor, QUALITY_INSPECTIONS_VIEW), { inspections: { some: placed(actor, QUALITY_INSPECTIONS_VIEW) as Prisma.InspectionWhereInput } }] },
    { AND: [workOrderWhere(actor, QUALITY_INPROCESS_VIEW), { inProcessChecks: { some: placed(actor, QUALITY_INPROCESS_VIEW) as Prisma.InProcessCheckWhereInput } }] },
  ],
})

/**
 * The lots whose incoming inspection the person reads, and the lots on hold they read (the page's third grid). FR-1g (the brand
 * wall): a lot of a customer's own material only where the permission reaches that customer; every-customer readers: as before.
 */
export const inspectedLots = (actor: Actor): Prisma.LotWhereInput => ({
  OR: [
    { AND: [ownLotWhere(actor, QUALITY_INCOMING_VIEW), { incomingInspections: { some: placed(actor, QUALITY_INCOMING_VIEW) as Prisma.IncomingInspectionWhereInput } }] },
    { AND: [placed(actor, QUALITY_LOTS_VIEW) as Prisma.LotWhereInput, ownLotWhere(actor, QUALITY_LOTS_VIEW), { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] } }] },
  ],
})

/** The sites of the rows of the three kinds (and of the lots on hold) the person reads. */
export async function inspectedSites(db: FactoryClient, actor: Actor): Promise<string[]> {
  const read = { distinct: ['siteId' as const], select: { siteId: true as const } }
  const rows = await Promise.all([
    db.inspection.findMany({ where: { AND: [placed(actor, QUALITY_INSPECTIONS_VIEW) as Prisma.InspectionWhereInput, { workOrder: { is: workOrderWhere(actor, QUALITY_INSPECTIONS_VIEW) } }] }, ...read }),
    db.incomingInspection.findMany({ where: { AND: [placed(actor, QUALITY_INCOMING_VIEW) as Prisma.IncomingInspectionWhereInput, incomingLotWhere(actor, QUALITY_INCOMING_VIEW)] }, ...read }),
    db.lot.findMany({ where: { AND: [placed(actor, QUALITY_LOTS_VIEW) as Prisma.LotWhereInput, ownLotWhere(actor, QUALITY_LOTS_VIEW), { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] } }] }, ...read }),
    db.inProcessCheck.findMany({ where: { AND: [placed(actor, QUALITY_INPROCESS_VIEW) as Prisma.InProcessCheckWhereInput, { OR: [{ workOrderId: null }, { workOrder: { is: workOrderWhere(actor, QUALITY_INPROCESS_VIEW) } }] }] }, ...read }),
  ])
  return [...new Set(rows.flat().map((row) => row.siteId))]
}

/** The office inspectors the final inspections are assigned to. */
export async function assignedInspectors(db: FactoryClient, actor: Actor): Promise<string[]> {
  const rows = await db.inspection.findMany({
    where: { AND: [placed(actor, QUALITY_INSPECTIONS_VIEW) as Prisma.InspectionWhereInput, { workOrder: { is: workOrderWhere(actor, QUALITY_INSPECTIONS_VIEW) } }, { assignedInspectorId: { not: null } }] },
    distinct: ['assignedInspectorId'],
    select: { assignedInspectorId: true },
  })
  return rows.flatMap((row) => (row.assignedInspectorId ? [row.assignedInspectorId] : []))
}
