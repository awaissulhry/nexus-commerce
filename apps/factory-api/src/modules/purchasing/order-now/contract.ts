import { z } from 'zod'
import { bothWords, businessDate, defineContract, id, input, instant, output, overrideField, quantity, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { MAX_LINES, PURCHASE_ORDER_STATUSES } from '@nexus/factory-domain/purchasing/orders'
import { GOING_HOWS, MAX_ORDER_WORD, ORDER_BACK, ORDER_HOWS } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { REQUEST_KINDS } from '@nexus/factory-domain/purchasing/requests/requests'
import { WHO_ACTS } from './who'

/**
 * Buying in one press (the "Order from …" window, its Undo, the tab "Ordered" and the numbers on the tabs of Buying). Prices are costs:
 * marked money.cost, so a person without the cost right gets and sends none; the order then takes the agreed price by itself. Nothing in
 * these answers names a customer: what is missing names our order's number only, and only for a person who reaches every customer.
 */

const version = z.number().int().min(1)
const requestRef = input({ kind: z.enum(REQUEST_KINDS), id: id(), version })
const named = output({ id: id(), code: z.string(), name: z.string() })

const thing = {
  item: output({ id: id(), code: z.string(), name: z.string(), kind: z.string() }),
  colour: named.nullable(),
  uom: z.enum(UOMS),
  /** The units it can be ordered in. */
  uoms: z.array(z.enum(UOMS)),
  supplierCode: z.string().nullable(),
  /** Per `uom`, in the window's currency; null: none on record. */
  unitPrice: money.cost(z.string().nullable()),
  /** AGREED with the supplier, the LAST order's, our USUAL price of the material; null: none. */
  priceFrom: z.enum(['AGREED', 'LAST', 'USUAL']).nullable(),
}

export const orderWindowContract = defineContract({
  body: input({
    companyId: id(),
    siteId: id(),
    supplierId: id(),
    requests: z.array(input({ kind: z.enum(REQUEST_KINDS), id: id() })).max(MAX_LINES).default([]),
  }),
  response: {
    200: output({
      companyName: z.string(),
      site: named,
      supplier: named,
      currency: z.string(),
      language: z.enum(['it', 'en']),
      contact: output({ id: id(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }).nullable(),
      /** Whether the app can send the mail; why not. The two other ways always work. */
      mail: output({ ready: z.boolean(), why: z.enum(['NO_MAILBOX', 'NO_CONTACT', 'NO_ADDRESS']).nullable() }),
      /** The day the window proposes: the first need, or the first day the supplier can bring it when that is later. Null: nobody knows, a person says it. */
      needDate: z.string().nullable(),
      /** The first day something of the list is needed (today at the earliest); null: nothing of the list. */
      neededOn: z.string().nullable(),
      /** Calendar days the supplier usually takes; null: not known. */
      usualDays: z.number().int().nullable(),
      /** `neededOn` is so many days before the day the garments are promised, for their making takes that long; null: it is the need itself. */
      making: output({ promised: z.string(), days: z.number().int() }).nullable(),
      /** The supplier is still a potential one: an order to it asks why each time, until somebody approves it. Null: it is approved. */
      potential: output({ /** What is potential: PARTY: it is activated (POST /parties/:partyId/activate); SUPPLIER: its status with us is set. */ of: z.enum(['PARTY', 'SUPPLIER']), mayApprove: z.boolean(), version: z.number().int() }).nullable(),
      lines: z.array(
        output({
          request: output({ kind: z.enum(REQUEST_KINDS), id: id(), version: z.number().int() }),
          ...thing,
          quantity: z.string(),
          needDate: z.string(),
          /** What it is for: our orders' numbers, the number wanted always, who asked. */
          orders: z.array(z.string()),
          always: z.string().nullable(),
          askedBy: z.string().nullable(),
          /** Somebody was asked to send new ones for bad goods and did not settle it: ordered too, it comes twice. `supplier` null: the reader does not reach every customer. */
          replacement: output({ supplier: z.string().nullable() }).nullable(),
        }),
      ),
      /** What cannot be ordered here now, and why (it left the list, its supplier is held). */
      held: z.array(output({ requestId: z.string(), message: z.string(), words: bothWords().optional() })),
    }),
  },
})

/** "+ Another thing": what this supplier sells us first, then our other materials. */
export const thingsContract = defineContract({
  querystring: input({ companyId: id(), supplierId: id(), q: z.string().trim().max(60).optional(), /** This one thing, whatever it is called. */ itemId: id().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }),
  response: { 200: output({ things: z.array(output({ ...thing, /** The supplier sells it to us. */ sold: z.boolean() })) }) },
})

const line = input({
  /** The thing of the list it buys; without it: a thing added by hand. */
  request: requestRef.optional(),
  itemId: id().optional(),
  itemColourId: id().nullable().optional(),
  quantity: quantity(),
  uom: z.enum(UOMS),
  /** Per `uom`; left out: the agreed, last or usual price; null: it goes without a price ("as agreed"). */
  unitPrice: money.cost(unitPrice().nullable().optional()),
})

const pressed = output({
  order: output({ id: id(), number: z.string(), status: z.enum(PURCHASE_ORDER_STATUSES), version: z.number().int() }),
  /** When it goes, unless it is taken back; null: saved for later. */
  going: output({ how: z.enum(GOING_HOWS), goesAt: instant() }).nullable(),
  /** A rule asks somebody's yes before it goes: whose. */
  waitsForYes: output({ approver: z.string().nullable() }).nullable(),
  /** WHATSAPP: the chat to open (null digits: the person picks it) and the text. */
  chat: output({ digits: z.string().nullable(), text: z.string() }).nullable(),
})

export const orderNowContract = defineContract({
  body: input({
    companyId: id(),
    siteId: id(),
    supplierId: id(),
    contactId: id().nullable().optional(),
    lines: z.array(line).min(1).max(MAX_LINES),
    needDate: businessDate(),
    note: z.string().trim().max(MAX_ORDER_WORD).nullable().optional(),
    how: z.enum([...ORDER_HOWS, 'LATER']),
    override: overrideField().optional(),
  }),
  response: { 201: pressed },
})

/** The chat of an order that was sent by WhatsApp: the tab was closed, or the browser did not open it. Nothing is written. */
export const orderChatContract = defineContract({ params: input({ purchaseOrderId: id() }), response: { 200: output({ digits: z.string().nullable(), text: z.string() }) } })

/** A draft that waits under "Ordered" goes with the same wait and the same Undo. */
export const goNowContract = defineContract({
  params: input({ purchaseOrderId: id() }),
  body: input({ version, how: z.enum(GOING_HOWS), override: overrideField().optional() }),
  response: { 200: pressed },
})

export const orderBackContract = defineContract({
  params: input({ purchaseOrderId: id() }),
  body: input({ back: z.enum(ORDER_BACK) }),
  response: { 200: output({ order: output({ id: id(), number: z.string(), status: z.enum(PURCHASE_ORDER_STATUSES), version: z.number().int() }), back: z.enum(ORDER_BACK), things: z.number().int() }) },
})

// ---- the tab "Ordered" --------------------------------------------------------------------------------------------------------------

/** What an order waits for, for the person who buys. */
export const ORDERED_STATES = ['NOT_SENT', 'WAITS_YES', 'WAITS_THEM', 'THEY_CHANGED', 'THEY_SAID_NO', 'COMES'] as const

/** The first things of an order, as a row names them. */
const first = z.array(output({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.enum(UOMS), hides: z.number().int().nullable() }))

export const orderedContract = defineContract({
  querystring: input({ siteId: id().optional(), partyId: id().optional(), q: z.string().trim().min(1).max(60).optional() }),
  response: {
    200: output({
      asOf: instant(),
      today: z.string(),
      orders: z.array(
        output({
          id: id(),
          number: z.string(),
          version: z.number().int(),
          status: z.enum(PURCHASE_ORDER_STATUSES),
          state: z.enum(ORDERED_STATES),
          /** Written for goods that are here already: it never goes to the supplier, its price is written or it is taken back. */
          goodsHere: z.boolean(),
          companyId: id(),
          site: named,
          supplier: output({ id: id(), name: z.string() }),
          things: z.number().int(),
          first,
          sentAt: instant().nullable(),
          /** The app mailed it; false: it was ordered by WhatsApp, by phone or on paper. */
          mailed: z.boolean(),
          /** It was ordered in a chat, and the supplier has not answered: the chat and its text can be opened once more (GET …/chat). */
          chat: z.boolean(),
          answerBy: instant().nullable(),
          /** The first day something of it comes; THEY_SAID it or we WANTED it. Null: nothing more is expected. */
          comes: output({ day: z.string(), from: z.enum(['THEY_SAID', 'WANTED']) }).nullable(),
          daysLate: z.number().int(),
          partly: z.boolean(),
          /** Our orders that wait for it (their numbers); null: the reader does not reach every customer. */
          waiting: z.array(z.string()).nullable(),
          netAmount: money.cost(z.number().int()),
          currency: z.string(),
        }),
      ),
      /** More orders than the page shows. */
      more: z.boolean(),
      /** Came whole in the last two weeks: what it waits for now. */
      /** More came in these two weeks than `came` holds: it is the newest ones. */
      cameMore: z.boolean(),
      came: z.array(
        output({
          id: id(),
          number: z.string(),
          supplier: output({ id: id(), name: z.string() }),
          things: z.number().int(),
          first,
          cameOn: z.string(),
          /** A part of it waits for its test or a decision: nobody may use it. */
          waitsTest: z.boolean(),
          /** The supplier's invoice is here; null: the reader does not read those. */
          invoice: z.boolean().nullable(),
        }),
      ),
    }),
  },
})

export const buyingCountsContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: { 200: output({ toBuy: z.number().int(), ordered: z.number().int(), bad: z.number().int() }) },
})

/** Who may do what the reader may not (they are asked with a task). */
export const whoMayContract = defineContract({
  querystring: input({ act: z.enum(WHO_ACTS), companyId: id(), siteId: id().optional() }),
  response: { 200: output({ people: z.array(output({ id: id(), name: z.string() })) }) },
})
