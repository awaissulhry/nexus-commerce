import { can } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { customerLateWords } from '@nexus/factory-domain/insights/words'
import { daysBetween } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { addDays } from '@nexus/factory-domain/money/currency/rates'
import { RECEIVABLES_REMINDERS_MANAGE } from '@nexus/factory-domain/receivables/permissions'
import { asDay, CHECK_LIMIT, partyNames, type Source } from '../insights/sources/common'
import { customerKey, unplacedOf } from './reminders'
import { reminderHoldsOf } from './stops/holds'
import { openInvoices, settingsFor } from './store'
import { groupToday } from '../../core/today'

/** So many days after its day an unpaid invoice is somebody's job: a bank needs a few. */
const LATE_DAYS = 7
/** A reminder that went is given so many days to work. */
const AFTER_REMINDER = 14

/**
 * Today: the customers late with their money whom nobody reminds, for who may write a reminder. Only where the reminders do not write themselves
 * (a company with its steps switched on has its reminders prepared by itself). One row a customer, by the oldest invoice; it goes when the money
 * came (also enough money of theirs that lies on nothing yet), a reminder went, the customer said they paid, or somebody stopped it. No amount in it.
 */
export const customersLate: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const companies = await db.company.findMany({ select: { id: true } })
    const days = await groupToday(db, viewer.now)
    const groups = new Map<string, { companyId: string; partyId: string; rows: { id: string; number: string; dueDate: string; late: number }[] }>()
    for (const { id: companyId } of companies) {
      if ((await settingsFor(db, companyId)).remindersEnabled) continue
      const today = days.of(companyId)
      const open = (await openInvoices(db, { companyId, asOf: today })).filter((row) => can(viewer.actor, RECEIVABLES_REMINDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId }))
      for (const row of open) {
        const dueDate = row.instalments.filter((instalment) => instalment.open > 0 && instalment.dueDate !== null).map((instalment) => instalment.dueDate!).sort()[0]
        // Money of its deposit is here and lies on no invoice yet: they are not late with that.
        if (!dueDate || row.depositToCarry || daysBetween(dueDate, today) < LATE_DAYS) continue
        const key = `${companyId}:${row.partyId}`
        const group = groups.get(key) ?? { companyId, partyId: row.partyId, rows: [] }
        group.rows.push({ id: row.id, number: row.number, dueDate, late: row.instalments.reduce((sum, instalment) => (instalment.dueDate !== null && instalment.dueDate < today ? sum + instalment.open : sum), 0) })
        groups.set(key, group)
      }
    }
    const ids = [...groups.values()].flatMap((group) => group.rows.map((row) => row.id))
    const holds = await reminderHoldsOf(db, ids, days)
    // One that is written and not sent is still this person's to send: only one that went is given its time.
    const went = ids.length === 0 ? [] : await db.paymentReminder.findMany({ where: { invoiceIds: { hasSome: ids }, status: 'SENT', sentAt: { gte: asDay(addDays(viewer.today, -AFTER_REMINDER)) } }, select: { invoiceIds: true } })
    const reminded = new Set(went.flatMap((row) => row.invoiceIds))
    const paidSomething = groups.size === 0 ? new Map<string, number>() : await unplacedOf(db, [...new Set([...groups.values()].map((group) => group.companyId))], [...new Set([...groups.values()].map((group) => group.partyId))])
    const late = [...groups.values()]
      .map((group) => ({ ...group, rows: group.rows.filter((row) => !holds.has(row.id) && !reminded.has(row.id)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number)) }))
      .filter((group) => group.rows.length > 0)
      // Money of theirs that lies on nothing covers what is late: they paid, and somebody places it. A cent of it hides nobody.
      .filter((group) => (paidSomething.get(customerKey(group.companyId, group.partyId)) ?? 0) < group.rows.reduce((sum, row) => sum + row.late, 0))
      .sort((a, b) => a.rows[0]!.dueDate.localeCompare(b.rows[0]!.dueDate))
    const names = await partyNames(db, late.map((group) => group.partyId))
    const candidates: AttentionCandidate[] = late.slice(0, CHECK_LIMIT).map((group) => {
      const oldest = group.rows[0]!
      return {
        kind: 'CUSTOMER_LATE',
        state: group.rows.length === 1 ? 'ONE' : 'MANY',
        severity: 'MEDIUM',
        record: { type: 'Invoice', id: oldest.id, label: oldest.number },
        scope: { companyId: group.companyId, siteId: null, partyId: group.partyId },
        ...customerLateWords({ customer: names.get(group.partyId) ?? '—', number: oldest.number, days: daysBetween(oldest.dueDate, days.of(group.companyId)), count: group.rows.length }),
        due: oldest.dueDate,
        since: asDay(oldest.dueDate),
      }
    })
    return { kind: 'CUSTOMER_LATE', candidates, complete: late.length <= CHECK_LIMIT }
  })
