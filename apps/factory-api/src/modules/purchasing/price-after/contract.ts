import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { MAX_LINES, PURCHASE_ORDER_STATUSES } from '@nexus/factory-domain/purchasing/orders'
import { GOODS_ARE_HERE, NO_INVOICE, PRICE_AFTER_WHY } from '@nexus/factory-domain/purchasing/price-after/price-after'

/**
 * Goods whose price is not known yet (factory-domain purchasing/price-after says the rules): the list, the window's facts, the press and its Undo.
 * For who buys, sends orders and sees costs: nobody else has a use for a price. No customer is named.
 */

const named = output({ id: id(), name: z.string() })
const first = z.array(output({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.enum(UOMS), hides: z.number().int().nullable() }))
const order = output({ id: id(), number: z.string(), status: z.enum(PURCHASE_ORDER_STATUSES), version: z.number().int() })

export const priceAfterListContract = defineContract({
  querystring: input({ companyId: id().optional(), supplierId: id().optional(), /** What came up to this day (the last one of a month that is to be closed). */ until: businessDate().optional() }),
  response: {
    200: output({
      waiting: z.array(
        output({
          why: z.enum(PRICE_AFTER_WHY),
          /** NO_ORDER: the receipt the price is written on. NO_PRICE: the newest receipt of the order. */
          receipt: named,
          order: order.nullable(),
          companyId: id(),
          supplier: named,
          cameOn: businessDate(),
          things: z.number().int(),
          first,
          /** NO_PRICE: its prices are typed and wait, for the seconds of the Undo or (forYes) for the yes of the person or role a rule names. */
          typed: output({ pressId: id(), forYes: z.boolean(), approver: z.string().nullable() }).nullable(),
          /** Asked for one supplier (beside an invoice of theirs): new goods for this claim, for which no invoice was expected. */
          replaces: z.string().nullable(),
          /** All of it was said to be a present. */
          present: z.boolean(),
        }),
      ),
      /** There are more than these, the newest. */
      more: z.boolean(),
    }),
  },
})

/** One of the two: goods without an order by their receipt (a receipt that has an order answers with that order), or the order. */
const which = { receiptId: id().optional(), purchaseOrderId: id().optional() }

export const priceAfterWindowContract = defineContract({
  querystring: input({ ...which, /** The supplier's invoice that is here: its prices are proposed. */ invoiceId: id().optional() }),
  response: {
    200: output({
      why: z.enum(PRICE_AFTER_WHY),
      receipt: output({ id: id(), name: z.string(), version: z.number().int() }).nullable(),
      order: order.nullable(),
      companyId: id(),
      supplier: named,
      currency: z.string(),
      cameOn: businessDate().nullable(),
      /** The supplier is on hold or blocked: said, never a stop (the goods are here and are owed). */
      standing: z.string().nullable(),
      lines: z.array(
        output({
          /** The receipt's line (NO_ORDER) or the order's (NO_PRICE). */
          id: id(),
          item: output({ id: id(), code: z.string(), name: z.string(), kind: z.string() }),
          colour: named.nullable(),
          quantity: z.string(),
          uom: z.enum(UOMS),
          /** Per `uom`; null: nothing is on record. */
          unitPrice: money.cost(z.string().nullable()),
          priceFrom: notMoney(z.enum(['INVOICE', 'AGREED', 'LAST', 'USUAL'])).nullable(),
          /** The claim of this supplier that waits for goods like these. Its new goods cost nothing more: they are worth what the bad ones were, per `uom`. */
          replaces: output({
            claim: output({ id: id(), number: z.string() }),
            /** Still to come for it, in the material's own unit. */
            owed: z.string(),
            owedUom: z.enum(UOMS),
            /** null: these answer it. MORE: much more came than it asks. NO_WORTH: nobody knows what the bad goods were worth. */
            not: z.enum(['MORE', 'NO_WORTH']).nullable(),
            worth: money.cost(z.string().nullable()),
          }).nullable(),
          /** Why nothing is paid for it, when that is said already: it gets a price only from an invoice that came after all. */
          stands: z.enum(NO_INVOICE).nullable(),
        }),
      ),
    }),
  },
})

export const priceAfterContract = defineContract({
  body: input({
    ...which,
    /** The receipt's or the order's version the person read. */
    version: z.number().int().min(1),
    /** Each thing with its price, or why nothing is paid for it: a present, or new goods for the bad ones of a claim. */
    lines: z.array(input({ id: id(), unitPrice: money.cost(unitPrice().optional()), noInvoice: z.enum(NO_INVOICE).optional(), claimId: id().optional() })).min(1).max(MAX_LINES),
  }),
  response: {
    201: output({
      why: z.enum(PRICE_AFTER_WHY),
      order,
      going: output({ how: z.literal(GOODS_ARE_HERE), goesAt: instant() }),
      /** NO_PRICE: what its Undo names. */
      pressId: id().nullable(),
      /** A rule asks somebody's yes for an order of this value first: whose. */
      waitsForYes: output({ approver: z.string().nullable() }).nullable(),
    }),
  },
})

export const priceBackContract = defineContract({
  body: input({ purchaseOrderId: id(), /** NO_PRICE; without it the order written afterwards is taken back. */ pressId: id().optional() }),
  response: { 200: output({ order }) },
})
