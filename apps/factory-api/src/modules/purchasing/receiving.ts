import { said, ForbiddenError } from '@nexus/factory-domain/core/errors'
import type { Prisma, Uom } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { isAreaUnit, orderStatusAfter, RECEIVING_ORDER_STATUSES, REVISING_ORDER_STATUSES } from '@nexus/factory-domain/inventory/receipts/rules'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { ZERO } from '@nexus/factory-domain/tax/decimal'
import { receiptToleranceOf, toleranceFor, type ReceiptTolerance, type ToleranceRule } from '@nexus/factory-domain/purchasing/po-depth/tolerances'
import type { CommandTools, CommandTx } from '../../core/command'
import { closeConfirmTasks } from './portal-orders/tasks'
import { readOrderLines, expectedOf } from '../inventory/receipts/store'
import { maySeeSettings, toleranceFromRows } from '../inventory/hides/tolerance'

/**
 * The purchase order's side of receiving goods (B-W1-30 → B-W1-32): the lock a goods receipt and the order's cancel
 * share, and the order's progress (PARTLY_RECEIVED, RECEIVED, or back to CONFIRMED / SENT after a reversal). Called
 * INSIDE the receipt's command (modules/inventory/receipts). Lock order everywhere: the order's row (a version bump),
 * then this advisory lock; the receipt's own row (a reversal) comes before both.
 *
 * Why both: an office receipt bumps the order's version, so a cancel decided on the order as it was read fails on its
 * version (and a receipt after a cancel reads CANCELLED). A floor device (B-W1-33) cannot lock or update the order (its
 * role only reads it), so the advisory lock is what keeps a floor receipt and a cancel apart: the cancel takes it after
 * its version bump and refuses while a receipt names the order. The floor's receipt then moves the order in the
 * tenant's system context, in a command of its own right after (modules/inventory/receiving/progress.ts).
 */

/** The advisory lock a receipt against the order and the order's cancel share (held to the end of the transaction). */
export async function lockOrderReceiving(tx: CommandTx, tenantId: string, orderId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.purchase-order-receiving', ${tenantId}::uuid, ${orderId}::uuid), 0))`
}

/** The order as a receipt needs it, read under its row lock. */
export interface OrderForReceipt {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
  readonly number: string
  readonly status: PurchaseOrderStatus
  readonly currency: string
  readonly confirmed: boolean
  /** After the bump. */
  readonly version: number
  /** owr-ov-f (BLOCKS F13): a revision after the first, being changed, still takes the goods the supplier sends. */
  readonly revision: number
}

/**
 * Inside a receipt's command (office or system): bumps the order's version (its row is locked to the commit, so a
 * cancel or send decided on the version it read fails), then takes the receiving lock. Null when the order is not there.
 */
export async function lockOrderForReceipt(tools: Pick<CommandTools, 'tx' | 'context' | 'now'>, orderId: string): Promise<OrderForReceipt | null> {
  const [row] = await tools.tx.$queryRaw<{ id: string; companyId: string; siteId: string; partyId: string; number: string; status: PurchaseOrderStatus; currency: string; confirmed: boolean; version: number; revision: number }[]>`
    UPDATE "PurchaseOrder" SET "version" = "version" + 1, "updatedAt" = ${tools.now}
     WHERE "id" = ${orderId}::uuid
     RETURNING "id"::text AS "id", "companyId"::text AS "companyId", "siteId"::text AS "siteId", "partyId"::text AS "partyId", "number",
               "status"::text AS "status", "currency", ("confirmedAt" IS NOT NULL) AS "confirmed", "version", "revision"`
  if (!row) return null
  if (!('tenantId' in tools.context)) throw new ForbiddenError()
  await lockOrderReceiving(tools.tx, tools.context.tenantId, orderId)
  return row
}

/**
 * Inside a FLOOR receipt's command (B-W1-33): the order's receiving lock first, then the order read under it with the
 * columns the floor's role may read (it may not lock or change the order's row). A cancel takes the same lock after its
 * version bump and refuses while a receipt names the order, so the two never both commit: a cancel that went first is
 * read here as CANCELLED. The version is the one the order has now (not bumped: the follow-up system command bumps it).
 * Null when the order is not there or not of the device's site (row-level security).
 */
export async function readOrderForFloorReceipt(tools: Pick<CommandTools, 'tx' | 'context'>, orderId: string): Promise<OrderForReceipt | null> {
  if (tools.context.audience !== 'floor') throw new ForbiddenError()
  if (!isUuid(orderId)) return null
  await lockOrderReceiving(tools.tx, tools.context.tenantId, orderId)
  const row = await tools.tx.purchaseOrder.findUnique({
    where: { id: orderId },
    select: { id: true, companyId: true, siteId: true, partyId: true, number: true, status: true, currency: true, confirmedAt: true, version: true, revision: true },
  })
  if (!row) return null
  return { id: row.id, companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, number: row.number, status: row.status, currency: row.currency, confirmed: row.confirmedAt !== null, version: row.version, revision: row.revision }
}

/**
 * owr-ov-f (BLOCKS F13): the orders goods are received against now — SENT, CONFIRMED, PARTLY_RECEIVED, and a revision after the
 * first while it is changed (a draft, or waiting for its yes): the supplier holds the revision before. For the lists that offer
 * them (factory-domain inventory/receipts receivesGoods says the same for one order).
 */
export const receivingOrderWhere = (): Prisma.PurchaseOrderWhereInput => ({
  OR: [{ status: { in: [...RECEIVING_ORDER_STATUSES] } }, { status: { in: [...REVISING_ORDER_STATUSES] }, revision: { gt: 1 } }],
})

/**
 * Inside the same command, after the receipt (or its reversal) is written: the order's new state, audited on the order
 * when it moved. The caller decided it (factory-domain inventory/receipts orderStatusAfter).
 */
export async function setOrderReceiptProgress(tools: CommandTools, order: OrderForReceipt, to: PurchaseOrderStatus, receipt: { readonly id: string; readonly number: string; readonly reversed: boolean }): Promise<void> {
  if (to === order.status) return
  await tools.tx.purchaseOrder.update({ where: { id: order.id }, data: { status: to }, select: { id: true } })
  // B-W2b-174: goods came while the order still waited for the supplier's answer: nothing is left to confirm.
  if (order.status === 'SENT') await closeConfirmTasks(tools, order.id, 'CANCELLED')
  tools.audit({
    action: receipt.reversed ? 'purchasing.receiptReversed' : 'purchasing.received',
    recordType: 'PurchaseOrder',
    recordId: order.id,
    companyId: order.companyId,
    siteId: order.siteId,
    before: { status: order.status },
    after: { status: to, receiptId: receipt.id, receiptNumber: receipt.number },
  })
}

/** The state all posted receipts of an order bring it to; nothing received: the one it has. */
export async function statusFromReceipts(tx: CommandTx, order: Pick<OrderForReceipt, 'id' | 'companyId' | 'partyId' | 'status' | 'confirmed'>): Promise<PurchaseOrderStatus> {
  const { lines, received } = await readOrderLines(tx, order.id)
  if (![...received.values()].some((value) => value.greaterThan(0))) return order.status
  const tolerances = await receiptTolerancesOf(tx, order, lines)
  return orderStatusAfter(
    { status: order.status, confirmed: order.confirmed },
    lines.map((line) => ({
      expected: expectedOf(line, received.get(line.id) ?? ZERO),
      received: received.get(line.id) ?? ZERO,
      ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct),
      ended: line.cancelledAt !== null || line.closedShortAt !== null,
    })),
  )
}

/**
 * owr-ov-f (BLOCKS F12, F13, F14): goods received while the order was being changed (its next revision) or while the supplier's
 * proposal waited: once it is SENT or CONFIRMED again (sent, accepted, refused), its progress is read anew from ALL its posted
 * receipts, in the same command (PARTLY_RECEIVED or RECEIVED; nothing received: as it is). Takes the receiving lock after the
 * caller's version bump (the lock order of every receipt). Audited `purchasing.received` on the order when it moved.
 */
export async function refreshReceiptProgress(tools: CommandTools, orderId: string): Promise<PurchaseOrderStatus> {
  const { tx } = tools
  if (!('tenantId' in tools.context)) throw new ForbiddenError()
  await lockOrderReceiving(tx, tools.context.tenantId, orderId)
  const row = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, companyId: true, siteId: true, partyId: true, number: true, status: true, currency: true, confirmedAt: true, version: true, revision: true } })
  const order: OrderForReceipt = { id: row.id, companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, number: row.number, status: row.status, currency: row.currency, confirmed: row.confirmedAt !== null, version: row.version, revision: row.revision }
  if (order.status !== 'SENT' && order.status !== 'CONFIRMED') return order.status
  const to = await statusFromReceipts(tx, order)
  if (to === order.status) return to
  await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: to }, select: { id: true } })
  // Goods came while it waited for the supplier's answer: nothing is left to confirm (as a receipt on a SENT order).
  if (order.status === 'SENT') await closeConfirmTasks(tools, order.id, 'CANCELLED')
  tools.audit({ action: 'purchasing.received', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { status: order.status }, after: { status: to, fromReceipts: true } })
  return to
}

/**
 * Under the receiving lock, in the order's cancel: why goods at the dock stop it (an OPEN or POSTED receipt names the
 * order: a floor receipt that never moved the order's state included), or null.
 */
export async function receiptStopsCancel(tx: CommandTx, orderId: string): Promise<string | null> {
  const receipts = await tx.goodsReceipt.findMany({ where: { purchaseOrderId: orderId, status: { in: ['OPEN', 'POSTED'] } }, select: { number: true }, orderBy: { id: 'asc' }, take: 3 })
  if (receipts.length === 0) return null
  return said(`Goods were received against this order (${receipts.map((receipt) => receipt.number).join(', ')}): it is closed, never cancelled. Reverse a wrong receipt first.`, `Per questo ordine è già arrivata merce (${receipts.map((receipt) => receipt.number).join(', ')}): si chiude, non si annulla. Se un ricevimento è sbagliato, prima annulla quello.`)
}

/**
 * B-W2b-296 (SCM-061): the tolerance each order line is received with, read under the receipt's lock in the caller's
 * session (office, floor or system: each may read the tolerances): the line's own (a leather line's area tolerance, both
 * ways, W1's rule beyond it), else the most specific ACTIVE delivery tolerance of the order's company, supplier and the
 * line's material or kind (factory-domain purchasing/po-depth/tolerances), else none (exactly as ordered). The receipt's
 * difference, its refusal beyond the tolerance over and the order's state after it (received within the tolerance under)
 * all read this one answer.
 */
export const receiptTolerancesOf = (
  tx: ToleranceReader,
  order: Pick<OrderForReceipt, 'companyId' | 'partyId'>,
  lines: readonly Omit<ToleranceLine, 'order'>[],
  leather?: string | undefined,
): Promise<Map<string, ReceiptTolerance>> => lineTolerancesOf(tx, lines.map((line) => ({ id: line.id, itemId: line.itemId, uom: line.uom, areaTolerancePct: line.areaTolerancePct, order })), leather)

/** A line's tolerance as factory-domain inventory/receipts lineDifference and orderStatusAfter take it. */
export const differenceTolerance = (tolerance: ReceiptTolerance | undefined, areaTolerancePct: { toString(): string } | null): { tolerancePct: string | null; underPct: string | null } =>
  tolerance ? { tolerancePct: tolerance.overPct, underPct: tolerance.underPct } : { tolerancePct: areaTolerancePct?.toString() ?? null, underPct: null }

// ---- B-W2b-GF5 (G140): what the screens show is the tolerance the receipt decides with ---------------------------------------

type ToleranceReader = Pick<CommandTx, 'item' | 'deliveryTolerance' | 'purchasingSettings' | '$queryRaw'>

/** How far a measure of leather may differ, by company, in percent (Settings: the company's, else everybody's, else 2). A tablet's session may not read it: it brings it, or has none. */
async function leatherPercents(tx: ToleranceReader, companyIds: readonly string[], given: string | undefined): Promise<Map<string, string>> {
  if (given !== undefined) return new Map(companyIds.map((id) => [id, given]))
  if (!(await maySeeSettings(tx))) return new Map()
  const rows = await tx.purchasingSettings.findMany({ where: { OR: [{ companyId: null }, { companyId: { in: [...companyIds] } }] }, select: { companyId: true, leatherAreaTolerancePct: true } })
  const everybody = rows.find((row) => row.companyId === null) ?? null
  return new Map(companyIds.map((id) => [id, toleranceFromRows(rows.find((row) => row.companyId === id) ?? null, everybody).percent]))
}

/** An order line as the reads know it, with the order it belongs to (its company and supplier choose the delivery tolerance). */
export interface ToleranceLine {
  readonly id: string
  readonly itemId: string
  readonly uom: Uom
  readonly areaTolerancePct: { toString(): string } | null
  readonly order: { readonly companyId: string; readonly partyId: string }
}

/**
 * The tolerance each order line of one or several orders is received with, read in one pass of the rules: the same answer as
 * receiptTolerancesOf (the line's own, else the most specific ACTIVE delivery tolerance, else none), for the reads — the
 * goods-in tablet's expected orders and receipts, a receipt's record, what is still expected — so they say what the receipt
 * command decides on (SCM-061).
 */
export async function lineTolerancesOf(tx: ToleranceReader, lines: readonly ToleranceLine[], /** The company's leather tolerance, percent, where the session may not read it by itself (a tablet). */ leather?: string | undefined): Promise<Map<string, ReceiptTolerance>> {
  if (lines.length === 0) return new Map()
  const itemIds = [...new Set(lines.map((line) => line.itemId))]
  const items = await tx.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, kind: true, tracking: true } })
  const kinds = new Map(items.map((item) => [item.id, item.kind as string]))
  const hides = new Set(items.filter((item) => item.tracking === 'HIDE').map((item) => item.id))
  // Leather that is ordered by its area, with nothing said on its line: no two people measure a hide the same.
  const measured = (line: ToleranceLine): boolean => line.areaTolerancePct === null && hides.has(line.itemId) && isAreaUnit(line.uom)
  const companies = [...new Set(lines.map((line) => line.order.companyId))]
  const percents = lines.some(measured) ? await leatherPercents(tx, companies, leather) : new Map<string, string>()
  const suppliers = [...new Set(lines.map((line) => line.order.partyId))]
  const rows = await tx.deliveryTolerance.findMany({
    where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId: { in: companies } }], AND: [{ OR: [{ supplierId: null }, { supplierId: { in: suppliers } }] }] },
    select: { id: true, companyId: true, supplierId: true, itemId: true, itemKind: true, overPct: true, underPct: true, whenBeyond: true, status: true },
  })
  const rules: ToleranceRule[] = rows.map((row) => ({ ...row, itemKind: row.itemKind as string | null, overPct: row.overPct.toString(), underPct: row.underPct.toString() }))
  return new Map(
    lines.map((line) => [
      line.id,
      receiptToleranceOf(
        { areaTolerancePct: line.areaTolerancePct === null ? null : line.areaTolerancePct.toString() },
        toleranceFor(rules, { companyId: line.order.companyId, supplierId: line.order.partyId, itemId: line.itemId, itemKind: kinds.get(line.itemId) ?? '' }),
        measured(line) ? (percents.get(line.order.companyId) ?? null) : null,
      ),
    ]),
  )
}

/** The tolerance over a screen shows, in percent (null: none, the line is received exactly as ordered). */
export const toleranceShown = (tolerance: ReceiptTolerance | undefined, areaTolerancePct: { toString(): string } | null): string | null =>
  tolerance ? (tolerance.source === 'NONE' ? null : tolerance.overPct) : (areaTolerancePct?.toString() ?? null)

/** The tolerance under a screen shows, in percent (null: none). */
export const underShown = (tolerance: ReceiptTolerance | undefined, areaTolerancePct: { toString(): string } | null): string | null =>
  tolerance ? (tolerance.source === 'NONE' ? null : tolerance.underPct) : (areaTolerancePct?.toString() ?? null)
