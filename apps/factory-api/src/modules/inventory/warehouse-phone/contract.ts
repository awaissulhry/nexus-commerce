import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, quantity } from '@nexus/factory-domain/core/contracts'
import { NOT_GOOD_FAULTS } from '@nexus/factory-domain/inventory/deliveries/came'
import { departmentView } from '../../production/baskets/contract'
import { taskView } from '../tasks/contract'

/** The warehouse's home on a phone. Quantities are decimal text in the material's base unit; no money, no customer. */

const thing = output({ itemId: id(), name: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.string() })

export const giveRow = output({
  workOrderId: id(),
  number: z.string(),
  product: z.string(),
  pieces: z.number().int(),
  /** The basket's own name, when the work is one basket. */
  basket: z.string().nullable(),
  /** Where the first of its baskets is now: the place to bring it to; null: it is not on the way yet. */
  to: departmentView.nullable(),
  due: businessDate().nullable(),
  /** The materials that still wait to be given. */
  things: z.number().int(),
  /** What cannot be given now, by name. */
  missing: z.array(thing.extend({ /** Some of it is here and waits for Quality's yes. */ waitsForQuality: z.boolean() })),
  nothingHere: z.boolean(),
})

/** A worker's call for material: only read here. To answer it is a right of its own. */
export const callRow = output({
  id: id(),
  /** Where the material is needed, in the reader's words; `department`: the same as a chip, when it is one. */
  place: z.string(),
  department: departmentView.nullable(),
  reason: z.string().nullable(),
  words: z.string().nullable(),
  quantity: z.string().nullable(),
  sentAt: instant(),
  minutes: z.number().int(),
  coming: z.boolean(),
  basket: z.string().nullable(),
  /** The open work it is about: "Give it" opens it; null: nobody said which. */
  workOrderId: id().nullable(),
  /** Material that went to that work after the call. */
  givenAt: instant().nullable(),
})

const delivery = output({ id: id(), number: z.string(), supplier: z.string(), due: businessDate().nullable(), late: z.boolean(), things: z.number().int(), startedBefore: z.boolean() })

const transferRows = output({
  rows: z.array(output({ id: id(), number: z.string(), plant: z.string(), things: z.number().int(), first: z.string(), packages: z.number().int().nullable(), due: businessDate().nullable(), late: z.boolean(), startedBefore: z.boolean() })),
  more: z.number().int(),
})

export const PARTS = ['calls', 'give', 'comesIn', 'comesBack', 'putAway', 'send', 'count', 'transfers'] as const

export const homeContract = defineContract({
  response: {
    200: output({
      asOf: instant(),
      today: businessDate(),
      calls: z.array(callRow).nullable(),
      give: output({ rows: z.array(giveRow), more: z.number().int() }).nullable(),
      /** Expected today or before; `later`: how many come on another day. */
      /** `customers`: what a customer gives for its own order, by the order's number; never who the customer is. */
      comesIn: output({ rows: z.array(delivery), later: z.number().int(), customers: z.array(output({ id: id(), number: z.string(), things: z.number().int(), first: z.string() })), customersMore: z.number().int() }).nullable(),
      putAway: output({ tasks: z.array(taskView), more: z.boolean() }).nullable(),
      send: output({ boxes: z.number().int(), more: z.boolean() }).nullable(),
      count: output({ places: z.array(output({ countId: id(), number: z.string(), locationId: id(), code: z.string(), name: z.string(), things: z.number().int() })), more: z.number().int() }).nullable(),
      /** Pallets between our plants: on their way here, and ready to leave (their paper is made). */
      transfers: output({ comes: transferRows, goes: transferRows }).nullable(),
      /** Parts that could not be read now: the phone says so and never "nothing to do". */
      /** Boxes a customer sends back that the site expects; the grading is the office's. */
      comesBack: z.number().int().nullable(),
      unread: z.array(z.enum(PARTS)),
    }),
  },
})

export const placeReadContract = defineContract({ response: { 200: output({ atWarehouse: z.boolean(), lastTime: z.boolean() }) } })
export const placeContract = defineContract({ body: input({}), response: { 200: output({ atWarehouse: z.literal(true) }) } })

// ---- a delivery at the door ------------------------------------------------------------------------------------------------------------

const orderParams = input({ orderId: id() })
export const deliveryContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      order: output({ id: id(), number: z.string(), version: z.number().int(), supplier: z.string(), due: businessDate().nullable() }),
      /** It takes no goods now (closed, not sent, all here already): the phone says so and shows no button. */
      closed: z.boolean(),
      lines: z.array(
        output({
          id: id(),
          name: z.string(),
          colour: z.string().nullable(),
          /** HIDE: counted hide by hide, `open` is the area; else `open` is how many, in the order's own unit. */
          tracking: z.string(),
          uom: z.string(),
          ordered: z.string(),
          open: z.string(),
          /** Leather: how many hides the order speaks of; null: it does not say. */
          hides: z.number().int().nullable(),
          /** It waits for a test or a paper after it came: it goes to the hold place by itself. */
          waits: z.boolean(),
        }),
      ),
    }),
  },
})

const takenIn = output({
  receiptId: id(),
  number: z.string(),
  things: z.number().int(),
  /** What lies at the door now and waits for its shelf. */
  atDoor: z.number().int(),
  /** What waits for its test or its paper: it is at the hold place already, by itself. */
  waiting: output({ things: z.number().int(), place: z.string() }).nullable(),
  onHold: z.array(output({ name: z.string(), quantity: z.string(), uom: z.string(), place: z.string() })),
  /** What has no label of its own: the books say it lies there already, so that is where to put it. */
  placed: z.array(output({ name: z.string(), quantity: z.string(), uom: z.string(), place: z.string() })),
  /** What got a number and no label that prints: the number is written on it, or nobody can put it away by its scan. */
  toMark: z.array(output({ name: z.string(), code: z.string(), place: z.string().nullable() })),
  /** What the order still waits for after this. */
  missing: z.array(output({ name: z.string(), quantity: z.string(), uom: z.string() })),
  /** What is not good stands on the receipt with its fault: the office has it. False: it was not written, so the phone tells it. */
  faultsWritten: z.boolean(),
  /** Labels sent to the site's label printer; null: it has none. */
  labels: z.number().int().nullable(),
  undoSeconds: z.number().int(),
})

export const takeInContract = defineContract({
  params: orderParams,
  body: input({
    version: z.number().int().min(1),
    lines: z
      .array(
        input({
          purchaseOrderLineId: id(),
          came: quantity().optional(),
          /** Leather: how many hides, and the area of all of them. */
          sum: input({ area: quantity(), hides: z.number().int().min(1).max(200) }).optional(),
          notGood: input({ fault: z.enum(NOT_GOOD_FAULTS), quantity: quantity(), word: z.string().trim().max(200).nullish() }).optional(),
        }),
      )
      .min(1)
      .max(200),
  }),
  response: {
    201: takenIn,
  },
})

export const deliveryBackContract = defineContract({ params: input({ receiptId: id() }), body: input({}), response: { 200: output({
    receiptId: id(),
    number: z.string(),
    /** The bad delivery the supplier heard of already, by its number: it stays, and a person of the office closes it. */
    supplierKnows: z.string().nullable(),
  }) } })

const customerLine = z.string().trim().min(3).max(120)
export const customerGoodsContract = defineContract({
  params: orderParams,
  response: { 200: output({ order: output({ id: id(), number: z.string(), version: z.number().int() }), closed: z.boolean(), /** What the office has to take in: it is not kept by lots, so no lot says whose it is. */ forOffice: z.array(z.string()), lines: z.array(output({ id: z.string(), name: z.string(), colour: z.string().nullable(), uom: z.string(), ordered: z.string(), open: z.string() })) }) },
})
export const takeCustomerGoodsInContract = defineContract({
  params: orderParams,
  body: input({ version: z.number().int().min(0), lines: z.array(input({ id: customerLine, came: z.string().regex(/^\d{1,9}(\.\d{1,4})?$/) })).min(1).max(100) }),
  response: { 201: takenIn },
})

const hideParams = input({ hideId: id() })
export const holeContract = defineContract({ params: hideParams, response: { 200: output({ hideId: id(), code: z.string(), defects: z.string().nullable(), undoSeconds: z.number().int() }) } })
export const holeBackContract = defineContract({ params: hideParams, response: { 200: output({ hideId: id(), code: z.string(), defects: z.string().nullable() }) } })

// ---- a pallet between our plants ---------------------------------------------------------------------------------------------------------

const transferParams = input({ transferId: id() })
export const transferContract = defineContract({
  params: transferParams,
  response: {
    200: output({
      transfer: output({ id: id(), number: z.string(), version: z.number().int(), side: z.enum(['COMES', 'GOES']), plant: z.string(), /** The number of its paper. */ paper: z.string().nullable(), packages: z.number().int().nullable(), due: businessDate().nullable() }),
      closed: z.boolean(),
      /** `code`: the label on it now. `shelf`: only where it lies in this plant. */
      lines: z.array(output({ id: id(), name: z.string(), colour: z.string().nullable(), uom: z.string(), quantity: z.string(), hide: z.boolean(), code: z.string().nullable(), shelf: z.string().nullable() })),
    }),
  },
})
const versionBody = input({ version: z.number().int().min(1) })
const said = output({ transferId: id(), number: z.string() })
export const leftContract = defineContract({ params: transferParams, body: versionBody, response: { 200: output({ transferId: id(), number: z.string(), plant: z.string(), undoSeconds: z.number().int() }) } })
export const cameContract = defineContract({
  params: transferParams,
  body: input({ version: z.number().int().min(1), less: z.array(input({ id: id(), came: z.string().regex(/^\d{1,9}(\.\d{1,4})?$/) })).max(200) }),
  response: {
    200: output({
      transferId: id(),
      number: z.string(),
      things: z.number().int(),
      toMark: z.array(output({ name: z.string(), code: z.string(), place: z.string().nullable(), /** The label it came with. */ old: z.string().nullable() })),
      placed: z.array(output({ name: z.string(), quantity: z.string(), uom: z.string(), place: z.string() })),
      missing: z.array(output({ name: z.string(), quantity: z.string(), uom: z.string() })),
      labels: z.number().int().nullable(),
      undoSeconds: z.number().int(),
    }),
  },
})
export const transferBackContract = defineContract({ params: transferParams, body: input({}), response: { 200: said } })

// ---- a customer's return at the door -------------------------------------------------------------------------------------------------------

const returnParams = input({ returnId: id() })
/** By the customer's own number and what is in it: never by the customer's name. */
const returnCard = output({ id: id(), number: z.string(), customerRef: z.string().nullable(), first: z.string(), things: z.number().int(), pieces: z.number().int(), due: businessDate().nullable(), late: z.boolean(), cameBefore: z.boolean() })
export const returnsContract = defineContract({ querystring: input({ code: z.string().trim().min(1).max(60).optional() }), response: { 200: output({ returns: z.array(returnCard), more: z.number().int() }) } })
export const goodsHereContract = defineContract({
  params: returnParams,
  body: input({ version: z.number().int().min(1), parcels: z.number().int().min(1).max(99), parcelCondition: z.enum(['INTACT', 'DAMAGED', 'OPENED']), lines: z.array(input({ lineId: id(), quantity: z.number().int().min(1).max(100_000) })).min(1).max(200) }),
  response: { 201: output({ returnId: id(), number: z.string(), receiptId: id(), pieces: z.number().int(), /** Pieces of it that still come. */ missing: z.number().int(), place: output({ id: id(), code: z.string(), name: z.string() }).nullable(), undoSeconds: z.number().int() }) },
})
export const goodsNotHereContract = defineContract({ params: returnParams, body: input({ receiptId: id() }), response: { 200: output({ returnId: id() }) } })
