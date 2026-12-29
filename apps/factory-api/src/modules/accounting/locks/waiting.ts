import type { LocksWaiting, LocksWaitingQuery } from '@nexus/factory-domain/accounting/contracts'
import { openMonthsBefore, periodOfMonth } from '@nexus/factory-domain/accounting/periods'
import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { can, reachesEveryParty } from '@nexus/factory-domain/core/permissions'
import { businessDayRange } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PAYMENTS_BANK_VIEW } from '@nexus/factory-domain/payments/bank/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { payableWall } from '../../payables/store'
import { TO_MATCH } from '../../payments/bank/to-match'
import { goodsWithoutPrice, pricedAfter } from '../../purchasing/price-after/month'
import { bookZone, companyFor, dateOf, dayOf, latestExported, officeOf, periodExports } from '../store'

/**
 * GET /accounting/locks/waiting (accounting.view on the company): what a person should know before a month is locked, softly or for good.
 * Months before it that are not locked, files the accountant never got, supplier invoices and credit notes nobody decided, papers of the tax office the
 * app could not record, lines of the bank without a place, and goods that came in and have no price yet, each up to the month's last day. None of it stops a lock: what does is named
 * by the lock itself (../locks.ts). Each count is read with the right of the page behind it. It writes nothing.
 */
export async function locksWaiting(caller: CommandCaller, query: LocksWaitingQuery): Promise<LocksWaiting> {
  const actor = actorOf(officeOf(caller))
  const company = await companyFor(caller, query.companyId, ACCOUNTING_VIEW)
  const period = periodOfMonth(query.month)
  const end = dateOf(period.end)
  const invoices = can(actor, PAYABLES_VIEW, { companyId: company.id })
  // A paper nobody recorded, and a line of the bank, name nobody of ours yet: like their own lists, only for who sees every party.
  const papers = reachesEveryParty(actor, PAYABLES_VIEW, { companyId: company.id })
  // A number of the company's books: for who reads them, the whole of them (companyFor asked it).
  const goods = await goodsWithoutPrice(caller, { companyId: company.id, until: period.end })
  // A month that is locked, or whose files are made, says what got its price since: its stock value stays true, so it is no longer the one of that day.
  // A soft lock made final has a new moment: the files made before it keep the older one.
  const { lock, exports } = await caller.withClient(async (db) => ({
    lock: await db.periodLock.findFirst({ where: { companyId: company.id, periodStart: dateOf(period.start), status: 'LOCKED' }, select: { lockedAt: true } }),
    exports: await periodExports(db, company.id, period),
  }))
  // Only files that hold what stock is worth: a sales journal made later gives the accountant no new figure of it.
  const files = latestExported(exports.filter((row) => row.packages.some((name) => name === 'COST_OF_SALES' || name === 'YEAR_END_STOCK')))
  const since = files?.exportedAt && (!lock || files.exportedAt < lock.lockedAt) ? 'FILES' : 'LOCK'
  const after = since === 'FILES' ? files?.exportedAt : lock?.lockedAt
  const later = after ? await pricedAfter(caller, { companyId: company.id, to: period.end, after }) : []
  return caller.withClient(async (db) => {
    // Somebody said yes (approved) or no (disputed): decided. Only RECEIVED waits.
    const undecided = (kind: 'INVOICE' | 'CREDIT_NOTE') => db.supplierInvoice.count({ where: { AND: [payableWall(actor, PAYABLES_VIEW), { companyId: company.id, kind, status: 'RECEIVED', fromBefore: false, receivedOn: { lte: end } }] } })
    const locks = await db.periodLock.findMany({ where: { companyId: company.id, periodStart: { lt: dateOf(period.start) } }, select: { periodStart: true, periodEnd: true, status: true } })
    const handed = await db.accountingExport.findMany({ where: { companyId: company.id, status: 'EXPORTED', periodStart: { lt: dateOf(period.start) } }, select: { periodStart: true } })
    return {
      month: period.month,
      openBefore: openMonthsBefore(
        period.month,
        locks.map((row) => ({ start: dayOf(row.periodStart), end: dayOf(row.periodEnd), locked: row.status === 'LOCKED' })),
        handed.map((row) => dayOf(row.periodStart)),
      ).map((month) => ({ month, handedOver: handed.some((row) => dayOf(row.periodStart) === periodOfMonth(month).start) })),
      handedOver: latestExported(exports) !== null,
      supplierInvoices: invoices ? await undecided('INVOICE') : null,
      creditNotes: invoices ? await undecided('CREDIT_NOTE') : null,
      taxOfficePapers: papers ? await db.sdiInboxItem.count({ where: { companyId: company.id, status: 'OPEN', receivedAt: { lt: businessDayRange(period.end, bookZone(company)).end } } }) : null,
      bankLines: reachesEveryParty(actor, PAYMENTS_BANK_VIEW, { companyId: company.id }) ? await db.bankLine.count({ where: { ...TO_MATCH, companyId: company.id, bookedOn: { lte: end } } }) : null,
      goodsWithoutPrice: { count: goods.deliveries, href: goods.path },
      pricedAfter: later && later.filter((row) => row.amountMinor !== 0).map((row) => ({ since, deliveries: row.deliveries, amount: asMoney('cost', row.amountMinor), currency: row.currency })),
    }
  })
}
