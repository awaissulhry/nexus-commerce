import { businessDate } from '@nexus/factory-domain/core/time'
import type { HeldReason } from '@nexus/factory-domain/receivables/reminders'
import { STOP_HELD, type StopReason } from '@nexus/factory-domain/receivables/stops/stops'
import { reminderMailsOf, type Reader } from '../store'
import { type GroupToday } from '../../../core/today'
import { readableZone } from '../../../core/zones'

/**
 * Of these invoices, those a mail or a letter reminded of on this day (a call is no mail). A mail counts on the day it LEFT, not on the day
 * somebody pressed: one that still waits is on its way to them, one that never reached them reminded nobody.
 */
export async function remindedToday(db: Reader, invoiceIds: readonly string[], today: GroupToday): Promise<Set<string>> {
  const sent = invoiceIds.length === 0 ? [] : await db.paymentReminder.findMany({ where: { status: 'SENT', action: { not: 'CALL' }, invoiceIds: { hasSome: [...invoiceIds] } }, select: { id: true, status: true, action: true, sentAt: true, invoiceIds: true, companyId: true, company: { select: { timezone: true } } } })
  const mails = await reminderMailsOf(db, sent)
  const named = new Set(
    sent
      .filter((row) => {
        const mail = mails.get(row.id)
        if (mail?.mail) return mail.mail === 'WAITS'
        return (mail?.leftOn ?? (row.sentAt ? businessDate(row.sentAt, readableZone(row.company.timezone)) : null)) === today.of(row.companyId)
      })
      .flatMap((row) => row.invoiceIds),
  )
  return new Set(invoiceIds.filter((id) => named.has(id)))
}

/**
 * What holds the reminders of some invoices on a day (B-W2b-402; FIN-112), for the reminder views (their `held`) and the
 * trusted levels (a held reminder never goes by itself):
 *
 *   STOP_<REASON>        a stop a person recorded on the invoice, in force (not lifted; its last day today or later, or none)
 *   RIBA_IN_COLLECTION   one of its instalments is in an issued Ri.Ba. batch, not settled yet (the bank is collecting it)
 *   PAYMENT_PROCESSING   a card or SEPA payment of it in progress (a payment intent not finished), or a bank line that surely
 *                        pays it (a HIGH suggestion) waits to be accepted
 *   SENT_TODAY           a mail or a letter about it went today already
 *   SAID_PAID            the customer said "I paid" and nobody answered yet: whatever paper they named, the money may be for any of theirs
 * W2a's own (money on account, a credit note drafted, a deposit to carry) stay in the reminder view.
 */
export async function reminderHoldsOf(db: Reader, invoiceIds: readonly string[], today: GroupToday): Promise<Map<string, HeldReason[]>> {
  const ids = [...new Set(invoiceIds)]
  const held = new Map<string, Set<HeldReason>>()
  if (ids.length === 0) return new Map()
  const add = (invoiceId: string, reason: HeldReason) => {
    const set = held.get(invoiceId) ?? new Set<HeldReason>()
    set.add(reason)
    held.set(invoiceId, set)
  }
  // One query at a time: a transaction client runs one statement at a time.
  const stops = await db.reminderStop.findMany({ where: { invoiceId: { in: ids }, liftedAt: null }, select: { invoiceId: true, companyId: true, reason: true, until: true } })
  for (const stop of stops) if (stop.until === null || businessDate(stop.until, 'UTC') >= today.of(stop.companyId)) add(stop.invoiceId, STOP_HELD[stop.reason as StopReason])
  const collecting = await db.ribaItem.findMany({ where: { invoiceId: { in: ids }, status: 'ISSUED', batch: { status: 'ISSUED' } }, select: { invoiceId: true } })
  for (const item of collecting) add(item.invoiceId, 'RIBA_IN_COLLECTION')
  const intents = await db.paymentIntent.findMany({ where: { invoiceId: { in: ids }, status: { in: ['CREATED', 'WAITING'] } }, select: { invoiceId: true } })
  for (const intent of intents) if (intent.invoiceId) add(intent.invoiceId, 'PAYMENT_PROCESSING')
  const lines = await db.bankMatch.findMany({ where: { acceptedAt: null, confidence: 'HIGH', invoiceIds: { hasSome: ids } }, select: { invoiceIds: true } })
  for (const line of lines) for (const invoiceId of line.invoiceIds) if (ids.includes(invoiceId)) add(invoiceId, 'PAYMENT_PROCESSING')
  for (const id of await remindedToday(db, ids, today)) add(id, 'SENT_TODAY')
  const owed = await db.invoice.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, buyerPartyId: true } })
  const said = owed.length === 0 ? [] : await db.paymentNotice.findMany({ where: { state: 'OPEN', companyId: { in: owed.map((row) => row.companyId) }, partyId: { in: owed.map((row) => row.buyerPartyId) } }, select: { companyId: true, partyId: true } })
  for (const invoice of owed) if (said.some((notice) => notice.companyId === invoice.companyId && notice.partyId === invoice.buyerPartyId)) add(invoice.id, 'SAID_PAID')
  return new Map([...held].map(([invoiceId, reasons]) => [invoiceId, [...reasons]]))
}
