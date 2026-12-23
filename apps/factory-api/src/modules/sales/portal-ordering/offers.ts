import type { FactoryClient } from '@nexus/factory-db'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import type { CommandTx } from '../../../core/command'

/**
 * A sent order that the factory answered with an offer ("Send as quote"): how the offer stands, for its customer. ONE rule for the page of the
 * order, the customer's list, the count of what waits and the request on their Home. Read in the partner's own scope or in the tenant's with
 * the party named; never a price.
 *
 *   PREPARED    the office makes it (or changes it again): only that is said, no number and no day
 *   SENT        it waits for the customer's yes or no, until its last day; past that day it is over at once, as its link reads it
 *   ACCEPTED    they said yes; `orderId` names the order as soon as it is made
 *   DECLINED · EXPIRED · TAKEN_BACK   it is over, and no order comes of it
 */
export type OfferState = 'PREPARED' | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'TAKEN_BACK'
const STATES = { DRAFT: 'PREPARED', PENDING_APPROVAL: 'PREPARED', APPROVED: 'PREPARED', SENT: 'SENT', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED', EXPIRED: 'EXPIRED', CANCELLED: 'TAKEN_BACK' } as const satisfies Record<string, OfferState>

export interface RequestOffer {
  readonly id: string
  readonly partyId: string
  readonly state: OfferState
  /** The customer's own number of it ("#5"); null while it is only prepared. */
  readonly number: string | null
  readonly validUntil: BusinessDate | null
  readonly sentAt: Date | null
  /** The order that came of it; null: none yet. */
  readonly orderId: string | null
}

const dayOf = (day: Date | null | undefined): BusinessDate | null => (day ? (day.toISOString().slice(0, 10) as BusinessDate) : null)

/** The offers of these ids (`partyId`: only that customer's), by id. */
export async function offersOf(db: FactoryClient | CommandTx, input: { readonly ids: readonly (string | null | undefined)[]; readonly partyId?: string }, now: Date = new Date()): Promise<Map<string, RequestOffer>> {
  const ids = [...new Set(input.ids.filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return new Map()
  const own = input.partyId ? { partyId: input.partyId } : {}
  const quotes = await db.quote.findMany({ where: { id: { in: ids }, ...own }, select: { id: true, partyId: true, status: true, customerSeq: true, versions: { where: { sentAt: { not: null } }, orderBy: { revision: 'desc' }, take: 1, select: { validUntil: true, sentAt: true } } } })
  const orders = await db.salesOrder.findMany({ where: { ...own, quoteVersion: { is: { quoteId: { in: quotes.map((quote) => quote.id) } } } }, select: { id: true, quoteVersion: { select: { quoteId: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const orderOf = new Map(orders.flatMap((order) => (order.quoteVersion ? [[order.quoteVersion.quoteId, order.id] as const] : [])))
  const today = businessDate(now)
  return new Map(
    quotes.map((quote) => {
      const until = dayOf(quote.versions[0]?.validUntil)
      const state: OfferState = quote.status === 'SENT' && until !== null && until < today ? 'EXPIRED' : STATES[quote.status]
      const said = state !== 'PREPARED'
      return [quote.id, { id: quote.id, partyId: quote.partyId, state, number: said ? customerRefOrDash('QUOTE', quote.customerSeq) : null, validUntil: said ? until : null, sentAt: said ? (quote.versions[0]?.sentAt ?? null) : null, orderId: orderOf.get(quote.id) ?? null }]
    }),
  )
}

/** The sent order still stands in the customer's list: its offer is made, waits, or was said yes to and its order is not made yet. */
export const offerStands = (offer: RequestOffer | undefined): offer is RequestOffer => !!offer && offer.orderId === null && (offer.state === 'PREPARED' || offer.state === 'SENT' || offer.state === 'ACCEPTED')
/** The offer is over and no order came of it: the sent order is kept with the withdrawn ones. */
export const offerIsOver = (offer: RequestOffer | undefined): offer is RequestOffer => !!offer && offer.orderId === null && !offerStands(offer)
