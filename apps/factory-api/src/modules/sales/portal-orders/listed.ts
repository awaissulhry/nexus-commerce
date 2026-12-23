// Imports nothing: read while the modules load, also inside a ring of imports (product/styles/used).

/**
 * owr-s4-29 (F1; S2's yes): ONE rule for the requests the portal's order list shows (GET /portal/sales-orders, every chip) and the
 * catalogue card counts with its orders (portal-ordering/catalogue-pictures ordersWith; design prod.js:36 `prodOrders`, ONE list): the
 * SENT ones — a draft is no row of it (owr-s2-fl3: a draft keeper's list and count add DRAFT_REQUEST), an ACCEPTED one is its order's
 * row (counted once), a REFUSED or WITHDRAWN one is gone.
 */
export const LISTED_REQUEST = { status: 'SENT' } as const

/**
 * A sent order the factory answered with an offer and no order of its own yet: listed while the offer stands (portal-ordering/offers
 * offerStands), kept with the withdrawn ones when it is over. The offer's own state is read beside it.
 */
export const OFFERED_REQUEST = { status: 'ACCEPTED', salesOrderId: null, quote: { is: { versions: { none: { salesOrders: { some: {} } } } } } } as const

/**
 * owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders` counts drafts, ui.js:137 the menu's Orders count too): the requests a reader who
 * keeps drafts (./access isDraftKeeper) is shown and counted besides LISTED_REQUEST — GET /portal/sales-orders with drafts=true and the
 * catalogue card's count (portal-ordering/catalogue-pictures ordersWith): the DRAFT ones, never one its person deleted (`discardAt`: gone for
 * them at once, though Undo may still bring it back).
 */
export const DRAFT_REQUEST = { status: 'DRAFT', discardAt: null } as const
