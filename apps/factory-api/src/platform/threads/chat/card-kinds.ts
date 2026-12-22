/**
 * What a card of the customer's chat asks (./cards.ts): a design to look at, a change the factory answered, a price (an amount goes with it), a new
 * day, anything else.
 */
export const CARD_KINDS = ['DESIGN', 'CHANGE', 'PRICE', 'DATE', 'OTHER'] as const
export type CardKind = (typeof CARD_KINDS)[number]
