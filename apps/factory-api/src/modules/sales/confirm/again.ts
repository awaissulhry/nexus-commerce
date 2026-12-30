import { InvalidStateError, type BothWords } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { CONFIRM_AGAIN_ACTION, CONFIRM_ASKED_ACTION } from '@nexus/factory-domain/sales/orders/confirm-back'
import { ORDER_STOP_WORDS, orderStopCheck } from '@nexus/factory-domain/sales/orders/order-stops'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { orderTakingChecks } from '../../parties/holds/stops'
import { creditHoldOf, planOrderCredit, recordOrderCredit } from '../credit/check'
import { waitsForMeasures } from '../mtm/order-gate'
import { askOrderApproval, orderShapeOf, planOrderApproval } from '../orders-depth/approval'
import { officeContextOf } from '../orders/access'
import { confirmedAgainInCommand } from '../orders/confirmed-again'
import { changePromiseInCommand, officeOrder } from '../orders/moves'
import { orderStopMayOf } from '../orders/order-stops'
import { dayOrNull, lockOrder, readOrder, type OrderRow, type Reader } from '../orders/store'
import { usualDayFor } from '../orders/usual-day'
import { portalHears } from '../portal-ordering/office'
import { questionsOf } from './look'
import { willWaitFor } from './will-wait'
import { companyDay } from '../../../core/zones'

/**
 * THE SECOND YES — an order that waits for our yes again (its confirm was taken back), or that no rule holds any more, is confirmed by the
 * person who confirms orders. It asks what the first Confirm asked of the customer (blocked, on hold, their number, an address), and the
 * customer's credit and the rules for a second person are asked again: an order over the limit waits for its yes as a new one does.
 */
async function customerChecksOf(db: Reader, context: OfficeContext, order: OrderRow): Promise<CheckResult[]> {
  const party = await db.party.findUniqueOrThrow({ where: { id: order.partyId }, select: { id: true, companyId: true, legalName: true, status: true } })
  const may = orderStopMayOf(context, party, order.companyId)
  const address = order.shipTo as { address?: unknown; line1?: unknown } | null
  return [
    ...(party.status === 'BLOCKED' ? [orderStopCheck('PARTY_BLOCKED', ORDER_STOP_WORDS.party(party.legalName, 'BLOCKED'), may)] : []),
    ...(address === null ? [orderStopCheck('ADDRESS_LATER', ORDER_STOP_WORDS.addressLater, may)] : []),
    ...(await orderTakingChecks(db, { partyId: order.partyId, companyId: order.companyId }, order.customerRef, may)),
  ]
}

const waitingOnly = (order: Pick<OrderRow, 'status' | 'number'>): void => {
  if (order.status !== 'PENDING_APPROVAL') throw new InvalidStateError(`${order.number} does not wait for our yes.`, `${order.number} non aspetta il nostro sì.`)
}

/** GET /sales/orders/:orderId/confirm/look: the same window for an order that waits (no line is asked again: they stand on the order). */
export async function lookAtWaiting(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  waitingOnly(order)
  return caller.withClient(async (client) => {
    const { questions } = questionsOf(await customerChecksOf(client, context, order))
    const waits = await otherWaitWordsOf(client, order.id)
    const held = waits?.en ?? null
    return { usualDay: await usualDayFor(client, order, serverClock.now()), sizes: [], choices: [], questions, notes: await waitNotesOf(client, context, order), newAddresses: [], lineAddresses: [], held, heldIt: waits?.it ?? null, prices: null, ahead: [], version: order.version, promiseDate: dayOrNull(order.promiseDate) }
  })
}

/** A wait somebody else ends (credit, a second person's yes): the office's own yes does not jump over it. Open measures hold no yes: the order then waits for them alone. */
async function otherWaitWordsOf(db: Reader, orderId: string): Promise<BothWords | null> {
  if (await creditHoldOf(db, orderId)) return { en: "It waits for a yes on the customer's credit.", it: 'Aspetta un sì sul credito del cliente.' }
  if ((await db.approvalTask.count({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: orderId, status: 'PENDING' } })) > 0) return { en: 'A second person has to say yes first: it is asked.', it: 'Prima deve dire di sì una seconda persona: gliel’abbiamo chiesto.' }
  return null
}

/** For whom it will still wait after the office's yes, said before the press (./will-wait). */
async function waitNotesOf(db: Reader, context: OfficeContext, order: OrderRow) {
  const { priorityLevel } = await db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { priorityLevel: true } })
  return willWaitFor(db, { companyId: order.companyId, partyId: order.partyId, gross: order.grossAmount, shape: await orderShapeOf(db, { ...order, priorityLevel }), orderId: order.id, measuresOpen: await waitsForMeasures(db, order.id) }, context, serverClock.now())
}

export interface ConfirmWaitingBody {
  readonly version: number
  readonly promiseDate?: BusinessDate | null | undefined
  readonly override?: OverrideInput | undefined
}

/** POST /sales/orders/:orderId/confirm (see the head). */
export async function confirmWaiting(caller: CommandCaller, orderId: string, body: ConfirmWaitingBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const { result } = await command(caller, { name: CONFIRM_AGAIN_ACTION, idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const locked = await lockOrder(tx, seen.id, body.version)
    waitingOnly({ status: locked.status, number: seen.number })
    const words = await otherWaitWordsOf(tx, seen.id)
    if (words) throw new InvalidStateError(words.en, words.it)
    const order = (await readOrder(tx, seen.id))!
    await passChecks(tools, await customerChecksOf(tx, context, order), body.override)
    // The day, said with the yes: the customer reads one message, not two.
    const promise = body.promiseDate ?? null
    if (promise !== null && promise !== dayOrNull(order.promiseDate)) {
      if (promise < await companyDay(tx, order.companyId, now)) throw new InvalidStateError('Promise today or a later day.', 'Prometti oggi o un giorno più avanti.')
      await changePromiseInCommand(tools, order, { promiseDate: promise, reason: 'Promised with the yes.' }, { quiet: true })
    }
    // The customer's credit and the rules for a second person, as for a new order.
    const credit = await planOrderCredit(tools, { step: 'ORDER', partyId: order.partyId, companyId: order.companyId, grossAmount: order.grossAmount, currency: order.currency })
    await recordOrderCredit(tools, credit.plan, order.id)
    const { priorityLevel } = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { priorityLevel: true } })
    const approval = await planOrderApproval(tools, { companyId: order.companyId, shape: await orderShapeOf(tx, { ...order, priorityLevel }) })
    const held = credit.status === 'PENDING_APPROVAL' ? ('CREDIT' as const) : approval.waits ? ('YES' as const) : (await waitsForMeasures(tx, order.id)) ? ('MEASUREMENTS' as const) : null
    if (approval.waits) await askOrderApproval(tools, order.id, approval)
    if (held) {
      tools.audit({ action: CONFIRM_ASKED_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { status: 'PENDING_APPROVAL', stillWaitsFor: held } })
      return { orderId: order.id, number: order.number, confirmed: false, waitsFor: held }
    }
    await confirmedAgainInCommand(tools, order, { action: CONFIRM_AGAIN_ACTION, after: { promiseDate: promise ?? dayOrNull(order.promiseDate) } })
    return { orderId: order.id, number: order.number, confirmed: true, waitsFor: null }
  })
  return { ...result, told: result.confirmed && (await portalHears(caller, seen.partyId)) }
}
