import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { QUALITY_PLANS_VIEW } from '@nexus/factory-domain/quality/plans/permissions'
import type { PlanStage, VersionStatus } from '@nexus/factory-domain/quality/plans/rules'
import { PLAN_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { asksOf, filterWhere } from '../../../platform/list-filters/where'
import { PLAN_SCOPE } from './store'

type Where = Prisma.InspectionPlanWhereInput

/** A plan's status as its row says it (./store.ts planRowOf), asked of its versions: never after the list's cut. */
const STATUS: Readonly<Record<VersionStatus, Where>> = {
  APPROVED: { versions: { some: { status: 'APPROVED' } } },
  DRAFT: { AND: [{ versions: { none: { status: 'APPROVED' } } }, { versions: { some: { status: 'DRAFT' } } }] },
  RETIRED: { versions: { none: { status: { in: ['APPROVED', 'DRAFT'] } } } },
}
export const planStatusWhere = (statuses: readonly VersionStatus[]): Where => ({ OR: statuses.map((status) => STATUS[status]) })

/** N33 — the filter bar of Inspection plans: the where its list and its file share. */
export const planBar = (actor: Actor, term: string | undefined): Where =>
  filterWhere<typeof PLAN_FILTERS, Where>(PLAN_FILTERS, asksOf(actor, PLAN_FILTERS, term), {
    stage: ({ values }) => ({ stage: { in: values as PlanStage[] } }),
    status: ({ values }) => planStatusWhere(values as VersionStatus[]),
    owner: ({ values }) => ({ OR: [{ ownerId: { in: values.filter(isUuid) } }, ...(values.includes('none') ? [{ ownerId: null }] : [])] }),
  })

/** Who keeps the plans a person reads. */
export async function planOwners(db: FactoryClient, actor: Actor): Promise<string[]> {
  const rows = await db.inspectionPlan.findMany({ where: scopeWhere(actor, QUALITY_PLANS_VIEW, PLAN_SCOPE) as Where, distinct: ['ownerId'], select: { ownerId: true } })
  return rows.flatMap((row) => row.ownerId ?? [])
}
