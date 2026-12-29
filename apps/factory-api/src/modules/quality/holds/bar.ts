import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { QUALITY_HOLDS_VIEW } from '@nexus/factory-domain/quality/holds/permissions'
import { HOLD_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { CUSTOMER_SUBJECTS, holdCustomersOf, holdListWhere } from '../wall'
import { type GroupToday, onItsClock, onItsDay } from '../../../core/today'

/**
 * N33 — the filter bar of Holds: the where its list and its tiles share. A hold names its goods, not their customer, so the customers asked
 * go to the wall (`holdListWhere`), which reads whose goods each hold is.
 */
export function holdBar(actor: Actor, term: string | undefined, /** Each hold on the clock of its plant. */ clock: GroupToday): { readonly where: Prisma.QualityHoldWhereInput; readonly customers: readonly string[] | undefined } {
  const asks = asksOf(actor, HOLD_FILTERS, term)
  const none: Prisma.QualityHoldWhereInput = { expectedReleaseOn: null }
  return {
    customers: choiceOf(asks, 'customer'),
    where: filterWhere<typeof HOLD_FILTERS, Prisma.QualityHoldWhereInput>(HOLD_FILTERS, asks, {
      status: ({ values }) => ({ status: { in: values as ('ACTIVE' | 'RELEASED' | 'CLOSED')[] } }),
      subject: ({ values }) => ({ subjectType: { in: [...values] } }),
      customer: null,
      reason: ({ values }) => ({ reasonCode: { in: [...values] } }),
      owner: ({ values }) => ({ ownerId: { in: [...values] } }),
      expected: (ask) => onItsDay<Prisma.QualityHoldWhereInput>(clock, (today) => dayWhere<Prisma.QualityHoldWhereInput>(ask, { today, column: (expectedReleaseOn) => (expectedReleaseOn ? { expectedReleaseOn } : none), open: { status: 'ACTIVE' } })),
      placed: (ask) => onItsClock<Prisma.QualityHoldWhereInput>(clock, (today, zone) => dayWhere<Prisma.QualityHoldWhereInput>(ask, { today, zone, column: (placedAt) => (placedAt ? { placedAt } : { id: { in: [] } }) })),
      site: ({ values }) => ({ siteId: { in: [...values] } }),
    }),
  }
}

// ---- the choices: of the holds the person reads, behind the same wall ----

const seen = (db: FactoryClient, actor: Actor) => holdListWhere(db, actor, QUALITY_HOLDS_VIEW, scopeWhere(actor, QUALITY_HOLDS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.QualityHoldWhereInput)

/** What the holds read say in one of their columns, each once. */
export async function holdsSay(db: FactoryClient, actor: Actor, column: 'ownerId' | 'siteId' | 'reasonCode'): Promise<string[]> {
  const rows = await db.qualityHold.findMany({ where: await seen(db, actor), distinct: [column], select: { ownerId: true, siteId: true, reasonCode: true } })
  return rows.flatMap((row) => row[column] ?? [])
}

/** The customers whose goods are, or were, on hold. */
export async function heldCustomers(db: FactoryClient, actor: Actor): Promise<string[]> {
  const rows = await db.qualityHold.findMany({ where: { AND: [await seen(db, actor), { subjectType: { in: [...CUSTOMER_SUBJECTS] } }] }, select: { id: true, subjectType: true, subjectIds: true } })
  return [...new Set([...(await holdCustomersOf(db, rows)).values()].flatMap((customers) => customers.parties))]
}
