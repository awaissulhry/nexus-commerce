/**
 * Stock › Transfers — "Undo" for the last receipt of a transfer: the pieces that somebody received too much, or on the wrong
 * transfer, are in transit again.
 *
 *   readLastReceipt(id)   what the press would do, line by line, and why it cannot (GET …/:id/last-receipt)
 *   undoLastReceipt(id)   does it, in one transaction under the version of the transfer and the stock lock of its products
 *
 * Only while every piece is still there: nothing left that shelf after the receipt, nobody counted it, and the pieces are free (not
 * reserved). Anything else is refused with its reason; a person then closes the transfer short, or moves pieces back by hand.
 *
 * The first movement stays. Beside it stands one mirrored movement (TRANSFER_OUT at the destination, no cost of goods, no layer: the
 * pieces are still ours), and one row `Undo` in the audit log that names both, as every Undo of Change history does: so a receipt goes
 * back once, and Change history says who took it back. A receipt is what ONE press booked (its movements share one moment).
 *
 * A move that was made at once (Move, Move now) was never on its way: it is moved back, not undone. Own warehouses only; an Amazon FBA
 * quantity can never be an end of a transfer.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lockProductStock } from '../stock-lock.js'
import { applyStockMovementInTx } from '../stock-movement.service.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { withMovementNames } from './movement-names.js'
import { changeTransfer, claimTransfer, publishTransferStatus, TransferRefusal, versionOf } from './stock-transfer.service.js'

type Db = Prisma.TransactionClient | typeof prisma
/** The key of a stock step in Change history (`change-history/undo-state.ts`). */
const stepKey = (movementId: string) => `stock:${movementId}`

interface ReceiptLine {
  movementId: string
  lineId: string
  productId: string
  variationId: string | null
  units: number
  onHand: number
  free: number
  /** Why this line cannot go back; null = it can. */
  why: string | null
}
interface Receipt { at: Date; actor: string | null; lines: ReceiptLine[] }

const pieces = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`

type TransferHead = { id: string; status: string; readyAt: Date | null; destinationLocationId: string; destinationLocation?: { code: string } | null; lines: Array<{ id: string; productId: string; variationId: string | null; quantityReceived: number }> }

/** Why no receipt of this transfer can go back at all; null = look at its lines. */
function closedFor(t: TransferHead): { code: 'WRONG_STATUS' | 'MOVED_AT_ONCE' | 'NOTHING_RECEIVED'; words: string } | null {
  if (t.status === 'RECEIVED' && !t.readyAt) return { code: 'MOVED_AT_ONCE', words: 'These pieces were moved at once. Move them back in Stock instead.' }
  if (t.status !== 'RECEIVED' && t.status !== 'PARTLY_RECEIVED') {
    return { code: 'WRONG_STATUS', words: t.status === 'CLOSED' ? 'This transfer is closed: what did not arrive went back or was booked as lost. Move pieces by hand instead.' : 'Nothing of this transfer was received yet.' }
  }
  return null
}

/** The newest receipt that still stands, with what each line would do. */
async function lastReceipt(db: Db, t: TransferHead): Promise<Receipt | null> {
  const booked = await db.stockMovement.findMany({
    where: { referenceType: 'StockTransfer', referenceId: t.id, reason: 'TRANSFER_IN', locationId: t.destinationLocationId, change: { gt: 0 } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, productId: true, variationId: true, change: true, actor: true, createdAt: true },
  })
  const backOf = await undosOf(db, booked.map((m) => m.id))
  const open = booked.filter((m) => !backOf.has(m.id))
  if (!open.length) return null
  const at = open[0].createdAt
  const mine = open.filter((m) => m.createdAt.getTime() === at.getTime())
  const productIds = [...new Set(mine.map((m) => m.productId))]
  const [levels, later] = await Promise.all([
    db.stockLevel.findMany({ where: { locationId: t.destinationLocationId, productId: { in: productIds } }, select: { productId: true, variationId: true, quantity: true, available: true } }),
    db.stockMovement.findMany({
      where: { locationId: t.destinationLocationId, productId: { in: productIds }, createdAt: { gte: at }, change: { not: 0 }, id: { notIn: mine.map((m) => m.id) } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, productId: true, variationId: true, change: true, reason: true },
    }),
  ])
  // A later receipt that was taken back is no use of these pieces: it and its mirror are out of the way.
  const pairs = await undosOf(db, later.filter((m) => m.change > 0).map((m) => m.id))
  const settled = new Set([...pairs.keys(), ...pairs.values()])
  const lines = mine.map((m): ReceiptLine => {
    const same = (x: { productId: string; variationId: string | null }) => x.productId === m.productId && x.variationId === m.variationId
    const level = levels.find(same)
    const after = later.filter((x) => same(x) && !settled.has(x.id))
    const left = after.filter((x) => x.change < 0).reduce((sum, x) => sum - x.change, 0)
    const free = level?.available ?? 0
    const line = t.lines.find((l) => same(l))
    const why = after.some((x) => x.reason === 'INVENTORY_COUNT') ? 'The shelf was counted after that. A count already says what is there.'
      : left > 0 ? `${pieces(left)} left this shelf after that.`
      : free < m.change ? `Only ${pieces(free)} ${free === 1 ? 'is' : 'are'} free here now. The others are reserved.`
      : !line || line.quantityReceived < m.change ? 'The transfer no longer says that these pieces arrived.' : null
    return { movementId: m.id, lineId: line?.id ?? '', productId: m.productId, variationId: m.variationId, units: m.change, onHand: level?.quantity ?? 0, free, why }
  })
  return { at, actor: mine[0].actor, lines }
}

/** Movement → the movement that took it back. */
async function undosOf(db: Db, movementIds: readonly string[]): Promise<Map<string, string>> {
  if (!movementIds.length) return new Map()
  const rows = await db.auditLog.findMany({ where: { entityType: 'Undo', entityId: { in: movementIds.map(stepKey) } }, select: { entityId: true, metadata: true } })
  return new Map(rows.map((r) => [r.entityId.slice(stepKey('').length), String((r.metadata as { movementId?: unknown } | null)?.movementId ?? '')]))
}

const HEAD = {
  id: true, status: true, readyAt: true, version: true, number: true, destinationLocationId: true, destinationLocation: { select: { code: true } },
  lines: { select: { id: true, productId: true, variationId: true, quantityReceived: true, quantityShipped: true, quantityLost: true } },
} satisfies Prisma.StockTransferSelect

/** What Undo would do to the last receipt, and why it cannot. */
export async function readLastReceipt(id: string) {
  const t = await prisma.stockTransfer.findUnique({ where: { id }, select: HEAD })
  if (!t) throw new TransferRefusal('NOT_FOUND', 404, 'This transfer does not exist.')
  const base = { transferId: t.id, number: t.number, version: t.version, at: t.destinationLocation.code }
  const closed = closedFor(t)
  const receipt = closed ? null : await lastReceipt(prisma, t)
  if (!receipt) return { ...base, can: false, why: closed?.words ?? 'Every receipt of this transfer was taken back already.', receivedAt: null, receivedBy: null, lines: [] }
  const faces = await lineProducts(receipt.lines.map((l) => l.productId))
  const [by] = await withMovementNames([{ actor: receipt.actor }])
  const skus = new Map((await prisma.product.findMany({ where: { id: { in: receipt.lines.map((l) => l.productId) } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
  return {
    ...base, can: receipt.lines.every((l) => !l.why), why: null, receivedAt: receipt.at.toISOString(), receivedBy: by.actorName ?? receipt.actor,
    lines: receipt.lines.map((l) => {
      const line = t.lines.find((x) => x.id === l.lineId)
      return {
        movementId: l.movementId, units: l.units, onHand: l.onHand, onHandAfter: l.onHand - l.units, why: l.why,
        inTransitAfter: (line ? Math.max(0, line.quantityShipped - line.quantityReceived - line.quantityLost) : 0) + l.units,
        product: { sku: skus.get(l.productId) ?? '', ...productOf(faces, l.productId) },
      }
    }),
  }
}

/** Takes the last receipt back, once. `movementIds`: the receipt the person saw; another one by now is refused. */
export async function undoLastReceipt(id: string, opts: { version?: unknown; movementIds?: unknown; actor: string; userId: string | null }) {
  const version = versionOf(opts.version)
  const seen = Array.isArray(opts.movementIds) ? opts.movementIds.filter((x): x is string => typeof x === 'string') : []
  if (!seen.length) throw new TransferRefusal('BAD_INPUT', 400, 'Say which receipt goes back: movementIds.')
  const head = await prisma.stockTransfer.findUnique({ where: { id }, select: HEAD })
  if (!head) throw new TransferRefusal('NOT_FOUND', 404, 'This transfer does not exist.')
  const closed = closedFor(head)
  if (closed) throw new TransferRefusal(closed.code, 409, closed.words)
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['PARTLY_RECEIVED', 'RECEIVED'], what: 'taken back' })
    await lockProductStock(tx, transfer.lines.map((l) => l.productId))
    const receipt = await lastReceipt(tx, transfer)
    if (!receipt) throw new TransferRefusal('NOTHING_RECEIVED', 409, 'This receipt was taken back already.')
    if (receipt.lines.length !== seen.length || receipt.lines.some((l) => !seen.includes(l.movementId))) {
      throw new TransferRefusal('RECEIPT_CHANGED', 409, 'Another receipt is the last one now. Load the new numbers and look again.')
    }
    const stopped = receipt.lines.find((l) => l.why)
    if (stopped) throw new TransferRefusal('USED_SINCE', 409, `Not taken back. ${stopped.why}`)
    const when = receipt.at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })
    for (const line of receipt.lines) {
      const result = await applyStockMovementInTx(tx, {
        productId: line.productId, variationId: line.variationId ?? undefined, locationId: transfer.destinationLocationId, change: -line.units, reason: 'TRANSFER_OUT',
        referenceType: 'StockTransfer', referenceId: id, notes: `Transfer ${transfer.number}: the receipt of ${when} taken back, in transit again`, actor: opts.actor,
      })
      await tx.stockTransferLine.update({ where: { id: line.lineId }, data: { quantityReceived: { decrement: line.units } } })
      await tx.auditLog.create({ data: { userId: opts.userId, entityType: 'Undo', entityId: stepKey(line.movementId), action: 'undo', metadata: { words: `The stock is ${result.movement.balanceAfter} now.`, movementId: result.movement.id, transferId: id } } })
      after.committed.push({ productId: line.productId, reason: 'TRANSFER_OUT', result })
    }
    const back = receipt.lines.reduce((sum, l) => sum + l.units, 0)
    const stays = transfer.lines.reduce((sum, l) => sum + l.quantityReceived, 0) - back
    await tx.stockTransfer.update({ where: { id }, data: { status: stays > 0 ? 'PARTLY_RECEIVED' : 'IN_TRANSIT', receivedAt: null } })
    await publishTransferStatus(tx, id)
  })
}
