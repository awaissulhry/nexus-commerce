import type { Prisma } from '@nexus/factory-db'
import { isMarkedJson } from '@nexus/factory-domain/money/marked'
import type { NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
import type { CommandTools } from '../../../core/command'
import type { TaskRef } from '../../../platform/approvals/kinds/kind'
import type { Reader } from '../store'

/**
 * A press: the prices a person typed for an order that went "price as agreed". They are kept in the audit until they are written, taken back, or
 * refused; an event never carries them. When a rule asks a second person for an order of that value, the request (its kind PURCHASE_ORDER, the same
 * rules as before a send) waits with the press: its yes writes the prices, its no leaves the goods without one.
 */

export const PRICE_GOING_ACTION = 'purchasing.priceGoing'
export const PRICE_WAITS_ACTION = 'purchasing.priceWaits'
export const PRICE_BACK_ACTION = 'purchasing.priceTakenBack'
export const PRICE_NOT_WRITTEN_ACTION = 'purchasing.priceNotWritten'
export const PRICE_WRITTEN_ACTION = 'purchasing.priced'

export interface TypedPrice {
  readonly lineId: string
  /** '0' with `noInvoice`: no invoice comes for these goods, so nothing is paid for them. */
  readonly unitPrice: string
  readonly noInvoice?: NoInvoice | null
  /** REPLACEMENT: the claim they answer. */
  readonly claimId?: string | null
}

export interface Press {
  readonly pressId: string
  readonly typed: readonly TypedPrice[]
  /** The request whose yes it waits for (null: none was asked, yet or at all). */
  readonly taskId: string | null
}

type Kept = { readonly pressId?: unknown; readonly taskId?: unknown; readonly typed?: readonly { readonly lineId: string; readonly unitPrice: unknown; readonly noInvoice?: NoInvoice; readonly claimId?: string }[] } | null

const rowsOf = (db: Reader, orderIds: readonly string[], actions: readonly string[]) =>
  db.auditLog.findMany({
    where: { recordType: 'PurchaseOrder', recordId: { in: [...orderIds] }, action: { in: [...actions] } } satisfies Prisma.AuditLogWhereInput,
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { recordId: true, action: true, after: true },
  })

const pressOf = (row: { readonly after: unknown }): string | null => {
  const id = (row.after as Kept)?.pressId
  return typeof id === 'string' ? id : null
}

/** Prices of a press: written already, or taken back (by hand, by a no, or because nothing was left to write). */
export async function settledPress(db: Reader, orderId: string, pressId: string): Promise<'WRITTEN' | 'BACK' | null> {
  const row = (await rowsOf(db, [orderId], [PRICE_BACK_ACTION, PRICE_NOT_WRITTEN_ACTION, PRICE_WRITTEN_ACTION])).find((entry) => pressOf(entry) === pressId)
  return row ? (row.action === PRICE_WRITTEN_ACTION ? 'WRITTEN' : 'BACK') : null
}

const ALL_ACTIONS = [PRICE_GOING_ACTION, PRICE_WAITS_ACTION, PRICE_BACK_ACTION, PRICE_NOT_WRITTEN_ACTION, PRICE_WRITTEN_ACTION]

/** The press that waits in these rows of one order, the newest first: of one id, or the newest that nothing settled. */
function openIn(rows: readonly { readonly action: string; readonly after: unknown }[], pressId?: string): Press | null {
  const settled = new Set(rows.filter((row) => row.action !== PRICE_GOING_ACTION && row.action !== PRICE_WAITS_ACTION).map(pressOf))
  const press = rows.find((row) => row.action === PRICE_GOING_ACTION && (pressId === undefined || pressOf(row) === pressId) && !settled.has(pressOf(row)))
  if (!press) return null
  const own = pressOf(press)!
  const taskId = (rows.find((row) => row.action === PRICE_WAITS_ACTION && pressOf(row) === own)?.after as Kept)?.taskId
  return {
    pressId: own,
    typed: ((press.after as Kept)?.typed ?? []).map((row) => {
      if (!isMarkedJson(row.unitPrice)) throw new Error(`price ${own} of line ${row.lineId} is not in the audit`)
      return { lineId: row.lineId, unitPrice: String(row.unitPrice.value), noInvoice: row.noInvoice ?? null, claimId: row.claimId ?? null }
    }),
    taskId: typeof taskId === 'string' ? taskId : null,
  }
}

/** The prices that wait to be written on this order: of one press, or of the newest that nothing settled. */
export const openPress = async (db: Reader, orderId: string, pressId?: string): Promise<Press | null> => openIn(await rowsOf(db, [orderId], ALL_ACTIONS), pressId)

/** The same for many orders in one read: only those that have one. */
export async function openPresses(db: Reader, orderIds: readonly string[]): Promise<Map<string, Press>> {
  if (orderIds.length === 0) return new Map()
  const rows = await rowsOf(db, orderIds, ALL_ACTIONS)
  const open = new Map<string, Press>()
  for (const orderId of orderIds) {
    const press = openIn(rows.filter((row) => row.recordId === orderId))
    if (press) open.set(orderId, press)
  }
  return open
}

/** The order of a request that was asked for typed prices, and its press; null: the request was asked before a send. */
async function pressOfTask(tools: CommandTools, task: TaskRef) {
  const press = await openPress(tools.tx, task.recordId)
  if (press?.taskId !== task.id) return null
  const order = await tools.tx.purchaseOrder.findUnique({ where: { id: task.recordId }, select: { id: true, number: true, companyId: true, siteId: true } })
  return order ? { press, order } : null
}

/** The yes: the worker writes the prices now, as the person who typed them. */
export async function pricesApproved(tools: CommandTools, task: TaskRef): Promise<void> {
  const found = await pressOfTask(tools, task)
  if (!found || !task.requestedById) return
  const { order, press } = found
  tools.emit({ type: 'purchase_order.price_going', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, pressId: press.pressId, askedById: task.requestedById, approvedTaskId: task.id } })
}

/** A no, a request taken back, or an order that changed meanwhile: the prices are not written, and the goods wait for theirs again. */
export async function pricesRefused(tools: CommandTools, task: TaskRef, outcome: 'REJECTED' | 'WITHDRAWN' | 'STALE'): Promise<void> {
  const found = await pressOfTask(tools, task)
  if (!found) return
  const { order, press } = found
  tools.audit({ action: PRICE_BACK_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId: press.pressId, taskId: task.id, why: outcome } })
}
