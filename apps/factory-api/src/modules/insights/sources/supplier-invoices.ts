import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { supplierInvoicesWords } from '@nexus/factory-domain/insights/words'
import { PAYABLES_APPROVE } from '@nexus/factory-domain/payables/permissions'
import { actorOf } from '../../../core/context'
import { payableWall } from '../../payables/store'
import { officeOf } from '../../people/employees/access'
import { asDay, dayOrNull, type Source } from './common'

/**
 * Supplier invoices that need work before anybody can say yes to them: no order is named for a line, or a difference nobody answered. One row
 * for each company with how many (thirteen invoices are one job, not thirteen rows), for who approves them; it opens Finance › We must pay,
 * which lists them. The ones that are ready for a yes stand on Today one by one (payables/to-pay/yes-notices.ts), and one that waits for its
 * goods waits for nobody here: no invoice is told twice. Urgent once one is past its day of payment. No amount.
 */
export const supplierInvoices: Source = async ({ caller, viewer }) => {
  const wall = payableWall(actorOf(officeOf(caller)), PAYABLES_APPROVE)
  const today = asDay(viewer.today)
  return caller.withClient(async (db) => {
    const waiting = {
      AND: [
        wall,
        { kind: 'INVOICE' as const, status: 'RECEIVED' as const },
        { OR: [{ matchStatus: 'PENDING' as const }, { matchStatus: 'DIFFERENCES' as const, matches: { some: { withinTolerance: false, acceptedAt: null } } }] },
      ],
    }
    const groups = await db.supplierInvoice.groupBy({ by: ['companyId'], where: waiting, _count: { _all: true }, _min: { receivedOn: true, dueDate: true }, orderBy: { companyId: 'asc' } })
    if (groups.length === 0) return { kind: 'SUPPLIER_INVOICES', candidates: [], complete: true }
    const late = new Map((await db.supplierInvoice.groupBy({ by: ['companyId'], where: { AND: [waiting, { dueDate: { lt: today } }] }, _count: { _all: true }, orderBy: { companyId: 'asc' } })).map((row) => [row.companyId, row._count._all]))
    const companies = new Map((await db.company.findMany({ where: { id: { in: groups.map((row) => row.companyId) } }, select: { id: true, code: true, legalName: true } })).map((row) => [row.id, row]))
    const candidates: AttentionCandidate[] = groups.flatMap((row) => {
      const company = companies.get(row.companyId)
      if (!company) return []
      const past = late.get(row.companyId) ?? 0
      return [{
        kind: 'SUPPLIER_INVOICES' as const,
        state: past > 0 ? 'LATE' : 'OPEN',
        severity: past > 0 ? ('HIGH' as const) : ('MEDIUM' as const),
        record: { type: 'Company', id: company.id, label: company.code },
        scope: { companyId: company.id, siteId: null, partyId: null },
        ...supplierInvoicesWords({ company: company.legalName, count: row._count._all, late: past }),
        due: dayOrNull(row._min.dueDate),
        since: row._min.receivedOn ?? viewer.now,
        condition: [past > 0 ? 'LATE' : 'OPEN'],
      }]
    })
    return { kind: 'SUPPLIER_INVOICES', candidates, complete: true }
  })
}
