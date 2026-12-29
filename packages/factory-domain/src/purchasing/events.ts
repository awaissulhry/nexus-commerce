import { z } from 'zod'
import { defineEvent } from '../events/define'
import { GOING_HOWS } from './order-now/order-now'
import { PURCHASE_ORDER_STATUSES } from './orders'
import { SOURCE_PREFERENCES } from './sources/sources'
import { SUBCONTRACT_ORDER_STATUSES } from './subcontracting/rules'
import { CLAIM_KINDS, CLAIM_STATUSES } from './claims/rules'

/**
 * The purchasing module's events (plan A1 §3.4, §3.5; SCM-050, SCM-053, SCM-055; design 02 "Purchase orders", Live).
 * apps/factory-api's modules/purchasing emits them in the command that makes the change; the office screens that may see
 * the order (purchasing.view over its company and site) refresh the list and the record. Ids, numbers, counts and states
 * only: no quantity, no price (a purchase price is a cost).
 *
 *   purchase_order.created         a draft was made (by hand, or by "Draft PO" from the plan)
 *   purchase_order.updated         a draft's header changed
 *   purchase_order.lines_changed   a draft's lines were added, changed or removed
 *   purchase_order.sent            the order went to the supplier: PDF stored, confirm link made, mail queued
 *   purchase_order.link_sent       a new confirm link went to the supplier (the live ones stopped working)
 *   purchase_order.cancelled       the order was cancelled (a sent one: its links stopped working, the supplier is told)
 *   purchase_order.confirmed       the supplier confirmed it (B-W1-31: through its link, every line as asked; B-W2b-F13a:
 *                                  channel PORTAL, no link, when a person of the supplier confirmed it in the portal)
 *   purchase_order.declined        the supplier declined it through its link (B-W1-31) or in the portal (no link)
 *   purchase_order.changes_proposed  the supplier answered its link (or in the portal: no link) with changes: they wait
 *                                  for the buyer (B-W1-31)
 *   purchase_order.proposal_refused  the buyer refused them: the order waits for the supplier again (B-W1-31)
 *   (the buyer's acceptance is purchase_order.confirmed with proposalAccepted)
 *   supplier_item.created | updated | archived   an approved source of a material was added, changed (or approved
 *                                  again), archived (B-W2a-10; modules/purchasing/supplier-items)
 *   purchase_requests.converted    requests to buy were drafted into a purchase order (B-W2a-10; one per order touched)
 *   subcontract_order.created | updated | issued | reopened | cancelled | kit_sent | kit_returned | received | closed
 *                                  work sent to a workshop (B-W2a-25; modules/purchasing/subcontracting): made, changed
 *                                  (header, operations, kit plan), issued, back to draft, cancelled, kit and pieces out,
 *                                  a kit line back unsent, goods back, closed. Ids, numbers, counts and states: no fee.
 *   purchase_order.revision_started | lines_cancelled | lines_closed_short | confirm_by_moved | reminder_sent
 *                                  B-W2a-52 (modules/purchasing revisions/, reminders/): the buyer started the next
 *                                  revision (a change, or a counter-proposal to the supplier's changes: the order is a
 *                                  draft again, its links stopped); lines cancelled (the plan lines they bought open
 *                                  again; the supplier told when it holds the order); lines of a partly received order
 *                                  closed short; the confirm-by deadline moved; a reminder to confirm sent (by the buyer,
 *                                  or by the daily run once a company switches automatic reminders on)
 *   purchasing_settings.changed   the Owner's switch for automatic confirmation reminders (B-W2b-14).
 *   purchase_order.dates_confirmed | date_changed   B-W2b-296 (SCM-088; modules/purchasing/po-depth): the buyer recorded the
 *                                  supplier's first days of a line's deliveries; a confirmed day moved (a row of the date
 *                                  history each, the line's own too when its earliest delivery moved). A draft's delivery
 *                                  schedule, rate at order and ship-to are purchase_order.lines_changed and .updated.
 *   delivery_tolerance.changed     B-W2b-296 (SCM-061): a delivery tolerance was added, changed, archived or reactivated.
 *   supplier_claim.created | updated | sent | answered | goods_returned | closed | cancelled
 *                                  a claim to a supplier (B-W2a-44; modules/purchasing/claims): made (by hand, from
 *                                  discrepancies, from a lot, or as a Return to supplier), changed (header, lines), sent
 *                                  to the supplier, its answer recorded, goods of a return sent back with the return DDT,
 *                                  closed, cancelled. Ids, numbers, counts and states: no value, no credit amount.
 */
const live = { permission: 'purchasing.view', fields: ['purchaseOrderId', 'number'] } as const
const sourceLive = { permission: 'purchasing.view', fields: ['supplierItemId', 'partyId', 'itemId'] } as const
const base = { purchaseOrderId: z.uuid(), number: z.string().min(1).max(40) }
// B-W2a-25: subcontract orders (the office's list and record refresh; planning's allocation board reads them later).
const subcontractLive = { permission: 'purchasing.view', fields: ['subcontractOrderId', 'number', 'status'] } as const
const subcontract = { subcontractOrderId: z.uuid(), number: z.string().min(1).max(40) }
const subcontractStatus = z.enum(SUBCONTRACT_ORDER_STATUSES)
const pieces = z.number().int().min(0)
// B-W2a-44: supplier claims (the office's Returns & claims list and record refresh; B-W2a-62's credit note matching reads them).
const claimLive = { permission: 'purchasing.view', fields: ['supplierClaimId', 'number', 'status'] } as const
const claim = { supplierClaimId: z.uuid(), number: z.string().min(1).max(40), status: z.enum(CLAIM_STATUSES) }
/** The supplier, once it knows the claim: its open portal page reads again (portal/notifications/live); no screen is sent the id. */
const claimParty = { partyId: z.uuid().optional() }
// B-W2a-52: a purchase order's changes (the office's list and record refresh).
const orderStatus = z.enum(PURCHASE_ORDER_STATUSES)
const endedLineIds = z.array(z.uuid()).min(1).max(200)

export const events = [
  defineEvent({
    type: 'purchase_order.created',
    context: 'purchasing',
    description: 'A draft purchase order was made, by hand or from the lines of a plan.',
    payload: z.strictObject({ ...base, partyId: z.uuid(), siteId: z.uuid(), source: z.enum(['OFFICE', 'PLAN']) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.updated',
    context: 'purchasing',
    description: "A draft purchase order's header changed (contact, dates, terms, notes).",
    payload: z.strictObject({ ...base, fields: z.array(z.string().min(1).max(40)).max(20) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.lines_changed',
    context: 'purchasing',
    description: "A draft purchase order's lines were added, changed or removed.",
    payload: z.strictObject({ ...base, added: z.number().int().min(0), changed: z.number().int().min(0), removed: z.number().int().min(0), lines: z.number().int().min(0) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.sent',
    context: 'purchasing',
    // owr-ov-f1 (BLOCKS F6): marked sent outside the app (by phone, WhatsApp, the supplier's own PDF): no link, no mail, `outside`.
    description: 'A purchase order was sent to its supplier: its PDF stored, a one-off confirm link made and the mail queued on its thread (or marked sent outside the app: no link, no mail). `goodsAreHere`: written afterwards for goods that came without an order; its supplier is asked for nothing.',
    payload: z.strictObject({ ...base, revision: z.number().int().min(1), partyId: z.uuid(), documentFileId: z.uuid(), linkId: z.uuid().nullable(), outboundId: z.uuid().nullable(), outside: z.boolean().optional(), goodsAreHere: z.boolean().optional() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.link_sent',
    context: 'purchasing',
    description: 'A new confirm link of a sent purchase order went to the supplier; the older live ones stopped working.',
    payload: z.strictObject({ ...base, linkId: z.uuid(), revokedLinkIds: z.array(z.uuid()).max(100), outboundId: z.uuid() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.confirmed',
    context: 'purchasing',
    description: 'The supplier confirmed a purchase order: through its confirm link or in the portal (PORTAL, no link), or by accepting its proposed changes; the worker tells the buyer on the thread.',
    payload: z.strictObject({ ...base, partyId: z.uuid(), channel: z.enum(['LINK', 'OFFICE', 'PORTAL']), linkId: z.uuid().nullable(), lines: z.number().int().min(0), proposalAccepted: z.boolean() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.declined',
    context: 'purchasing',
    description: 'The supplier declined a purchase order through its confirm link (or in the portal: no link); the worker tells the buyer on the thread.',
    payload: z.strictObject({ ...base, partyId: z.uuid(), linkId: z.uuid().nullable() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.changes_proposed',
    context: 'purchasing',
    description: 'The supplier answered its confirm link (or in the portal: no link) with changes (other quantities or dates, a split, a line it cannot deliver); the buyer accepts or refuses them; the worker tells the buyer on the thread.',
    payload: z.strictObject({ ...base, partyId: z.uuid(), linkId: z.uuid().nullable(), lines: z.number().int().min(0), changed: z.number().int().min(0) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.proposal_refused',
    context: 'purchasing',
    description: "The buyer refused the supplier's proposed changes: nothing is confirmed, the order waits for the supplier again (a new link) or is cancelled.",
    payload: z.strictObject({ ...base, partyId: z.uuid() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.cancelled',
    context: 'purchasing',
    description: 'A purchase order was cancelled; a sent one stopped its confirm links and the supplier is told.',
    payload: z.strictObject({ ...base, from: z.enum(PURCHASE_ORDER_STATUSES), revokedLinkIds: z.array(z.uuid()).max(100), outboundId: z.uuid().nullable() }),
    live,
  }),
  // B-W2a-10: approved sources (SCM-005) and requests to buy (SCM-034, SCM-036). Ids, codes and counts only: no price.
  defineEvent({
    type: 'supplier_item.created',
    context: 'purchasing',
    description: "A supplier's article became an approved source of a material (its unit, terms and price; a new primary source makes the old one a backup).",
    payload: z.strictObject({ supplierItemId: z.uuid(), partyId: z.uuid(), itemId: z.uuid(), preference: z.enum(SOURCE_PREFERENCES), demotedId: z.uuid().nullable() }),
    live: sourceLive,
  }),
  defineEvent({
    type: 'supplier_item.updated',
    context: 'purchasing',
    description: 'An approved source changed (codes, unit, price, minimum, steps, lead time, primary or backup), or was approved again.',
    payload: z.strictObject({ supplierItemId: z.uuid(), partyId: z.uuid(), itemId: z.uuid(), fields: z.array(z.string().min(1).max(40)).max(20), demotedId: z.uuid().nullable() }),
    live: sourceLive,
  }),
  defineEvent({
    type: 'supplier_item.archived',
    context: 'purchasing',
    description: 'An approved source was archived: no buy suggestion takes it any more (kept, as orders were made from it).',
    payload: z.strictObject({ supplierItemId: z.uuid(), partyId: z.uuid(), itemId: z.uuid() }),
    live: sourceLive,
  }),
  defineEvent({
    type: 'purchase_requests.converted',
    context: 'purchasing',
    description: 'Requests to buy (plan lines, reorder points) were drafted into this purchase order, one line each.',
    payload: z.strictObject({ ...base, created: z.boolean(), requests: z.number().int().min(1), fromPlan: z.number().int().min(0), fromReorder: z.number().int().min(0) }),
    live: { permission: 'purchasing.view', fields: ['purchaseOrderId', 'number', 'requests'] },
  }),
  // B-W2a-25: subcontracting (SCM-138, SCM-140, SCM-141, SCM-142).
  defineEvent({
    type: 'subcontract_order.created',
    context: 'purchasing',
    description: "A draft subcontract order was made for outside operations of a work order (its workshop, pieces, fee and return date).",
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, workOrderId: z.uuid(), partyId: z.uuid(), siteId: z.uuid(), operations: z.number().int().min(0), kitLines: z.number().int().min(0) }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.updated',
    context: 'purchasing',
    description: "A subcontract order changed: its header, its operations (pieces, sizes, fee, return date) or its kit plan.",
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, fields: z.array(z.string().min(1).max(40)).max(20) }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.issued',
    context: 'purchasing',
    description: 'A subcontract order went to its workshop: its operations and amount are fixed, the kit may go out.',
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, partyId: z.uuid(), operations: z.number().int().min(1), pieces }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.reopened',
    context: 'purchasing',
    description: 'An issued subcontract order went back to draft to be changed (nothing of it was out).',
    payload: z.strictObject({ ...subcontract, status: subcontractStatus }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.cancelled',
    context: 'purchasing',
    description: 'A subcontract order was cancelled with a reason (nothing of it was out); its planned kit lines too.',
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, from: subcontractStatus }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.kit_sent',
    context: 'purchasing',
    description: "Kit lines and pieces of a subcontract order went out: the material moved into the workshop's stock location (still ours), with the DDT for work on our behalf when one was issued.",
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, kitLineIds: z.array(z.uuid()).max(200), moveIds: z.array(z.uuid()).max(200), pieces, bundles: z.number().int().min(0), ddtId: z.uuid().nullable() }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.kit_returned',
    context: 'purchasing',
    description: "A sent kit line of a subcontract order came back unsent: its transfer reversed, the line planned again.",
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, kitLineId: z.uuid(), moveId: z.uuid() }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.received',
    context: 'purchasing',
    description: 'Goods came back from the workshop (pieces good, defective and scrapped there, bundle by bundle) and/or unused material it returned.',
    payload: z.strictObject({ ...subcontract, status: subcontractStatus, receiptId: z.uuid(), good: pieces, defective: pieces, scrapped: pieces, bundles: z.number().int().min(0), returnedLines: z.number().int().min(0) }),
    live: subcontractLive,
  }),
  defineEvent({
    type: 'subcontract_order.closed',
    context: 'purchasing',
    description: 'A subcontract order whose goods are all back was closed.',
    payload: z.strictObject({ ...subcontract, status: subcontractStatus }),
    live: subcontractLive,
  }),
  // B-W2a-44: supplier claims and returns to the supplier.
  defineEvent({
    type: 'supplier_claim.created',
    context: 'purchasing',
    description: 'A claim to a supplier was made: typed, from the discrepancies of a receipt, from a lot, or as a Return to supplier.',
    payload: z.strictObject({ ...claim, kind: z.enum(CLAIM_KINDS), partyId: z.uuid(), siteId: z.uuid(), lines: z.number().int().min(0), source: z.enum(['OFFICE', 'DISCREPANCIES', 'LOT', 'RETURN']) }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.updated',
    context: 'purchasing',
    description: "A supplier claim changed: its header (reason, remedy, credit asked, notes) or a draft's lines.",
    payload: z.strictObject({ ...claim, fields: z.array(z.string().min(1).max(40)).max(20) }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.sent',
    context: 'purchasing',
    description: "A supplier claim was sent: by e-mail on the claim's thread (the mail queued), or told to the supplier another way.",
    payload: z.strictObject({ ...claim, again: z.boolean(), outboundId: z.uuid().nullable(), recipients: z.number().int().min(0) }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.answered',
    context: 'purchasing',
    description: "The supplier's answer to a claim was recorded: accepted (a credit or a replacement comes) or rejected.",
    payload: z.strictObject({ ...claim, remedy: z.enum(['CREDIT', 'REPLACEMENT']).nullable(), /** PORTAL: the supplier's own person answered (absent: the office wrote it down). */ by: z.literal('PORTAL').optional() }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.goods_returned',
    context: 'purchasing',
    description: 'Goods of a return claim went back to the supplier: their stock left the site, with the return DDT.',
    payload: z.strictObject({ ...claim, lineIds: z.array(z.uuid()).max(200), moveIds: z.array(z.uuid()).max(200), ddtId: z.uuid().nullable(), ...claimParty }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.closed',
    context: 'purchasing',
    description: 'A supplier claim was closed: settled (credit or replacement received) or given up.',
    payload: z.strictObject({ ...claim, discrepanciesClosed: z.number().int().min(0), ...claimParty }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.reopened',
    context: 'purchasing',
    description: 'A supplier claim is open again: the credit note that had closed it was for something else.',
    payload: z.strictObject({ ...claim, discrepanciesOpened: z.number().int().min(0), ...claimParty }),
    live: claimLive,
  }),
  defineEvent({
    type: 'supplier_claim.cancelled',
    context: 'purchasing',
    description: 'A draft supplier claim was cancelled.',
    payload: z.strictObject(claim),
    live: claimLive,
  }),
  // B-W2a-52: a purchase order's changes after the send (SCM-058, SCM-059, SCM-060, SCM-087). Ids, numbers, counts and
  // states only: no quantity, no price.
  defineEvent({
    type: 'purchase_order.revision_started',
    context: 'purchasing',
    description: 'The buyer started the next revision of a sent purchase order (a change, or a counter-proposal to the supplier’s changes): it is a draft again and its confirm links stopped working.',
    payload: z.strictObject({ ...base, revision: z.number().int().min(2), from: orderStatus, counterProposal: z.boolean(), revokedLinkIds: z.array(z.uuid()).max(100) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.lines_cancelled',
    context: 'purchasing',
    description: 'Lines of a purchase order were cancelled: nothing more of them is wanted; the plan lines they bought are open again and the supplier is told when it holds the order.',
    payload: z.strictObject({ ...base, lineIds: endedLineIds, from: orderStatus, to: orderStatus, reopenedRequirementIds: z.array(z.uuid()).max(400), outboundId: z.uuid().nullable() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.lines_closed_short',
    context: 'purchasing',
    description: 'Lines of a partly received purchase order were closed short: what came is kept, the rest will not come.',
    payload: z.strictObject({ ...base, lineIds: endedLineIds, from: orderStatus, to: orderStatus, reopenedRequirementIds: z.array(z.uuid()).max(400), outboundId: z.uuid().nullable() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.confirm_by_moved',
    context: 'purchasing',
    description: 'The office moved the time by which the supplier is asked to confirm a sent purchase order.',
    payload: z.strictObject({ ...base, confirmBy: z.iso.datetime() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.reminder_sent',
    context: 'purchasing',
    description: 'A reminder to confirm a purchase order went to its supplier, by the buyer or by the daily run of the automatic reminders.',
    payload: z.strictObject({ ...base, revision: z.number().int().min(1), reminderId: z.uuid(), outboundId: z.uuid(), automatic: z.boolean() }),
    live,
  }),
  // B-W2b-14: the Owner's switch for automatic PO confirmation reminders, per company (or tenant-wide).
  defineEvent({
    type: 'purchasing_settings.changed',
    context: 'purchasing',
    description: "The owner switched a company's (or every company's) automatic purchase order confirmation reminders on or off.",
    payload: z.strictObject({ settingsId: z.uuid(), companyId: z.uuid().nullable(), confirmationRemindersEnabled: z.boolean() }),
    live: { permission: 'purchasing.view', fields: ['settingsId', 'companyId', 'confirmationRemindersEnabled'] },
  }),
  // B-W2b-296: purchase orders in depth (the supplier's dates and their history; the delivery tolerances).
  defineEvent({
    type: 'purchase_order.dates_confirmed',
    context: 'purchasing',
    description: "The buyer recorded the days the supplier confirmed for deliveries of a purchase order line.",
    payload: z.strictObject({ ...base, lineId: z.uuid(), deliveryIds: z.array(z.uuid()).min(1).max(52) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.date_changed',
    context: 'purchasing',
    description: "A confirmed day of a purchase order line or of one of its deliveries moved, with its row of the date history.",
    payload: z.strictObject({ ...base, lineId: z.uuid(), deliveryId: z.uuid().nullable(), dateChangeIds: z.array(z.uuid()).min(1).max(2), source: z.enum(['SUPPLIER', 'BUYER']) }),
    live,
  }),
  defineEvent({
    type: 'delivery_tolerance.changed',
    context: 'purchasing',
    description: 'A delivery tolerance (how far over or under the ordered quantity a receipt may be) was added, changed, archived or reactivated.',
    payload: z.strictObject({ toleranceId: z.uuid(), companyId: z.uuid().nullable(), action: z.enum(['CREATED', 'UPDATED', 'ARCHIVED', 'REACTIVATED']) }),
    live: { permission: 'purchasing.view', fields: ['toleranceId', 'companyId', 'action'] },
  }),
  // B-W2b-305: PO approvals (the order waits for a rule's yes, is sent with it, or is a draft again), duplicate, chase.
  defineEvent({
    type: 'purchase_order.approval_asked',
    context: 'purchasing',
    description: 'A purchase order matched an approval rule at its send: it waits for a yes (PENDING_APPROVAL) and nothing in it changes meanwhile.',
    payload: z.strictObject({ ...base, taskId: z.uuid(), revision: z.number().int().min(1) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.approved',
    context: 'purchasing',
    description: 'The purchase order waiting for a yes was approved: it is sent to its supplier right after (the worker), with the words of its send.',
    payload: z.strictObject({ ...base, taskId: z.uuid() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.approval_ended',
    context: 'purchasing',
    description: 'The request for a yes on a purchase order was refused, taken back or found changed: the order is a draft again.',
    payload: z.strictObject({ ...base, taskId: z.uuid(), outcome: z.enum(['REJECTED', 'WITHDRAWN', 'STALE']) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.send_held',
    context: 'purchasing',
    description: "An approved purchase order could not be sent with its yes (a send check failed, or the person who asked can no longer send it): it waits for the buyer's Send.",
    payload: z.strictObject({ ...base, taskId: z.uuid(), codes: z.array(z.string().min(1).max(60)).max(40) }),
    live,
  }),
  // Ordering in one press (purchasing/order-now): the order waits a few seconds as a draft, so its Undo is true; then the worker sends it.
  defineEvent({
    type: 'purchase_order.going',
    context: 'purchasing',
    description: 'A person pressed "Send the order": the draft goes to its supplier in some seconds (by mail, or noted as ordered by WhatsApp or by phone), unless the press is taken back or the order changes.',
    payload: z.strictObject({ ...base, orderVersion: z.number().int().min(1), how: z.enum(GOING_HOWS), askedById: z.uuid(), passedCodes: z.array(z.string().min(1).max(64)).max(20) }),
    live: { permission: 'purchasing.view', fields: ['purchaseOrderId', 'number', 'how'] },
  }),
  // A price that comes after the goods (purchasing/price-after): an order's lines had none, and get it once the Undo is over.
  defineEvent({
    type: 'purchase_order.price_going',
    context: 'purchasing',
    description: 'A person wrote the prices of an order that went "price as agreed": its lines take them in some seconds, unless the press is taken back, or a rule asks a second yes first (`approvedTaskId`: that yes is here). The prices are not in the event.',
    payload: z.strictObject({ ...base, pressId: z.uuid(), askedById: z.uuid(), approvedTaskId: z.uuid().optional() }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.priced',
    context: 'purchasing',
    description: 'The lines of an order that went "price as agreed" have their price now: what came of them gets its value.',
    payload: z.strictObject({ ...base, lines: z.number().int().min(1).max(200) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.going_held',
    context: 'purchasing',
    description: 'An order pressed with "Send the order" could not go (a send check failed meanwhile, or the person may no longer send): it stays a draft and the person is told why on its conversation.',
    payload: z.strictObject({ ...base, codes: z.array(z.string().min(1).max(60)).max(40) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.copied',
    context: 'purchasing',
    description: 'A new draft purchase order was made from the lines of another one (duplicate or reorder).',
    payload: z.strictObject({ ...base, fromPurchaseOrderId: z.uuid(), fromNumber: z.string().min(1).max(40), lines: z.number().int().min(1).max(200) }),
    live,
  }),
  defineEvent({
    type: 'purchase_order.chased',
    context: 'purchasing',
    description: 'The supplier was chased by mail for lines of a purchase order that are late, unconfirmed or confirmed later than needed.',
    payload: z.strictObject({ ...base, lineIds: z.array(z.uuid()).min(1).max(200), outboundId: z.uuid() }),
    live,
  }),
] as const
