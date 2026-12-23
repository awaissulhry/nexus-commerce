import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'

/**
 * owr-s2-9c (S2 web's ask 2026-11-30 07:27; O9 the customer's Portal settings › "Asks that wait for the customer", prototype rec.js:245
 * `waitingOf(o).filter((w) => w.side === 'them')`, rec.js:498-527): per open order of ONE customer, what waits on the customer — the same
 * things as the order's "Waiting on the customer".
 *
 *   GET /sales/customers/:partyId/customer-waits     office only; the customer first (it exists and the reader reaches it: parties.view
 *                                                    over it, else 404 "Customer not found."), then its orders as the orders list scopes
 *                                                    them (orders.view over the order, or a designer's own orders: on-the-order.ts)
 *
 * The things, each in en + it, office words (never a price, never an amount, never a worker, never an office note):
 *   DESIGN      an ARTWORK or PROOF approval on the order or one of its lines waits for the customer's yes
 *   ACCEPT      the changed order waits for the customer to accept it (the order page's ACCEPT row: an OPEN ask on one of its revisions)
 *   LABEL       a shipment of the order at the factory's warehouse waits for the customer's shipping label (S3's warehouse leg)
 *   FILE        the factory asked the customer for a document on the order (an open UPLOAD_DOCUMENT task of the portal)
 *   FILE_CHECK  the factory answered the customer's own ask for a file: the customer checks it (a CustomerFileAsk ARRIVED)
 *   DEPOSIT     a deposit request of the order is open (status only: never the amount) — every OPEN one, whether or not the order
 *               is marked depositRequired (owr-s2-29: the portal says "Deposit to pay by …" for each; the shape is unchanged)
 *   REST        the rest of the payment (a before-shipping step's request) is open (status only)
 * An order with nothing waiting on the customer is left out. Open = not closed, cancelled or delivered. Oldest order first.
 * The design's "a line waits for a mockup or the sizes" has no fact on a confirmed order line on main: not sent (notes owr-s2-9c).
 */

export const CUSTOMER_WAIT_KINDS = ['DESIGN', 'ACCEPT', 'LABEL', 'FILE', 'FILE_CHECK', 'DEPOSIT', 'REST'] as const
export type CustomerWaitKind = (typeof CUSTOMER_WAIT_KINDS)[number]

const words = output({ en: z.string(), it: z.string() })

export const customerWaitsContract = defineContract({
  params: input({ partyId: id() }),
  response: {
    200: output({
      partyId: id(),
      /** LISTED: a price list or agreed prices; OWN: there was never a list, the customer sees only its own products, with the price to follow; EVERYONE: no list and no agreed price, but products ticked for every customer; NOTHING: others have a list, this customer none and no agreed price. */
      offer: z.enum(['LISTED', 'OWN', 'EVERYONE', 'NOTHING']),
      /** false: of one of these orders this person does not hear whether a payment is open, so an empty list does not say that nothing waits. */
      moneyTold: z.boolean(),
      orders: z.array(
        output({
          orderId: id(),
          /** The office's own number of the order (an office read). */
          number: z.string(),
          things: z.array(output({ kind: z.enum(CUSTOMER_WAIT_KINDS), words })),
        }),
      ),
    }),
  },
})
