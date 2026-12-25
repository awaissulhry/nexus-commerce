import { z } from 'zod'
import { defineContract, id, instant, output } from '@nexus/factory-domain/core/contracts'
import { basketPictureView } from '../../production/baskets/pictures-contract'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life' // owr-s1-f12a: a desk card's state

/**
 * owb-of2 step 4 (order workflow, plan.md § 5f "Design desk", § 5zk/§ 5zl; the Shape FIXED in build/briefs/owb-of2.md — web B of7 codes
 * against it): the Factory designer's first page. No price field, ever.
 */

const picture = output({ fileId: id(), contentType: z.string(), small: z.boolean() })
/** This reader's own design that waits for the office's look (null: none does): "Take it back"; since when. */
const waits = output({ passId: id(), version: z.number().int(), since: instant() }).nullable()
/** What a card carries to work from: the newest word of the customer the office passed on to this designer, and the files (the first ones; how many in all). */
const work = {
  passed: output({ by: z.string().nullable(), at: instant(), words: z.string() }).nullable(),
  /** Their last design: the office did not send it, and why (null: no design came back). */
  sentBack: output({ by: z.string().nullable(), at: instant(), words: z.string().nullable() }).nullable(),
  files: z.array(output({ id: id(), name: z.string(), contentType: z.string(), sizeBytes: z.number().int() })),
  fileCount: z.number().int(),
}

export const designDeskContract = defineContract({
  response: {
    200: output({
      asked: z.array(
        output({
          kind: z.enum(['ORDER', 'REQUEST']),
          id: id(),
          /** Whose company's: a design dropped on the card is a file of the order, of this company. */
          companyId: id(),
          number: z.string().nullable(),
          subject: z.string().nullable(),
          party: output({ code: z.string(), name: z.string() }),
          why: z.enum(['HELP_ASKED', 'GIVEN', 'ON_IT', 'CONFIRMED']),
          since: instant(),
          picture: picture.nullable(),
          /** owr-s1-f12a (P office.js:81 "customer · N pieces · state"): its pieces and its state (the nine words). Office only, no money. */
          pieces: z.number().int(),
          life: z.enum(ORDER_LIFE),
          /** owr-s1-f12b: an order's "Send the design for approval" at once — its picture and language; null: no picture yet. owr-s1-r5-3: a
           *  Draft / Sent order's too (its own picture, its customer's language). */
          send: output({ pictureFileId: id(), language: z.enum(['it', 'en']) }).nullable(),
          /** The designer's wall: this reader's design goes to the office, which sends it to the customer (false: it goes to the customer at once). */
          toOffice: z.boolean(),
          waits,
          /** Who gave them the work, by name (null: they are on it by their own choice, or it is not known). */
          givenBy: z.string().nullable(),
          /** The customer's language: what it is asked in. */
          language: z.enum(['it', 'en']),
          /** When the customer said yes to its newest design (null: not yet). Help asked after it is work again. */
          approvedAt: instant().nullable(),
          ...work,
        }),
      ),
      /** owr-s1-r5-3: `record` — ORDER, or REQUEST: a Draft / Sent order's own design request (`orderId` is then the request's id). */
      approvals: z.array(output({ record: z.enum(['ORDER', 'REQUEST']), approvalId: id(), orderId: id(), companyId: id(), language: z.enum(['it', 'en']), /** When the customer asked the change (null: it waits). */ answeredAt: instant().nullable(), number: z.string(), subject: z.string().nullable(), kind: z.enum(['PROOF', 'ARTWORK']), sentAt: instant(), state: z.string(), /** It waits, and the order has another design since: the office asks again. */ changed: z.boolean(), /* owr-s1-f12a */ party: output({ code: z.string(), name: z.string() }), pieces: z.number().int(), life: z.enum(ORDER_LIFE), /* owr-s1-f12b */ send: output({ pictureFileId: id(), language: z.enum(['it', 'en']) }).nullable(), toOffice: z.boolean(), /** What the customer asks to change, for whoever may read it (a designer: once the office passed it on). */ change: z.string().nullable(), waits, ...work })),
      /** The designs the customers approved in the last seven days, newest first; `code`: its scan codes (null: none to place, or printed already). */
      done: z.array(output({ record: z.enum(['ORDER', 'REQUEST']), approvalId: id(), orderId: id(), number: z.string(), subject: z.string().nullable(), party: output({ code: z.string(), name: z.string() }), at: instant(), code: output({ placed: z.number().int(), pages: z.number().int() }).nullable(), /** Confirmed, not printed, and a product has no page of its own: the approved drawing is of the whole order. */ notOnPaper: z.boolean(), /** Not printed, and its products have pages of the approved drawing: they can still be chosen again. */ pages: z.boolean() })),
      /** "n of m placed" per confirmed order — null until S3's placement read is on main (the web says one quiet line). */
      codes: z.array(output({ orderId: id(), number: z.string(), subject: z.string().nullable(), placed: z.number().int(), pages: z.number().int() })).nullable(),
      /**
       * owr-s2-5 (O4, O6; additive): each ask's order id (the card's Chat, Mockup and picture — an order the reader sees: the read passes
       * only those) and its basket's number ("B-0405"; null: an ask on a work order without a basket). Never the worker who asked.
       * owr-s5-f1 (FLOOR finish audit rows 1-2; P office.js:86-87, fplus.js:50 + :180 askCustBtns; additive): WITH_CUSTOMER once the
       * office passed it to the customer; the department the basket stands at now (its words as the floor's chips read them); `may` —
       * the order page's own rule (sales/orders/floor-asks.ts mayRelay): "Ask the customer" before, "Give the answer to the floor…" after.
       */
      floor: z.array(
        output({
          callId: id(),
          orderId: id().nullable(),
          companyId: id().nullable(),
          /** Where a file for the worker goes: the work order, and the basket (null: the ask names none). */
          workOrderId: id().nullable(),
          basketId: id().nullable(),
          orderNumber: z.string().nullable(),
          basketCode: z.string().nullable(),
          what: z.string(),
          since: instant(),
          state: z.enum(['ASKED', 'TAKEN', 'WITH_CUSTOMER']),
          /** What the basket is ("Race suit"), and its picture: the design of its own line (production/baskets/pictures.ts); null: no basket. */
          label: z.string().nullable(),
          picture: basketPictureView.nullable(),
          department: output({ number: z.number().int(), shortName: z.string(), tone: z.string(), nameI18n: z.record(z.string(), z.string()) }).nullable(),
          may: output({ askCustomer: z.boolean(), giveAnswer: z.boolean() }),
        }),
      ),
    }),
  },
})

export type DesignDeskView = z.infer<(typeof designDeskContract.response)[200]>
