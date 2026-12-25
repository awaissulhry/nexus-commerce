import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { supplierInvoicesWords } from '@nexus/factory-domain/insights/words'
import { PAYABLES_APPROVE } from '@nexus/factory-domain/payables/permissions'
import { linesAddUp } from '@nexus/factory-domain/payables/rules'
import { actorOf } from '../../../core/context'
import { payableWall } from '../../payables/store'
import { officeOf } from '../../people/employees/access'
import { asDay, dayOrNull, type Source } from './common'
import { groupToday } from '../../../core/today'

/**
 * Supplier invoices that need work before anybody can say yes to them (factory-domain payables/rules approvalProblems, what of it is about the
 * invoice and not about a person): no order is named for a line, a difference nobody answered, no lines, lines that do not add up, or the
 * file of the tax office is not here. One row for each company with how many (thirteen invoices are one job, not thirteen rows), for who
 * approves them; it opens Finance › We must pay, which lists them. The ones that are ready for a yes stand on Today one by one
 * (payables/to-pay/yes-notices.ts), and one that only waits for its goods waits for nobody here: no invoice is told twice, and none that needs
 * work is left out. Urgent once one is past its day of payment. No amount.
 */
export const supplierInvoices: Source = async ({ caller, viewer }) => {
  const received = { AND: [payableWall(actorOf(officeOf(caller)), PAYABLES_APPROVE), { kind: 'INVOICE' as const, status: 'RECEIVED' as const }] }
  const columns = { id: true, companyId: true, dueDate: true, receivedOn: true } as const
  return caller.withClient(async (db) => {
    const work = await db.supplierInvoice.findMany({
      where: {
        AND: [
          received,
          {
            OR: [
              { matchStatus: 'PENDING' },
              { matchStatus: { not: 'WAITING_GOODS' }, matches: { some: { withinTolerance: false, acceptedAt: null } } },
              { lines: { none: {} } },
              { source: 'SDI', xmlFileId: null },
            ],
          },
        ],
      },
      select: columns,
    })
    // A typed invoice whose lines do not add up to its total: the sums are compared here, by the rule the yes itself asks.
    const known = new Set(work.map((row) => row.id))
    const typed = await db.supplierInvoice.findMany({ where: { AND: [received, { source: { not: 'SDI' } }] }, select: { ...columns, netTotal: true, lines: { select: { netAmount: true } } } })
    for (const { lines, netTotal, ...row } of typed) {
      if (!known.has(row.id) && !linesAddUp({ linesNet: lines.reduce((sum, line) => sum + line.netAmount, 0), lines: lines.length, netTotal })) work.push(row)
    }
    const companies = new Map((await db.company.findMany({ where: { id: { in: [...new Set(work.map((row) => row.companyId))] } }, select: { id: true, code: true, legalName: true } })).map((row) => [row.id, row]))
    const days = await groupToday(db, viewer.now)
    const earliest = (days: readonly (Date | null)[]): Date | null => days.reduce<Date | null>((first, day) => (day && (!first || day < first) ? day : first), null)
    const candidates: AttentionCandidate[] = [...companies.values()]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((company) => {
        const rows = work.filter((row) => row.companyId === company.id)
        const late = rows.filter((row) => row.dueDate !== null && row.dueDate < asDay(days.of(company.id))).length
        const state = late > 0 ? 'LATE' : 'OPEN'
        return {
          kind: 'SUPPLIER_INVOICES',
          state,
          severity: late > 0 ? 'HIGH' : 'MEDIUM',
          record: { type: 'Company', id: company.id, label: company.code },
          scope: { companyId: company.id, siteId: null, partyId: null },
          ...supplierInvoicesWords({ company: company.legalName, count: rows.length, late }),
          due: dayOrNull(earliest(rows.map((row) => row.dueDate))),
          since: earliest(rows.map((row) => row.receivedOn)) ?? viewer.now,
          condition: [state],
        }
      })
    return { kind: 'SUPPLIER_INVOICES', candidates, complete: true }
  })
}
