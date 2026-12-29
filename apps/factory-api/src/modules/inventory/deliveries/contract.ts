import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField, quantity } from '@nexus/factory-domain/core/contracts'
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { DELIVERY_ASKS, DELIVERY_LIMITS, DELIVERY_TELLS, NOT_GOOD_FAULTS } from '@nexus/factory-domain/inventory/deliveries/came'
import { DOOR_KINDS } from '@nexus/factory-domain/inventory/deliveries/own'
import { ITEM_TRACKINGS } from '@nexus/factory-domain/inventory/ledger/moves'
import { RECEIPT_LIMITS, RECEIPT_NOTE_CODES } from '@nexus/factory-domain/inventory/receipts/rules'
import { UNPLANNED_LIMITS } from '@nexus/factory-domain/inventory/unplanned/rules'
import { UOMS } from '@nexus/factory-domain/product/units/units'

/**
 * Deliveries (Stock › Deliveries): what comes and what came, "It came…" in one press, "Take back…", goods without an order. Quantities are
 * decimal texts. Nothing here is money: a person who may not see costs reads all of it.
 */

const uom = z.enum(UOMS)
const decimal = z.string()
const word = (max: number = DELIVERY_LIMITS.word) => z.string().trim().max(max).nullish()
const place = output({ id: id(), code: z.string(), name: z.string() })
const named = output({ id: id(), name: z.string() })
const thing = output({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: decimal, uom, /** Leather: how many hides. */ hides: z.number().int().nullable() })
const params = input({ receiptId: id() })

// ---- the tab ---------------------------------------------------------------------------------------------------------------------

export const CAME_STATES = ['IN_STOCK', 'WAITS_CHECK', 'NOT_GOOD', 'WAITS_YES', 'NO_ORDER'] as const

export const listContract = defineContract({
  querystring: input({ siteId: id().optional(), q: z.string().trim().min(1).max(80).optional(), /** How many days back "came in" looks. */ days: z.coerce.number().int().min(1).max(60).default(7) }),
  response: {
    200: output({
      asOf: instant(),
      today: businessDate(),
      /** Purchase orders with something still to come, the latest first, then by day. */
      coming: z.array(
        output({
          purchaseOrderId: id(),
          number: z.string(),
          version: z.number().int(),
          companyId: id(),
          site: place,
          supplier: named,
          things: z.number().int(),
          first: z.array(thing),
          day: businessDate(),
          /** Their word, or the day we wanted. */
          dayFrom: z.enum(['THEY_SAID', 'WANTED']),
          daysLate: z.number().int(),
          /** Part of it came already. */
          partly: z.boolean(),
          /** Our orders that wait for it; null: the reader does not reach every customer. */
          waiting: z.array(z.string()).nullable(),
          /** The supplier wrote that it is on the way. */
          onTheWay: output({ parcels: z.number().int().nullable(), note: z.string().nullable(), carrier: z.string().nullable(), expected: businessDate().nullable() }).nullable(),
          mayReceive: z.boolean(),
        }),
      ),
      moreComing: z.boolean(),
      /** What customers give for their own orders and we do not have yet (only the customers the reader reaches). */
      fromCustomers: z.array(output({ orderId: id(), number: z.string(), companyId: id(), customer: named, things: z.number().int(), first: z.array(thing), wantedBy: businessDate().nullable(), /** "That is all", somebody said of (some of) it: when and who. */ saidAll: output({ at: instant(), by: z.string().nullable() }).nullable(), /** Something is still to come. */ waits: z.boolean(), mayReceive: z.boolean() })),
      /** Deliveries that came, the newest first: also the ones that wait for a yes, or for the buyer to name their order. */
      came: z.array(
        output({
          receiptId: id(),
          number: z.string(),
          version: z.number().int(),
          companyId: id(),
          site: place,
          from: named,
          fromCustomer: z.boolean(),
          /** `takenBack`: what becomes of it when the delivery is taken back. An order written for these goods goes with them, or stays for the office. */
          order: output({ id: id(), number: z.string(), takenBack: z.enum(['WAITS', 'GOES', 'STAYS']) }).nullable(),
          things: z.number().int(),
          first: z.array(thing),
          at: instant(),
          /** Who took it in; null: the plant keeps the floor's names back. */
          by: z.string().nullable(),
          /** The codes of the places it went to. */
          places: z.array(z.string()),
          state: z.enum(CAME_STATES),
          /** How many of its things are on hold or were reported. */
          notGood: z.number().int(),
          badDelivery: output({ id: id(), number: z.string(), status: z.string() }).nullable(),
          mayTakeBack: z.boolean(),
  /** Nobody said yet what these goods cost, and this person may. */
  asksWorth: z.boolean(),
        }),
      ),
    }),
  },
})

export const countsContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: { 200: output({ /** Late or today, and goods without an order. */ deliveries: z.number().int(), /** Counts that are open. */ counts: z.number().int() }) },
})

// ---- the window "It came…" ---------------------------------------------------------------------------------------------------------

export const windowContract = defineContract({
  querystring: input({ purchaseOrderId: id() }),
  response: {
    200: output({
      order: output({ id: id(), number: z.string(), version: z.number().int(), companyId: id(), site: place }),
      supplier: named,
      /** The supplier's own notice of this delivery: its boxes and its paper are filled in. */
      notice: output({ id: id(), parcels: z.number().int().nullable(), note: z.string().nullable(), ddtNumber: z.string().nullable(), ddtDate: businessDate().nullable() }).nullable(),
      lines: z.array(
        output({
          purchaseOrderLineId: id(),
          seq: z.number().int(),
          item: output({ id: id(), code: z.string(), name: z.string(), kind: z.string(), tracking: z.enum(ITEM_TRACKINGS), baseUom: uom }),
          colour: output({ id: id(), name: z.string() }).nullable(),
          /** The supplier's own number for it (its message names it). */
          supplierCode: z.string().nullable(),
          uom,
          ordered: decimal,
          /** Still to come, in `uom`: what the window fills in. */
          open: decimal,
          cameBefore: decimal,
          /** Leather: the hides still to come, as ordered; null: nobody said. */
          hides: z.number().int().nullable(),
          /** The order counts hides: the last one makes the line complete, whatever it measures. */
          countsHides: z.boolean(),
          /** Where `overPct` and `underPct` come from; LEATHER: the company's own setting for leather. */
          toleranceFrom: z.enum(['LINE', 'RULE', 'LEATHER', 'NONE']),
          /** Percent more and less that is no difference. */
          overPct: z.string().nullable(),
          underPct: z.string().nullable(),
          /** It waits for its test (or its certificate) before anybody may use it. */
          waitsTest: z.boolean(),
          oneDyeBatch: z.boolean(),
          place: place.extend({ why: z.enum(['LAST', 'USUAL', 'STORE']) }).nullable(),
        }),
      ),
      /** Every place the goods may go to. */
      places: z.array(place),
      /** Where not good things go; null: the first one makes it. */
      holdPlace: z.string().nullable(),
      grades: z.array(z.string()),
      /** Who reads our message at the supplier, and in which language. */
      contact: output({ id: id(), name: z.string(), email: z.string() }).nullable(),
      language: z.enum(DOCUMENT_LANGUAGES),
      mail: output({ ready: z.boolean(), why: z.enum(['NO_MAILBOX', 'NO_CONTACT', 'NO_COMPANY']).nullable() }),
      may: output({ /** Put it on the supplier's account and tell them. */ tell: z.boolean(), takeBack: z.boolean(), photos: z.boolean(), /** The letter of a bad delivery (PDF) goes with its mail. */ letter: z.boolean() }),
    }),
  },
})

const notGood = input({ fault: z.enum(NOT_GOOD_FAULTS), /** How many, in the line's unit; a hide is whole. */ quantity: quantity(), word: word(300) })
const hide = input({
  area: quantity(),
  areaUom: uom.optional(),
  supplierCode: z.string().trim().max(RECEIPT_LIMITS.code).nullish(),
  grade: z.string().trim().max(40).nullish(),
  notGood: input({ fault: z.enum(NOT_GOOD_FAULTS), word: word(300) }).optional(),
})

export const cameContract = defineContract({
  body: input({
    purchaseOrderId: id(),
    /** The order as the window read it: changed since, the window reads again. */
    version: z.number().int().min(1),
    lines: z
      .array(
        input({
          purchaseOrderLineId: id(),
          /** How many came, in the order line's unit; 0: nothing of it. Leather: its hides say it. */
          came: z.string().trim().min(1).max(20).optional(),
          hides: z.array(hide).max(DELIVERY_LIMITS.hides).optional(),
          /** Leather nobody measured one by one: the sum and how many hides. */
          sum: input({ area: quantity(), hides: z.number().int().min(1).max(DELIVERY_LIMITS.hides), areaUom: uom.optional() }).optional(),
          /** Left out: its usual place. */
          locationId: id().nullish(),
          /** Their lot or dye batch, as on their paper. */
          theirLot: z.string().trim().max(RECEIPT_LIMITS.code).nullish(),
          notGood: notGood.optional(),
          /** Why more than ordered is kept. */
          moreReason: word(RECEIPT_LIMITS.text),
        }),
      )
      .min(1)
      .max(DELIVERY_LIMITS.lines),
    supplierDdtNumber: z.string().trim().max(RECEIPT_LIMITS.code).nullish(),
    supplierDdtDate: businessDate().nullish(),
    note: word(1000),
    shipNoticeId: id().optional(),
    /** Only when something is not good or missing: how the supplier hears it. */
    tell: z.enum(DELIVERY_TELLS).default('LATER'),
    ask: z.enum(DELIVERY_ASKS).default('REPLACEMENT'),
    contactId: id().nullish(),
    /** The person's own word at the end of the message. */
    word: word(),
    /** Photos of what is not good that the page sends up right after: the message waits for them. */
    photos: z.number().int().min(0).max(DELIVERY_LIMITS.photos).default(0),
    override: overrideField().optional(),
  }),
  response: {
    201: output({
      receipt: output({ id: id(), number: z.string(), version: z.number().int(), status: z.enum(['OPEN', 'POSTED']) }),
      order: output({ id: id(), number: z.string(), /** Nothing of it is still to come. */ done: z.boolean() }),
      /** Materials put in stock. */
      things: z.number().int(),
      hides: z.number().int(),
      places: z.array(z.string()),
      /** What is on hold, one entry for each line. */
      onHold: z.array(output({ name: z.string(), quantity: decimal, uom, place: z.string() })),
      missing: z.array(output({ name: z.string(), quantity: decimal, uom })),
      badDelivery: output({ id: id(), number: z.string(), version: z.number().int() }).nullable(),
      /** The supplier hears it then; null: nobody is told. */
      telling: output({ how: z.enum(['MAIL', 'OUTSIDE']), goesAt: instant() }).nullable(),
      /** More than ordered that needs a yes: nothing is in stock yet. */
      waitsForYes: z.boolean(),
      /** The hides' tags on their way to the printer; no printer: they are printed from the hides. */
      tags: output({ printing: z.number().int(), printer: z.string().nullable() }),
      notes: z.array(output({ code: z.enum(RECEIPT_NOTE_CODES), message: z.string() })),
    }),
  },
})

// ---- back ------------------------------------------------------------------------------------------------------------------------

export const backContract = defineContract({
  params,
  body: input({ /** Why; left out: the Undo right after the press. */ reason: word(300) }),
  response: {
    200: output({
      receipt: output({ id: id(), number: z.string(), status: z.literal('REVERSED') }),
      /** A bad delivery the supplier heard of already: it stays, with its own page to close it. */
      told: output({ id: id(), number: z.string() }).nullable(),
      /** Goods without an order that somebody had kept: they wait aside again, under this number. */
      waitsAgain: z.string().nullable(),
    }),
  },
})

// ---- a customer's own material -------------------------------------------------------------------------------------------------------

export const customerWindowContract = defineContract({
  querystring: input({ orderId: id() }),
  response: {
    200: output({
      order: output({ id: id(), number: z.string(), companyId: id() }),
      customer: named,
      site: place,
      lines: z.array(output({ item: output({ id: id(), code: z.string(), name: z.string(), tracking: z.enum(ITEM_TRACKINGS) }), colour: output({ id: id(), name: z.string() }).nullable(), uom, open: decimal, /** A part of it came before: "that is all" can end it. */ came: z.boolean(), place: place.nullable() })),
      places: z.array(place),
    }),
  },
})

// ---- goods without an order --------------------------------------------------------------------------------------------------------

export const withoutOrderWindowContract = defineContract({
  querystring: input({ siteId: id(), q: z.string().trim().min(1).max(80).optional() }),
  response: {
    200: output({
      site: place,
      /** What this person may do here: say "it is ours" (in stock without an order), write down who and what is new, add a photo, take it back. */
      may: output({ keep: z.boolean(), newSupplier: z.boolean(), newMaterial: z.boolean(), photos: z.boolean(), takeBack: z.boolean() }),
      places: z.array(place),
      /** Where a new material of each kind goes. */
      usual: z.array(output({ kind: z.enum(DOOR_KINDS), placeId: id() })),
      /** Where they wait until the buyer says what they are. */
      waitsAt: place.nullable(),
      suppliers: z.array(output({ id: id(), code: z.string(), name: z.string(), /** Their orders that still wait for goods here, the newest first (at most 3). */ openOrders: z.array(output({ id: id(), number: z.string() })) })),
      items: z.array(output({ id: id(), code: z.string(), name: z.string(), kind: z.string(), tracking: z.enum(['NONE', 'LOT', 'HIDE']), baseUom: uom, uoms: z.array(uom), /** Its usual place. */ placeId: id().nullable(), colours: z.array(output({ id: id(), code: z.string(), name: z.string() })) })),
    }),
  },
})

export const withoutOrderContract = defineContract({
  body: input({
    siteId: id(),
    /** One of ours, or the name of one nobody wrote down yet. */
    supplierId: id().optional(),
    newSupplier: input({ name: z.string().trim().min(1).max(200) }).optional(),
    /** What was written at the door about them: used up by this press. */
    doorNoteId: id().optional(),
    /** "It is ours": in stock now, without an order. */
    keep: z.boolean().optional(),
    supplierDdtNumber: z.string().trim().max(RECEIPT_LIMITS.code).nullish(),
    note: word(UNPLANNED_LIMITS.text),
    lines: z
      .array(
        input({
          itemId: id().optional(),
          newItem: input({ name: z.string().trim().min(1).max(200), kind: z.enum(DOOR_KINDS), uom }).optional(),
          itemColourId: id().nullish(),
          quantity: z.string().trim().min(1).max(20),
          uom: uom.optional(),
          hideCount: z.number().int().min(1).max(UNPLANNED_LIMITS.hides).nullish(),
          note: word(UNPLANNED_LIMITS.text),
          hideAreas: z.array(quantity()).max(UNPLANNED_LIMITS.hides).optional(),
          locationId: id().nullish(),
          theirLot: word(RECEIPT_LIMITS.code),
        }),
      )
      .min(1)
      .max(UNPLANNED_LIMITS.lines),
  }),
  response: {
    201: output({
      receipt: output({ id: id(), number: z.string() }),
      inStock: z.boolean(),
      /** Aside: where. */
      waitsAt: z.string().nullable(),
      /** Aside: who names the order or sends them back; null: nobody could be asked, it waits on the list. */
      buyer: z.string().nullable(),
      made: output({ supplier: z.boolean(), materials: z.array(z.string()) }),
      places: z.array(z.string()),
      hides: z.number().int(),
      /** What waits for a test or a certificate before anybody can use it. */
      waitsCheck: z.array(z.string()),
      tags: output({ printing: z.number().int(), printer: z.string().nullable() }),
    }),
  },
})
