import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { BOX_WAYS, OPEN_AGAIN_REFUSALS, PAPERS_MISSING } from '@nexus/factory-domain/shipping/packing/phone'
import { fileView, presignedView } from '../../../platform/files/contract'
import { floorFileView } from '../../../platform/files/floor-view'
import { benchSchema, boxSize } from '../cartons/contract'
import { statusSchema } from '../views'

/**
 * Packing on the phone. The customer is its CODE. No name, no address, no price and no order number is in any answer here (a test reads
 * the whole answer for them).
 */

const picture = output({ fileId: id(), src: z.string(), expiresAt: instant().nullable() })

/** One kind of piece in the box: a colour and size of one order line. `size` null: made to measure. */
const piece = output({ cellId: id(), name: z.string(), colour: z.string(), size: z.string().nullable(), quantity: z.number().int(), packed: z.number().int(), picture: picture.nullable() })

/** Who can do what the packer may not, by name: the first one, and how many more. Null: nobody holds the right. */
const person = output({ name: z.string(), others: z.number().int() })

const paper = output({
  /** What is missing for the law; the box cannot leave before it is there. */
  missing: z.array(z.enum(PAPERS_MISSING)),
  who: person.nullable(),
  /** Who has the open task to make it (the app asks when the box is full, or the office did): their name. */
  asked: z.string().nullable(),
})

const row = {
  /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose is left out (quality/final/named-answer.ts). */
  onlyNamed: z.boolean().optional(),
  shipmentId: id(),
  number: z.string(),
  status: statusSchema,
  customer: z.string(),
  /** The package the customer asked for: its own number. Null: the office planned it. */
  package: output({ id: id(), seq: z.number().int().nullable() }).nullable(),
  courier: z.string().nullable(),
  way: z.enum(BOX_WAYS),
  day: businessDate().nullable(),
  pieces: z.number().int(),
  packed: z.number().int(),
  boxes: z.number().int(),
  /** Pieces of the package that are not ready: they join when quality releases them (agreed with the customer). */
  waits: output({ quantity: z.number().int(), until: businessDate().nullable() }).nullable(),
  /** The hold in force (its reason code), or null. */
  hold: z.string().nullable(),
  packer: output({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean(), since: instant() }).nullable(),
  paper: paper.nullable(),
  /** The numbers of its closed boxes whose label is not printed, not good any more, or never came out: they print before the box leaves. */
  labelsDue: z.array(z.number().int()),
  contents: z.array(piece),
}

const boxRow = output(row)
export type PhoneBoxRow = z.infer<typeof boxRow>

export const phoneHomeContract = defineContract({
  /** `at=home`: for a home page. At packing: every box. A device that stands nowhere (no station, no department said): how many wait and the first
   *  few. At another department: nothing. */
  querystring: input({ at: z.enum(['home']).optional() }),
  response: {
    200: output({
      today: businessDate(),
      /** The phone or tablet stands at a packing department now. */
      here: z.boolean(),
      /** To pack, the first to leave first. */
      toPack: z.array(boxRow),
      /** Boxes to pack in all. */
      waiting: z.number().int(),
      /** Packed, still here: they wait for the driver. */
      packed: z.array(boxRow),
      /** More boxes than are listed. */
      more: z.boolean(),
    }),
  },
})

const params = input({ shipmentId: id() })

const oneBoxShape = {
  today: businessDate(),
  box: output({
    ...row,
    /** The baskets of each kind of piece: where to look, and which lie in which box (`box`: its number; null: not in a box). */
    baskets: z.array(output({ cellId: id(), code: z.string(), quantity: z.number().int(), box: z.number().int().nullable() })),
    /** Pieces it still needs that lie in no basket with a card and have no label of their own: they go in from the list (`code`: their batch). */
    noCard: z.array(output({ cellId: id(), code: z.string(), quantity: z.number().int() })),
    /** A piece in it still needs its hang tag, its paper for the user and its bag said: "Close and print" says it for all. */
    points: z.boolean(),
    /** What the office does after the packer: who prints the delivery note (null: none is needed), who sends the box. */
    note: output({ needed: z.boolean(), number: z.string().nullable(), printable: z.boolean(), who: person.nullable() }),
    sends: person.nullable(),
    /** The number on the courier's sticker: the one on the shipment now, and whether the phone may scan one (by courier, no bought label). */
    courierNumber: output({ value: z.string().nullable(), scannable: z.boolean() }),
    /** The courier's own labels the office bought: how many boxes have one, whether they are labels of the test mode, whether they print here. */
    courierLabels: output({ boxes: z.number().int(), test: z.boolean(), printable: z.boolean() }).nullable(),
    photos: z.number().int(),
    /** The newest photo of the reader's own that they can still take back. */
    lastPhoto: output({ id: id() }).nullable(),
    /** Box sizes typed for the last boxes that are no box type of the company: one tap for the next. */
    typedSizes: z.array(output({ lengthCm: z.string(), widthCm: z.string(), heightCm: z.string() })),
    /** Why a closed box does not open again now; null: it opens. */
    openAgain: z.enum(OPEN_AGAIN_REFUSALS).nullable(),
  }),
  bench: benchSchema,
}
const oneBox = output(oneBoxShape)
export const phoneBoxContract = defineContract({ params, response: { 200: oneBox } })
export type PhoneBox = z.infer<typeof oneBox>

const boxParams = input({ shipmentId: id(), boxId: id() })

export const closeBoxContract = defineContract({
  params: boxParams,
  /** The box: one of the company's types, or its own size typed; neither only while the company has no box types. */
  body: input({ grossWeightKg: z.string().trim().min(1).max(24), packagingTypeId: id().optional(), size: boxSize.optional() }),
  response: {
    200: output({
      closed: output({ boxId: id(), box: z.number().int(), boxes: z.number().int(), pieces: z.number().int(), overweight: z.boolean() }),
      /** Its label's print job first; then the labels of earlier boxes that printed again because the number of boxes changed. `problem`: the code of
       *  why nothing was printed (no printer, or one that takes no jobs): the phone words it. */
      label: output({ printed: z.boolean(), jobs: z.array(output({ jobId: id(), boxId: id() })), problem: z.string().nullable() }),
      /** The baskets whose step Packing ended with it, and those where it could not (each with why). */
      baskets: output({ finished: z.number().int(), open: z.array(output({ code: z.string(), words: z.string() })) }),
      packed: z.boolean(),
      /** Every piece is in and closed, and still it is not packed: why. */
      problem: z.string().nullable(),
      ...oneBoxShape,
    }),
  },
})

export const openAgainContract = defineContract({ params: boxParams, body: input({}), response: { 200: oneBox } })

/** The sticker as the camera reads it. */
export const courierNumberContract = defineContract({ params, body: input({ code: z.string().min(1).max(200) }), response: { 200: oneBox } })

export const announceBoxPhotoContract = defineContract({
  params,
  body: input({
    originalName: z.string().trim().min(1).max(200),
    contentType: z.string().trim().regex(/^image\//i, 'A photo of the box is a picture.'),
    sizeBytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Expected a SHA-256 in lower-case hexadecimal.'),
  }),
  response: { 201: output({ file: fileView, upload: presignedView, reminder: output({ code: z.string(), it: z.string(), en: z.string() }) }) },
})
/** Who took a photo takes it back within the hour. */
export const takeBackBoxPhotoContract = defineContract({ params: input({ shipmentId: id(), fileId: id() }), response: { 200: output({ photos: z.number().int() }) } })
export const completeBoxPhotoContract = defineContract({ params: input({ shipmentId: id(), fileId: id() }), response: { 200: output({ file: floorFileView, photos: z.number().int() }) } })
