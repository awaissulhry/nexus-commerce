import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { COLLECT_STATES, COLLECT_STEP_KINDS } from '@nexus/factory-domain/sales/orders/customer-worth' // owr-s2-32 step 5c

/**
 * owr-s2-32 (C-O10c, the customer's Money tab; prototype rec.js:223 the green line "Orders in work: € 2,720. Delivered: € 1,040. 1 line
 * not equal to the customer’s own price.", rec.js:224 Balance "In work · Delivered · Orders") — what ONE customer's orders are worth:
 * in work and delivered, per currency (factory-domain sales/orders/customer-worth.ts: the groups and the sums).
 *
 *   GET /sales/customers/:partyId/order-worth?companyId=   office only; the customer first (it exists and the reader reaches it:
 *                                                          orders.view or parties.view over it, else 404 "Customer not found."), then
 *                                                          its orders as the orders list scopes them (orders.view over the order, or
 *                                                          a designer's own orders), of THIS customer only; `companyId`: of that
 *                                                          company only (the page's)
 *
 * The counts are every reader's; each AMOUNT is the price grain's (money.price: absent for a reader without it, never 0 in its place):
 * the net of the orders in work and of those delivered, per currency (never added across currencies), and the lines whose price is not
 * equal to the customer's own (the price check's count; a difference accepted by hand is no longer "not equal").
 */

const figure = output({
  /** How many orders of the group, in this currency. */
  orders: z.number().int(),
  /** Their net, minor units (price grain). */
  amount: money.price(z.number().int()),
})

export const customerWorthContract = defineContract({
  params: input({ partyId: id() }),
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      partyId: id(),
      /** The orders counted: in work and delivered (Draft, Sent and Withdrawn have no worth). */
      orders: z.number().int(),
      /** One entry per currency the counted orders are in, by code; none when there is no order. */
      currencies: z.array(output({ currency: z.string(), inWork: figure, delivered: figure })),
      /** The counted orders' lines not equal to the customer's own price (price grain). */
      linesNotEqual: money.price(z.number().int()),
      /**
       * owr-s2-32 step 5c (To collect; prototype rec.js:225): each order IN WORK with its payment steps in order — the step's kind, its
       * state (factory-domain customer-worth.ts collectStateOf: the order Money tab's rule + "not due yet") and its amount (price grain,
       * VAT included). An order with no step of its schedule owes on its invoice: one ON_INVOICE step of its gross. Oldest order first.
       */
      collect: z.array(
        output({
          orderId: id(),
          number: z.string(),
          currency: z.string(),
          steps: z.array(output({ kind: z.enum(COLLECT_STEP_KINDS), state: z.enum(COLLECT_STATES), amount: money.price(z.number().int()) })),
        }),
      ),
    }),
  },
})
