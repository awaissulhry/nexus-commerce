import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { DOOR_KINDS } from '@nexus/factory-domain/inventory/deliveries/own'
import { NOTE_LIMITS, NOTE_STATUSES } from '@nexus/factory-domain/inventory/deliveries/note'
import { quantityOf } from '@nexus/factory-domain/inventory/unplanned/rules'
import { UOMS } from '@nexus/factory-domain/product/units/units'

/** "Written at the door" (door-notes): what was written, by whom, what became of it. Nothing here is money, and nothing is stock. */
const uom = z.enum(UOMS)
const params = input({ noteId: id() })
const lineView = output({ name: z.string(), itemId: id().nullable(), itemColourId: id().nullable(), kind: z.enum(DOOR_KINDS).nullable(), uom: uom.nullable(), quantity: z.string(), hides: z.number().int().nullable() })
const noteView = output({
  id: id(),
  version: z.number().int(),
  status: z.enum(NOTE_STATUSES),
  site: output({ id: id(), code: z.string(), name: z.string() }),
  supplier: output({ id: id().nullable(), name: z.string() }),
  lines: z.array(lineView),
  paper: z.string().nullable(),
  word: z.string().nullable(),
  writtenAt: instant(),
  /** Who wrote it; null: this reader may not know the worker's name. */
  by: z.string().nullable(),
  mine: z.boolean(),
  endedBy: z.string().nullable(),
  photos: z.array(id()),
  receipt: output({ id: id(), number: z.string() }).nullable(),
  endedAt: instant().nullable(),
  endedWord: z.string().nullable(),
  /** Take the goods in from it; say that it is not ours. */
  may: output({ use: z.boolean(), close: z.boolean() }),
})

export const writeContract = defineContract({
  body: input({
    /** The office's; a phone writes for its own plant. */
    siteId: id().optional(),
    supplierName: z.string().trim().min(1).max(NOTE_LIMITS.name),
    supplierId: id().nullish(),
    lines: z
      .array(
        input({
          name: z.string().trim().min(1).max(NOTE_LIMITS.name),
          itemId: id().nullish(),
          itemColourId: id().nullish(),
          kind: z.enum(DOOR_KINDS).nullish(),
          uom: uom.nullish(),
          quantity: z.string().trim().refine((value) => quantityOf(value) !== null, 'A quantity above 0, at most 4 decimals.'),
          hides: z.number().int().min(1).max(NOTE_LIMITS.hides).nullish(),
        }),
      )
      .min(1)
      .max(NOTE_LIMITS.lines),
    paper: z.string().trim().max(NOTE_LIMITS.paper).nullish(),
    word: z.string().trim().max(NOTE_LIMITS.word).nullish(),
  }),
  response: { 201: output({ note: noteView, /** Who is asked to do something with it; null: nobody could be found, it stands under Deliveries. */ asked: z.string().nullable() }) },
})
export const listContract = defineContract({
  querystring: input({ siteId: id().optional(), /** With what became of the older ones. */ all: z.enum(['true', 'false']).optional() }),
  response: { 200: output({ notes: z.array(noteView) }) },
})
export const oneContract = defineContract({ params, response: { 200: output({ note: noteView }) } })
export const closeContract = defineContract({ params, body: input({ version: z.number().int().min(1), word: z.string().trim().min(1).max(NOTE_LIMITS.word) }), response: { 200: output({ note: noteView }) } })
export const backContract = defineContract({ params, body: input({ version: z.number().int().min(1) }), response: { 200: output({ note: noteView }) } })
