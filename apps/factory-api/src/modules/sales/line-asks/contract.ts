import { z } from 'zod'
import { bothWords, defineContract, id, input, instant, output, overrideField, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { EXTRA_OUTCOMES } from '@nexus/factory-domain/order-apply/rules'
import { picksBody } from '@nexus/factory-domain/sales/configurator/contracts'
import { ASK_MISSING, LINE_ASK_ROW_CODES, LINE_ASK_STATUSES, MAX_REFUSE_REASON } from '@nexus/factory-domain/sales/line-asks/rules'
import { MAX_REASON } from '@nexus/factory-domain/sales/orders/orders'
import { DRAFT_FILE_PARTS } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { GRID_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { OTHER_PRODUCT_KINDS } from '@nexus/factory-domain/sales/other-products/rules'
import { LINE_KINDS, ORDERING_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { MAX_SIZE_QUANTITY, MAX_TEXT } from '@nexus/factory-domain/sales/quotes/quotes'
import { followedView } from '../../production/work-order-changes/contract'
import { closeProductView, newColourInput, newProductInput, newProductsInput } from '../other-products/fields'
import { addressesRead, addressShown, gridRowInput } from '../portal-ordering/contract'
import { lineShipToView } from '../portal-ordering/grid-schemas'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan 2026-12-17 O1, N10): the new lines a customer asks for after Confirm. No answer of these
 * routes holds a price; the office's confirm takes one (the price grain: the factory price typed for the line).
 */
const words = output({ it: z.string(), en: z.string() })
const named = output({ id: id(), code: z.string(), name: z.string() })
const version = z.number().int().min(1)
const issue = output({ path: z.string(), message: z.string(), words: bothWords().optional() })

const fileSide = output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() })
const askFileFields = {
  id: id(),
  /** The ask it was added to (an ask made "again" shows the earlier one's files too). */
  askId: id(),
  part: z.enum(DRAFT_FILE_PARTS),
  /** null: body data this person may not open (`locked`). */
  originalName: z.string().nullable(),
  kind: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.string(),
  version: z.number().int(),
  createdAt: instant(),
  locked: z.boolean(),
}
export const askFile = output({
  ...askFileFields,
  /** On the lists: who sent it, and what the reader may change on it (session 3's routes …/files/:fileId/…). */
  from: fileSide.optional(),
  canChange: output({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() }).optional(),
})
/** A file taken out (its bytes kept), the last one first: by whom, when, and whether the reader may put it back. */
const removedAskFile = output({ ...askFileFields, removedAt: instant(), removedBy: fileSide, canPutBack: z.boolean() })

/** One new line the customer asks for (one grid row: one product in ONE size). */
const askFields = {
  id: id(),
  /** The grid's own row key it was asked with. */
  clientKey: z.string().nullable(),
  version: z.number().int(),
  status: z.enum(LINE_ASK_STATUSES),
  words,
  kind: z.enum(LINE_KINDS),
  style: named.nullable(),
  colourway: named.nullable(),
  description: z.string().nullable(),
  garmentType: z.string().nullable(),
  colourText: z.string().nullable(),
  size: z.string().nullable(),
  madeToMeasure: z.boolean(),
  pieces: z.number().int().nullable(),
  choices: z.array(output({ topic: z.string(), options: z.array(z.string()), picked: z.string().nullable() })).nullable(),
  note: z.string().nullable(),
  ownValues: z.array(output({ columnId: id(), value: z.union([z.string(), z.number(), z.boolean()]) })),
  shipTo: lineShipToView.nullable(),
  shipToAddressId: id().nullable(),
  againOfId: id().nullable(),
  canAskAgain: z.boolean(),
  /** REFUSED: the factory's words. */
  refuseReason: z.string().nullable(),
  createdAt: instant(),
  answeredAt: instant().nullable(),
  withdrawnAt: instant().nullable(),
  /** CONFIRMED: the order line it became. */
  lineId: id().nullable(),
  /** What its order line still needs before the factory can confirm it. */
  missing: z.array(output({ code: z.enum(ASK_MISSING), words })),
  files: z.array(askFile),
  filesCount: z.number().int(),
  removedFiles: z.array(removedAskFile),
}

const portalAsk = output({ ...askFields, /** This person asked it. */ mine: z.boolean() })
const portalList = {
  asOf: instant(),
  orderId: id(),
  /** Whether the order takes a new line now; why not, in words. */
  newLines: output({ possible: z.boolean(), words: words.nullable() }),
  asks: z.array(portalAsk),
}
const orderParams = input({ orderId: id() })
const askParams = input({ orderId: id(), askId: id() })

export const portalAsksContract = defineContract({ params: orderParams, response: { 200: output(portalList) } })

/** A row of the batch: the draft grid's row without a price, and the ask it changes (absent: a new one, or the ask of its key). */
export const askRowInput = gridRowInput.omit({ lineId: true, lineSize: true, brandUnitPrice: true }).extend({ askId: id().optional(), version: version.optional() })
export const askRowVerdict = z.discriminatedUnion('ok', [
  output({ key: z.string(), ok: z.literal(true), askId: id() }),
  output({ key: z.string(), ok: z.literal(false), askId: id().nullable(), code: z.enum(LINE_ASK_ROW_CODES), words, issues: z.array(issue) }),
])
export const askRowsContract = defineContract({
  params: orderParams,
  body: input({ rows: z.array(askRowInput).min(1).max(GRID_LIMITS.rowsPerWrite) }),
  response: { 200: output({ ...portalList, rows: z.array(askRowVerdict) }) },
})
export const withdrawAskContract = defineContract({ params: askParams, body: input({ version }), response: { 200: output(portalList) } })
export const askAgainContract = defineContract({ params: askParams, body: input({}), response: { 201: output({ ...portalList, /** The new ask. */ askId: id() }) } })

export const announceAskFileContract = defineContract({
  params: askParams,
  body: input({
    /** LOGO (filed as ARTWORK), REFERENCE, SHEET (a measurement sheet, MEASUREMENTS). */
    part: z.enum(DRAFT_FILE_PARTS),
    originalName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  response: { 201: output({ file: askFile, upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }) }) },
})
export const completeAskFileContract = defineContract({ params: input({ orderId: id(), askId: id(), fileId: id() }), response: { 200: output({ file: askFile }) } })

// ---- the office --------------------------------------------------------------------------------------------------------------

const officeAsk = output({
  ...askFields,
  askedBy: z.string().nullable(),
  /** The size its line is made in when the one asked is none of the product's (the words stay on the line). */
  madeAs: output({ size: z.string(), words: z.string() }).nullable(),
  /** N13, for one with no product yet: the kind its garment type names, and "Did you mean …?" (this customer's own products). */
  /** ASKED: the delivery address the customer added for it, still to be checked: a yes to the line is the yes to it. */
  newAddress: addressShown.nullable(),
  productKind: z.enum(OTHER_PRODUCT_KINDS).nullable(),
  close: z.array(closeProductView),
})
const officeList = {
  asOf: instant(),
  orderId: id(),
  orderVersion: z.number().int(),
  /** The reader may confirm and refuse (orders.manage). */
  mayAnswer: z.boolean(),
  /** The reader may make a product or add a colour (product.styles.manage); false: pick an existing product. */
  mayMakeProducts: z.boolean(),
  waiting: z.number().int(),
  asks: z.array(officeAsk),
}
export const officeAsksContract = defineContract({ params: orderParams, response: { 200: output(officeList) } })

export const confirmAskInput = input({
  askId: id(),
  version,
  /** What the office types over the ask (absent: as asked). */
  styleId: id().optional(),
  colourwayId: id().optional(),
  /** D3: make it a new product of this customer (one of `newProducts`), instead of `styleId`. */
  newProductKey: newProductInput.shape.key.optional(),
  /**
   * D7: its colour in words (the product's own of that name, else added to it), instead of `colourwayId`. Neither, and none asked: 400 at
   * this ask's `colourwayId`, unless it is a draft design of the customer's own that has no colour yet (the Confirm adds it: 409
   * `override/OWN_DESIGN_COMPLETED`, other-products/own-design.ts).
   */
  newColour: newColourInput.optional(),
  /** Absent and asked in words that name no size of the product ("as the sample"): 409 `override/SIZE_NOT_NAMED` first. */
  size: z.string().trim().min(1).max(ORDERING_LIMITS.size).optional(),
  pieces: z.number().int().min(1).max(MAX_SIZE_QUANTITY).optional(),
  description: z.string().trim().max(MAX_TEXT.description).nullish(),
  /** The office's note for the floor (absent: where the line comes from, its colours and size in words). */
  note: z.string().trim().max(MAX_TEXT.note).nullish(),
  options: picksBody().optional(),
  /** The factory price of the line; absent: the customer's agreed price, else the list's. */
  unitPrice: money.price(unitPrice().nullish()),
})
export const confirmAsksContract = defineContract({
  params: orderParams,
  body: input({
    /** The order's version as read (absent: as it is now). */
    version: version.optional(),
    asks: z.array(confirmAskInput).min(1).max(GRID_LIMITS.rowsPerWrite),
    /** D3: the new products of this customer the asks name; equal words of one kind are ONE product (product.styles.manage). */
    newProducts: newProductsInput.optional(),
    reason: z.string().trim().max(MAX_REASON).optional(),
    extraOutcome: z.enum(EXTRA_OUTCOMES).nullish(),
    override: overrideField().optional(),
    /** The new delivery addresses the window showed at these lines, each at the version it showed. One that waits and is not named, or changed since: 409 `address/<id>/<version>` with its words. */
    addressesRead: addressesRead.optional(),
  }),
  response: {
    200: output({
      ...officeList,
      confirmed: output({ amendmentId: id(), lines: z.array(output({ askId: id(), lineId: id() })), warnings: z.array(words), workOrders: followedView, /** The customer was asked to accept the new version (the total went up); never an amount here. */ askedCustomer: z.boolean() }),
    }),
  },
})
export const refuseAskContract = defineContract({ params: askParams, body: input({ version, reason: z.string().trim().min(1).max(MAX_REFUSE_REASON) }), response: { 200: output(officeList) } })
