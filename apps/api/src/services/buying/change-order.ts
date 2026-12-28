/**
 * Buying — an order the supplier HAS is changed, and the supplier hears of it.
 *
 *   applyRevision     a change that was prepared (the old pages, "Changes") becomes the order
 *   changeSentOrder   "Save and tell the supplier": prepares and applies in one press
 *   acceptNewDate     the supplier said yes for another day, and we take it
 *   cancelOrder       cancels an order, also one that was sent, while nothing of it is on the way or here
 *   reopenDeclined    "Change order" after a no: the same order is a draft again
 *
 * After a change the supplier's old yes counts no more: the order waits for a new one, with a new PDF and a new link, and the
 * old link stops. The state says what is true: APPLIED (the supplier does not know yet), SUPPLIER_NOTIFIED (the mail left),
 * SUPPLIER_ACKED (they pressed Confirm). Until 2026-12-24 the change wrote "the supplier said yes" by itself.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { ensureExpectedShipment, retireExpectedShipments, type EnsuredExpected } from '../supply/inbound-shipment.service.js'
import { settleQuietly } from '../supply/goods-cost.js'
import { readYesCheck } from './approval-limit.js'
import { BuyingError } from './buying-error.js'
import { dayIn, keepFactoryNaming, withCosts } from './edit-draft.js'
import { assertPriced } from './line-price.js'
import { mailOrder, type MailResult } from './send-order.js'
import { askedForNewDate } from './public-order.js'
import { assertNewDay } from './wish-day.js'

type Tx = Prisma.TransactionClient
export interface ChangeLine { productId: string | null; supplierSku: string | null; sku: string; quantityOrdered: number; unitCostCents: number; freeOfCharge?: boolean; note: string | null }
/** The part of the head a supplier reads. */
export interface ChangeHead { expectedDeliveryDate?: string | null; warehouseId?: string | null; notes?: string | null; paymentTerms?: string | null }
interface Snapshot { before: ChangeLine[]; after: ChangeLine[]; beforeTotalCents: number; afterTotalCents: number; editVersion?: number; headBefore?: ChangeHead; headAfter?: ChangeHead }

const HAS_IT = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL']
/** A change prepared while the last pieces came in (or were closed short) is still written down. */
const MAY_CHANGE = [...HAS_IT, 'RECEIVED']
/** Nothing more comes with these: their price is history. */
const CLOSED_DELIVERY = ['CANCELLED', 'CLOSED', 'RECONCILED', 'RECEIVED']
const totalOf = (lines: readonly ChangeLine[]) => lines.reduce((sum, l) => sum + Math.max(0, l.unitCostCents) * Math.max(0, l.quantityOrdered), 0)
export const snapshotOf = (items: readonly ChangeLine[]): ChangeLine[] => items.map(({ productId, supplierSku, sku, quantityOrdered, unitCostCents, freeOfCharge, note }) => ({ productId, supplierSku, sku, quantityOrdered, unitCostCents, ...(freeOfCharge ? { freeOfCharge } : {}), note }))

/**
 * The new lines take the place of the old. What belongs to a line stays with its SKU: the factory's names, the pieces that
 * arrived (and their deliveries), the pieces that were closed short. A new price goes to the open deliveries of the line: goods
 * come into stock at the price of their delivery line, and until 2026-12-25 that one kept the old price of the order. A price
 * somebody typed in Inbound (it differs from the old one) stays. Pieces that are in stock already get the new price with "Use
 * the new cost" (order-costs.ts says how many wait).
 */
async function replaceLines(tx: Tx, id: string, after: readonly ChangeLine[]) {
  const stored = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }], select: { sku: true, factoryName: true, factorySize: true, factorySpec: true, quantityCancelled: true } })
  const naming = keepFactoryNaming(after, stored)
  const linked = await tx.inboundShipmentItem.findMany({ where: { purchaseOrderItem: { purchaseOrderId: id } }, select: { id: true, quantityReceived: true, unitCostCents: true, inboundShipment: { select: { status: true, deletedAt: true } }, purchaseOrderItem: { select: { sku: true, unitCostCents: true } } } })
  const closedShort = new Map<string, number>()
  for (const s of stored) if (s.quantityCancelled > 0) closedShort.set(s.sku, (closedShort.get(s.sku) ?? 0) + s.quantityCancelled)
  await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } })
  await tx.purchaseOrderItem.createMany({
    data: after.map((it, lineOrder) => ({ purchaseOrderId: id, productId: it.productId ?? null, sku: it.sku, supplierSku: it.supplierSku ?? null, quantityOrdered: it.quantityOrdered, unitCostCents: it.unitCostCents, freeOfCharge: it.freeOfCharge === true, note: it.note ?? null, lineOrder, ...naming[lineOrder] })),
  })
  const fresh = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, orderBy: { lineOrder: 'asc' }, select: { id: true, sku: true, quantityOrdered: true, unitCostCents: true } })
  const firstOf = new Map<string, (typeof fresh)[number]>()
  for (const line of fresh) if (!firstOf.has(line.sku)) firstOf.set(line.sku, line)
  const received = new Map<string, number>()
  for (const l of linked) {
    const to = l.purchaseOrderItem ? firstOf.get(l.purchaseOrderItem.sku) : undefined
    if (!to) continue
    const follows = !CLOSED_DELIVERY.includes(l.inboundShipment.status) && !l.inboundShipment.deletedAt && l.unitCostCents === l.purchaseOrderItem!.unitCostCents
    await tx.inboundShipmentItem.update({ where: { id: l.id }, data: { purchaseOrderItemId: to.id, ...(follows ? { unitCostCents: to.unitCostCents } : {}) } })
    received.set(to.id, (received.get(to.id) ?? 0) + l.quantityReceived)
  }
  for (const [sku, line] of firstOf) {
    const here = received.get(line.id) ?? 0
    // Never above what is still open: the change may have cut the order.
    const closed = Math.min(closedShort.get(sku) ?? 0, Math.max(0, line.quantityOrdered - here))
    if (here > 0 || closed > 0) await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { quantityReceived: here, quantityCancelled: closed } })
  }
}

const onTheirWay = async (tx: Tx, id: string, status: string) => status === 'PARTIAL' || status === 'RECEIVED'
  || (await tx.inboundShipment.count({ where: { purchaseOrderId: id, deletedAt: null, status: { notIn: ['DRAFT', 'SUBMITTED', 'CANCELLED'] } } })) > 0

async function apply(tx: Tx, id: string, revision: { id: string; status: string; snapshotJson: Prisma.JsonValue }, actor: string | null) {
  const snapshot = revision.snapshotJson as unknown as Snapshot
  const after = snapshot?.after ?? []
  if (!after.length) throw new BuyingError('NO_LINES', 'Revision has no items to apply', 400)
  // Only the copy that was read: a save from another tab since then fails this, and nothing is written.
  const marked = await tx.purchaseOrderRevision.updateMany({ where: { id: revision.id, status: revision.status, snapshotJson: { equals: revision.snapshotJson as Prisma.InputJsonValue } }, data: { status: 'APPLIED', appliedAt: new Date() } })
  if (marked.count === 0) throw new Error('REVISION_CHANGED')
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true, status: true, deletedAt: true, expectedDeliveryDate: true } })
  assertPriced(po.poNumber, after)
  if (po.deletedAt || !MAY_CHANGE.includes(po.status)) throw new BuyingError('NOT_SENT', `${po.poNumber} is ${po.deletedAt ? 'in the bin' : po.status.toLowerCase()}: only an order the supplier has is changed this way.`)
  await replaceLines(tx, id, after)
  const head = snapshot.headAfter ?? {}
  // A new wish must lie ahead. Goods that are on their way or partly here: the day is written down as it is.
  if (head.expectedDeliveryDate && !(await onTheirWay(tx, id, po.status))) assertNewDay(dayIn(head.expectedDeliveryDate), po.expectedDeliveryDate)
  const status = po.status === 'ACKNOWLEDGED' || po.status === 'CONFIRMED' ? 'SUBMITTED' as const : po.status
  await tx.purchaseOrder.update({
    where: { id },
    data: {
      totalCents: totalOf(after), version: { increment: 1 }, status, supplierConfirmedAt: null, supplierConfirmedDeliveryDate: null, acknowledgedAt: null,
      // The old link ends with the change itself, not with the mail about it.
      supplierAckToken: null, supplierAckExpiresAt: null, supplierOpenedAt: null, supplierLinkAskedAt: null,
      ...(head.expectedDeliveryDate !== undefined ? { expectedDeliveryDate: dayIn(head.expectedDeliveryDate) } : {}),
      ...(head.warehouseId !== undefined ? { warehouseId: head.warehouseId } : {}), ...(head.notes !== undefined ? { notes: head.notes } : {}), ...(head.paymentTerms !== undefined ? { paymentTerms: head.paymentTerms } : {}),
    },
  })
  await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: id, id: { not: revision.id }, status: { in: ['PENDING', 'SUPPLIER_NOTIFIED', 'APPLIED'] } }, data: { status: 'SUPERSEDED' } })
  if (head.expectedDeliveryDate !== undefined || head.warehouseId !== undefined) {
    await tx.inboundShipment.updateMany({
      where: { purchaseOrderId: id, status: { in: ['DRAFT', 'SUBMITTED'] }, deletedAt: null },
      data: { ...(head.expectedDeliveryDate !== undefined ? { expectedAt: dayIn(head.expectedDeliveryDate) } : {}), ...(head.warehouseId !== undefined ? { warehouseId: head.warehouseId } : {}), version: { increment: 1 } },
    })
  }
  // The expected delivery follows the new quantities (added, or lowered where nothing is on its way yet).
  return ensureExpectedShipment(tx, id)
}

const inboundMoved = (ensured: EnsuredExpected) => {
  if (!ensured.shipmentId || !(ensured.created || ensured.changed)) return
  publishInboundEvent(ensured.created ? { type: 'inbound.created', shipmentId: ensured.shipmentId, ts: Date.now() } : { type: 'inbound.updated', shipmentId: ensured.shipmentId, reason: 'po-revised', ts: Date.now() })
}

/** The mail after the change is saved: a mail that fails never takes the change back, and the state says that they do not know. */
async function tellSupplier(id: string, revisionId: string, actor: string | null, reason: string | null): Promise<MailResult | null> {
  publishPoEvent({ type: 'po.updated', poId: id, reason: 'revision-applied', ts: Date.now() })
  // Pieces that came in while a line had no price get their cost now that it has one.
  await settleQuietly({ shipmentIds: (await prisma.inboundShipment.findMany({ where: { purchaseOrderId: id }, select: { id: true } })).map((s) => s.id) }, { actor, source: 'order-changed' })
  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { supplierId: true } })
  if (!po.supplierId) return null
  const mail = await mailOrder(id, { kind: 'CHANGE', actor, newLink: true, reason })
  if (mail.state === 'SENT') await prisma.purchaseOrderRevision.updateMany({ where: { id: revisionId, status: 'APPLIED' }, data: { status: 'SUPPLIER_NOTIFIED', supplierNotifiedAt: new Date() } })
  return mail
}

async function mayRaise(id: string, after: readonly ChangeLine[], mayApprove: boolean) {
  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true, totalCents: true, currencyCode: true } })
  const totalCents = totalOf(after)
  if (mayApprove || totalCents <= po.totalCents) return
  const check = await readYesCheck(prisma as never, { totalCents, currencyCode: po.currencyCode })
  if (check.needsYes) throw new BuyingError('NEEDS_YES', `${po.poNumber} would need a second yes with this change. A person who may approve orders must save it.`, 403, { reason: check.reason, limitCents: check.limitCents })
}

export async function applyRevision(id: string, revisionId: string, options: { actor: string | null; mayApprove: boolean }): Promise<{ ok: true; applied: string; mail: MailResult | null }> {
  const revision = await prisma.purchaseOrderRevision.findUnique({ where: { id: revisionId } })
  if (!revision || revision.purchaseOrderId !== id) throw new BuyingError('NOT_FOUND', 'Revision not found', 404)
  if (revision.status !== 'PENDING') throw new BuyingError('NOT_OPEN', `Revision is ${revision.status}; only PENDING revisions can be applied`)
  await mayRaise(id, (revision.snapshotJson as unknown as Snapshot)?.after ?? [], options.mayApprove)
  inboundMoved(await prisma.$transaction((tx) => apply(tx, id, revision, options.actor), { maxWait: 10_000, timeout: 30_000 }))
  return { ok: true, applied: revisionId, mail: await tellSupplier(id, revisionId, options.actor, revision.reason) }
}

export async function changeSentOrder(id: string, input: { version: number; items: Array<Omit<ChangeLine, 'unitCostCents'> & { unitCostCents?: number | null }>; head?: ChangeHead; reason?: string | null }, options: { actor: string | null; mayApprove: boolean }) {
  const old = await prisma.purchaseOrder.findUnique({ where: { id }, select: { supplierId: true, currencyCode: true, items: { select: { sku: true, unitCostCents: true, freeOfCharge: true } } } })
  if (!old) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  const priced = await withCosts(prisma as unknown as Tx, old, input.items, old.items)
  const after = snapshotOf(priced.map((l) => ({ ...l, productId: l.productId ?? null, supplierSku: l.supplierSku ?? null, note: l.note ?? null }))).filter((l) => l.quantityOrdered > 0)
  if (!after.length) throw new BuyingError('NO_LINES', 'An order without pieces is no order. Cancel it instead.', 400)
  await mayRaise(id, after, options.mayApprove)
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] }, revisions: { orderBy: { version: 'desc' }, take: 1, select: { version: true } } } })
    if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (po.version !== input.version) throw new BuyingError('VERSION', 'Somebody changed this order in the meantime. Look at it again, then save.', 409, { current: { id, version: po.version, status: po.status } })
    const here = new Map<string, number>()
    for (const i of po.items) here.set(i.sku, (here.get(i.sku) ?? 0) + i.quantityReceived)
    for (const [sku, received] of here) {
      const now = after.filter((l) => l.sku === sku).reduce((n, l) => n + l.quantityOrdered, 0)
      if (received > now) throw new BuyingError('ALREADY_HERE', `${sku}: ${received} pieces arrived already. The order cannot go below that.`)
    }
    const before = snapshotOf(po.items)
    const head = input.head ?? {}
    const headBefore = Object.fromEntries(Object.keys(head).map((k) => { const v = po[k as keyof ChangeHead] as unknown; return [k, v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null] })) as ChangeHead
    if (JSON.stringify(before) === JSON.stringify(after) && JSON.stringify(headBefore) === JSON.stringify(head)) throw new BuyingError('NOTHING', 'Nothing was changed.', 400)
    const snapshot: Snapshot = { before, after, beforeTotalCents: totalOf(before), afterTotalCents: totalOf(after), ...(Object.keys(head).length ? { headBefore, headAfter: head } : {}) }
    const revision = await tx.purchaseOrderRevision.create({ data: { purchaseOrderId: id, version: (po.revisions[0]?.version ?? 1) + 1, reason: input.reason?.trim() || null, status: 'PENDING', snapshotJson: snapshot as unknown as Prisma.InputJsonValue, createdBy: options.actor } })
    return { revision, ensured: await apply(tx, id, revision, options.actor) }
  }, { maxWait: 10_000, timeout: 30_000 })
  inboundMoved(done.ensured)
  return { ok: true as const, revisionId: done.revision.id, mail: await tellSupplier(id, done.revision.id, options.actor, input.reason ?? null) }
}

/** "Accept 26 Jan": our date becomes theirs. */
export async function acceptNewDate(id: string): Promise<{ ok: true; expectedDeliveryDate: Date }> {
  const at = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { status: true, deletedAt: true, expectedDeliveryDate: true, supplierConfirmedDeliveryDate: true } })
    if (!po || po.deletedAt) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (!askedForNewDate(po)) throw new BuyingError('NO_NEW_DATE', 'The supplier asked for no other date.')
    await tx.purchaseOrder.update({ where: { id }, data: { expectedDeliveryDate: po.supplierConfirmedDeliveryDate, version: { increment: 1 } } })
    return po.supplierConfirmedDeliveryDate!
  })
  publishPoEvent({ type: 'po.updated', poId: id, reason: 'date-accepted', ts: Date.now() })
  return { ok: true, expectedDeliveryDate: at }
}

/**
 * Cancels an order. One the supplier has is cancelled only while nothing of it is on the way or here, and they get a mail (when
 * sending is on); the page behind their link says it too. After a supplier's no, this settles it.
 */
export async function cancelOrder(id: string, input: { reason?: string | null }, actor: string | null): Promise<{ ok: true; mail: MailResult | null }> {
  const reason = input.reason?.trim().slice(0, 500) || null
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { id: true, poNumber: true, status: true, deletedAt: true, supplierDeclinedAt: true, declineSettledAt: true } })
    if (!po || po.deletedAt) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (po.status === 'CANCELLED') {
      if (po.supplierDeclinedAt && !po.declineSettledAt) await tx.purchaseOrder.update({ where: { id }, data: { declineSettledAt: new Date(), version: { increment: 1 } } })
      return { po, retired: [] as string[], tell: false, settled: true }
    }
    if (po.status === 'RECEIVED' || po.status === 'PARTIAL') throw new BuyingError('ARRIVED', `Goods of ${po.poNumber} arrived already. Close the rest in Inbound instead.`)
    const moving = await tx.inboundShipment.findFirst({ where: { purchaseOrderId: id, deletedAt: null, OR: [{ status: { in: ['IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] } }, { items: { some: { quantityReceived: { gt: 0 } } } }] }, select: { id: true } })
    if (moving) throw new BuyingError('ON_THE_WAY', `Goods of ${po.poNumber} are on the way already. Speak with the supplier, then close the delivery in Inbound.`)
    const going = await tx.supplierComm.findFirst({ where: { purchaseOrderId: id, mailState: 'WAITING', createdAt: { gt: new Date(Date.now() - 180_000) } }, select: { id: true } })
    if (going) throw new BuyingError('MAIL_GOING', 'The mail to the supplier is going out right now. Try again in a minute.')
    await tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledReason: reason ?? 'no reason given', sendWhenApproved: null, version: { increment: 1 } } })
    await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: id, status: { in: ['PENDING', 'APPLIED', 'SUPPLIER_NOTIFIED'] } }, data: { status: 'CANCELLED', cancelledAt: new Date() } })
    // They have it when the order counts as sent, and also in the moment between the mail and that mark.
    const mailed = await tx.supplierComm.findFirst({ where: { purchaseOrderId: id, kind: { in: ['ORDER', 'CHANGE'] }, mailState: 'SENT' }, select: { id: true } })
    return { po, retired: await retireExpectedShipments(tx, id, { bin: false }), tell: HAS_IT.includes(po.status) || !!mailed, settled: false }
  })
  for (const shipmentId of done.retired) publishInboundEvent({ type: 'inbound.cancelled', shipmentId, ts: Date.now() })
  if (done.settled) publishPoEvent({ type: 'po.updated', poId: id, reason: 'decline-settled', ts: Date.now() })
  else publishPoEvent({ type: 'po.transitioned', poId: id, poNumber: done.po.poNumber, fromStatus: done.po.status, toStatus: 'CANCELLED', ts: Date.now() })
  const mail = done.tell ? await mailOrder(id, { kind: 'CANCEL', actor, reason }).catch((error) => { if (error instanceof BuyingError) return null; throw error }) : null
  return { ok: true, mail }
}

/** After a no: the same order, with its lines, is a draft again. Its old link stops. */
export async function reopenDeclined(id: string): Promise<{ ok: true; version: number }> {
  const done = await prisma.$transaction(async (tx) => {
    const moved = await tx.purchaseOrder.updateMany({
      where: { id, status: 'CANCELLED', deletedAt: null, supplierDeclinedAt: { not: null }, declineSettledAt: null },
      data: {
        status: 'DRAFT', cancelledAt: null, cancelledReason: null, supplierDeclinedAt: null, supplierDeclineReason: null, supplierAckToken: null, supplierAckExpiresAt: null, supplierOpenedAt: null,
        reviewedAt: null, reviewedByUserId: null, approvedAt: null, approvedByUserId: null, submittedAt: null, submittedByUserId: null, acknowledgedAt: null, version: { increment: 1 },
      },
    })
    if (!moved.count) throw new BuyingError('NOT_DECLINED', 'Only an order the supplier said no to is opened again.')
    return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true, version: true } })
  })
  publishPoEvent({ type: 'po.transitioned', poId: id, poNumber: done.poNumber, fromStatus: 'CANCELLED', toStatus: 'DRAFT', ts: Date.now() })
  return { ok: true, version: done.version }
}
