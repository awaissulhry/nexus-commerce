import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { selfInvoiceDueWords } from '@nexus/factory-domain/insights/words'
import { deadlineStateOf } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { actorOf } from '../../../core/context'
import { groupToday } from '../../../core/today'
import { madeByOf, selfInvoiceNeeds } from '../../invoicing/self-invoices/needs'
import { payableWall } from '../../payables/store'
import { officeOf } from '../../people/employees/access'
import { asDay, partyNames, type Source } from './common'

/** Said from so many days before the last day of the law: earlier it is no work of today. */
const NEAR_DAYS = 10

/** Bills from abroad whose Italian document is not at the tax office and is due soon, or late: one row for each company, on the bill that comes first. */
export const selfInvoicesDue: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const needs = await selfInvoiceNeeds(db, payableWall(actorOf(officeOf(caller)), INVOICES_MANAGE))
    const days = await groupToday(db, viewer.now)
    const madeBy = await madeByOf(db, [...new Set(needs.map((need) => need.companyId))])
    const near = needs.filter((need) => madeBy.get(need.companyId) !== 'ACCOUNTANT' && deadlineStateOf(need.deadline, days.of(need.companyId), 'PENDING').daysLeft <= NEAR_DAYS)
    const names = await partyNames(db, near.map((need) => need.partyId))
    const candidates: AttentionCandidate[] = [...new Set(near.map((need) => need.companyId))].map((companyId) => {
      const rows = near.filter((need) => need.companyId === companyId)
      const first = rows[0]!
      const late = deadlineStateOf(first.deadline, days.of(companyId), 'PENDING').daysLeft < 0
      return {
        kind: 'SELF_INVOICE_DUE',
        state: late ? 'LATE' : 'OPEN',
        severity: late ? 'HIGH' : 'MEDIUM',
        record: { type: 'SupplierInvoice', id: first.supplierInvoiceId, label: first.number },
        scope: { companyId, siteId: null, partyId: first.partyId },
        ...selfInvoiceDueWords({ count: rows.length, number: first.number, supplier: names.get(first.partyId) ?? 'the supplier', day: first.deadline, late }),
        due: first.deadline,
        since: asDay(first.receivedOn),
        condition: rows.map((row) => row.supplierInvoiceId),
      }
    })
    return { kind: 'SELF_INVOICE_DUE', candidates, complete: true }
  })
