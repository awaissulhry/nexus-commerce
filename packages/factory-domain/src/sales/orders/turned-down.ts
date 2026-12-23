/**
 * A waiting order that a second person of ours turned down is cancelled with these words and no more. What that person typed is said among us: it
 * stands in the order's history for who reads prices or has the order in hand, and never in the cancel's reason, which every reader of the order and
 * the customer's open asks repeat.
 */
export const TURNED_DOWN_REASON = 'Turned down (sales order request)'

/** The reason of a cancel as the customer may read it: none, when it is ours alone. */
export const reasonForCustomer = (reason: string | null): string | null => (reason !== null && reason.startsWith(TURNED_DOWN_REASON) ? null : reason)
