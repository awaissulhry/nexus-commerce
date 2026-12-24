import { orderLifeOf, type OrderLifeAnswer } from '@nexus/factory-domain/sales/order-life'
import type { DraftRecord } from './schema'

type Request = DraftRecord['request']

/** An offer in one of these is over: no order comes of it. */
export const OFFER_OVER: ReadonlySet<string> = new Set<NonNullable<Request['offer']>['state']>(['DECLINED', 'EXPIRED', 'TAKEN_BACK'])

/** The state of a draft or sent order as its page in the office says it: our no is ours, and one answered with an offer is not confirmed. */
export const requestLifeOf = (request: Pick<Request, 'status' | 'salesOrder' | 'quote' | 'offer'>): OrderLifeAnswer =>
  orderLifeOf({ request: { status: request.status, acceptedAs: request.salesOrder ? 'ORDER' : request.quote || request.offer ? 'QUOTE' : null, quoteOver: !!request.offer && OFFER_OVER.has(request.offer.state) } })
