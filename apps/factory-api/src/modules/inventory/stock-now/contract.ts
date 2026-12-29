import { z } from 'zod'
import { coverFields } from '../../planning/readiness/cover-contract'
import { businessDate, defineContract, id, input, instant, output, overrideField, quantity } from '@nexus/factory-domain/core/contracts'
import { ITEM_TRACKINGS } from '@nexus/factory-domain/inventory/ledger/moves'
import { ACT_KINDS, NO_BACK } from '@nexus/factory-domain/inventory/stock-now/acts'
import { COUNT_NOW } from '@nexus/factory-domain/inventory/stock-now/count'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { HOLD_WHYS, STOCK_GROUPS } from '@nexus/factory-domain/inventory/stock-now/rows'
import { UOMS } from '@nexus/factory-domain/product/units/units'

/**
 * The page Stock: where it is, and what is done with it. Quantities are decimal texts in the material's base unit. NOTHING here is money, for
 * nobody: no field of these answers says a price or a value.
 */

const decimal = z.string()
const uom = z.enum(UOMS)
const word = (max: number) => z.string().trim().max(max).nullish()
const site = output({ id: id(), code: z.string(), name: z.string() })
const place = output({ id: id(), code: z.string(), name: z.string() })
const colour = output({ id: id(), name: z.string() })
const bothWords = output({ it: z.string(), en: z.string() })
const hold = output({ why: z.enum(HOLD_WHYS), /** A quality hold's reason. */ words: bothWords.nullable(), /** What somebody wrote about it. */ note: z.string().nullable() })
const material = output({ id: id(), code: z.string(), name: z.string(), kind: z.string(), baseUom: uom, tracking: z.enum(ITEM_TRACKINGS) })

/** What stands behind a missing thing (planning/readiness/cover), and whether the buyer has it on the list. */
const cover = output({
  ...coverFields,
  buyer: output({ /** The app counted it for the orders. */ counted: z.boolean(), askedBy: z.array(z.string()) }).nullable(),
}).nullable()

// ---- the list ----------------------------------------------------------------------------------------------------------------------

const beyond = z.discriminatedUnion('kind', [
  output({ kind: z.literal('HIDE'), id: id(), code: z.string(), name: z.string(), quantity: decimal, uom, place: output({ code: z.string(), name: z.string() }).nullable() }),
  output({ kind: z.literal('BASKET'), id: id(), name: z.string(), what: z.string(), size: z.string(), orderId: id().nullable(), orderNumber: z.string().nullable(), customer: z.string().nullable(), where: bothWords.nullable(), ready: z.boolean(), since: instant().nullable() }),
  output({ kind: z.literal('BOX'), id: id(), number: z.string(), customer: z.string(), orderNumber: z.string(), boxes: z.number().int(), status: z.string(), left: instant().nullable(), carrier: z.string().nullable() }),
])

export const nowContract = defineContract({
  querystring: input({ siteId: id().optional(), q: z.string().trim().max(80).optional() }),
  response: {
    200: output({
      asOf: instant(),
      sites: z.array(site),
      rows: z.array(
        output({
          key: z.string(),
          siteId: id(),
          siteCode: z.string(),
          item: material,
          colour: colour.nullable(),
          group: z.enum(STOCK_GROUPS),
          supplier: z.string().nullable(),
          /** A customer's own material. */
          owner: z.string().nullable(),
          hold: hold.nullable(),
          /** Where most of it lies; null: none is here. */
          place: place.nullable(),
          places: z.number().int(),
          there: decimal,
          /** Ours too, but outside the house: at a workshop, on a lorry. */
          away: decimal.nullable(),
          hides: z.number().int().nullable(),
          lots: z.number().int(),
          lot: output({ id: id(), code: z.string() }).nullable(),
          /** Null: it is on hold, a customer's own, finished pieces, or a thing that is not counted for orders (planning/counted). */
          forOrders: decimal.nullable(),
          missing: decimal.nullable(),
          cover,
          free: decimal.nullable(),
          firstShort: output({ orderId: id(), orderNumber: z.string(), day: businessDate() }).nullable(),
          /** Finished pieces: the orders they were made for. */
          madeFor: z.array(output({ orderId: id(), number: z.string(), customer: z.string() })),
        }),
      ),
      counts: output({ missing: z.number().int(), hold: z.number().int() }),
      /** With a search: a hide, a basket, a box that carries the word. */
      beyond: z.array(beyond),
    }),
  },
})

// ---- the acts ----------------------------------------------------------------------------------------------------------------------

const act = output({
  /** Any of its moves names it. */
  id: id(),
  kind: z.enum(ACT_KINDS),
  /** It is itself a way back. */
  isBack: z.boolean(),
  siteId: id(),
  at: instant(),
  /** Null: the app did it, or the plant keeps the floor's names back. */
  by: z.string().nullable(),
  moves: z.number().int(),
  /** Signed for the stock of the site: more or less; a move inside it by what moved. */
  things: z.array(output({ name: z.string(), colour: z.string().nullable(), uom, quantity: decimal, hides: z.number().int().nullable() })),
  moreThings: z.number().int(),
  from: z.array(z.string()),
  to: z.array(z.string()),
  orders: z.array(output({ id: id(), number: z.string() })),
  workOrders: z.array(z.string()),
  count: output({ id: id(), number: z.string(), place: z.string().nullable(), /** Who counted it; `by` is who wrote it into the stock. */ countedBy: z.array(z.string()) }).nullable(),
  receipt: output({ id: id(), number: z.string(), supplier: z.string() }).nullable(),
  note: z.string().nullable(),
  back: z.discriminatedUnion('way', [output({ way: z.literal('PRESS'), second: z.literal(true).optional() }), output({ way: z.literal('DELIVERY') }), output({ way: z.literal('NONE'), why: z.enum(NO_BACK) })]),
})

export const historyContract = defineContract({
  querystring: input({ siteId: id().optional(), itemId: id().optional(), itemColourId: z.union([id(), z.literal('none')]).optional(), kind: z.enum(ACT_KINDS).optional(), q: z.string().trim().max(80).optional(), cursor: id().optional(), limit: z.coerce.number().int().min(1).max(100).default(40) }),
  response: { 200: output({ acts: z.array(act), next: id().nullable() }) },
})

export const backContract = defineContract({
  params: input({ moveId: id() }),
  body: input({ note: word(300) }),
  response: { 200: output({ actId: id(), kind: z.enum(ACT_KINDS), moves: z.number().int(), count: output({ id: id(), number: z.string() }).nullable(), /** It waits for a second person: the count that asks for it. */ waits: output({ id: id(), number: z.string() }).nullable() }) },
})

// ---- one material ------------------------------------------------------------------------------------------------------------------

export const itemContract = defineContract({
  querystring: input({ siteId: id(), itemId: id(), itemColourId: id().optional() }),
  response: {
    200: output({
      asOf: instant(),
      site: output({ id: id(), companyId: id(), code: z.string(), name: z.string() }),
      item: material,
      colour: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
      supplier: output({ id: id(), name: z.string(), usualDays: z.number().int().nullable() }).nullable(),
      /** What was ordered the last time. */
      usualOrder: output({ quantity: decimal, uom }).nullable(),
      /** The number that is wanted always. */
      always: decimal.nullable(),
      numbers: output({ there: decimal, onHold: decimal, ofCustomers: decimal, /** Outside the house. */ away: decimal, forOrders: decimal.nullable(), missing: decimal.nullable(), free: decimal.nullable(), /** Of the usable, in rolls with their own tags: "Give to an order…" does not take those. */ inRolls: decimal }),
      cover,
      short: output({
        orderId: id(),
        orderNumber: z.string(),
        day: businessDate(),
        /** The step of the work that takes it, when the list of materials names one. */
        step: z.string().nullable(),
        missing: decimal,
        comesOn: businessDate().nullable(),
        arrivals: z.array(output({ purchaseOrderNumber: z.string().nullable(), day: businessDate().nullable(), quantity: decimal, overdue: z.boolean(), draft: z.boolean() })),
      }).nullable(),
      /** The oldest lot first. */
      lying: z.array(
        output({
          place: output({ id: id(), code: z.string(), name: z.string(), blocked: z.boolean(), forHold: z.boolean(), away: z.boolean() }),
          lot: output({ id: id(), code: z.string(), receivedAt: instant().nullable(), supplier: z.string().nullable() }).nullable(),
          hide: output({ id: id(), code: z.string() }).nullable(),
          owner: z.string().nullable(),
          hold: hold.nullable(),
          /** Its lot lies in rolls with their own tags. */
          inRolls: z.boolean(),
          quantity: decimal,
        }),
      ),
      /** The orders that may get some now, what still needs it first. */
      needs: z.array(output({ orderId: id().nullable(), workOrderId: id().nullable(), number: z.string(), customer: z.string().nullable(), needs: decimal, day: businessDate().nullable(), workOrders: z.array(z.string()) })),
      acts: z.array(act),
      may: output({ give: z.boolean(), over: z.boolean(), move: z.boolean(), count: z.boolean() }),
    }),
  },
})

export const placesContract = defineContract({
  querystring: input({ siteId: id() }),
  response: { 200: output({ places: z.array(output({ id: id(), code: z.string(), name: z.string(), label: z.string().nullable(), forHold: z.boolean(), forFinished: z.boolean(), blocked: z.boolean() })) }) },
})

// ---- give, move, count -------------------------------------------------------------------------------------------------------------

export const giveContract = defineContract({
  body: input({ siteId: id(), itemId: id(), itemColourId: id().nullish(), orderId: id().nullish(), workOrderId: id().nullish(), quantity: quantity().nullish(), hideIds: z.array(id()).max(100).nullish(), /** More than the order needs: why. */ overReason: word(300), /** Hides of another shade than the order has: why. */ shadeReason: word(300) }),
  response: { 201: output({ actId: id(), given: decimal, over: decimal, uom, hides: z.number().int(), workOrders: z.array(z.string()) }) },
})

const givenName = { itemId: id(), itemColourId: id().nullable(), name: z.string(), colour: z.string().nullable(), uom }
/** What went to a work without a person choosing, and what was left out and why (./for-work). */
export const givenLine = output({ ...givenName, quantity: decimal, /** Leather kept hide by hide: how many. */ hides: z.number().int(), hideCodes: z.array(z.string()), lots: z.array(z.string()), places: z.array(z.string()), /** Needed, and not in the stock's books. */ short: decimal })
export const leftOutLine = output({ ...givenName, why: z.enum([...LEFT_OUT, 'BY_HAND']), needs: decimal, here: decimal })

export const giveAllContract = defineContract({
  params: input({ workOrderId: id() }),
  body: input({}).nullish(),
  response: { 201: output({ /** Its one way back; null: nothing went. */ actId: id().nullable(), given: z.array(givenLine), leftOut: z.array(leftOutLine), /** The work had all it needs before the press. */ nothing: z.boolean() }) },
})

/** What waits at a place, when it matters which garment leaves it. */
export const whichContract = defineContract({
  querystring: input({ siteId: id(), itemId: id(), locationId: id() }),
  response: {
    200: output({
      /** More than one could be meant, and it matters which one leaves. */
      asks: z.boolean(),
      pieces: z.number().int(),
      garments: z.array(output({ moveId: id(), atMost: z.number().int(), number: z.string().nullable(), since: instant(), came: z.enum(['RETURN', 'PARCEL', 'HAND']), /** The return or the shipment, for who may see it. */ paper: z.string().nullable() })),
    }),
  },
})

export const moveContract = defineContract({
  body: input({
    siteId: id(),
    itemId: id(),
    itemColourId: id().nullish(),
    fromLocationId: id(),
    toLocationId: id().nullish(),
    /** Its code or its label, typed or scanned. */
    toPlace: z.string().trim().max(80).nullish(),
    quantity: quantity().nullish(),
    hideIds: z.array(id()).max(500).nullish(),
    lotId: id().nullish(),
    onHold: z.boolean().optional(),
    /** Finished garments that wait for Quality: which of them, by the move that brought each. */
    which: z.array(input({ moveId: id(), quantity: z.number().int().min(1).max(10_000) })).max(200).nullish(),
    note: word(300),
    override: overrideField().optional(),
  }),
  response: { 201: output({ actId: id(), moved: decimal, hides: z.number().int().nullable(), to: place }) },
})

export const countWindowContract = defineContract({
  querystring: input({ siteId: id(), locationId: id().optional(), itemId: id().optional(), itemColourId: z.union([id(), z.literal('none')]).optional() }),
  response: {
    200: output({
      site,
      place: place.nullable(),
      item: output({ id: id(), name: z.string(), colour: z.string().nullable() }).nullable(),
      lines: z.array(
        output({
          locationId: id(),
          place: z.string(),
          item: output({ id: id(), code: z.string(), name: z.string(), kind: z.string(), baseUom: uom }),
          colour: colour.nullable(),
          lot: output({ id: id(), code: z.string() }).nullable(),
          hide: output({ id: id(), code: z.string() }).nullable(),
          /** Whose it is, when a customer gave it. */
          owner: z.string().nullable(),
          onHold: z.boolean(),
          says: decimal,
        }),
      ),
      tooMany: z.boolean(),
      countedBy: z.array(z.string()),
      mayCorrect: z.boolean(),
    }),
  },
})

const countLine = input({ locationId: id(), itemId: id(), itemColourId: id().nullish(), lotId: id().nullish(), hideId: id().nullish(), /** What the window said lies there. */ says: decimal, counted: decimal })
export const countContract = defineContract({
  body: input({ siteId: id(), locationId: id().nullish(), itemId: id().nullish(), itemColourId: id().nullish(), /** The material without a colour (left out: every colour of it). */ noColour: z.boolean().optional(), lines: z.array(countLine).min(1).max(COUNT_NOW.lines), note: word(COUNT_NOW.note) }),
  response: {
    201: output({
      count: output({ id: id(), number: z.string() }),
      lines: z.number().int(),
      differences: z.number().int(),
      /** The stock is not corrected yet: a second person says yes first, or a person who may correct the stock. */
      waits: z.enum(['SECOND_PERSON', 'CORRECTION']).nullable(),
      actId: id().nullable(),
    }),
  },
})
