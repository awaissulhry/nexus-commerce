import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { AgeingQuery } from '@nexus/factory-domain/receivables/contracts'
import { AGEING_BUCKETS, addToAgeing, bucketOf, BUCKET_WORDS, daysBetween, emptyAgeing, firstOpenDueDate, mergeAgeing, type AgeingTotals } from '@nexus/factory-domain/receivables/ledger' // F-CM-S7: + bucketOf
import { RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import type { CommandCaller } from '../../core/command'
import { mayOn, officeContextOf, openInvoices, receivablesClock, todays, type Reader } from './store'
// B-W2b-304: the credit limit used of each customer row (design "credit limit used (W2b)"), with the price grain.
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { actorOf } from '../../core/context'
// N33: the filter bar.
import { RECEIVABLES_FILTERS, RECEIVABLES_VALUES, type OwedFacts } from '@nexus/factory-domain/views/filters/lists/finance'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import { asksOf } from '../../platform/list-filters/where'
import { creditUsedFor } from '../sales/credit/reading'
import { dayToSay, oneDay, testOnItsDay, lastDayOf } from '../../core/today'

/**
 * What customers owe (B-W2a-55; FIN-110; design finance.receivables "What customers owe": Open · Overdue · 0–30 · 31–60 ·
 * 61–90 · Over 90 days, each tile filters the table; "By customer": open, overdue, buckets, oldest due, last payment,
 * reminders sent, credit limit used (W2b; B-W2b-304: the share of the customer's limit with the company used, whole percent,
 * with the price grain)). GET /receivables/ageing (receivables.view; each row over its company AND its
 * customer, can()): the open TD01/TD24 invoices as of a day (store.ts openInvoices: the same sums as payments' open items),
 * each instalment aged by its due date (factory-domain receivables/ledger), summed per company, customer and currency.
 * Amounts by the price grain (dropped without it); the counts stay. Read only, nothing stored. Many customers: one
 * query for the open invoices, one per kind of fact for the page's customers.
 */

interface Group {
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly totals: AgeingTotals
  invoices: number
  /** F-CM-S7: the invoices with an open instalment past its due day (the overdue's own rule, bucketOf): a count, not money. */
  lateInvoices: number
  oldestDueDate: string | null
}

/**
 * N33: the customers who owe late today, as the customers list's Overdue column reads them: every company the reader reaches, each
 * invoice over its company AND its customer, late by the ageing's own rule (an open instalment past its due day).
 */
export async function overduePartyIds(caller: CommandCaller): Promise<ReadonlySet<string>> {
  const context = officeContextOf(caller)
  const { asOf, open } = await caller.withClient(async (db) => {
    const asOf = await todays(db)
    return { asOf, open: await openInvoices(db, { companyId: null, partyId: null, asOf, fromBefore: true }) }
  })
  const rows = open.filter((row) => mayOn(context, RECEIVABLES_VIEW, row))
  return new Set(rows.filter((row) => row.instalments.some((instalment) => instalment.open > 0 && bucketOf(instalment.dueDate, asOf.of(row.companyId)) !== 'NOT_DUE')).map((row) => row.partyId))
}

/** N33: the customers of the list as it opens (they owe today), for the filter bar's choices: through the list's own wall. */
export async function owingParties(db: Reader, actor: Actor): Promise<{ id: string; name: string; country: string | null }[]> {
  const rows = (await openInvoices(db, { companyId: null, partyId: null, fromBefore: true })).filter((row) => can(actor, RECEIVABLES_VIEW, { companyId: row.companyId, partyId: row.partyId }))
  return (await db.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, legalName: true, tradeName: true, country: true } })).map((party) => ({ id: party.id, name: partyNameOf(party), country: party.country }))
}

export async function ageing(caller: CommandCaller, query: AgeingQuery) {
  const context = officeContextOf(caller)
  const asks = asksOf(actorOf(context), RECEIVABLES_FILTERS, query.f) // N33: a wrong or held term is refused before anything is read
  return caller.withClient(async (db) => {
    // Without a day of its own the page ages each company's invoices on that company's today.
    const days = query.asOf ? oneDay(query.asOf) : await todays(db)
    const rows = (await openInvoices(db, { companyId: query.companyId ?? null, partyId: query.partyId ?? null, asOf: days, fromBefore: true })).filter((row) => mayOn(context, RECEIVABLES_VIEW, row))
    const groups = new Map<string, Group>()
    for (const row of rows) {
      const key = `${row.companyId}|${row.partyId}|${row.currency}`
      const asOf = days.of(row.companyId)
      const group = groups.get(key) ?? { companyId: row.companyId, partyId: row.partyId, currency: row.currency, totals: emptyAgeing(), invoices: 0, lateInvoices: 0, oldestDueDate: null }
      addToAgeing(group.totals, row.instalments, asOf)
      group.invoices++
      // F-CM-S7: late = an open instalment in an overdue bucket (the same rule that ages its amount as overdue).
      if (row.instalments.some((instalment) => instalment.open > 0 && bucketOf(instalment.dueDate, asOf) !== 'NOT_DUE')) group.lateInvoices++
      const due = firstOpenDueDate(row.instalments)
      if (due && (group.oldestDueDate === null || due < group.oldestDueDate)) group.oldestDueDate = due
      groups.set(key, group)
    }
    const partyIds = [...new Set([...groups.values()].map((group) => group.partyId))]
    const companyIds = [...new Set([...groups.values()].map((group) => group.companyId))]
    const parties = new Map((await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true, country: true /* N33 */ } })).map((party) => [party.id, party]))
    const companies = new Map((await db.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, code: true, legalName: true } })).map((company) => [company.id, company]))
    const nameOf = (partyId: string): string => (parties.has(partyId) ? partyNameOf(parties.get(partyId)!) : '')
    const needle = query.q?.toLowerCase() ?? null
    const found = [...groups.values()].filter((group) => {
      if (!needle) return true
      const party = parties.get(group.partyId)
      return party ? party.code.toLowerCase().includes(needle) || party.legalName.toLowerCase().includes(needle) || (party.tradeName ?? '').toLowerCase().includes(needle) : false
    })

    // N33: the filter bar over every row, before the tiles and the page (the day words count from the day the page counts on). The credit
    // used is worked out for every row only when the bar asks for it.
    const usedOf = asks.has('creditUsed') ? await creditUsedFor(db, found, receivablesClock().now()) : null
    const facts = (group: Group) => ({ partyId: group.partyId, country: parties.get(group.partyId)?.country ?? null, open: group.totals.open, overdue: group.totals.overdue, buckets: group.totals.buckets, oldestDueDate: group.oldestDueDate, creditUsed: usedOf?.get(`${group.companyId}|${group.partyId}|${group.currency}`) ?? null })
    const testOf = (terms: typeof asks) => testOnItsDay<Group>(days, (day) => { const test = rowTest<typeof RECEIVABLES_FILTERS, OwedFacts>(RECEIVABLES_FILTERS, terms, RECEIVABLES_VALUES, day); return (group) => test(facts(group)) }, (group) => group.companyId)
    const passes = testOf(asks)
    const beside = testOf(new Map([...asks].filter(([key]) => key !== 'ageing' && key !== 'overdue')))
    const matching = found.filter((group) => beside(group))

    // The tiles over every matching customer (the table's filter by tile does not change them).
    const tiles = new Map<string, { currency: string; customers: Set<string>; invoices: number; totals: AgeingTotals }>()
    for (const group of matching) {
      const tile = tiles.get(group.currency) ?? { currency: group.currency, customers: new Set<string>(), invoices: 0, totals: emptyAgeing() }
      tile.customers.add(`${group.companyId}|${group.partyId}`)
      tile.invoices += group.invoices
      mergeAgeing(tile.totals, group.totals)
      tiles.set(group.currency, tile)
    }

    const filtered = matching
      .filter((group) => (query.bucket === undefined ? true : query.bucket === 'OVERDUE' ? group.totals.overdue > 0 : group.totals.buckets[query.bucket] > 0))
      .filter((group) => passes(group)) // N33
      .sort((a, b) => b.totals.overdue - a.totals.overdue || b.totals.open - a.totals.open || nameOf(a.partyId).localeCompare(nameOf(b.partyId)) || a.partyId.localeCompare(b.partyId))
    const start = query.cursor ?? 0
    const page = filtered.slice(start, start + query.limit)

    const pagePartyIds = [...new Set(page.map((group) => group.partyId))]
    const pageCompanyIds = [...new Set(page.map((group) => group.companyId))]
    const payments = pagePartyIds.length === 0 ? [] : await db.payment.groupBy({ by: ['companyId', 'partyId'], where: { status: 'RECEIVED', partyId: { in: pagePartyIds }, companyId: { in: pageCompanyIds }, receivedOn: { lte: new Date(`${query.asOf ?? lastDayOf(days)}T00:00:00.000Z`) } }, _max: { receivedOn: true } })
    const reminders = pagePartyIds.length === 0 ? [] : await db.paymentReminder.groupBy({ by: ['companyId', 'partyId', 'status'], where: { partyId: { in: pagePartyIds }, companyId: { in: pageCompanyIds } }, _count: { _all: true }, _max: { sentAt: true } })
    const of = <T extends { companyId: string; partyId: string }>(list: readonly T[], group: Group) => list.filter((entry) => entry.companyId === group.companyId && entry.partyId === group.partyId)
    // B-W2b-304: the share of each row's credit limit used (open orders not invoiced + invoices not paid), price grain only.
    const creditUsed = holds(actorOf(context), 'money.price') ? await creditUsedFor(db, page, receivablesClock().now()) : new Map<string, number>()

    return {
      asOf: query.asOf ?? dayToSay(days, query.companyId),
      readAt: toUtcIso(receivablesClock().now()),
      tiles: [...tiles.values()]
        .sort((a, b) => a.currency.localeCompare(b.currency))
        .map((tile) => ({ currency: tile.currency, customers: tile.customers.size, invoices: tile.invoices, open: asMoney('price', tile.totals.open), overdue: asMoney('price', tile.totals.overdue), buckets: asMoney('price', { ...tile.totals.buckets }) })),
      customers: page.map((group) => {
        const party = parties.get(group.partyId)
        const company = companies.get(group.companyId)
        const lastPayment = of(payments, group)[0]?._max.receivedOn ?? null
        const own = of(reminders, group)
        const sent = own.find((entry) => entry.status === 'SENT')
        const lateDays = group.oldestDueDate ? daysBetween(group.oldestDueDate, days.of(group.companyId)) : null
        return {
          company: { id: group.companyId, code: company?.code ?? '', name: company?.legalName ?? '' },
          customer: { id: group.partyId, code: party?.code ?? '', name: party ? partyNameOf(party) : '' },
          currency: group.currency,
          open: asMoney('price', group.totals.open),
          overdue: asMoney('price', group.totals.overdue),
          buckets: asMoney('price', { ...group.totals.buckets }),
          invoices: group.invoices,
          lateInvoices: group.lateInvoices, // F-CM-S7
          oldestDueDate: group.oldestDueDate,
          daysLate: lateDays !== null && lateDays > 0 ? lateDays : null,
          lastPaymentOn: lastPayment ? lastPayment.toISOString().slice(0, 10) : null,
          remindersSent: sent?._count._all ?? 0,
          lastReminderAt: sent?._max.sentAt ? toUtcIso(sent._max.sentAt) : null,
          remindersWaiting: own.filter((entry) => entry.status === 'PREPARED' || entry.status === 'APPROVED').reduce((sum, entry) => sum + entry._count._all, 0),
          creditLimitUsed: creditUsed.get(`${group.companyId}|${group.partyId}|${group.currency}`) ?? null,
        }
      }),
      count: filtered.length,
      next: start + query.limit < filtered.length ? start + query.limit : null,
      bucketWords: Object.fromEntries(AGEING_BUCKETS.map((bucket) => [bucket, BUCKET_WORDS[bucket]])) as Record<(typeof AGEING_BUCKETS)[number], { en: string; it: string }>,
    }
  })
}
