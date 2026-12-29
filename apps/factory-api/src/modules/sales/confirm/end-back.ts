import type { Prisma } from '@nexus/factory-db'
import { can } from '@nexus/factory-domain/core/permissions'
import { inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { refuseWhatStands, StandsOnItError, takeBackDoor } from '@nexus/factory-domain/core/take-back'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import {
  CANCEL_BACK_ACTION, cancelBackHeld, cancelBackStops, CLOSE_BACK_ACTION, closeBackHeld, REFUSE_BACK_ACTION, refuseBackHeld, TAKE_BACK_CANCEL, TAKE_BACK_CLOSE, TAKE_BACK_REFUSE, type CancelBackFacts,
} from '@nexus/factory-domain/sales/orders/end-back'
import { ORDERS_CLOSE, ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { CHANGE_COLUMNS } from '../../production/work-order-changes/read'
import { decideInCommand } from '../../production/work-order-changes/decide'
import { assertMay, officeContextOf } from '../orders/access'
import { officeOrder } from '../orders/moves'
import { orderSettlement } from '../orders/settlement'
import { lockOrder, readOrder, type OrderRow, type Reader } from '../orders/store'
import { officeRequest } from '../portal-ordering/office'
import { lockRequest } from '../portal-ordering/store'

/**
 * TAKE BACK a cancel, a close, and a no to an order the customer sent (factory-domain sales/orders/end-back says when) — reached by "Undo" right
 * after the press and by "Take back…" later. Who did the act may take it back: no other right. Each writes its own history row and event and
 * deletes nothing; the database lets the move pass only while the command names its code.
 *
 *   a cancel   the order has the step it had. Its unpaid deposit ask and payment steps are the same ones, open again; a change of a work order the
 *              cancel only proposed falls. What stays as the cancel left it is named to the person: draft work orders, the customer's asks.
 *   a close    the step it had.
 *   a no       SENT again, as the customer sent it.
 *
 * A reason is asked only when the customer was told (the yes to their cancel ask, the no to their order); then they are told that it goes on.
 */
export const BACK_REASON_WORDS = Object.freeze({ en: 'The customer was told: write why it is taken back.', it: 'Il cliente è stato avvisato: scrivete perché lo riprendete.' })

export interface BackBody {
  readonly version?: number | undefined
  readonly reason?: string | null | undefined
}

const text = (json: Prisma.JsonValue | null | undefined, key: string): string | null => {
  const value = json !== null && typeof json === 'object' && !Array.isArray(json) ? json[key] : undefined
  return typeof value === 'string' ? value : null
}
const idsOf = (json: Prisma.JsonValue | null | undefined, key: string): string[] => {
  const value = json !== null && typeof json === 'object' && !Array.isArray(json) ? json[key] : undefined
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

/** The history row that ended the order (whoever wrote it: the office, the yes to a cancel ask, the system). */
export const endedBy = (db: Reader, orderId: string, status: 'CANCELLED' | 'CLOSED') =>
  db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, after: { path: ['status'], equals: status } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, actorId: true, audience: true, before: true, after: true } })

/** Whether the customer heard the last word on it (`said`), and nothing newer. */
async function toldOf(db: Reader, recordType: string, recordId: string, said: string, undone: string): Promise<boolean> {
  const last = await db.notification.findFirst({ where: { recordType, recordId, messageKey: { in: [said, undone] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true } })
  return last?.messageKey === said
}
export const toldOfCancel = (db: Reader, orderId: string): Promise<boolean> => toldOf(db, 'SalesOrder', orderId, 'portal.order.cancel_accepted', 'portal.order.goes_on')
export const toldOfRefusal = (db: Reader, requestId: string): Promise<boolean> => toldOf(db, 'PortalOrderRequest', requestId, 'portal.order_request.refused', 'portal.order_request.open_again')

/** What stands on a cancel now (the read of the order and the command ask this one). */
export async function cancelBackFactsOf(db: Reader, order: Pick<OrderRow, 'id' | 'status' | 'closedAt'>): Promise<CancelBackFacts> {
  if (order.status !== 'CANCELLED' || order.closedAt === null) return { status: order.status, from: null, workOrders: [], givenBack: [] }
  const row = await endedBy(db, order.id, 'CANCELLED')
  const changes = await db.workOrderChange.findMany({ where: { salesOrderId: order.id, status: 'APPLIED', createdAt: { gte: order.closedAt } }, select: { workOrderId: true } })
  const changed = [...new Set(changes.flatMap((change) => (change.workOrderId ? [change.workOrderId] : [])))]
  const paid = await db.depositRequest.findMany({ where: { orderId: order.id, status: 'PAID' }, select: { id: true } })
  const credits = paid.length === 0 ? [] : await db.invoice.findMany({ where: { creditOf: { depositRequestId: { in: paid.map((deposit) => deposit.id) } }, createdAt: { gte: order.closedAt } }, select: { id: true, number: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return {
    status: order.status,
    from: text(row?.before, 'status') as SalesOrderStatus | null,
    workOrders: changed.length === 0 ? [] : await db.workOrder.findMany({ where: { id: { in: changed } }, select: { id: true, number: true }, orderBy: { number: 'asc' } }),
    givenBack: credits,
  }
}

const reasonOf = (body: BackBody, told: boolean): string | null => {
  const reason = body.reason?.trim() || null
  if (told && reason === null) throw new ValidationError(BACK_REASON_WORDS.en, [{ path: 'body/reason', ...inWords(BACK_REASON_WORDS.en, BACK_REASON_WORDS.it) }], BACK_REASON_WORDS.it)
  return reason
}
const allow = (tools: CommandTools, code: string, reason: string | null, words: string) => tools.tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${code}]::text[], ${reason && reason.length >= 3 ? reason : words}) AS ok`

// ---- a cancel ----------------------------------------------------------------------------------------------------------------------

export async function takeCancelBack(caller: CommandCaller, orderId: string, body: BackBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const { result } = await command(caller, { name: CANCEL_BACK_ACTION, idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await lockOrder(tx, seen.id, body.version)
    const order = (await readOrder(tx, seen.id))!
    const facts = await cancelBackFactsOf(tx, order)
    const held = cancelBackHeld(facts)
    if (held) throw new StandsOnItError([], held)
    refuseWhatStands(cancelBackStops(facts))
    const told = await toldOfCancel(tx, order.id)
    const reason = reasonOf(body, told)
    const to = facts.from!
    await allow(tools, TAKE_BACK_CANCEL, reason, 'The cancel was taken back.')
    // What the cancel only proposed to its work orders falls: they stay as they are.
    for (const row of await tx.workOrderChange.findMany({ where: { salesOrderId: order.id, status: 'PROPOSED', createdAt: { gte: order.closedAt! } }, select: CHANGE_COLUMNS })) await decideInCommand(tools, context, row, 'STALE')
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: to, cancelReason: null, closedAt: null, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    const money = await moneyOpensAgain(tools, order)
    tools.audit({ action: CANCEL_BACK_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { status: 'CANCELLED', cancelReason: order.cancelReason }, after: { status: to, ...money, told }, ...(reason ? { reason } : {}) })
    tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'CANCELLED', to, by: 'person', partyId: order.partyId } })
    return { orderId: order.id, number: order.number, status: to }
  })
  return result
}

/** The unpaid deposit asks and payment steps the cancel closed (its history row and its note name them), open again as they were. */
async function moneyOpensAgain(tools: CommandTools, order: OrderRow): Promise<{ depositRequestIds: string[]; milestoneIds: string[] }> {
  const { tx, now } = tools
  const open = { status: 'OPEN' as const, statusNote: null, updatedAt: now, version: { increment: 1 } }
  const row = await endedBy(tx, order.id, 'CANCELLED')
  const note = { startsWith: `Order ${order.number} cancelled: ` }
  const deposits = await tx.depositRequest.findMany({ where: { orderId: order.id, status: 'CANCELLED', statusNote: note, updatedAt: { gte: order.closedAt! } }, select: { id: true }, orderBy: { id: 'asc' } })
  for (const { id } of deposits) {
    await tx.depositRequest.update({ where: { id }, data: open, select: { id: true } })
    tools.audit({ action: 'orders.depositAgain', recordType: 'DepositRequest', recordId: id, companyId: order.companyId, before: { status: 'CANCELLED' }, after: { status: 'OPEN', orderId: order.id } })
  }
  const steps = await tx.salesOrderMilestone.findMany({ where: { orderId: order.id, id: { in: idsOf(row?.after, 'cancelledMilestoneIds') }, status: 'CANCELLED' }, select: { id: true }, orderBy: { seq: 'asc' } })
  const milestoneIds = steps.map((step) => step.id)
  if (milestoneIds.length > 0) {
    await tx.salesOrderMilestone.updateMany({ where: { id: { in: milestoneIds } }, data: open })
    tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'MADE', milestoneIds, partyId: order.partyId } })
  }
  return { depositRequestIds: deposits.map((deposit) => deposit.id), milestoneIds }
}

// ---- a close -----------------------------------------------------------------------------------------------------------------------

/** What a close goes back to, and whether it would close by itself again. */
export async function closeBackFactsOf(db: Reader, order: OrderRow) {
  if (order.status !== 'CLOSED') return { status: order.status, from: null, settled: false }
  const row = await endedBy(db, order.id, 'CLOSED')
  return { status: order.status, from: text(row?.before, 'status') as SalesOrderStatus | null, settled: (await orderSettlement().settlementOf(db, order)).settled }
}

/**
 * How many questions ended with the close (asks to the customer, what it had to do for us, its own asks and wishes: orders/asks-follow, one history row names them). An ask
 * that ended is final, in the customer's words too: opening the order again never wakes it, so it is counted and said before the press.
 */
export async function asksEndedWith(db: Reader, order: Pick<OrderRow, 'id' | 'status' | 'closedAt'>): Promise<number> {
  if (order.status !== 'CLOSED' || !order.closedAt) return 0
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: order.id, action: 'orders.endAsks', at: { gte: order.closedAt } }, select: { after: true } })
  const size = (after: unknown, key: string): number => { const ids = (after as Record<string, unknown> | null)?.[key]; return Array.isArray(ids) ? ids.length : 0 }
  return rows.reduce((sum, row) => sum + size(row.after, 'approvalRequestIds') + size(row.after, 'taskIds') + size(row.after, 'lineAskIds') + size(row.after, 'changeRequestIds'), 0)
}

export async function takeCloseBack(caller: CommandCaller, orderId: string, body: BackBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await officeOrder(caller, orderId, ORDERS_VIEW)
  const scope = { companyId: seen.companyId, partyId: seen.partyId }
  if (!can(actorOf(context), ORDERS_MANAGE, scope) && !can(actorOf(context), ORDERS_CLOSE, scope)) throw new ForbiddenError()
  const { result } = await command(caller, { name: CLOSE_BACK_ACTION, idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await lockOrder(tx, seen.id, body.version)
    const order = (await readOrder(tx, seen.id))!
    const facts = await closeBackFactsOf(tx, order)
    const held = closeBackHeld(facts)
    if (held) throw new StandsOnItError([], held)
    const reason = body.reason?.trim() || null
    const to = facts.from!
    await allow(tools, TAKE_BACK_CLOSE, reason, 'The close was taken back.')
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: to, closedAt: null, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: CLOSE_BACK_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { status: 'CLOSED', closedAt: order.closedAt ? toUtcIso(order.closedAt) : null }, after: { status: to }, ...(reason ? { reason } : {}) })
    tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'CLOSED', to, by: 'person', partyId: order.partyId } })
    return { orderId: order.id, number: order.number, status: to }
  })
  return result
}

// ---- a no to an order the customer sent -------------------------------------------------------------------------------------------

export async function takeRefusalBack(caller: CommandCaller, requestId: string, body: BackBody, idempotencyKey?: string) {
  const { context, row } = await officeRequest(caller, requestId)
  assertMay(context, ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId }, 'Order request')
  const { result } = await command(caller, { name: REFUSE_BACK_ACTION, idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    const { tx } = tools
    const current = await lockRequest(tx, row.id, body.version ?? row.version)
    const held = refuseBackHeld(current.status)
    if (held) throw new StandsOnItError([], held)
    const told = await toldOfRefusal(tx, current.id)
    const reason = reasonOf(body, told)
    await allow(tools, TAKE_BACK_REFUSE, reason, 'The no was taken back.')
    await tx.portalOrderRequest.update({ where: { id: current.id }, data: { status: 'SENT', decidedAt: null, decidedById: null, refuseReason: null, version: current.version + 1 }, select: { id: true } })
    tools.audit({ action: REFUSE_BACK_ACTION, recordType: 'PortalOrderRequest', recordId: current.id, companyId: current.companyId, before: { status: 'REFUSED', refuseReason: current.refuseReason }, after: { status: 'SENT', told }, ...(reason ? { reason } : {}) })
    tools.emit({ type: 'portal_order_request.open_again', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, number: current.number!, partyId: current.partyId } })
    return { requestId: current.id, version: current.version + 1, told }
  })
  return result
}

/** GET …/order-requests/:requestId/take-back: the no of a refused order, who said it, and its way back. */
export async function refusalBackOf(caller: CommandCaller, requestId: string) {
  const { context, row } = await officeRequest(caller, requestId)
  return caller.withClient(async (db) => {
    if (row.status !== 'REFUSED') return { requestId: row.id, version: row.version, refused: null }
    const by = row.decidedById ? await db.user.findUnique({ where: { id: row.decidedById }, select: { displayName: true } }) : null
    const told = await toldOfRefusal(db, row.id)
    const door = takeBackDoor({ offered: can(actorOf(context), ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId }), stands: [], asksReason: told })
    return { requestId: row.id, version: row.version, refused: { at: toUtcIso(row.decidedAt!), by: by?.displayName ?? null, told, door: { ...door, stands: [...door.stands] } } }
  })
}
