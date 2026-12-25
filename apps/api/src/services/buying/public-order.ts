/**
 * Buying — what a supplier (and an approver) sees and answers on the page behind their link. No sign-in: the link is the key.
 *
 *   supplier   /po/ack/<token>       read · opened · confirm (their date, their name, their number) · decline (a reason) · a new link · the PDF
 *   approver   /po/approve/<token>   read · approve (the order goes out by itself when that was asked) · decline
 *
 * The page never shows our stock, our sales or our selling prices. It always says what happened: a link stays readable after
 * the answer. (Until 2026-12-24 a "no" cleared the link, and the page said "link unavailable" after a good press.)
 *
 * The link ends with the order (2026-12-25): cancelled or all here, the page says so and shows no line and no price any more.
 *
 * Every answer is written under a lock on the order: it never moves an order backwards that goods already arrived for, and
 * an order that was cancelled or put in the bin takes no answer.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { buildFactoryPoPdf } from '../supply/factory-po-document.service.js'
import { ensureExpectedShipment, retireExpectedShipments } from '../supply/inbound-shipment.service.js'
import { BuyingError } from './buying-error.js'
import { dayIn } from './edit-draft.js'
import { assertPriced, shownPrice, shownTotal } from './line-price.js'
import { groupLines } from './order-lines.js'
import { countryWords, placeOf } from './order-place.js'
import { languageOf, noteForSupplier, pdfLanguage } from './order-words.js'
import { assertDayAhead } from './wish-day.js'
import { approveAndSend, linkHash, mailOrder, orderLink, type SendResult } from './send-order.js'

type Tx = Prisma.TransactionClient
/** What the page shows: `ask` has the buttons, the others say what happened. */
export type PublicState = 'ask' | 'changed' | 'confirmed' | 'new_date' | 'declined' | 'cancelled' | 'received' | 'expired' | 'replaced'

const GONE = () => new BuyingError('LINK_UNKNOWN', 'This link does not belong to an order. Ask the buyer for a new one.', 404)
const READ = { supplier: true, warehouse: true, items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] }, revisions: { orderBy: { version: 'desc' }, take: 1 } } satisfies Prisma.PurchaseOrderInclude
type Order = Prisma.PurchaseOrderGetPayload<{ include: typeof READ }>

/** The order of a link. An older link is known by its hash: `current` is false, and the page says that a newer one was sent. */
async function findByLink(token: string): Promise<{ po: Order; current: boolean } | null> {
  if (!token || token.length > 1000) return null
  const po = await prisma.purchaseOrder.findFirst({ where: { supplierAckToken: token }, include: READ })
  if (po) return { po, current: true }
  const old = await prisma.supplierComm.findFirst({ where: { linkHash: linkHash(token), purchaseOrderId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { purchaseOrder: { include: READ } } })
  return old?.purchaseOrder ? { po: old.purchaseOrder, current: false } : null
}

const CAN_ANSWER = ['APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED']
const sameDay = (a: Date | null, b: Date | null) => a?.toISOString().slice(0, 10) === b?.toISOString().slice(0, 10)
export const askedForNewDate = (po: { expectedDeliveryDate: Date | null; supplierConfirmedDeliveryDate: Date | null }) =>
  !!po.supplierConfirmedDeliveryDate && !!po.expectedDeliveryDate && po.supplierConfirmedDeliveryDate > po.expectedDeliveryDate && !sameDay(po.supplierConfirmedDeliveryDate, po.expectedDeliveryDate)

/** Nothing of the order stands behind the link any more: a newer link went out, it is too old, the order was cancelled, or all is here. */
const linkEnded = (po: Pick<Order, 'status'>, state: PublicState) => state === 'replaced' || state === 'expired' || state === 'cancelled' || (state === 'received' && po.status === 'RECEIVED')

function stateOf(po: Order, current: boolean, now: Date): PublicState {
  if (po.status === 'CANCELLED' || po.deletedAt) return po.supplierDeclinedAt && !po.declineSettledAt && !po.deletedAt ? 'declined' : 'cancelled'
  if (!current || po.status === 'DRAFT' || po.status === 'REVIEW') return 'replaced'
  if (po.status === 'RECEIVED' || po.status === 'PARTIAL') return 'received'
  if (po.supplierConfirmedAt) return askedForNewDate(po) ? 'new_date' : 'confirmed'
  if (po.supplierAckExpiresAt && po.supplierAckExpiresAt < now) return 'expired'
  return po.revisions[0]?.appliedAt ? 'changed' : 'ask'
}

/**
 * The lines as the holder of the link reads them. Their price has its own name (`eachCents`): `unitCostCents` is held back
 * from everybody without the cost right, so from every page without a sign-in, and the supplier saw no price at all.
 */
const publicGroups = async (items: Order['items']) => (await groupLines(items, { forSupplier: true })).map((g) => ({
  key: g.key, name: g.name, colour: g.colour, sku: g.sku, photoUrl: g.photoUrl, pieces: g.pieces, eachCents: g.unitCostCents, sumCents: g.cents,
  /** All of it is free of charge: the page says it instead of 0.00. */
  free: g.cells.every((c) => c.freeOfCharge),
  cells: g.cells.map((c) => ({ sku: c.sku, label: c.label, theirNumber: c.theirNumber, quantity: c.quantity, note: c.note, ...(c.freeOfCharge ? { free: true } : {}), ...(g.unitCostCents == null ? { eachCents: c.unitCostCents } : {}) })),
}))

export async function readPublicOrder(token: string, now = new Date()) {
  const found = await findByLink(token)
  if (!found) throw GONE()
  const { po, current } = found
  const state = stateOf(po, current, now)
  const brand = await prisma.brandSettings.findFirst({ select: { companyName: true, logoUrl: true, contactEmail: true, contactPhone: true } })
  const language = languageOf(po, po.supplier)
  const place = placeOf(po.shipToAddress, po.warehouse)
  // An old link says only that there is a newer one: its order may show numbers this mail never named.
  const closed = linkEnded(po, state)
  return {
    state, language,
    company: { name: brand?.companyName ?? null, logoUrl: brand?.logoUrl ?? null, email: brand?.contactEmail ?? null, phone: brand?.contactPhone ?? null },
    poNumber: po.poNumber,
    supplier: po.supplier ? { name: po.supplier.name } : null,
    linkUntil: po.supplierAckExpiresAt, canAskNewLink: (state === 'replaced' || state === 'expired') && !po.deletedAt && CAN_ANSWER.includes(po.status), linkAsked: !!po.supplierLinkAskedAt,
    // Until the new page is live, the page that suppliers have open reads these too.
    status: po.status, expired: state === 'replaced' || state === 'expired', supplierAckExpiresAt: po.supplierAckExpiresAt,
    canAnswer: current && ['ask', 'changed', 'confirmed', 'new_date', 'declined'].includes(state),
    answeredAt: po.supplierDeclinedAt ?? po.supplierConfirmedAt, answeredBy: po.supplierAnsweredBy, declineReason: po.supplierDeclineReason, theirNumber: po.supplierReference,
    ...(closed ? { currencyCode: po.currencyCode, totalCents: 0, items: [], expectedDeliveryDate: null, supplierConfirmedAt: null, supplierConfirmedDeliveryDate: null, notes: null } : {
      currencyCode: po.currencyCode, totalCents: shownTotal(po.totalCents, po.items), pieces: po.items.reduce((n, i) => n + i.quantityOrdered, 0),
      expectedDeliveryDate: po.expectedDeliveryDate, supplierConfirmedDeliveryDate: po.supplierConfirmedDeliveryDate, supplierConfirmedAt: po.supplierConfirmedAt,
      deliverTo: place ? { city: place.city, country: countryWords(place.country, language === 'zh' ? 'zh-CN' : language), lines: place.lines.filter((l) => l !== countryWords(place.country)) } : null,
      payment: po.paymentTerms ?? po.supplier?.paymentTerms ?? null,
      notes: noteForSupplier(po.notes), groups: await publicGroups(po.items),
      items: po.items.map((i) => ({ sku: i.sku, supplierSku: i.supplierSku, quantityOrdered: i.quantityOrdered, eachCents: shownPrice(i), note: i.note })),
      pdfHref: `/api/po/ack/${encodeURIComponent(token)}/order.pdf`,
    }),
  }
}

/** The page tells that it is open. (A mail scanner that follows the link runs no page, so it opens nothing.) */
export async function markOpened(token: string): Promise<{ ok: true }> {
  const found = await findByLink(token)
  if (!found) throw GONE()
  if (found.current && !found.po.supplierOpenedAt) {
    const { count } = await prisma.purchaseOrder.updateMany({ where: { id: found.po.id, supplierOpenedAt: null }, data: { supplierOpenedAt: new Date() } })
    if (count) publishPoEvent({ type: 'po.updated', poId: found.po.id, reason: 'supplier-opened', ts: Date.now() })
  }
  return { ok: true }
}

/**
 * The order of a working link, locked, when it may still be answered; else the refusal in words. `afterNo`: a yes may follow
 * a no that nobody dealt with yet (a wrong press).
 */
async function lockForAnswer(tx: Tx, token: string, afterNo = false) {
  const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "PurchaseOrder" WHERE "supplierAckToken" = ${token} FOR UPDATE`
  if (!row) throw new BuyingError('LINK_REPLACED', 'A newer link was sent for this order. Please use that one.', 410)
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: row.id }, include: { supplier: { select: { id: true, name: true } } } })
  const takenBack = afterNo && po.status === 'CANCELLED' && !!po.supplierDeclinedAt && !po.declineSettledAt
  if (po.deletedAt || (po.status === 'CANCELLED' && !takenBack)) throw new BuyingError(po.supplierDeclinedAt ? 'DECLINED' : 'CANCELLED', po.supplierDeclinedAt ? 'You said no to this order already.' : 'The buyer cancelled this order.')
  if (!takenBack && !CAN_ANSWER.includes(po.status)) throw new BuyingError('ARRIVED', 'Goods of this order arrived already, so the answer cannot change any more. Please write to the buyer.')
  if (po.supplierAckExpiresAt && po.supplierAckExpiresAt < new Date()) throw new BuyingError('LINK_ENDED', 'This link has ended. Ask for a new one.', 410)
  return po
}
const words = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '') || null
const day = (at: Date) => at.toISOString().slice(0, 10)
/** `heard`: the supplier told a person (by phone, by chat), and that person wrote it down. Then nobody opened the page. */
interface Heard { userId: string | null }
const keepAnswer = (tx: Tx, po: { id: string; supplierId: string | null }, body: string, heard?: Heard) => po.supplierId
  ? tx.supplierComm.create({ data: { supplierId: po.supplierId, purchaseOrderId: po.id, channel: heard ? 'NOTE' : 'PORTAL', direction: 'IN', kind: 'ANSWER', body, ...(heard ? { byUserId: heard.userId } : {}) } }) : null

/** "They said yes" or "They said no" on the phone: the same as their own press on the page. */
export async function answerHeard(id: string, input: { yes?: unknown; date?: unknown; reason?: unknown }, userId: string | null) {
  const { link } = await orderLink(id, userId, { toAnswer: true })
  const token = link.slice(link.lastIndexOf('/') + 1)
  return input.yes === false ? declineOrder(token, { reason: input.reason }, { userId }) : confirmOrder(token, { confirmedDeliveryDate: input.date }, { userId })
}

export async function confirmOrder(token: string, input: { confirmedDeliveryDate?: unknown; name?: unknown; reference?: unknown }, heard?: Heard) {
  const theirs = input.confirmedDeliveryDate ? dayIn(input.confirmedDeliveryDate) : null
  const done = await prisma.$transaction(async (tx) => {
    const po = await lockForAnswer(tx, token, true)
    const at = new Date()
    const promised = theirs ?? po.expectedDeliveryDate
    const status = po.status === 'APPROVED' || po.status === 'SUBMITTED' || po.status === 'CANCELLED' ? 'ACKNOWLEDGED' as const : po.status
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status, supplierConfirmedAt: at, supplierConfirmedDeliveryDate: promised, supplierOpenedAt: po.supplierOpenedAt ?? (heard ? null : at), version: { increment: 1 },
        supplierAnsweredBy: words(input.name, 80) ?? po.supplierAnsweredBy, supplierReference: words(input.reference, 80) ?? po.supplierReference,
        ...(po.submittedAt ? {} : { submittedAt: at }), ...(po.status === 'CANCELLED' ? { cancelledAt: null, cancelledReason: null, supplierDeclinedAt: null, supplierDeclineReason: null } : {}), ...(status !== po.status ? { acknowledgedAt: at } : {}),
      },
    })
    // A link sent by hand: the supplier's yes is the proof that they have the order. After a no it is expected again.
    const expected = po.status === 'APPROVED' || po.status === 'CANCELLED' ? await ensureExpectedShipment(tx, po.id) : null
    // Inbound A3 — the expected delivery follows the supplier's date, unless a person already set another.
    const was = po.supplierConfirmedDeliveryDate ?? po.expectedDeliveryDate ?? null
    await tx.inboundShipment.updateMany({
      where: { purchaseOrderId: po.id, status: { in: ['DRAFT', 'SUBMITTED'] }, deletedAt: null, OR: [{ expectedAt: null }, ...(was ? [{ expectedAt: was }] : [])] },
      data: { expectedAt: promised },
    })
    await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: po.id, appliedAt: { not: null }, supplierAckedAt: null, status: { in: ['SUPPLIER_NOTIFIED', 'APPLIED'] } }, data: { status: 'SUPPLIER_ACKED', supplierAckedAt: at } })
    await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: po.id, status: 'SUPPLIER_NOTIFIED' }, data: { status: 'SUPPLIER_ACKED', supplierAckedAt: at } })
    const other = promised && po.expectedDeliveryDate && day(promised) !== day(po.expectedDeliveryDate)
    await keepAnswer(tx, po, other ? `Confirmed for ${day(promised)}. We asked for ${day(po.expectedDeliveryDate!)}.` : `Confirmed${promised ? ` for ${day(promised)}` : ''}.`, heard)
    return { po, status, at, promised, expected }
  })
  if (done.expected?.shipmentId) publishInboundEvent({ type: done.expected.created ? 'inbound.created' : 'inbound.updated', shipmentId: done.expected.shipmentId, ts: Date.now() })
  publishPoEvent({ type: 'po.transitioned', poId: done.po.id, poNumber: done.po.poNumber, fromStatus: done.po.status, toStatus: done.status, ts: Date.now() })
  return { ok: true as const, confirmedAt: done.at, confirmedDeliveryDate: done.promised }
}

/**
 * The supplier says no. The order delivers nothing, so it counts nowhere any more (CANCELLED), and its expected delivery goes.
 * It stays in the list as "Declined" until a person changes it (it is a draft again then) or cancels it for good.
 */
export async function declineOrder(token: string, input: { reason?: unknown; name?: unknown }, heard?: Heard) {
  const reason = words(input.reason, 500)
  const done = await prisma.$transaction(async (tx) => {
    const po = await lockForAnswer(tx, token)
    const moving = await tx.inboundShipment.findFirst({ where: { purchaseOrderId: po.id, deletedAt: null, OR: [{ status: { in: ['IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] } }, { items: { some: { quantityReceived: { gt: 0 } } } }] }, select: { id: true } })
    if (moving) throw new BuyingError('ON_THE_WAY', 'Goods of this order are on the way already. Please write to the buyer.')
    const at = new Date()
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'CANCELLED', cancelledAt: at, cancelledReason: reason ? `Supplier declined: ${reason}` : 'Supplier declined via ack link', version: { increment: 1 },
        supplierDeclinedAt: at, supplierDeclineReason: reason, declineSettledAt: null, supplierConfirmedAt: null, supplierConfirmedDeliveryDate: null,
        supplierAnsweredBy: words(input.name, 80) ?? po.supplierAnsweredBy, supplierOpenedAt: po.supplierOpenedAt ?? (heard ? null : at),
      },
    })
    await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: po.id, status: { in: ['PENDING', 'SUPPLIER_NOTIFIED', 'APPLIED'] } }, data: { status: 'SUPPLIER_DECLINED' } })
    await keepAnswer(tx, po, reason ? `Declined: ${reason}` : 'Declined, without a reason.', heard)
    return { po, retired: await retireExpectedShipments(tx, po.id, { bin: false }) }
  })
  for (const shipmentId of done.retired) publishInboundEvent({ type: 'inbound.cancelled', shipmentId, ts: Date.now() })
  publishPoEvent({ type: 'po.transitioned', poId: done.po.id, poNumber: done.po.poNumber, fromStatus: done.po.status, toStatus: 'CANCELLED', ts: Date.now() })
  return { ok: true as const }
}

/**
 * "Send me a new link": to the address we have, never to one typed on the page. Nobody learns that address here. When the
 * mail cannot go (sending is off, no address), the wish stands on the order and a person sends the link.
 */
export async function askNewLink(token: string): Promise<{ ok: true; mailed: boolean }> {
  const found = await findByLink(token)
  if (!found) throw GONE()
  const { po } = found
  if (po.deletedAt || !CAN_ANSWER.includes(po.status)) throw new BuyingError('CLOSED', 'This order is closed. Please write to the buyer.')
  // One mail an hour at most: anybody with the old link can press the button.
  const recent = await prisma.supplierComm.findFirst({ where: { purchaseOrderId: po.id, channel: 'EMAIL', mailState: 'SENT', sentAt: { gt: new Date(Date.now() - 3_600_000) } }, select: { id: true } })
  if (recent) return { ok: true, mailed: true }
  // An old order with a line without a price goes out by no door: then the wish stands on the order, and a person types the price.
  const mail = await mailOrder(po.id, { actor: null }).catch((error) => { if (error instanceof BuyingError) return null; throw error })
  if (mail?.state !== 'SENT') {
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { supplierLinkAskedAt: new Date() } })
    publishPoEvent({ type: 'po.updated', poId: po.id, reason: 'supplier-asks-link', ts: Date.now() })
  }
  return { ok: true, mailed: mail?.state === 'SENT' }
}

/** The same PDF as in the mail, for the one order of a working link. */
export async function publicPdf(token: string) {
  const found = await findByLink(token)
  if (!found) throw GONE()
  const state = stateOf(found.po, found.current, new Date())
  if (linkEnded(found.po, state)) throw new BuyingError('LINK_ENDED', state === 'cancelled' ? 'The buyer cancelled this order.' : state === 'received' ? 'All goods of this order are here: it is closed.' : 'This link has ended. Ask for a new one.', 410)
  return (await buildFactoryPoPdf(found.po.id, { locale: pdfLanguage(languageOf(found.po, found.po.supplier)) })) ?? (() => { throw GONE() })()
}

// ── the approver ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** The order was changed after the mail (then it is asked anew), or the link was never one of ours. */
const APPROVER_GONE = () => new BuyingError('LINK_UNKNOWN', 'This link does not count any more: the order was changed, or a newer mail was sent. Please open the newest mail.', 404)
export type ApproverState = 'ask' | 'approved' | 'declined' | 'closed' | 'expired'
const approverState = (po: { status: string; deletedAt: Date | null; approverAckExpiresAt: Date | null; approvedAt: Date | null; cancelledReason: string | null }): ApproverState => {
  if (po.deletedAt || po.status === 'CANCELLED') return 'closed'
  if (po.status === 'DRAFT') return po.cancelledReason?.startsWith('Approver declined') ? 'declined' : 'closed'
  if (po.status !== 'REVIEW') return 'approved'
  return po.approverAckExpiresAt && po.approverAckExpiresAt < new Date() ? 'expired' : 'ask'
}

export async function readApproverOrder(token: string) {
  const po = token ? await prisma.purchaseOrder.findFirst({ where: { approverAckToken: token }, include: READ }) : null
  if (!po) throw APPROVER_GONE()
  const brand = await prisma.brandSettings.findFirst({ select: { companyName: true, logoUrl: true } })
  const place = placeOf(po.shipToAddress, po.warehouse)
  return {
    state: approverState(po), company: { name: brand?.companyName ?? null, logoUrl: brand?.logoUrl ?? null },
    poNumber: po.poNumber, status: po.status, currencyCode: po.currencyCode, totalCents: shownTotal(po.totalCents, po.items), pieces: po.items.reduce((n, i) => n + i.quantityOrdered, 0),
    expectedDeliveryDate: po.expectedDeliveryDate, notes: noteForSupplier(po.notes), goesOutAfter: po.sendWhenApproved === true,
    expired: approverState(po) === 'expired', approverAckExpiresAt: po.approverAckExpiresAt,
    supplier: po.supplier ? { name: po.supplier.name, email: po.supplier.email } : null, deliverTo: place ? { city: place.city, lines: place.lines } : null,
    groups: await publicGroups(po.items),
    items: po.items.map((i) => ({ sku: i.sku, quantityOrdered: i.quantityOrdered, eachCents: shownPrice(i), note: i.note })),
  }
}

async function lockForApprover(tx: Tx, token: string) {
  const [row] = token ? await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "PurchaseOrder" WHERE "approverAckToken" = ${token} FOR UPDATE` : []
  if (!row) throw APPROVER_GONE()
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: row.id }, include: { items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } } })
  const state = approverState(po)
  if (state === 'expired') throw new BuyingError('LINK_ENDED', 'Link has expired. Please ask the buyer to re-submit for review.', 410)
  if (state !== 'ask') throw new BuyingError('ANSWERED', po.deletedAt ? 'This order was deleted.' : `PO is currently ${po.status}; nothing to approve.`)
  return po
}

/** The yes by mail. When "Approve and send" was pressed before, the order goes out now by itself. */
export async function approveByLink(token: string): Promise<{ ok: true; approvedAt: Date; sent: SendResult | null }> {
  const at = new Date()
  const po = await prisma.$transaction(async (tx) => {
    const po = await lockForApprover(tx, token)
    assertPriced(po.poNumber, po.items)
    assertDayAhead(po.poNumber, po.expectedDeliveryDate, at)
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'APPROVED', approvedAt: at, approvedByUserId: 'approver-email', cancelledReason: null, version: { increment: 1 } } })
    return po
  })
  publishPoEvent({ type: 'po.transitioned', poId: po.id, poNumber: po.poNumber, fromStatus: 'REVIEW', toStatus: 'APPROVED', ts: Date.now() })
  const sent = po.sendWhenApproved ? await approveAndSend(po.id, { actor: null, mayApprove: false }).catch(() => null) : null
  return { ok: true, approvedAt: at, sent }
}

export async function declineByLink(token: string, input: { reason?: unknown }): Promise<{ ok: true }> {
  const reason = words(input.reason, 500)
  const po = await prisma.$transaction(async (tx) => {
    const po = await lockForApprover(tx, token)
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: 'DRAFT', reviewedAt: null, reviewedByUserId: null, sendWhenApproved: null, cancelledReason: reason ? `Approver declined: ${reason}` : 'Approver declined via email link', version: { increment: 1 } },
    })
    return po
  })
  publishPoEvent({ type: 'po.transitioned', poId: po.id, poNumber: po.poNumber, fromStatus: 'REVIEW', toStatus: 'DRAFT', ts: Date.now() })
  return { ok: true }
}
