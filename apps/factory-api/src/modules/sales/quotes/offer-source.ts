import type { TaskSource } from '../../../platform/portal/tasks/sources'

/**
 * The yes or no to an offer we sent, one task per quote, kept to the quote's facts by ./offer-task.ts. The answer is given behind the link of
 * its e-mail, so nobody marks it done by hand.
 *
 *   Quote:<quoteId>        an offer on its own: its record is the quote
 *   OrderQuote:<quoteId>   the offer that answers the customer's sent order: its record is that order, so its door opens the order's page
 */
export const QUOTE_OFFER_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.quoteOffer', prefix: 'Quote', kinds: ['ACCEPT_QUOTE'], partnerDone: false })
export const ORDER_OFFER_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.orderOffer', prefix: 'OrderQuote', kinds: ['ACCEPT_QUOTE'], partnerDone: false })

export const quoteOfferKey = (quoteId: string): string => `${QUOTE_OFFER_SOURCE.prefix}:${quoteId}`
export const orderOfferKey = (quoteId: string): string => `${ORDER_OFFER_SOURCE.prefix}:${quoteId}`
