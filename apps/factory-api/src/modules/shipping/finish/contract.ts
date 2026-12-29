import { z } from 'zod'
import { defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { ORDER_WARNING_KINDS, overridesSchema } from '@nexus/factory-domain/sales/warnings/kinds'
import { COLLECTION_LIMITS } from '@nexus/factory-domain/shipping/collection/rules'
import { FINISH_LIMITS, FINISH_NOTES, FINISH_TRANSPORTS } from '@nexus/factory-domain/shipping/finish/rules'
import { createShipmentContract } from '../shipments/contract'
import { statusSchema } from '../views'
import { papersView } from '../papers-needed/contract'

/**
 * The one press that ends the packing (../finish/finish.ts): boxes with their pieces and weights, who brings it, PACKED, the delivery note
 * and the box labels, in one command. The same body for the office's window and a floor device; `transport`, `leaves` and a new shipment
 * are the office's. A version is the SHIPMENT's as read. No customer, address or money in the answer: a floor device reads it too.
 */

const version = z.number().int().min(1).optional()
const shipmentParams = input({ shipmentId: id() })

const box = input({
  /** A box that is there already; left out: a new one. */
  parcelId: id().optional(),
  /** What is in it, piece kind by piece kind (a work order cell); left out: what lies in it now, or what is left. */
  contents: z.array(input({ cellId: id(), quantity: z.number().int().min(0).max(100_000) })).max(FINISH_LIMITS.cells).optional(),
  /** Kilograms, a decimal string; left out: the weight it has. */
  grossWeightKg: z.string().trim().max(24).optional(),
})

const finishFields = {
  /** Every box of the shipment after the press. Left out: the boxes as they are (none: one box). */
  boxes: z.array(box).min(1).max(FINISH_LIMITS.boxes).optional(),
  /**
   * Every piece goes: with one box the loose ones go into it by themselves, and a garment with a number of its own takes it when there is no
   * choice. The office's default. A floor device's is false: what is not in a box is said, nothing is put there.
   */
  allIn: z.boolean().optional(),
  /** The numbers of garments that have one of their own, when the app can not know which go. */
  serials: z.array(z.string().trim().min(1).max(64)).max(FINISH_LIMITS.serials).optional(),
  /** Who brings it (office, shipping.manage); left out: as the shipment says. */
  transport: input({
    kind: z.enum(FINISH_TRANSPORTS),
    courierCode: z.string().trim().max(64).nullish(),
    courierName: z.string().trim().max(FINISH_LIMITS.courier).nullish(),
    /** The courier's number, typed or scanned; left out: later. */
    trackingNumber: z.string().trim().max(FINISH_LIMITS.number).nullish(),
  }).optional(),
  /** It leaves with this press (office, shipping.manage). */
  leaves: z.boolean().optional(),
  /** The customer fetches it with this press: who took it, and the plate. Kept in the same command, so goods never go without the name that was typed. */
  collectedBy: input({ name: z.string().trim().min(1).max(COLLECTION_LIMITS.name), plate: z.string().trim().max(COLLECTION_LIMITS.plate * 2).nullish() }).optional(),
  /** Its note says another day than the one it leaves: annul it and make it again now (shipping.ddt.cancel and issue; the number stays used). */
  newNote: z.boolean().optional(),
  /** Print the box labels and the note on the site's printers (default yes). */
  print: z.boolean().optional(),
  printerId: id().optional(),
  /** I take the box over from who packs it now. */
  takeOver: z.boolean().optional(),
  /** Warnings about the leaving that the person saw here (an order not paid): "It left" does not ask them again. */
  overrides: overridesSchema,
  /** The stops passed with a tick or a reason (the override kit). */
  override: overrideField().optional(),
}

export const finishBody = input({ version, ...finishFields })
export type FinishBody = z.infer<typeof finishBody>

const printed = output({
  /** Sent to a printer. */
  printed: z.boolean(),
  jobIds: z.array(id()),
  /** Why not (no printer, …): the paper still opens as a PDF. */
  problem: z.string().nullable(),
})

const finished = output({
  shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int() }),
  boxes: z.array(output({ parcelId: id(), seq: z.number().int(), of: z.number().int(), code: z.string(), grossWeightKg: z.string().nullable(), pieces: z.number().int() })),
  /** `due`: a box label was to be printed by this press (one that is printed already is not). `there`: none was, for each box has its label: the printer said "printed" before, or the goods left and the door asked; and it says what it would say now. No paper brings it again. */
  labels: printed.extend({ due: z.boolean(), there: z.boolean(), /** The numbers of the boxes that have a label already: the new one goes over it. */ over: z.array(z.number().int()), /** The boxes whose label this press sent to a printer. */ boxIds: z.array(id()), /** Those whose label a paper must still bring. */ toPaper: z.array(id()), /** Goods that left: those whose label was sent just before, and the printer has not answered yet. */ coming: z.array(id()) }),
  note: printed.extend({
    /** MADE by this press · THERE before it · OFFICE: this person may not make it, the office does · NOT_NEEDED. */
    state: z.enum(FINISH_NOTES),
    id: id().nullable(),
    number: z.string().nullable(),
    fileId: id().nullable(),
  }),
  left: z.boolean(),
  /** It was to leave with this press and waits. CREDIT: the customer is over the limit (`asked`: the yes is asked; `no`: who said no to it and why, and nothing is asked by itself). LABEL: a box was opened again, its new label comes with this press. */
  waits: output({ for: z.enum(['CREDIT', 'LABEL']), asked: z.boolean(), words: z.string(), no: output({ en: z.string(), it: z.string() }).nullable() }).nullable(),
})

export const finishContract = defineContract({ params: shipmentParams, body: finishBody, response: { 200: finished } })

/** The office: a new shipment, packed with the same press. */
export const finishNewContract = defineContract({ body: input({ create: createShipmentContract.body, ...finishFields }), response: { 201: finished } })
export type FinishNewBody = z.infer<typeof finishNewContract.body>

export const takeBackContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** Why; left out: "Taken back before the goods left". */
    reason: z.string().trim().min(3).max(FINISH_LIMITS.reasonMax).optional(),
    /** The shipment goes too (it was made with the press): its pieces are ready to send again. Never one of a customer's package. */
    withShipment: z.boolean().optional(),
  }),
  response: {
    200: output({
      shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int() }),
      /** The annulled note's number (it stays used); null: there was none. */
      note: z.string().nullable(),
      labelsVoided: z.number().int(),
    }),
  },
})

/** `and`: the papers of these shipments follow in the same PDF (several made with one press). */
export const papersContract = defineContract({ params: shipmentParams, body: input({ and: z.array(id()).max(20).optional(), /** Only the labels of these boxes: every other one has its label. */ labelsOf: z.array(id()).max(1_000).optional(), /** false: the label printer took the box labels already, so they are not in the PDF a second time. */ labels: z.boolean().optional() }), response: {} })

/** What the window "Pack…" shows, all of it known by the app before the person types anything but a weight. Office only. */
const windowView = output({
  /** null: goods nobody planned yet (the press makes the shipment). */
  shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int(), packageId: id().nullable() }).nullable(),
  /** The company that sends it: what its paper still needs is written there. */
  companyId: id(),
  customer: output({ id: id(), name: z.string() }),
  orders: z.array(output({ id: id(), number: z.string() })),
  /** Where it goes, as the label and the note say it; a line of the address that is missing is an empty string. */
  to: output({ name: z.string(), lines: z.string(), postcode: z.string(), city: z.string(), country: z.string() }),
  /** It goes to one of our warehouses first. */
  warehouse: z.string().nullable(),
  /** Our warehouses it may go to first (a new shipment only). */
  warehouses: z.array(output({ siteId: id(), name: z.string() })),
  pieces: z.array(
    output({
      cellId: id(),
      name: z.string(),
      colour: z.string(),
      size: z.string(),
      order: z.string(),
      quantity: z.number().int(),
      /** Released by quality, of those on the shipment. */
      released: z.number().int(),
      picture: output({ url: z.string(), expiresAt: z.string() }).nullable(),
    }),
  ),
  boxes: z.array(output({ parcelId: id(), seq: z.number().int(), grossWeightKg: z.string().nullable(), contents: z.array(output({ cellId: id(), quantity: z.number().int() })) })),
  /** Garments with a number of their own where the person says which go (none: the app knows them). */
  numbers: z.array(output({ cellId: id(), label: z.string(), missing: z.number().int(), free: z.array(z.string()) })),
  transport: output({ kind: z.enum(FINISH_TRANSPORTS), courierCode: z.string().nullable(), courierName: z.string().nullable(), trackingNumber: z.string().nullable() }),
  /** The couriers to choose from: the usual one first. */
  couriers: z.array(output({ code: z.string().nullable(), name: z.string() })),
  /** A label file of a courier that is there already (the customer's, or added here). */
  labelFiles: z.array(output({ id: id(), name: z.string() })),
  note: output({
    state: z.enum(FINISH_NOTES),
    /** The number it has, or would probably take. */
    number: z.string().nullable(),
  }),
  /** An invoice bills these goods and travels with them: once they left they are not taken back. */
  invoiceTravels: z.boolean(),
  /** Orders with a payment due before the goods leave (no amount). */
  notPaid: z.array(z.string()),
  /** All that is asked when it leaves with this press, the payment among it. */
  leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)),
  /** The papers it needs, who makes each, and what it can not leave without: said before the packing. */
  papers: papersView,
  /** Who packs this box now. */
  packer: output({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean(), since: z.string() }).nullable(),
  /** Why nothing of it may be packed now (a hold), in the words of the reason's code. */
  hold: z.string().nullable(),
  /** The site's printers: without one the papers open as a PDF. */
  printers: output({ labels: z.boolean(), papers: z.boolean() }),
  may: output({ transport: z.boolean(), leave: z.boolean(), note: z.boolean() }),
})
export type WindowView = z.infer<typeof windowView>

export const lookContract = defineContract({ params: shipmentParams, response: { 200: windowView } })
export const lookNewContract = defineContract({ body: input({ create: createShipmentContract.body }), response: { 200: windowView } })

/** The courier's own label (a PDF or a picture) for this shipment: announced, then confirmed once the browser sent it; `null` takes it off. */
export const labelFileContract = defineContract({
  params: shipmentParams,
  body: input({ originalName: z.string().trim().min(1).max(255), contentType: z.string().trim().max(100), sizeBytes: z.number().int().min(1).max(10_000_000), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  response: { 201: output({ fileId: id(), upload: z.unknown() }) },
})
export const labelFileDoneContract = defineContract({ params: input({ shipmentId: id(), fileId: id() }), response: { 200: output({ labelFiles: z.array(output({ id: id(), name: z.string() })) }) } })
