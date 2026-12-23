import type { FactoryClient } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import type { CommandTx } from '../../../core/command'
import { lastMomentOf } from '../../../core/zones'

/**
 * A sent order that the factory answered with an offer ("Send as quote"): how the offer stands, for its customer. ONE rule for the page of the
 * order, the customer's list, the count of what waits and the request on their Home. Read in the tenant's scope (the partner's own reads no
 * company and no contact), a customer's with the party named; never a price.
 *
 *   PREPARED    the office makes it (or changes it again): only that is said, no number and no day
 *   SENT        it waits for the customer's yes or no, until its last day on the clock of the company that sent it;
 *               past that day it is over at once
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
  /** The last moment of that day on the company's clock. */
  readonly lastMoment: Date | null
  /** Who has the link to say yes or no: the customer's own person it was mailed to; null: not said, or it waits for nobody. */
  readonly sentTo: string | null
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
  const quotes = await db.quote.findMany({ where: { id: { in: ids }, ...own }, select: { id: true, companyId: true, partyId: true, contactId: true, status: true, customerSeq: true, versions: { where: { sentAt: { not: null } }, orderBy: { revision: 'desc' }, take: 1, select: { validUntil: true, sentAt: true } } } })
  const orders = await db.salesOrder.findMany({ where: { ...own, quoteVersion: { is: { quoteId: { in: quotes.map((quote) => quote.id) } } } }, select: { id: true, quoteVersion: { select: { quoteId: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const orderOf = new Map(orders.flatMap((order) => (order.quoteVersion ? [[order.quoteVersion.quoteId, order.id] as const] : [])))
  const zones = new Map((await db.company.findMany({ where: { id: { in: [...new Set(quotes.map((quote) => quote.companyId))] } }, select: { id: true, timezone: true } })).map((company) => [company.id, company.timezone]))
  const contactIds = quotes.flatMap((quote) => (quote.status === 'SENT' && quote.contactId ? [quote.contactId] : []))
  const names = new Map((contactIds.length === 0 ? [] : await db.partyContact.findMany({ where: { id: { in: contactIds }, ...own }, select: { id: true, name: true } })).map((contact) => [contact.id, contact.name]))
  return new Map(
    quotes.map((quote) => {
      const until = dayOf(quote.versions[0]?.validUntil)
      const zone = zones.get(quote.companyId) || BUSINESS_TIME_ZONE
      const today = businessDate(now, zone)
      const state: OfferState = quote.status === 'SENT' && until !== null && until < today ? 'EXPIRED' : STATES[quote.status]
      const said = state !== 'PREPARED'
      return [quote.id, { id: quote.id, partyId: quote.partyId, state, number: said ? customerRefOrDash('QUOTE', quote.customerSeq) : null, validUntil: said ? until : null, lastMoment: said && until ? lastMomentOf(until, zone) : null, sentTo: state === 'SENT' ? names.get(quote.contactId ?? '')?.trim() || null : null, sentAt: said ? (quote.versions[0]?.sentAt ?? null) : null, orderId: orderOf.get(quote.id) ?? null }]
    }),
  )
}

/** The sent order still stands in the customer's list: its offer is made, waits, or was said yes to and its order is not made yet. */
export const offerStands = (offer: RequestOffer | undefined): offer is RequestOffer => !!offer && offer.orderId === null && (offer.state === 'PREPARED' || offer.state === 'SENT' || offer.state === 'ACCEPTED')
/** The offer is over and no order came of it: the sent order is kept with the withdrawn ones. */
export const offerIsOver = (offer: RequestOffer | undefined): offer is RequestOffer => !!offer && offer.orderId === null && !offerStands(offer)

/** The offers of a portal reader's own customer, for a read in the partner's scope: asked in the tenant's, the party named. */
export type OffersRead = (ids: readonly (string | null)[]) => Promise<Map<string, RequestOffer>>
export const offersFor =
  (reader: { readonly inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>; readonly session: { readonly partyId: string } }): OffersRead =>
  async (ids) => (ids.some((id) => id !== null) ? reader.inTenant((client) => offersOf(client, { ids, partyId: reader.session.partyId })) : new Map())
