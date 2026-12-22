import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { BOX_REFUSALS, BOX_STATES } from '@nexus/factory-domain/shipping/box-receipt/rules'

/**
 * Boxes received one by one (box labels with a QR, 2026-12-22): the box a label's code names, the boxes of a shipment, and the acts
 * "Received", "Undo" and "All received", for the office and for the brand. No price, no address, no hold, no office note in any
 * answer. A refusal is a 409 whose issue path names its code (`refusal/<CODE>`, factory-domain shipping/box-receipt BOX_REFUSALS).
 */

const refusal = z.enum(BOX_REFUSALS).nullable()

export const boxView = output({
  parcelId: id(),
  /** "Box 2" of `boxes.length`. */
  seq: z.number().int(),
  pieces: z.number().int(),
  /** Grouped by order (as its reader names it), then product; `size` null: the order names none. */
  contents: z.array(
    output({
      order: z.string(),
      products: z.array(output({ styleCode: z.string(), styleName: z.string(), colour: z.string(), sizes: z.array(output({ size: z.string().nullable(), quantity: z.number().int() })) })),
    }),
  ),
  /** Received: when, and by whom. `name` null for the brand when a person of the factory did it. */
  received: output({ at: instant(), by: output({ name: z.string().nullable(), factory: z.boolean() }) }).nullable(),
})

export const boxesView = output({
  shipmentId: id(),
  state: z.enum(BOX_STATES),
  boxes: z.array(boxView),
  received: z.number().int(),
  /** The reader's right; `held`: why not now (null: it can be done). */
  may: output({ receive: z.boolean(), held: refusal, undoHeld: refusal }),
})

/** The office's boxes: with the code printed on each. The brand's never carry it (the office's series SH-, portal brand wall T02s). */
export const officeBoxesView = boxesView.extend({ boxes: z.array(boxView.extend({ code: z.string() })) })

const company = output({ id: id(), code: z.string(), name: z.string() })
const code = z.string().trim().min(3).max(80)
const shipmentParams = input({ shipmentId: id() })
const boxParams = input({ shipmentId: id(), parcelId: id() })
const none = input({})

// ---- the office -------------------------------------------------------------------------------------------------------------------

export const officeBoxByCodeContract = defineContract({
  querystring: input({ code, companyId: id().optional() }),
  response: {
    200: output({
      number: z.string(),
      seq: z.number().int(),
      company,
      /** Other companies the reader reaches with a shipment of the same number that has this box (a company numbers its own). */
      alsoIn: z.array(company),
      boxes: officeBoxesView,
    }),
  },
})

export const officeBoxesContract = defineContract({ params: shipmentParams, response: { 200: officeBoxesView } })
export const officeBoxContract = defineContract({ params: boxParams, body: none, response: { 200: officeBoxesView } })
export const officeAllBoxesContract = defineContract({ params: shipmentParams, body: none, response: { 200: officeBoxesView } })

// ---- the brand ----------------------------------------------------------------------------------------------------------------------

export const portalBoxByCodeContract = defineContract({
  querystring: input({ code }),
  response: {
    200: output({
      /** The number of the code the reader holds (it is printed on the box). The order's reads never give it. */
      number: z.string(),
      seq: z.number().int(),
      /** The order whose Shipments tab shows the whole shipment. */
      orderId: id(),
      boxes: boxesView,
    }),
  },
})

export const portalBoxContract = defineContract({ params: boxParams, body: none, response: { 200: boxesView } })
export const portalAllBoxesContract = defineContract({ params: shipmentParams, body: none, response: { 200: boxesView } })
