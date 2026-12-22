import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { ORDER_WARNING_KINDS, overridesSchema } from '@nexus/factory-domain/sales/warnings/kinds'
import { CUSTOMS_PAPERS_BY } from '@nexus/factory-domain/shipping/customs/makers'
import { PART_REFUSALS } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { TRANSPORT_BY } from '@nexus/factory-domain/shipping/shipments'
import { documentView as customsDocumentView } from '../customs/contract'

/**
 * One piece out of our warehouse (./acts.ts). A version is the SHIPMENT's as read. A refusal is a 409 `refusal/<CODE>` (PART_REFUSALS; the
 * piece it is about as `piece/<line>`), a payment due the usual warning until `overrides` passes it. No money.
 */

const shipmentParams = input({ shipmentId: id() })
const partParams = input({ partId: id() })
const version = z.number().int().min(1).optional()
const held = output({ code: z.enum(PART_REFUSALS), words: z.string() })
const words = (max: number) => z.string().trim().min(1).max(max)
const kg = z.string().trim().regex(/^\d{1,6}(\.\d{1,4})?$/, 'Expected kilograms, for example 2.5.')

export const addressInput = input({ name: words(200), line1: words(200), line2: z.string().trim().max(200).nullable().optional(), postalCode: z.string().trim().max(20), city: words(120), province: z.string().trim().max(60).nullable().optional(), country: z.string().trim().regex(/^[A-Z]{2}$/, 'Expected a country code of two capitals.') })
const addressView = output({ name: z.string(), line1: z.string(), line2: z.string().nullable(), postalCode: z.string(), city: z.string(), province: z.string().nullable(), country: z.string() })

const partView = output({
  id: id(),
  seq: z.number().int(),
  pieces: z.number().int(),
  goods: z.array(output({ name: z.string(), colour: z.string(), size: z.string(), quantity: z.number().int(), serials: z.array(z.string()) })),
  to: addressView,
  transportBy: z.enum(TRANSPORT_BY),
  carrierName: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  /** Its delivery note; null: it travels without one. `live` false: annulled, a new one is still to be made. */
  note: output({ id: id(), number: z.string(), live: z.boolean() }).nullable(),
  sentAt: instant(),
  takenBackAt: instant().nullable(),
  /** Why the reader can not take it back (null: they can). */
  back: held.nullable(),
  /** Over a customs border from the warehouse: its own customs papers (null: it crosses none, or was taken back). */
  customs: output({
    invoice: output({ documentId: id() }).nullable(),
    /** CN 22 or CN 23, where we make the customs papers of this warehouse ourselves; null: none yet. */
    postalForm: output({ documentId: id() }).nullable(),
    /** Whether a postal form is ours to make there. */
    postal: z.boolean(),
    asked: output({ name: z.string().nullable(), at: instant() }).nullable(),
  }).nullable(),
})

export const partsContract = defineContract({
  params: shipmentParams,
  response: {
    200: output({
      shipment: output({ id: id(), number: z.string(), version: z.number().int(), garments: z.number().int() }),
      warehouse: output({ siteId: id(), name: z.string(), city: z.string().nullable(), country: z.string() }).nullable(),
      left: z.number().int(),
      /** Why nothing may be sent now; `may`: the reader's own right. */
      held: held.nullable(),
      may: z.boolean(),
      goods: z.array(output({ shipmentLineId: id(), orderId: id(), order: z.string(), styleId: id(), name: z.string(), colour: z.string(), size: z.string(), left: z.number().int(), serials: z.array(z.string()) })),
      /** It travels with a delivery note, made in the same press. */
      note: z.boolean(),
      /** The courier the window starts with; null: none is usual. */
    courier: z.string().nullable(),
    paymentDue: z.boolean(),
      /** All that the press asks about it before it leaves, the payment among it. */
      leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)),
      /** Where it may go: the order's address first, then the customer's others. */
      addresses: z.array(addressView),
      /** What its boxes weighed together, in grams (null: not weighed): the window proposes a share of it. */
      boxGrams: z.number().int().nullable(),
      labelFiles: z.array(output({ id: id(), name: z.string() })),
      /** `mine`: the reader makes our customs papers and sees what goods cost; `sees`: opens them. */
      customs: output({ from: z.string(), by: z.enum(CUSTOMS_PAPERS_BY), mine: z.boolean(), sees: z.boolean() }),
      parts: z.array(partView),
    }),
  },
})

export const sendPartContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    pieces: z.array(input({ shipmentLineId: id(), quantity: z.number().int().min(1), serials: z.array(words(80)).max(500).optional() })).min(1).max(200),
    to: addressInput,
    transportBy: z.enum(TRANSPORT_BY),
    carrierName: z.string().trim().max(120).nullable().optional(),
    trackingNumber: z.string().trim().max(100).nullable().optional(),
    packages: z.number().int().min(1).max(999),
    grossWeightKg: kg,
    labelFileId: id().nullable().optional(),
    overrides: overridesSchema,
    /** The papers of the law that are not on file, passed with a reason where that may be. */
    override: overrideField().optional(),
  }),
  response: { 201: output({ partId: id(), seq: z.number().int(), pieces: z.number().int(), left: z.number().int(), note: z.string().nullable(), notePrinted: z.boolean(), version: z.number().int() }) },
})

export const partBackContract = defineContract({
  params: partParams,
  body: input({ version, reason: z.string().trim().min(3).max(500) }),
  response: { 200: output({ shipmentId: id(), pieces: z.number().int(), left: z.number().int(), note: z.string().nullable(), version: z.number().int() }) },
})

export const partNumberContract = defineContract({
  params: partParams,
  body: input({ version, carrierName: z.string().trim().max(120).nullable(), trackingNumber: z.string().trim().max(100).nullable() }),
  response: { 200: output({ shipmentId: id(), version: z.number().int() }) },
})

const paperAnswer = output({ document: customsDocumentView.extend({ made: z.boolean() }) })
/** The customs papers of these pieces: their own address, only what goes. The PDF: GET /shipping/shipments/:id/export/documents/:documentId/pdf. */
export const partCustomsInvoiceContract = defineContract({ params: partParams, body: input({}), response: { 200: paperAnswer, 201: paperAnswer } })
export const partPostalFormContract = partCustomsInvoiceContract

export const partPapersContract = defineContract({ params: partParams, response: {} })
