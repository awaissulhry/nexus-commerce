import { COLLECTION_LIMITS } from '@nexus/factory-domain/shipping/collection/rules'
import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { ORDER_WARNING_KINDS, overridesSchema } from '@nexus/factory-domain/sales/warnings/kinds'
import { LEG_STATES } from '@nexus/factory-domain/shipping/warehouse-leg/rules'

/**
 * Our warehouse first (owb- order workflow, S3 ss1; the Shape of build/briefs/owb-ss1.md, FIXED: web A ss3 and S1 po6 code against
 * it). A version is the SHIPMENT's version as read (COL-078), as every shipping act's. No money, no person, no hold. A refusal is a
 * 409 whose issue path names its code (`refusal/<CODE>`, factory-domain shipping/warehouse-leg LEG_REFUSALS); a payment due is the
 * base's 409 of warnings (issue path `warning/PAYMENT_DUE_AT_SHIP`) until the body passes it on in `overrides`.
 */

const version = z.number().int().min(1).optional()
const shipmentParams = input({ shipmentId: id() })

// ---- the acts -------------------------------------------------------------------------------------------------------------------

export const arrivedContract = defineContract({
  params: shipmentParams,
  body: input({ version }),
  response: { 200: output({ shipmentId: id(), arrivedAt: instant(), version: z.number().int() }) },
})

/** The boxes that need a new label on their way out of our warehouse, and which have none yet (./new-labels.ts). */
const newLabels = { boxes: z.number().int(), missing: z.array(output({ parcelId: id(), seq: z.number().int() })) }

export const forwardContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** Who carries the goods on from our warehouse (words, as typed); null: not said. */
    carrier: z.string().trim().max(200).nullable(),
    trackingNumber: z.string().trim().max(100).nullable(),
    /** The warnings the person saw and goes on with (PAYMENT_DUE_AT_SHIP). */
    overrides: overridesSchema,
    /** The papers of the law that are not on file, passed with a reason where that may be. */
    override: overrideField().optional(),
    /** This press prints the new box labels, with the customer's address: at the warehouse's label printer, or the page opens them. */
    printsLabels: z.boolean().optional(),
    /** The customer fetches it from our warehouse: who takes it. */
    collectedBy: input({ name: z.string().trim().max(COLLECTION_LIMITS.name), plate: z.string().trim().max(COLLECTION_LIMITS.plate * 2).nullish() }).optional(),
  }),
  response: {
    200: output({
      shipmentId: id(),
      forwardedAt: instant(),
      forwardedWithoutLabel: z.boolean(),
      version: z.number().int(),
      /** What became of the new labels (null: this press printed none): those that did not come out, and why. */
      newLabels: output({ ...newLabels, /** The boxes whose label this press sent to a printer. */ sent: z.array(id()), problem: z.string().nullable(), why: z.enum(['RIGHT', 'PRINTER']).nullable() }).nullable(),
    }),
  },
})

export const customerLabelContract = defineContract({
  params: shipmentParams,
  body: input({ version, fileId: id() }),
  response: { 200: output({ shipmentId: id(), labelSentAt: instant(), version: z.number().int() }) },
})

// ---- the reads ----------------------------------------------------------------------------------------------------------------

/** On the way to the customer: over a customs border (EXPORT), or to another state of the EU, whose proof of arrival is kept (EU). */
const border = output({ from: z.string(), to: z.string(), destination: z.enum(['EXPORT', 'EU']) }).nullable()

const legView = output({
  shipmentId: id(),
  /** The shipment's version (the acts take it). */
  version: z.number().int(),
  warehouse: output({ siteId: id(), name: z.string(), city: z.string().nullable() }),
  /** ON_THE_WAY: not arrived yet (the shipment's own status says whether it left) · AT_OUR_WAREHOUSE · SENT_ON. */
  state: z.enum(LEG_STATES),
  arrivedAt: instant().nullable(),
  forwardedAt: instant().nullable(),
  forwardedWithoutLabel: z.boolean(),
  /** Sent on: the address it goes to now (the shipment's own one stays our warehouse); null: it is not sent on yet, or its pieces left on their own, each to its own place. */
  goesTo: output({ name: z.string(), line1: z.string(), line2: z.string(), postalCode: z.string(), city: z.string(), country: z.string() }).nullable(),
  /** The customer fetched the box at our warehouse: who took it, and the plate. */
  takenBy: output({ name: z.string(), plate: z.string().nullable() }).nullable(),
  label: output({ sentAt: instant(), byCustomer: z.boolean(), fileId: id() }).nullable(),
  /** owr-s3-4 (R6 B3): a payment due before shipping is still open on an order of it — Send on warns (the row says it before the press). */
  paymentDue: z.boolean(),
  /** All that "Send on" asks about it before the press, the payment among it. */
  leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)),
  /** Pieces of it that left our warehouse on their own (../warehouse-parts): the rest follows the same way, so `sendOn` is off. */
  gone: z.number().int(),
  /** Single pieces of it that a customer's package waits for (../packages): they leave with that package, so `sendOn` is off. */
  asked: z.number().int(),
  /** What Send on meets, said before it is pressed (null: nothing, or it is not in the warehouse). */
  border,
  /** The new box labels with the customer's address; null: none is needed (not there yet, the customer's own label, gone piece by piece). `prints`: they come out of the warehouse's printer by themselves. */
  newLabel: output({ ...newLabels, prints: z.boolean() }).nullable(),
  /** arrived and sendOn: shipping.manage; label: shipping.plan or shipping.manage (and only while it may happen). */
  may: output({ arrived: z.boolean(), sendOn: z.boolean(), label: z.boolean() }),
})

export const orderLegsContract = defineContract({
  querystring: input({ salesOrderId: id() }),
  response: { 200: output({ legs: z.array(legView) }) },
})

const customer = output({ partyId: id(), code: z.string(), name: z.string() })

export const ourWarehousesContract = defineContract({
  response: {
    200: output({
      warehouses: z.array(
        output({
          siteId: id(),
          companyId: id(),
          code: z.string(),
          name: z.string(),
          city: z.string().nullable(),
          country: z.string(),
          atWarehouse: z.array(
            output({ shipmentId: id(), number: z.string(), customer, salesOrders: z.array(output({ id: id(), number: z.string() })), pieces: z.number().int(), /** Those that left it on their own already. */ gone: z.number().int(), /** Single pieces a package waits for. */ asked: z.number().int(), arrivedAt: instant(), border, labelSentAt: instant().nullable() }),
          ),
          // owb-ss-lm1a (look match, office.js officeWarehouse): a shipment on its way names its orders and whether the label came too.
          onTheWay: z.array(output({ shipmentId: id(), number: z.string(), customer, salesOrders: z.array(output({ id: id(), number: z.string() })), pieces: z.number().int(), shippedAt: instant(), labelSentAt: instant().nullable() })),
        }),
      ),
    }),
  },
})

// ---- the portal ---------------------------------------------------------------------------------------------------------------

export const portalLabelContract = defineContract({
  params: input({ orderId: id(), shipmentId: id() }),
  body: input({ fileId: id(), version }),
  response: { 200: output({ shipmentId: id(), labelSentAt: instant() }) },
})
