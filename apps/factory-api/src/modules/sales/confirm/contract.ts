import { z } from 'zod'
import { businessDate, defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { takeBackDoorOut } from '@nexus/factory-domain/core/take-back'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { PRICE_FROM } from '@nexus/factory-domain/sales/order-price/rules'
import { acceptContract, addressShown } from '../portal-ordering/contract'
import { AHEAD_CODES, AHEAD_STOPS } from './ahead'

/**
 * The Confirm of a customer's order, and its way back. The body of the look is the Confirm's own body. Where each price
 * comes from is said to everybody who confirms; its amount only to who sees prices.
 */

const usualDay = output({ day: businessDate(), days: z.number().int(), orders: z.number().int(), of: z.enum(['CUSTOMER', 'FACTORY']) })

/** One thing the window asks before the press. */
const question = output({
  /** The stop's code (core/overrides): what the tick, or the words, pass. */
  code: z.string(),
  words: z.string(),
  /** The same in both languages, where the rule has them: the window says the reader's. */
  said: z.object({ en: z.string(), it: z.string() }).optional(),
  /** TICK: a tick is its yes · WORDS: it needs a reason · STOP: this person may not pass it. */
  answer: z.enum(['TICK', 'WORDS', 'STOP']),
  /** STOP: who may, by name; none: nobody is known. */
  who: z.array(z.string()).optional(),
})
const sizeQuestion = output({ lineId: id(), seq: z.number().int(), words: z.string(), sizes: z.array(z.string()) })
const both = () => output({ en: z.string(), it: z.string() })
/** A product wants a choice before it is made (its lining): how many, and from what. */
const choice = output({ lineId: id(), seq: z.number().int(), groupId: id(), group: both(), atLeast: z.number().int(), values: z.array(output({ id: id(), name: both() })) })

/** What the window says and never asks. */
/** PRICE_LATER: the price is set later, by whom · WAITS_…: the order is made and waits, for whom (nobody named: not known yet) · BECOMES_MEASURED: a row in
 * words whose person sent a sheet of measures. */
const note = output({ code: z.enum(['PRICE_LATER', 'YES_WHEN_PRICED', 'WAITS_CREDIT', 'WAITS_YES', 'WAITS_MEASURES', 'BECOMES_MEASURED']), who: z.array(z.string()), /** BECOMES_MEASURED: the customer's rows. */ seqs: z.array(z.number().int()).optional() })

const prices = output({
  currency: z.string(),
  lines: z.array(output({ seq: z.number().int(), from: notMoney(z.enum(PRICE_FROM)), price: money.price(z.string().nullable()), pieces: z.number().int(), /** false: the customer read no price for it; the confirmation tells it. */ seen: z.boolean() })),
  /** The deposit the customer is asked for with the confirmation; null: none. */
  depositAmount: money.price(z.number().int().nullable()),
})

const look = output({
  usualDay: usualDay.nullable(),
  sizes: z.array(sizeQuestion),
  choices: z.array(choice),
  questions: z.array(question),
  notes: z.array(note),
  /** The delivery addresses the customer added that this yes is the yes to: the press names each with its version (`addressesRead`). */
  newAddresses: z.array(addressShown),
  /** The lines that do not go where the order goes: where, in full, as the order takes it. */
  lineAddresses: z.array(output({ seq: z.number().int(), words: z.string() })),
  /** null: the order cannot be made yet. */
  prices: notMoney(prices.nullable()),
  /** A line still lacks something the window asks in its own fields (a product, a colour, its pieces): in words. */
  held: z.string().nullable(),
  /** The same in Italian, where the server knows it. */
  heldIt: z.string().nullable().optional(),
  /** A private customer pays this VAT (percent) on top of each price of the window; null: a business, or no price is read. */
  vatOnTop: notMoney(z.string().nullable()).optional(),
  /** Every stop at once, and what would stop the Print after the Confirm, each with the record where it is solved (./ahead). */
  ahead: z.array(output({ code: z.enum(AHEAD_CODES), stops: z.enum(AHEAD_STOPS), words: z.string(), leather: output({ ordered: z.string(), listed: z.string() }).optional(), on: output({ type: z.enum(['Party', 'Style']), id: id(), label: z.string() }).nullable() })),
})

export const lookContract = defineContract({ params: acceptContract.params, body: acceptContract.body, response: { 200: look } })

const orderParams = input({ orderId: id() })

export const lookWaitingContract = defineContract({
  params: orderParams,
  response: { 200: look.extend({ version: z.number().int(), promiseDate: businessDate().nullable() }) },
})

const waitsFor = z.enum(['CREDIT', 'YES', 'MEASUREMENTS'])

export const confirmWaitingContract = defineContract({
  params: orderParams,
  body: input({ version: z.number().int().min(1), promiseDate: businessDate().nullish(), override: overrideField().optional() }),
  response: { 200: output({ orderId: id(), number: z.string(), confirmed: z.boolean(), waitsFor: waitsFor.nullable(), told: z.boolean() }) },
})

export const takeBackConfirmContract = defineContract({
  params: orderParams,
  body: input({ version: z.number().int().min(1).optional(), reason: z.string().trim().max(500).nullish() }),
  /** `mailed`: the customer was told by mail earlier and gets a short one now; false: it could not go, tell them; null: none was needed. */
  response: { 200: output({ orderId: id(), number: z.string(), printTakenBack: z.boolean(), mailed: z.boolean().nullable() }) },
})

const backBody = input({ version: z.number().int().min(1).optional(), reason: z.string().trim().max(500).nullish() })
/** A cancel, or a close, taken back: the step the order has again (./end-back.ts). */
export const takeBackEndContract = defineContract({ params: orderParams, body: backBody, response: { 200: output({ orderId: id(), number: z.string(), status: z.enum(['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED']) }) } })
/** The no to an order the customer sent: who said it and its way back; taken back, it waits for our answer again. */
export const refusalBackContract = defineContract({ params: lookContract.params, response: { 200: output({ requestId: id(), version: z.number().int(), refused: output({ at: z.string(), by: z.string().nullable(), told: z.boolean(), door: takeBackDoorOut() }).nullable() }) } })
export const takeBackRefusalContract = defineContract({ params: lookContract.params, body: backBody, response: { 200: output({ requestId: id(), version: z.number().int(), told: z.boolean() }) } })

/** One act of the order done by hand that can go back (or says why not now), newest first. */
const act = output({
  kind: z.enum(['PROMISE', 'PRIORITY', 'PRINT', 'CONFIRM', 'CANCEL', 'CLOSE']),
  at: z.string(),
  by: z.string().nullable(),
  /** What it changed, as the page says it: two days, two priorities; null: the act has no two values. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** The customer was told of it. */
  told: z.boolean(),
  /** PRINT: which print goes back, and what it started when that is not the whole order ("Race suit · Red"); null: another act. */
  print: output({ id: id(), of: z.array(z.string()) }).nullable(),
  door: takeBackDoorOut(),
})
export const takeBacksContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      orderId: id(),
      number: z.string(),
      version: z.number().int(),
      acts: z.array(act),
      /** What a take-back of the confirm leaves and names before the press. */
      confirm: output({ paperSent: z.array(z.string()), depositAsked: z.boolean(), teamsStay: z.boolean(), draftWorkOrders: z.array(z.string()) }),
      /** The questions that ended with the order when it closed: they stay ended, who opens it again asks anew what is still needed. */
      asksEnded: z.number().int(),
    }),
  },
})
