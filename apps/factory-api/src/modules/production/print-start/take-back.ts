import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { salesOrderMachine } from '@nexus/factory-domain/sales/orders/orders'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { refuseWhatStands, type StandsOn } from '@nexus/factory-domain/core/take-back'
import { PRINT_BACK_ACTION, printBackStops, TAKE_BACK_PRINT } from '@nexus/factory-domain/production/print-start/take-back'
import { workOrderMachine, type WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { bumpVersion, moveInCommand } from '../work-orders/moves'
import { linesOfPages, STANDING_PRINT, printOrder } from './store'
import { companyDay } from '../../../core/zones'

/**
 * TAKE BACK "PRINT AND START" (production.print.start: who prints takes back), until the first scan of a basket — by "Undo" right after the press,
 * by "Take back…" on the order later, or together with the order's confirm (sales/confirm/back.ts). ONE command, everything or nothing. An order
 * that started in parts has a first print for each part: a press takes back the last one (Undo: its own), the confirm takes all of them. The
 * first pieces are no part of a print: their work goes on.
 *
 *   the work orders the print released   cancelled (no other right is asked: nothing of them was begun), the ones made by hand before it too
 *   their baskets                        void: a card of one says so when it is scanned; the teams that had them give them back
 *   the print                            a new row TAKEN_BACK names it (the ledger is never changed); every "is it printed?" reads a print that
 *                                        STANDS, so the order prints anew, with the structure and the way it has then
 *   the order                            back to Confirmed when the start had moved it and nothing else of it is on the floor
 *
 * A worker who presses Start in the same moment: the basket's row is locked first, so either the scan is counted here (and the take-back
 * refused), or the scan finds the basket void.
 */
type Reader = Prisma.TransactionClient | CommandTx

/** What a basket's card says when it is scanned after this. */
export const BASKET_BACK_WORDS = 'The office took this basket back.'

interface PrintStands {
  /** The one it is about: the last one, or the one that was named. */
  readonly print: { readonly id: string; readonly day: string; readonly createdAt: Date; readonly createdById: string | null } | null
  /** Every print that goes back with it, that one too. */
  readonly printIds: readonly string[]
  /** The lines it started; null: the whole order. */
  readonly lineIds: readonly string[] | null
  readonly stands: readonly StandsOn[]
  readonly workOrders: readonly { readonly id: string; readonly number: string; readonly status: string }[]
}

/** Which prints: the last one, one by its id, or all of the order. */
export type WhichPrint = 'LAST' | 'ALL' | { readonly id: string }

/** The order's standing print (WhichPrint), and what stands on it. */
export async function printStandsOf(db: Reader, orderId: string, which: WhichPrint = 'LAST'): Promise<PrintStands> {
  const standing = await db.orderPrint.findMany({ where: { salesOrderId: orderId, ...STANDING_PRINT }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, createdAt: true, createdById: true, pages: true } })
  const row = typeof which === 'object' ? standing.find((one) => one.id === which.id) : standing[0]
  if (!row) return { print: null, printIds: [], lineIds: null, stands: [], workOrders: [] }
  const print = { id: row.id, createdAt: row.createdAt, createdById: row.createdById, day: await companyDay(db, (await db.salesOrder.findUnique({ where: { id: orderId }, select: { companyId: true } }))?.companyId, row.createdAt) }
  const part = which === 'ALL' ? null : await linesStartedBy(db, row, standing.length)
  const printIds = which === 'ALL' ? standing.map((one) => one.id) : [row.id]
  const workOrders = await workOrdersOfPrint(db, orderId, part)
  const ids = workOrders.map((entry) => entry.id)
  if (ids.length === 0) return { print, printIds, lineIds: part, stands: [], workOrders }
  const baskets = await db.bundle.findMany({ where: { workOrderId: { in: ids } }, select: { id: true, code: true, cutLogIds: true, madeAtPrint: true } })
  const basketIds = baskets.map((entry) => entry.id)
  const scanned = basketIds.length === 0 ? [] : await db.operationScan.findMany({ where: { bundleId: { in: basketIds } }, select: { bundleId: true }, distinct: ['bundleId'] })
  const moved = basketIds.length === 0 ? [] : await db.basketMove.findMany({ where: { bundleId: { in: basketIds } }, select: { bundleId: true }, distinct: ['bundleId'] })
  const cuts = await db.cutLog.findMany({ where: { workOrderId: { in: ids } }, select: { id: true, workOrderId: true, reversalOfId: true } })
  const moves = await db.stockMove.groupBy({ by: ['workOrderId'], where: { workOrderId: { in: ids } }, _sum: { quantity: true } })
  const cells = await db.workOrderSize.findMany({ where: { workOrderId: { in: ids }, salesOrderLine: { orderId: { not: orderId } } }, select: { workOrderId: true, salesOrderLine: { select: { order: { select: { number: true } } } } } })
  const begun = new Set([...scanned, ...moved].map((entry) => entry.bundleId))
  const reversed = new Set(cuts.flatMap((entry) => (entry.reversalOfId ? [entry.reversalOfId] : [])))
  const cutting = new Set(cuts.filter((entry) => entry.reversalOfId === null && !reversed.has(entry.id)).map((entry) => entry.workOrderId))
  // Given out and taken back again comes to nothing: only what is still out stands.
  const out = new Set(moves.flatMap((entry) => (entry.workOrderId !== null && entry._sum.quantity !== null && !entry._sum.quantity.isZero() ? [entry.workOrderId] : [])))
  const others = new Map<string, Set<string>>()
  for (const cell of cells) if (cell.salesOrderLine) others.set(cell.workOrderId, (others.get(cell.workOrderId) ?? new Set<string>()).add(cell.salesOrderLine.order.number))
  const stands = printBackStops({
    begunBaskets: baskets.filter((entry) => begun.has(entry.id) || entry.cutLogIds.length > 0 || !entry.madeAtPrint).map((entry) => ({ id: entry.id, code: entry.code })),
    begunWorkOrders: workOrders.filter((entry) => cutting.has(entry.id) || out.has(entry.id)).map((entry) => ({ id: entry.id, number: entry.number })),
    // Only what the work order's own rules cancel goes back with the print.
    stuck: workOrders.filter((entry) => !(workOrderMachine.transitions[entry.status as WorkOrderStatus] ?? []).includes('CANCELLED')).map((entry) => ({ id: entry.id, number: entry.number, onHold: entry.status === 'ON_HOLD' })),
    shared: workOrders.filter((entry) => others.has(entry.id)).map((entry) => ({ id: entry.id, number: entry.number, orders: [...others.get(entry.id)!].sort() })),
  })
  return { print, printIds, lineIds: part, stands, workOrders }
}

/**
 * The lines a print started: it kept the structure of each (../structures/keep). One from before that kept none, or of an order whose parts each have a
 * page row for every line: those; else null, the whole order.
 */
async function linesStartedBy(db: Reader, print: { readonly id: string; readonly pages: unknown }, standing: number): Promise<string[] | null> {
  const kept = await db.orderLineStructureKept.findMany({ where: { printId: print.id }, select: { salesOrderLineId: true } })
  if (kept.length > 0) return kept.map((line) => line.salesOrderLineId)
  return standing > 1 ? linesOfPages(print.pages) : null
}

/** The order's work orders that are on the floor, of these lines (null: all): a repair of a sold garment is not the order's production, a first piece is no part of a print. */
const workOrdersOfPrint = (db: Reader, orderId: string, lineIds: readonly string[] | null) =>
  db.workOrder.findMany({
    where: { kind: { not: 'REPAIR' }, status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CLOSED'] }, firstPieces: { none: {} }, sizes: { some: { salesOrderLine: { orderId, ...(lineIds ? { id: { in: [...lineIds] } } : {}) } } } },
    select: { id: true, number: true, status: true },
    orderBy: { number: 'asc' },
  })

export async function takePrintBack(caller: CommandCaller, orderId: string, body: { readonly version?: number | undefined; readonly printId?: string | undefined; readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const { order, context } = await printOrder(caller, orderId)
  const { result } = await command(caller, { name: PRINT_BACK_ACTION, idempotencyKey, input: { orderId, ...body }, record: { type: 'SalesOrder', id: order.id, expectedVersion: body.version } }, async (tools) => {
    const back = await takePrintBackInCommand(tools, context, order.id, { reason: body.reason?.trim() || null, which: body.printId ? { id: body.printId } : 'LAST' })
    return { orderId: order.id, ...back }
  })
  return result
}

/** The take-back inside a command that holds the order's row (see the head). */
export async function takePrintBackInCommand(tools: CommandTools, context: OfficeContext, orderId: string, options: { readonly reason: string | null; readonly withConfirm?: boolean; readonly which?: WhichPrint }): Promise<{ workOrders: number; baskets: number }> {
  const { tx, now } = tools
  await tx.$queryRaw`SELECT 1 FROM "SalesOrder" WHERE id = ${orderId}::uuid FOR UPDATE`
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, number: true, status: true, companyId: true, partyId: true } })
  const which: WhichPrint = options.withConfirm ? 'ALL' : (options.which ?? 'LAST')
  const known = await printStandsOf(tx, orderId, which)
  if (!known.print) throw new InvalidStateError(`${order.number} was not printed: there is nothing to take back.`, `${order.number} non è stato stampato: non c’è nulla da ritirare.`)
  // The locks a give-out, a cut and a scan take: the work orders' issue locks, then their baskets. What came in before them is counted now.
  for (const row of known.workOrders) await lockWorkOrderIssues(tx, context.tenantId, row.id)
  const ids = known.workOrders.map((row) => row.id)
  if (ids.length > 0) await tx.$queryRaw`SELECT u.id FROM "Bundle" u WHERE u."workOrderId" = ANY(${ids}::uuid[]) ORDER BY u.id FOR UPDATE`
  const { print, printIds, stands, workOrders } = await printStandsOf(tx, orderId, which)
  refuseWhatStands(stands)
  const why = options.reason && options.reason.length >= 3 ? options.reason.slice(0, 500) : options.withConfirm ? 'The confirm of the order was taken back.' : 'The start of the work was taken back.'

  const baskets = ids.length === 0 ? [] : await tx.bundle.findMany({ where: { workOrderId: { in: ids }, status: 'ACTIVE' }, select: { id: true, code: true } })
  if (baskets.length > 0) await tx.bundle.updateMany({ where: { id: { in: baskets.map((row) => row.id) }, status: 'ACTIVE' }, data: { status: 'VOID', voidedAt: now, voidReason: BASKET_BACK_WORDS, version: { increment: 1 }, updatedAt: now } })
  const gone = new Set(baskets.map((row) => row.id))
  for (const team of await tx.orderTeam.findMany({ where: { salesOrderId: orderId, endedAt: null }, select: { id: true, bundleIds: true } })) {
    if (!team.bundleIds.some((id) => gone.has(id))) continue
    await tx.orderTeam.update({ where: { id: team.id }, data: { bundleIds: team.bundleIds.filter((id) => !gone.has(id)), version: { increment: 1 } }, select: { id: true } })
  }
  for (const row of workOrders) {
    await bumpVersion(tx, row.id, undefined)
    await moveInCommand(tools, row.id, 'CANCELLED', why)
  }
  for (const takesBackId of printIds) await tx.orderPrint.create({ data: { id: newId(), companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, kind: 'TAKEN_BACK', takesBackId, pages: [], cards: [], note: options.reason, createdById: context.actorId }, select: { id: true } })
  // Another part of the order, or a first piece, is on the floor: the order goes on.
  const goesOn = (await tx.workOrder.count({ where: { kind: { not: 'REPAIR' }, status: { notIn: ['DRAFT', 'CANCELLED'] }, sizes: { some: { salesOrderLine: { orderId } } } } })) > 0
  const started = order.status === 'IN_PRODUCTION' && !goesOn
  if (started) {
    assertTransition(salesOrderMachine, 'IN_PRODUCTION', 'CONFIRMED', { printTakenBack: true })
    await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${TAKE_BACK_PRINT}]::text[], ${why}) AS ok`
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CONFIRMED', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'IN_PRODUCTION', to: 'CONFIRMED', by: 'person', partyId: order.partyId } })
  }
  tools.audit({
    action: PRINT_BACK_ACTION,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    ...(started ? { before: { status: 'IN_PRODUCTION' } } : {}),
    after: { ...(started ? { status: 'CONFIRMED' } : {}), printId: print!.id, workOrders: workOrders.map((row) => ({ id: row.id, number: row.number })), baskets: baskets.length },
    ...(options.reason ? { reason: options.reason } : {}),
  })
  tools.emit({ type: 'production.order_print_taken_back', subject: order.id, companyId: order.companyId, payload: { salesOrderId: order.id, printId: print!.id, workOrderIds: workOrders.map((row) => row.id), baskets: baskets.length, partyId: order.partyId } })
  return { workOrders: workOrders.length, baskets: baskets.length }
}
