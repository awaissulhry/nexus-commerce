import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import type { DefectClass } from '@nexus/factory-domain/quality/defects/rules'
import { QUALITY_NCR_VIEW } from '@nexus/factory-domain/quality/ncr/permissions'
import type { NcrStage } from '@nexus/factory-domain/quality/ncr/rules'
import { NCR_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { serverClock } from '../../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { NCR_FACTS, ncrCustomersOf, ncrListWhere } from '../wall'

type Where = Prisma.NonconformanceWhereInput

/**
 * N33 — the filter bar of Nonconformances: the where its list, its board, its tiles and its file share. The customers asked go to the wall
 * (`ncrListWhere`), which reads whose work each NCR is about.
 */
export function ncrBar(actor: Actor, term: string | undefined): { readonly where: Where; readonly customers: readonly string[] | undefined } {
  const asks = asksOf(actor, NCR_FILTERS, term)
  const today = businessDate(serverClock.now())
  return {
    customers: choiceOf(asks, 'customer'),
    where: filterWhere<typeof NCR_FILTERS, Where>(NCR_FILTERS, asks, {
      stage: ({ values }) => ({ stage: { in: values as NcrStage[] } }),
      severity: ({ values }) => ({ severity: { in: values as DefectClass[] } }),
      customer: null,
      supplier: ({ values }) => ({ supplierId: { in: [...values] } }),
      product: ({ values }) => ({ styleId: { in: [...values] } }),
      defect: ({ values }) => ({ defectCodeId: { in: [...values] } }),
      owner: ({ values }) => ({ ownerId: { in: [...values] } }),
      due: (ask) => dayWhere<Where>(ask, { today, zone: BUSINESS_TIME_ZONE, column: (containmentDueAt) => ({ containmentDueAt }), open: { stage: 'OPEN' } }),
      found: (ask) => dayWhere<Where>(ask, { today, zone: BUSINESS_TIME_ZONE, column: (foundOn) => (foundOn ? { foundOn } : { id: { in: [] } }) }),
      site: ({ values }) => ({ siteId: { in: [...values] } }),
    }),
  }
}

// ---- the choices: of the NCRs the person reads, behind the same wall ----

const seen = (db: FactoryClient, actor: Actor) => ncrListWhere(db, actor, QUALITY_NCR_VIEW, scopeWhere(actor, QUALITY_NCR_VIEW, { company: 'companyId', site: 'siteId' }) as Where)

/** What the NCRs read say in one of their columns, each once. */
export async function ncrsSay(db: FactoryClient, actor: Actor, column: 'supplierId' | 'styleId' | 'defectCodeId' | 'ownerId' | 'siteId'): Promise<string[]> {
  const rows = await db.nonconformance.findMany({ where: await seen(db, actor), distinct: [column], select: { supplierId: true, styleId: true, defectCodeId: true, ownerId: true, siteId: true } })
  return rows.flatMap((row) => row[column] ?? [])
}

/** The customers the NCRs read are about. */
export async function ncrCustomers(db: FactoryClient, actor: Actor): Promise<string[]> {
  const rows = await db.nonconformance.findMany({ where: await seen(db, actor), select: NCR_FACTS })
  return [...new Set([...(await ncrCustomersOf(db, rows)).values()].flatMap((customers) => customers.parties))]
}
