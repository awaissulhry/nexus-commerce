import { can } from '@nexus/factory-domain/core/permissions'
import { takeBackDoor, type BothWords, type TakeBackDoor } from '@nexus/factory-domain/core/take-back'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { confirmBackHeld, confirmBackStops, printGoesToo } from '@nexus/factory-domain/sales/orders/confirm-back'
import { cancelBackHeld, cancelBackStops, closeBackHeld } from '@nexus/factory-domain/sales/orders/end-back'
import { FINAL_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_CLOSE, ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { printStandsOf } from '../../production/print-start/take-back'
import { officeContextOf } from '../orders/access'
import { officeOrder } from '../orders/moves'
import type { OrderRow, Reader } from '../orders/store'
import { confirmBackFactsOf, toldOfConfirm } from './back'
import { asksEndedWith, cancelBackFactsOf, closeBackFactsOf, endedBy, toldOfCancel } from './end-back'

/**
 * GET /sales/orders/:orderId/take-backs — "Take back…" of an order: what was done by hand that has a way back, newest first, each with its door
 * (the one shape core/take-back): the button, or the sentence why not now with the record that stands in the way.
 *
 *   PROMISE    the newest promise day typed over another: the old day again (the promise's own command)
 *   PRIORITY   the newest priority set over another: the old one again (the priority's own command)
 *   PRINT      "Print and start", until the first scan   (production/print-start/take-back)
 *   CONFIRM    the confirm, while nothing was built on it (./back)
 *   CANCEL     the cancel: the order has the step it had again (./end-back)
 *   CLOSE      the close by a person of an order that is not settled (./end-back)
 */
type Json = Record<string, unknown> | null
interface AuditRow {
  readonly action: string
  readonly at: Date
  readonly actorId: string
  readonly audience: string
  readonly before: unknown
  readonly after: unknown
}
interface Act {
  readonly kind: 'PROMISE' | 'PRIORITY' | 'PRINT' | 'CONFIRM' | 'CANCEL' | 'CLOSE'
  readonly at: Date
  readonly byId: string | null
  readonly from: string | null
  readonly to: string | null
  readonly told: boolean
  /** PRINT only: which one, and what it started when that is not the whole order. */
  readonly print?: { readonly id: string; readonly of: string[] }
  readonly door: TakeBackDoor
}

/** What a print started, by product and colour ("Race suit · Red"), when the order has more than that; else nothing. */
async function partOf(db: Reader, orderId: string, lineIds: readonly string[] | null): Promise<string[]> {
  if (lineIds === null) return []
  const lines = await db.salesOrderLine.findMany({ where: { orderId, takenOut: false, kind: { not: 'FEE' } }, orderBy: { seq: 'asc' }, select: { id: true, style: { select: { name: true } }, colourway: { select: { name: true } } } })
  if (lines.every((line) => lineIds.includes(line.id))) return []
  return [...new Set(lines.filter((line) => lineIds.includes(line.id)).map((line) => [line.style?.name, line.colourway?.name].filter(Boolean).join(' · ')))]
}

const text = (json: unknown, key: string): string | null => {
  const value = json !== null && typeof json === 'object' ? (json as Json)?.[key] : undefined
  return typeof value === 'string' ? value : null
}
const officeId = (row: Pick<AuditRow, 'audience' | 'actorId'> | null | undefined): string | null => (row?.audience === 'OFFICE' ? row.actorId : null)

const ENDED: BothWords = Object.freeze({ en: 'This order is closed: nothing of it changes any more.', it: 'Questo ordine è chiuso: non cambia più niente.' })

async function newest(db: Reader, orderId: string, actions: readonly string[]): Promise<AuditRow | null> {
  return db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: [...actions] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, at: true, actorId: true, audience: true, before: true, after: true } })
}

/** The newest change of the whole order's promised day, when it had another day before; the day must still be the one it set. */
async function promiseAct(db: Reader, order: OrderRow, offered: boolean): Promise<Act | null> {
  const row = await newest(db, order.id, ['orders.changePromise'])
  const [from, to] = [text(row?.after, 'previous'), text(row?.after, 'promiseDate')]
  const lines = row?.after !== null && typeof row?.after === 'object' ? (row.after as { lineIds?: unknown }).lineIds : null
  if (!row || from === null || to === null || from === to || (Array.isArray(lines) && lines.length > 0)) return null
  if (order.promiseDate?.toISOString().slice(0, 10) !== to) return null
  const told = (await db.notification.count({ where: { recordType: 'SalesOrder', recordId: order.id, messageKey: 'portal.order.dates_changed', createdAt: { gte: row.at } } })) > 0
  return { kind: 'PROMISE', at: row.at, byId: officeId(row), from, to, told, door: takeBackDoor({ offered, stands: [], held: ended(order), asksReason: told }) }
}

async function priorityAct(db: Reader, order: OrderRow, offered: boolean): Promise<Act | null> {
  const row = await newest(db, order.id, ['orders.priority'])
  const [from, to] = [text(row?.before, 'priorityLevel'), text(row?.after, 'priorityLevel')]
  if (!row || from === null || to === null || from === to) return null
  return { kind: 'PRIORITY', at: row.at, byId: officeId(row), from, to, told: false, door: takeBackDoor({ offered, stands: [], held: ended(order) }) }
}

const ended = (order: Pick<OrderRow, 'status'>): BothWords | null => (FINAL_STATUSES.includes(order.status) ? ENDED : null)

export async function takeBacksOf(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId)
  const actor = actorOf(context)
  const scope = { companyId: order.companyId, partyId: order.partyId }
  const mayManage = can(actor, ORDERS_MANAGE, scope)
  const mayPrint = can(actor, PRODUCTION_PRINT_START, scope)
  return caller.withClient(async (db) => {
    const facts = await confirmBackFactsOf(db, order)
    const told = await toldOfConfirm(db, order.id)
    const outside = told.portal || told.mailedTo.length > 0
    const acts: Act[] = []
    for (const found of [await promiseAct(db, order, mayManage), await priorityAct(db, order, mayManage)]) if (found) acts.push(found)
    const { print, stands, lineIds } = await printStandsOf(db, order.id)
    if (print) acts.push({ kind: 'PRINT', at: print.createdAt, byId: print.createdById, from: null, to: null, told: false, print: { id: print.id, of: await partOf(db, order.id, lineIds) }, door: takeBackDoor({ offered: mayPrint, stands, held: ended(order) }) })
    if (order.status !== 'PENDING_APPROVAL' && order.status !== 'CANCELLED') {
      const yes = await newest(db, order.id, ['orders.makeManual', 'orders.make', 'orders.approvalYes', 'credit.orderGoesOn', 'mtm.orderGoesOn', 'orders.confirmAgain'])
      // Taking the confirm back takes a print nobody started with it; a person who may not print cannot.
      const offered = mayManage && (!printGoesToo(facts) || mayPrint)
      acts.push({ kind: 'CONFIRM', at: yes?.at ?? order.createdAt, byId: officeId(yes), from: null, to: null, told: outside, door: takeBackDoor({ offered, stands: confirmBackStops(facts), held: confirmBackHeld(order.status), asksReason: outside }) })
    }
    if (order.status === 'CANCELLED') {
      const [row, end, heard] = [await endedBy(db, order.id, 'CANCELLED'), await cancelBackFactsOf(db, order), await toldOfCancel(db, order.id)]
      acts.push({ kind: 'CANCEL', at: row?.at ?? order.closedAt ?? order.createdAt, byId: officeId(row), from: end.from, to: null, told: heard, door: takeBackDoor({ offered: mayManage, stands: cancelBackStops(end), held: cancelBackHeld(end), asksReason: heard }) })
    }
    if (order.status === 'CLOSED') {
      const [row, end] = [await endedBy(db, order.id, 'CLOSED'), await closeBackFactsOf(db, order)]
      acts.push({ kind: 'CLOSE', at: row?.at ?? order.closedAt ?? order.createdAt, byId: officeId(row), from: end.from, to: null, told: false, door: takeBackDoor({ offered: mayManage || can(actor, ORDERS_CLOSE, scope), stands: [], held: closeBackHeld(end) }) })
    }
    const names = new Map((await db.user.findMany({ where: { id: { in: [...new Set(acts.flatMap((act) => (act.byId ? [act.byId] : [])))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
    const drafts = await db.workOrder.findMany({ where: { status: 'DRAFT', sizes: { some: { salesOrderLine: { orderId: order.id } } } }, select: { number: true }, orderBy: { number: 'asc' } })
    return {
      orderId: order.id,
      number: order.number,
      version: order.version,
      acts: acts
        .sort((a, b) => b.at.getTime() - a.at.getTime())
        .map((act) => ({ kind: act.kind, at: toUtcIso(act.at), by: act.byId ? (names.get(act.byId) ?? null) : null, from: act.from, to: act.to, told: act.told, print: act.print ?? null, door: { ...act.door, stands: [...act.door.stands] } })),
      confirm: {
        paperSent: [...told.mailedTo],
        depositAsked: (await db.depositRequest.count({ where: { orderId: order.id, status: 'OPEN' } })) > 0,
        teamsStay: (await db.orderTeam.count({ where: { salesOrderId: order.id, endedAt: null } })) > 0,
        draftWorkOrders: drafts.map((row) => row.number),
      },
      asksEnded: await asksEndedWith(db, order),
    }
  })
}

