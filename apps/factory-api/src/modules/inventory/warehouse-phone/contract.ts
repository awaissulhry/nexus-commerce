import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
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
  missing: z.array(thing),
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

export const PARTS = ['calls', 'give', 'comesIn', 'putAway', 'send', 'count'] as const

export const homeContract = defineContract({
  response: {
    200: output({
      asOf: instant(),
      today: businessDate(),
      calls: z.array(callRow).nullable(),
      give: output({ rows: z.array(giveRow), more: z.number().int() }).nullable(),
      /** Expected today or before; `later`: how many come on another day. */
      comesIn: output({ rows: z.array(delivery), later: z.number().int() }).nullable(),
      putAway: output({ tasks: z.array(taskView), more: z.boolean() }).nullable(),
      send: output({ boxes: z.number().int(), more: z.boolean() }).nullable(),
      count: output({ places: z.array(output({ countId: id(), number: z.string(), locationId: id(), code: z.string(), name: z.string(), things: z.number().int() })), more: z.number().int() }).nullable(),
      /** Parts that could not be read now: the phone says so and never "nothing to do". */
      unread: z.array(z.enum(PARTS)),
    }),
  },
})

export const placeReadContract = defineContract({ response: { 200: output({ atWarehouse: z.boolean() }) } })
export const placeContract = defineContract({ body: input({}), response: { 200: output({ atWarehouse: z.literal(true) }) } })
