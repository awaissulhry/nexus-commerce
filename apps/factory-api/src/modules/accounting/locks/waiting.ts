import type { LocksWaiting, LocksWaitingQuery } from '@nexus/factory-domain/accounting/contracts'
import { openMonthsBefore, periodOfMonth } from '@nexus/factory-domain/accounting/periods'
import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDayRange } from '@nexus/factory-domain/core/time'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { payableWall } from '../../payables/store'
import { companyFor, dateOf, dayOf, latestExported, officeOf, periodExports } from '../store'

/**
 * GET /accounting/locks/waiting (accounting.view on the company): what a person should know before a month is locked, softly or for good.
 * Months before it that were jumped over, files the accountant never got, supplier invoices nobody said yes to, papers of the tax office the
 * app could not record, and lines of the bank without a place, each up to the month's last day. None of it stops a lock: what does is named
 * by the lock itself (../locks.ts). Each count is read with the right of the page behind it. It writes nothing.
 */
export async function locksWaiting(caller: CommandCaller, query: LocksWaitingQuery): Promise<LocksWaiting> {
  const actor = actorOf(officeOf(caller))
  const company = await companyFor(caller, query.companyId, ACCOUNTING_VIEW)
  const period = periodOfMonth(query.month)
  const end = dateOf(period.end)
  const invoices = can(actor, PAYABLES_VIEW, { companyId: company.id })
  return caller.withClient(async (db) => {
    const locks = await db.periodLock.findMany({ where: { companyId: company.id, periodStart: { lt: dateOf(period.start) } }, select: { periodStart: true, periodEnd: true, status: true } })
    const handed = await db.accountingExport.findMany({ where: { companyId: company.id, status: 'EXPORTED', periodStart: { lt: dateOf(period.start) } }, select: { periodStart: true } })
    return {
      month: period.month,
      openBefore: openMonthsBefore(
        period.month,
        locks.map((row) => ({ start: dayOf(row.periodStart), end: dayOf(row.periodEnd), locked: row.status === 'LOCKED' })),
        handed.map((row) => dayOf(row.periodStart)),
      ),
      handedOver: latestExported(await periodExports(db, company.id, period)) !== null,
      supplierInvoices: invoices ? await db.supplierInvoice.count({ where: { AND: [payableWall(actor, PAYABLES_VIEW), { companyId: company.id, status: { in: ['RECEIVED', 'DISPUTED'] }, receivedOn: { lte: end } }] } }) : null,
      taxOfficePapers: invoices ? await db.sdiInboxItem.count({ where: { companyId: company.id, status: 'OPEN', receivedAt: { lt: businessDayRange(period.end).end } } }) : null,
      bankLines: can(actor, 'payments.bank.view', { companyId: company.id }) ? await db.bankLine.count({ where: { companyId: company.id, bookedOn: { lte: end }, matches: { none: { acceptedAt: { not: null }, reversedAt: null } } } }) : null,
    }
  })
}
