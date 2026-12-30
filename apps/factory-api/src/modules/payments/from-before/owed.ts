import { FROM_BEFORE_RULE } from '@nexus/factory-domain/payments/from-before/rules'
import type { CommandCaller } from '../../../core/command'

/**
 * The customers' invoices of before the first day here (./from-before), for the readers of what a customer owes: the ledger, the ageing, the credit, the
 * customer's own figures. Taken out again: not among them. Row-level security keeps them the tenant's; the reader filters by its grants.
 */
export interface OldInvoice {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  /** Its own day and the day it is to be paid. */
  readonly day: string
  readonly due: string
  readonly currency: string
  /** What was open of it on the first day here. */
  readonly amount: number
  /** What came for it since, with the moment each part was placed. */
  readonly placed: readonly { readonly amount: number; readonly createdAt: Date }[]
}

/** What a reader calls such a one where an invoice has its type. */
export const OLD_INVOICE = FROM_BEFORE_RULE

type Reader = Pick<Parameters<Parameters<CommandCaller['withClient']>[0]>[0], 'depositRequest'>
const dayOf = (value: Date): string => value.toISOString().slice(0, 10)

export async function oldInvoicesOf(db: Reader, scope: { readonly companyIds: readonly string[]; readonly partyId?: string | null | undefined }): Promise<OldInvoice[]> {
  const rows = await db.depositRequest.findMany({
    where: { companyId: { in: [...scope.companyIds] }, ...(scope.partyId ? { partyId: scope.partyId } : {}), oldNumber: { not: null }, status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, companyId: true, partyId: true, oldNumber: true, oldDate: true, dueDate: true, currency: true, amount: true, allocations: { select: { amount: true, createdAt: true } } },
    orderBy: [{ oldDate: 'asc' }, { oldNumber: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({ id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.oldNumber!, day: dayOf(row.oldDate!), due: dayOf(row.dueDate), currency: row.currency, amount: row.amount, placed: row.allocations }))
}
