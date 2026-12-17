import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { QUALITY_COMPLAINTS_VIEW } from '@nexus/factory-domain/quality/complaints/permissions'
import { AWAITING_ANSWER, type ComplaintCategory, type ComplaintSeverity, type ComplaintStatus } from '@nexus/factory-domain/quality/complaints/rules'
import { COMPLAINT_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { serverClock } from '../../../core/time'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'

type Where = Prisma.ComplaintWhereInput

/** The complaints a person reads: their companies and customers. */
export const complaintScope = (actor: Actor): Where => scopeWhere(actor, QUALITY_COMPLAINTS_VIEW, { company: 'companyId', party: 'partyId' }) as Where

/** N33 — the filter bar of Complaints: the where its list, its tiles and its file share. */
export function complaintBar(actor: Actor, term: string | undefined): Where {
  const today = businessDate(serverClock.now())
  return filterWhere<typeof COMPLAINT_FILTERS, Where>(COMPLAINT_FILTERS, asksOf(actor, COMPLAINT_FILTERS, term), {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    order: ({ values }) => ({ salesOrderId: { in: [...values] } }),
    status: ({ values }) => ({ status: { in: values as ComplaintStatus[] } }),
    category: ({ values }) => ({ category: { in: values as ComplaintCategory[] } }),
    severity: ({ values }) => ({ severity: { in: values as ComplaintSeverity[] } }),
    owner: ({ values }) => ({ ownerId: { in: [...values] } }),
    product: ({ values }) => ({ styleId: { in: [...values] } }),
    received: (ask) => dayWhere<Where>(ask, { today, zone: BUSINESS_TIME_ZONE, column: (receivedAt) => (receivedAt ? { receivedAt } : { id: { in: [] } }) }),
    answerDue: (ask) => dayWhere<Where>(ask, { today, column: (answerDueOn) => ({ answerDueOn }), open: { status: { in: [...AWAITING_ANSWER] } } }),
  })
}

/** What the complaints read say in one of their columns, each once. */
export async function complaintsSay(db: FactoryClient, actor: Actor, column: 'partyId' | 'ownerId' | 'styleId'): Promise<string[]> {
  const rows = await db.complaint.findMany({ where: complaintScope(actor), distinct: [column], select: { partyId: true, ownerId: true, styleId: true } })
  return rows.flatMap((row) => row[column] ?? [])
}
