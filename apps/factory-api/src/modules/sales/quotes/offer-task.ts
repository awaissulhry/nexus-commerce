import type { FactoryClient } from '@nexus/factory-db'
import { businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { closeOne, moveDueInCommand, openTaskInCommand, reopenInCommand, tasksOfRecord, type TaskRow } from '../../../platform/portal/tasks/store'
import { offersOf, type OfferState } from '../portal-ordering/offers'
import { orderOfferKey, QUOTE_OFFER_SOURCE, quoteOfferKey } from './offer-source'

/**
 * "Say yes or no to quote #5 (by 30 Oct)": an offer that waits for its customer is ONE task of the portal's one list, so their Home says it
 * until they answer. Kept to the quote's facts in the worker, in its own command as the system, read again under the quote's lock: an event is
 * only the trigger, a repeat or a late one changes nothing.
 *
 *   open       the offer was sent and stands; due at the end of its last day
 *   moved      with its last day
 *   done       they said yes or no
 *   cancelled  it is changed, taken back or over; sent again, it opens again
 *
 * Nobody is told of it here, and it sends no reminder: the offer's own message, mail and reminder do.
 */

type Client = FactoryClient | CommandTx

export type OfferMove = { readonly do: 'open' | 'reopen' | 'move' | 'done' | 'cancel'; readonly dueAt: Date | null }

/** The end of a business day (Europe/Rome), the last millisecond: a yes on that day is still in time. */
const endOfDay = (day: BusinessDate | null): Date | null => (day ? new Date(businessDayRange(day).end.getTime() - 1) : null)
const sameTime = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null)

/** What the task needs to follow the offer (pure); null: nothing. */
export function offerMoveOf(offer: { readonly state: OfferState; readonly validUntil: BusinessDate | null }, task: Pick<TaskRow, 'status' | 'dueAt'> | null): OfferMove | null {
  if (offer.state === 'SENT') {
    const dueAt = endOfDay(offer.validUntil)
    if (!task) return { do: 'open', dueAt }
    if (task.status !== 'OPEN') return { do: 'reopen', dueAt }
    return sameTime(task.dueAt, dueAt) ? null : { do: 'move', dueAt }
  }
  if (task?.status !== 'OPEN') return null
  return { do: offer.state === 'ACCEPTED' || offer.state === 'DECLINED' ? 'done' : 'cancel', dueAt: null }
}

async function factsOf(db: Client, quoteId: string) {
  const quote = await db.quote.findUnique({ where: { id: quoteId }, select: { id: true, number: true, companyId: true, partyId: true } })
  const offer = quote ? (await offersOf(db, { ids: [quoteId], partyId: quote.partyId })).get(quoteId) : undefined
  if (!quote || !offer) return null
  // The sent order it answers, of the same customer: the task is that order's.
  const request = await db.portalOrderRequest.findFirst({ where: { quoteId, partyId: quote.partyId, status: 'ACCEPTED' }, select: { id: true, number: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const record = request ? { type: 'PortalOrderRequest', id: request.id, label: request.number ?? quote.number } : { type: 'Quote', id: quote.id, label: quote.number }
  const sourceKey = request ? orderOfferKey(quoteId) : quoteOfferKey(quoteId)
  const [task] = await tasksOfRecord(db, record.type, record.id, { sourceKey })
  return { quote, record, sourceKey, task: task ?? null, move: offerMoveOf(offer, task ?? null) }
}

/** Keeps the offer's task to its facts. What it did, or null. */
export async function followOffer(caller: CommandCaller, quoteId: string, causationId?: string): Promise<OfferMove['do'] | null> {
  const planned = await caller.withClient((db) => factsOf(db, quoteId))
  if (!planned?.move) return null
  const done = await command(caller, { name: 'quotes.offerTask', input: { quoteId }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${quoteId}::uuid FOR UPDATE`
    const facts = await factsOf(tools.tx, quoteId)
    const move = facts?.move ?? null
    // Another event of the same quote was quicker: nothing is left to do, and nothing is written.
    if (!facts || !move) throw new NothingChanged()
    const { quote, task } = facts
    if (move.do === 'open') await openTaskInCommand(tools, { companyId: quote.companyId, partyId: quote.partyId, kind: 'ACCEPT_QUOTE', record: facts.record, sourceKey: facts.sourceKey, dueAt: move.dueAt, askedBy: null })
    else if (move.do === 'move') await moveDueInCommand(tools, task!, move.dueAt)
    else if (move.do === 'reopen') {
      await reopenInCommand(tools, task!, false)
      if (!sameTime(task!.dueAt, move.dueAt)) await moveDueInCommand(tools, { ...task!, status: 'OPEN', version: task!.version + 1 }, move.dueAt)
    } else await closeOne(tools, task!, move.do === 'done' ? 'DONE' : 'CANCELLED', null, false)
    tools.audit({ action: 'quotes.offerTask', recordType: 'Quote', recordId: quote.id, companyId: quote.companyId, after: { task: move.do } })
    return { did: move.do }
  }).catch(ifNothingChanged(() => null))
  return done?.result.did ?? null
}

export function offerTaskHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: QUOTE_OFFER_SOURCE.name,
      events: ['quote.sent', 'quote.accepted', 'quote.declined', 'quote.expired', 'quote.cancelled', 'quote.revised', 'quote.reopened', 'quote.updated'],
      attempts: 10,
      async handle(event, { caller }) {
        const { quoteId } = event.payload as { quoteId?: string }
        if (quoteId) await followOffer(caller, quoteId, event.eventId)
      },
    }),
  ]
}
