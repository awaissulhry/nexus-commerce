import { z } from 'zod'
import { defineEvent, livePartyId } from '../events/define'

/**
 * owr-s4-2 step 2.1 (lane owr-, S4; design order-workflow § 5e "Agreed prices"): a customer's agreed prices of one year changed —
 * the office typed a price, a step or a percent, agreed to an asked price, or the customer said Yes or asked for a price
 * (apps/factory-api modules/pricing). Emitted ONCE per command that changed something, about the customer (`subject`).
 *
 *   agreed_price.changed   the agreed prices of a customer's year read differently now: the grids, the price asks and every
 *                          draft and SENT order of the customer (they read the price live) re-read
 *   agreed_price.yes_held       the customer's yes that waits some seconds (modules/pricing/held-yes.ts)
 *   agreed_price.yes_not_taken  that yes could not be given at the end, or our price changed in its seconds (`why`)
 *
 * The money wall: ids only — the customer and the year; never a price, a state, a count or who typed it. Live: only to an office
 * viewer who holds the PRICE grain over the customer (`money.price`: a Sales worker or the floor is never sent it). The brand wall:
 * `partyId` (livePartyId) is never in the live fields; a viewer limited to other customers is not sent it. The customer's own portal
 * re-reads on its own acts' answers; its live line (the party's price holders) is one entry in portal/notifications/live.ts, asked of
 * its owner (owr-s4-2 notes).
 */
export const agreedPriceChanged = defineEvent({
  type: 'agreed_price.changed',
  context: 'pricing',
  description: "A customer's agreed prices of one year changed (a price, a step or a percent typed by the office, an asked price agreed, the customer's Yes or ask).",
  payload: z.strictObject({ partyId: livePartyId(), year: z.number().int() }),
  live: { permission: 'money.price', fields: ['year'] },
})

/** The customer said yes to our new prices and can take it back for some seconds; no screen of the office hears it. Ids only. */
export const agreedPriceYesHeld = defineEvent({
  type: 'agreed_price.yes_held',
  context: 'pricing',
  description: "A customer's yes to offered prices waits some seconds in which it can be taken back; the worker makes it the yes at `finalAt`.",
  payload: z.strictObject({ partyId: livePartyId(), year: z.number().int(), heldById: z.uuid(), rowIds: z.array(z.uuid()).min(1).max(500), finalAt: z.string() }),
})

/** That yes was not taken: the person may not say yes any more, or our price changed in its seconds. The customer's people are told which. */
export const agreedPriceYesNotTaken = defineEvent({
  type: 'agreed_price.yes_not_taken',
  context: 'pricing',
  description: "A customer's yes to offered prices could not be given when its seconds were over: the prices wait for a yes again.",
  payload: z.strictObject({ partyId: livePartyId(), year: z.number().int(), heldById: z.uuid(), count: z.number().int(), rowId: z.uuid(), why: z.enum(['NO_RIGHT', 'PRICE_CHANGED']).optional() }),
})

export const events = [agreedPriceChanged, agreedPriceYesHeld, agreedPriceYesNotTaken] as const
