import { z } from 'zod'
import { defineEvent, /* B-SA-004 */ livePartyId } from '../events/define'
import { DDT_REASONS } from '../documents/model'
import { DDT_SOURCE_TYPES } from './ddt/sources'
import { TRACKING_SOURCES, TRACKING_STATUSES } from './labels/tracking'
import { SHIPMENT_STATUSES } from './shipments'
import { TRANSPORT_EVIDENCE_STATUSES } from './evidence/evidence'
import { FREIGHT_BASES, FREIGHT_RULES } from './shipments/freight'
// B-W2b-170: how a tracking link came to be.
import { TRACKING_VIAS } from './tracking-link/rules'

/**
 * The shipping module's events (plan A1 §3.4; LOG-001, LOG-039, LOG-117). apps/factory-api's modules/shipping emits
 * them in the commands that make the change. No money, no address, no party name in a payload. B-SA-004 (Sales page plan P17'):
 * every live shipment.* event names the shipment's customer by id (`partyId`, Shipment.partyId read on the server) for the
 * office's live wall only; it is never a live field, so it never reaches the browser.
 *
 *   shipment.created          a DRAFT shipment was planned for a sales order (office screens)
 *   shipment.status_changed   PACKED, unpacked (DRAFT), SHIPPED (the goods left, B-W1-47) or CANCELLED (office screens)
 *   shipment.packing_changed  its lines, parcels, serials, details or status changed (the packers: office and the
 *                             floor devices of its site, SCR-098)
 *   shipping.settings_saved   a site's shipping settings were created or changed
 *   ddt.issued                a shipment's DDT was issued with its number (B-W1-47; the label (B-W1-48) and the
 *                             deferred invoice (B-W1-51) follow it), `shipped` when the goods left in the same command
 *   ddt.cancelled             an issued DDT was cancelled (it keeps its number; a new one replaces it)
 *   shipment.labels_bought    carrier labels were bought for parcels of a shipment (B-W1-48; the packers print them)
 *   shipment.label_voided     a parcel's carrier label was voided (the parcel can change again)
 *   shipment.tracking_recorded  the carrier's tracking events were recorded (webhook or poll); `status` is the latest
 *   shipment.tracking_poll_due  the scheduler found parcels of the shipment with no news: the worker asks the carrier
 *   shipment.documents_attached   copies of the documents that travel (DDT, DoC, leaflet) were put on the shipment,
 *                                 shared with its party (B-W1-49)
 *   shipment.documents_link_sent  a link to them was mailed to the party: when the goods left, by the office, or because
 *                                 the party asked for a new one
 *   shipment.tracking_link_made   B-W2b-170: links to the branded tracking page were made (when the goods left, by the
 *                                 office, from the portal, by the public search, or asked for again)
 *   shipment.tracking_changed     B-OP-030: the tracking number of a carrier booked by hand was typed, corrected or cleared
 *   shipment.orders_changed   B-OP-040: the orders a shipment carries changed (its lines' orders; office screens, holds);
 *                             B-CW-040: + who came on (`added`), who came off (`removed`), `atCreation` — never live fields
 *   ddt.source_issued         a DDT for another reason was issued (B-W2a-17, LOG-056: no shipment; a subcontract kit, goods
 *                             back to a supplier, a repaired garment, returned goods sent back), `replacement` when it
 *                             replaces a cancelled one whose goods left
 *   ddt.source_cancelled      such a DDT was cancelled (it keeps its number; a new one replaces it)
 *   shipment.arrived_at_warehouse  owb- (S3 ss1): a shipment going through our warehouse first arrived there
 *   shipment.label_received   owb- (S3 ss1): the customer's own shipping label of such a shipment came (the portal, or the
 *                             office on its behalf)
 *   shipment.forwarded        owb- (S3 ss1): it was sent on from our warehouse to the customer (with or without the label)
 */
const status = z.enum(SHIPMENT_STATUSES)

export const PACKING_CHANGES = ['lines', 'parcels', 'serials', 'details', 'status'] as const
/** Why a documents link was sent. */
export const DOCUMENT_LINK_REASONS = ['SHIPPED', 'OFFICE', 'ASKED_AGAIN'] as const
/** B-OP-040: how the orders of a shipment changed. */
export const SHIPMENT_ORDER_CHANGES = ['ADDED', 'REMOVED'] as const

export const events = [
  defineEvent({
    type: 'shipment.created',
    context: 'shipping',
    description: "A DRAFT shipment was planned for a sales order's released garments.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), salesOrderId: z.uuid(), siteId: z.uuid(), lines: z.number().int().min(0), garments: z.number().int().min(0), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'salesOrderId'] },
  }),
  defineEvent({
    type: 'shipment.status_changed',
    context: 'shipping',
    description: 'A shipment moved: packed, unpacked, shipped or cancelled.',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), from: status, to: status, partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'from', 'to'] },
  }),
  defineEvent({
    type: 'shipment.packing_changed',
    context: 'shipping',
    description: "A shipment's lines, parcels, serials, details or status changed (the packing screens refresh it).",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), status, change: z.enum(PACKING_CHANGES), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.pack', floor: 'shipping.pack', fields: ['shipmentId', 'number', 'status', 'change'] },
  }),
  defineEvent({
    type: 'shipping.settings_saved',
    context: 'shipping',
    description: "A site's shipping settings were created or changed.",
    payload: z.strictObject({ siteId: z.uuid(), created: z.boolean() }),
    live: { permission: 'shipping.settings.view', fields: ['siteId'] },
  }),
  defineEvent({
    type: 'ddt.issued',
    context: 'shipping',
    description: "A shipment's DDT was issued with the next number of its company's DDT series.",
    payload: z.strictObject({ ddtId: z.uuid(), shipmentId: z.uuid(), number: z.string(), documentDate: z.iso.date(), replacement: z.boolean(), shipped: z.boolean() }),
    live: { permission: 'shipping.view', fields: ['ddtId', 'shipmentId', 'number'] },
  }),
  defineEvent({
    type: 'ddt.cancelled',
    context: 'shipping',
    description: 'An issued DDT was cancelled with its reason; it keeps its number.',
    payload: z.strictObject({ ddtId: z.uuid(), shipmentId: z.uuid(), number: z.string() }),
    live: { permission: 'shipping.view', fields: ['ddtId', 'shipmentId', 'number'] },
  }),
  defineEvent({
    type: 'shipment.labels_bought',
    context: 'shipping',
    description: "Carrier labels were bought for parcels of a shipment through the company's Sendcloud account.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), bought: z.number().int().min(0), failed: z.number().int().min(0), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.pack', floor: 'shipping.pack', fields: ['shipmentId', 'number', 'bought', 'failed'] },
  }),
  defineEvent({
    type: 'shipment.label_voided',
    context: 'shipping',
    description: "A parcel's carrier label was voided before the goods left (cancelled at the carrier, or queued there).",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), parcelId: z.uuid(), seq: z.number().int().min(1), queued: z.boolean(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.pack', floor: 'shipping.pack', fields: ['shipmentId', 'number', 'parcelId', 'seq'] },
  }),
  defineEvent({
    type: 'shipment.tracking_recorded',
    context: 'shipping',
    description: "The carrier's tracking events of a shipment were recorded (a Sendcloud webhook or a poll).",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), events: z.number().int().min(1), status: z.enum(TRACKING_STATUSES), source: z.enum(TRACKING_SOURCES), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'status'] },
  }),
  defineEvent({
    type: 'shipment.tracking_poll_due',
    context: 'shipping',
    description: 'Parcels of a shipment had no tracking news for hours: the worker asks the carrier.',
    payload: z.strictObject({ shipmentId: z.uuid(), parcels: z.number().int().min(0) }),
  }),
  defineEvent({
    type: 'shipment.documents_attached',
    context: 'shipping',
    description: "Copies of a shipment's travelling documents (DDT, declaration of conformity, user information) were put on the shipment, shared with its party.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), attached: z.number().int().min(0), missing: z.number().int().min(0), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'attached', 'missing'] },
  }),
  defineEvent({
    type: 'shipment.documents_link_sent',
    context: 'shipping',
    description: "A link to a shipment's documents was mailed to its party's contacts.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), links: z.number().int().min(1), reason: z.enum(DOCUMENT_LINK_REASONS), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'links', 'reason'] },
  }),
  // B-W2a-17 (LOG-056): DDTs for other reasons (shipping/ddt/sources).
  defineEvent({
    type: 'ddt.source_issued',
    context: 'shipping',
    description: "A DDT for goods that travel without a sales shipment (a subcontract kit, goods back to a supplier, a repaired garment, returned goods sent back) was issued with the next number of its company's DDT series.",
    payload: z.strictObject({ ddtId: z.uuid(), sourceType: z.enum(DDT_SOURCE_TYPES), sourceId: z.uuid(), number: z.string(), documentDate: z.iso.date(), reason: z.enum(DDT_REASONS), replacement: z.boolean() }),
    live: { permission: 'shipping.view', fields: ['ddtId', 'sourceType', 'sourceId', 'number'] },
  }),
  defineEvent({
    type: 'ddt.source_cancelled',
    context: 'shipping',
    description: 'A DDT for another reason (no shipment) was cancelled with its reason; it keeps its number.',
    payload: z.strictObject({ ddtId: z.uuid(), sourceType: z.enum(DDT_SOURCE_TYPES), sourceId: z.uuid(), number: z.string() }),
    live: { permission: 'shipping.view', fields: ['ddtId', 'sourceType', 'sourceId', 'number'] },
  }),
  // B-W2a-48 (LOG-105, LOG-090): the freight charged and the intra-EU transport evidence (shipping/shipments, evidence).
  // No figure in a payload: the freight is a price.
  defineEvent({
    type: 'shipment.freight_changed',
    context: 'shipping',
    description: "A shipment's freight charge was set by the site's rule when the goods left, typed by the office, or put back to the rule.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), byHand: z.boolean(), basis: z.enum(FREIGHT_BASES).nullable(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'byHand'] },
  }),
  defineEvent({
    type: 'shipping.freight_rule_saved',
    context: 'shipping',
    description: "A site's freight rule (none, per shipment or per parcel, free from an order value) was saved.",
    payload: z.strictObject({ siteId: z.uuid(), rule: z.enum(FREIGHT_RULES) }),
    live: { permission: 'shipping.settings.view', fields: ['siteId', 'rule'] },
  }),
  defineEvent({
    type: 'shipment.evidence_changed',
    context: 'shipping',
    description: "A shipment's intra-EU transport evidence moved: awaited when the goods left, a paper filed, complete, reopened, or needed or not after all.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), from: z.enum(TRANSPORT_EVIDENCE_STATUSES), to: z.enum(TRANSPORT_EVIDENCE_STATUSES), papers: z.number().int().min(0), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'from', 'to', 'papers'] },
  }),
  // B-W2b-19 (W2a follow-ups): the carrier's freight cost (a cost: no figure in the payload) and a carrier return.
  defineEvent({
    type: 'shipment.freight_cost_changed',
    context: 'shipping',
    description: "What the carrier charged for a shipment (its invoice) was recorded, changed or cleared by the office.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), recorded: z.boolean(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'recorded'] },
  }),
  defineEvent({
    type: 'shipment.carrier_return_received',
    context: 'shipping',
    description: 'The garments of a shipment the carrier brought back were received back: into finished goods, or on a hold place when the parcel came back opened.',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), garments: z.number().int().min(1), locationId: z.uuid(), /** Of the garments, how many wait on a hold place for Quality's word. */ onHold: z.number().int().min(1).optional(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'garments'] },
  }),
  // B-OP-040 (order page N6, lines-derived): the orders a shipment carries changed (a line of another order added, or an
  // order's last line removed). partyId is never a live field.
  // B-CW-040 (customer Work tab plan §4): `salesOrderIds` are the orders AFTER the change, so they cannot say who came off. Three
  // OPTIONAL fields, none of them live: `added` (the orders that came on, with ADDED), `removed` (the orders that came off, with
  // REMOVED) and `atCreation` (the change rides with the shipment's own shipment.created, which already tells every order). The
  // office line on each order's thread follows (shipping.orderNotes).
  defineEvent({
    type: 'shipment.orders_changed',
    context: 'shipping',
    description: "The orders a shipment carries changed: a line of another order of its customer was added, or an order's last line was removed.",
    payload: z.strictObject({
      shipmentId: z.uuid(),
      number: z.string(),
      salesOrderIds: z.array(z.uuid()).min(1),
      change: z.enum(SHIPMENT_ORDER_CHANGES),
      partyId: livePartyId() /* B-SA-004 */,
      added: z.array(z.uuid()).optional() /* B-CW-040 */,
      removed: z.array(z.uuid()).optional() /* B-CW-040 */,
      atCreation: z.boolean().optional() /* B-CW-040 */,
    }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'salesOrderIds', 'change'] },
  }),
  // B-W2b-170 (LOG-062): the branded tracking page's link(s) of a shipment were made (mailed, copied, found by the search).
  defineEvent({
    type: 'shipment.tracking_link_made',
    context: 'shipping',
    description: "Links to a shipment's branded tracking page were made: mailed when the goods left, by the office, copied in the portal, found by the public search, or asked for again.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), links: z.number().int().min(1), via: z.enum(TRACKING_VIAS), mailed: z.number().int().min(0), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'links', 'via'] },
  }),
  // ── B-OP-030 (order page plan N5): the tracking number of a carrier booked by hand typed, corrected or cleared (also after the
  // goods left): the office's line on the order's thread follows (shipping.trackingNotes). Never the customer's id in a live field. ──
  defineEvent({
    type: 'shipment.tracking_changed',
    context: 'shipping',
    description: "The tracking number of a shipment's carrier booked by hand (or of its parcels, B-OS-022) was typed, corrected or cleared, before or after the goods left.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), status, hasNumber: z.boolean(), /* B-OP-034: a typed tracking link beside it */ hasLink: z.boolean(), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId(), /* B-OS-022: the parcels whose typed number changed */ parcels: z.number().int().min(0).optional() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'status', 'salesOrderIds'] },
  }),
  // ── end B-OP-030 ──
  // ── owb- (order workflow, S3 ss1 step 1.2; settle L5): a shipment through OUR warehouse first. Ids only (no address, no label
  // file, no person); the customer's id for the office's live wall only (B-SA-004), never a live field. ──
  defineEvent({
    type: 'shipment.arrived_at_warehouse',
    context: 'shipping',
    description: 'A shipment that goes through one of our warehouses first arrived there (It arrived at the warehouse).',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), warehouseSiteId: z.uuid(), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'warehouseSiteId', 'salesOrderIds'] },
  }),
  defineEvent({
    type: 'shipment.label_received',
    context: 'shipping',
    description: "The customer's own shipping label of a shipment at (or on its way to) our warehouse came: from the portal, or the office on the customer's behalf.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), byCustomer: z.boolean(), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'byCustomer', 'salesOrderIds'] },
  }),
  defineEvent({
    type: 'shipment.forwarded',
    context: 'shipping',
    description: "A shipment was sent on from our warehouse to the customer (Send on to the customer), with the customer's label or without it.",
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), warehouseSiteId: z.uuid(), withoutLabel: z.boolean(), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'warehouseSiteId', 'withoutLabel', 'salesOrderIds'] },
  }),
  // ── end owb- ──
  defineEvent({
    type: 'shipment.part_sent',
    context: 'shipping',
    description: 'Some pieces of a shipment in our warehouse went out on their own; `left`: how many are still there.',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), partId: z.uuid(), pieces: z.number().int().min(1), left: z.number().int().min(0), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'partId', 'left', 'salesOrderIds'] },
  }),
  defineEvent({
    type: 'shipment.part_taken_back',
    context: 'shipping',
    description: 'Pieces marked as sent out of our warehouse are there again: it was a mistake.',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), partId: z.uuid(), pieces: z.number().int().min(1), left: z.number().int().min(0), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId(), /** The customer's package they had left with. */ packageId: z.uuid().nullable().optional() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'partId', 'left', 'salesOrderIds'] },
  }),
  defineEvent({
    type: 'shipment.part_arrived',
    context: 'shipping',
    description: 'Pieces that left our warehouse on their own arrived; `arrived` false: they did not, it was said too early.',
    payload: z.strictObject({ shipmentId: z.uuid(), number: z.string(), partId: z.uuid(), arrived: z.boolean(), salesOrderIds: z.array(z.uuid()).min(1), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['shipmentId', 'number', 'partId', 'arrived', 'salesOrderIds'] },
  }),
] as const
