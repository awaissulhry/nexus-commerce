import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError, saidOf } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { STATUS_WORDS, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_STEP } from '@nexus/factory-domain/sales/orders/permissions'
import {
  HAND_STEPS,
  isHandStep,
  STEP_SET_MANY_MAX,
  STEP_SET_REASON_MAX,
  STEP_SET_REFUSAL_WORDS,
  STEP_SET_REFUSALS,
  stepSetAskProblems,
  stepSetStateProblem,
  stepStands,
  type HandStep,
  type StepSetRefusal,
} from '@nexus/factory-domain/sales/orders/step-set'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'
import { assertSees, mayOn, officeContextOf } from './access'
import { orderView } from './contract'
import { officeOrder, recordAfter } from './moves'
import { STANDING } from './step-read'
import { lockOrder, readOrder } from './store'
import type { OrderView } from './views'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; decisions D1, D4; the Owner's words: "the office moves an order from any
 * step to any step, one or many orders, with a reason, Undo and full history"). The pure rule is factory-domain sales/orders/step-set;
 * the table SalesOrderStepSet (factory-db sales.prisma, its guards 202612181121_sales_order_step_set_guards). SalesOrder.status stays
 * the facts' step and is NEVER written here: no stock, work order, basket, shipment, DDT, invoice, payment, mail or milestone moves
 * (the event is sales_order.step_set, never sales_order.status_changed; the audit rows carry `step`, never `status`).
 *
 *   set        POST /sales/orders/:orderId/step {step, reason, showCustomer, version} (orders.step over the order): ONE command on the
 *              order — its row locked at the version read, the standing hand step (if any) ended REPLACED, a new row standing, the
 *              order's version bumped (no other column), an audit row `orders.setStep` (before/after `step`), sales_order.step_set
 *              and an office line on the order's chat (INTERNAL_NOTE: the customer never reads it). Answers the order.
 *   undo       POST /sales/orders/:orderId/step/undo {version} (orders.step): the standing hand step ended UNDONE, the facts show again.
 *              A hand step that was one move of many undoes its whole group (D: "a bulk move undoes as one group"): ./undoStepGroup.
 *   many       POST /sales/orders/step-many {orderIds (1–50), step, reason, showCustomer} (orders.step over each order): ONE command,
 *              ONE group id, one reason; each order moves or stays (its refusal's code and words, never another customer's). An order
 *              out of the caller's reach is counted (`unseen`), never named. Answers the group, the moved ids and the stays.
 *   group undo POST /sales/orders/step-many/:groupId/undo (orders.step): every standing row of the group the caller reaches, ended
 *              UNDONE in ONE command (the others are counted, never named).
 *
 * The brand wall first: an order is found by its id and the caller must reach its company AND its customer (access.ts assertSees)
 * before anything about its step is read — another customer's order is "Sales order not found.".
 *
 * ONE read rule for every door (standingStepsOf + factory-domain shownStepOf): the lists' rows, tabs (shownStepWhere), tiles and
 * counts, the order pages and their header chips, the portal's "Where your order is", the chat chip, the design desk, the customer's
 * Work list, portal Home, search and export. A CUSTOMER door reads only the rows the office showed it ({ customer: true }; the partner
 * role reads only those anyway, and never the reason, who or the group).
 */

export const SET_STEP = 'orders.setStep'
export const UNDO_STEP = 'orders.undoStep'

// ---- contracts -----------------------------------------------------------------------------------------------------------

const handStep = z.enum(HAND_STEPS)
const reason = z.string().trim().min(1).max(STEP_SET_REASON_MAX)

export const setStepContract = defineContract({
  params: input({ orderId: id() }),
  body: input({ version: z.number().int().min(1), step: handStep, reason, showCustomer: z.boolean().default(true) }),
  response: { 200: output({ order: orderView }) },
})

export const undoStepContract = defineContract({
  params: input({ orderId: id() }),
  body: input({ version: z.number().int().min(1) }),
  response: { 200: output({ order: orderView, undone: z.number().int() }) },
})

const stayView = output({ orderId: id(), number: z.string(), code: z.enum(STEP_SET_REFUSALS), message: z.string() })

export const setStepManyContract = defineContract({
  body: input({ orderIds: z.array(id()).min(1).max(STEP_SET_MANY_MAX), step: handStep, reason, showCustomer: z.boolean().default(true) }),
  response: { 200: output({ groupId: id(), moved: z.array(output({ orderId: id(), number: z.string() })), stay: z.array(stayView), unseen: z.number().int() }) },
})

export const undoStepGroupContract = defineContract({
  params: input({ groupId: id() }),
  response: { 200: output({ groupId: id(), undone: z.array(output({ orderId: id(), number: z.string() })), unseen: z.number().int() }) },
})

// ---- the commands ---------------------------------------------------------------------------------------------------------

export interface StepBody {
  readonly step: HandStep
  readonly reason: string
  readonly showCustomer?: boolean | undefined
}

interface OrderHead {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly partyId: string
}

/**
 * A refusal in words (409 `invalid_state`), its code at `refusal/<CODE>` so a screen says it in the person's own language; a move of many
 * names each order that stays (`refusal/<CODE>/<number>`). Never a stale version: that is the command's own 409 `conflict` at `version`.
 */
const refusal = (code: StepSetRefusal): DomainError => new DomainError('invalid_state', STEP_SET_REFUSAL_WORDS[code].en, [{ path: `refusal/${code}`, ...inWords(STEP_SET_REFUSAL_WORDS[code].en, STEP_SET_REFUSAL_WORDS[code].it) }], { en: STEP_SET_REFUSAL_WORDS[code].en, it: STEP_SET_REFUSAL_WORDS[code].it })

/** The command's office context (every command here runs for an office person). */
function officeOf(tools: Pick<CommandTools, 'context'>): OfficeContext {
  if (tools.context.audience !== 'office') throw new ForbiddenError()
  return tools.context
}

function askedOrThrow(body: StepBody): void {
  const asked = stepSetAskProblems({ step: body.step, reason: body.reason })
  if (asked.length > 0) throw new ValidationError(asked[0]!.message, asked.map((entry) => ({ path: entry.path, ...saidOf(entry) })), asked[0]!.words.it)
}

/** The company's language for the office line on the order's chat. */
async function localeOf(tx: CommandTx, companyId: string): Promise<'it' | 'en'> {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { locale: true } })
  return company?.locale === 'en' ? 'en' : 'it'
}

const STEP_WORDS_IT: Readonly<Record<SalesOrderStatus, string>> = Object.freeze({
  CONFIRMED: 'Confermato',
  IN_PRODUCTION: 'In produzione',
  READY: 'Pronto per la spedizione',
  PARTLY_SHIPPED: 'Spedito in parte',
  SHIPPED: 'Spedito',
  CLOSED: 'Chiuso',
  CANCELLED: 'Annullato',
  PENDING_APPROVAL: 'In attesa di un sì',
  DELIVERED: 'Consegnato',
})
const stepWords = (locale: 'it' | 'en', step: SalesOrderStatus): string => (locale === 'en' ? (step === 'READY' ? 'Ready to ship' : STATUS_WORDS[step]) : STEP_WORDS_IT[step])

/** One office line on the order's chat (INTERNAL_NOTE: the office only), by the person, in the company's language. */
async function noteOnOrder(tools: CommandTools, order: OrderHead, text: (locale: 'it' | 'en') => string): Promise<void> {
  const context = officeOf(tools)
  const locale = await localeOf(tools.tx, order.companyId)
  const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
  const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: order.id }, context.actorId)
  await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null }, bodyText: cleanBody(text(locale)) })
}

type SetOutcome = { readonly moved: true } | { readonly moved: false; readonly code: StepSetRefusal }

/** One order's move, inside a command, its row locked first (sorted by id in a move of many). */
async function setOneInCommand(tools: CommandTools, order: OrderHead, body: StepBody, groupId: string | null, version: number | undefined): Promise<SetOutcome> {
  const context = officeOf(tools)
  const locked = await lockOrder(tools.tx, order.id, version)
  const standing = await tools.tx.salesOrderStepSet.findFirst({ where: { orderId: order.id, ...STANDING }, select: { id: true, step: true, showCustomer: true, factStatusAtSet: true } })
  const stands = standing && isHandStep(standing.step) ? { step: standing.step, factStatusAtSet: standing.factStatusAtSet as SalesOrderStatus } : null
  const refused = stepSetStateProblem(locked.status, stands, body.step)
  if (refused) return { moved: false, code: refused.code }
  const shownBefore = stepStands(locked.status, stands) ? stands.step : locked.status
  const reason = body.reason.trim()
  const showCustomer = body.showCustomer ?? true
  if (standing) {
    await tools.tx.salesOrderStepSet.update({ where: { id: standing.id }, data: { endedAt: tools.now, endedHow: 'REPLACED', endedById: context.actorId }, select: { id: true } })
  }
  const rowId = newId()
  await tools.tx.salesOrderStepSet.create({
    data: { id: rowId, companyId: order.companyId, partyId: order.partyId, orderId: order.id, step: body.step, factStatusAtSet: locked.status, reason, showCustomer, groupId, setById: context.actorId, setAt: tools.now },
    select: { id: true },
  })
  // The order's version only (a step by hand is a change of the order the page reads again); never its status.
  await tools.tx.salesOrder.update({ where: { id: order.id }, data: { updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({
    action: SET_STEP,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { step: shownBefore, byHand: stands !== null && shownBefore === stands.step },
    after: { step: body.step, byHand: true, facts: locked.status, shown: showCustomer, groupId, stepSetId: rowId },
    reason,
  })
  tools.emit({ type: 'sales_order.step_set', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, step: body.step, factStatus: locked.status, shown: showCustomer, customerReads: showCustomer || standing?.showCustomer === true, groupId, partyId: order.partyId } })
  await noteOnOrder(tools, order, (locale) =>
    locale === 'en'
      ? `Step set by hand: ${stepWords('en', body.step)} (the facts say: ${stepWords('en', locked.status)}). Why: ${reason}${showCustomer ? '' : ' — not shown to the customer'}. Nothing else moved.`
      : `Fase impostata a mano: ${stepWords('it', body.step)} (i fatti dicono: ${stepWords('it', locked.status)}). Motivo: ${reason}${showCustomer ? '' : ' — non mostrata al cliente'}. Nient'altro si è spostato.`,
  )
  return { moved: true }
}

/** One standing row ended UNDONE inside a command (its order locked first). */
async function undoOneInCommand(tools: CommandTools, order: OrderHead, row: { readonly id: string; readonly step: string; readonly showCustomer: boolean; readonly groupId: string | null }, facts: SalesOrderStatus): Promise<void> {
  const context = officeOf(tools)
  await tools.tx.salesOrderStepSet.update({ where: { id: row.id }, data: { endedAt: tools.now, endedHow: 'UNDONE', endedById: context.actorId }, select: { id: true } })
  await tools.tx.salesOrder.update({ where: { id: order.id }, data: { updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: UNDO_STEP, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { step: row.step, byHand: true }, after: { step: facts, byHand: false, shown: row.showCustomer, groupId: row.groupId, stepSetId: row.id } })
  tools.emit({ type: 'sales_order.step_undone', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, step: row.step as SalesOrderStatus, shown: row.showCustomer, groupId: row.groupId, partyId: order.partyId } })
  await noteOnOrder(tools, order, (locale) =>
    locale === 'en' ? `Step by hand undone: the order shows its facts again (${stepWords('en', facts)}).` : `Fase a mano annullata: l'ordine mostra di nuovo i fatti (${stepWords('it', facts)}).`,
  )
}

/** POST /sales/orders/:orderId/step (see the file's head). */
export async function setOrderStep(caller: CommandCaller, orderId: string, body: StepBody & { readonly version: number }, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const order = await officeOrder(caller, orderId, ORDERS_STEP)
  askedOrThrow(body)
  await command(caller, { name: SET_STEP, idempotencyKey, input: { orderId: order.id, ...body } }, async (tools) => {
    const outcome = await setOneInCommand(tools, order, body, null, body.version)
    if (!outcome.moved) throw refusal(outcome.code)
    return { orderId: order.id, step: body.step }
  })
  return { order: await recordAfter(caller, order.id) }
}

/** POST /sales/orders/:orderId/step/undo (see the file's head): a hand step of a move of many undoes its whole group. */
export async function undoOrderStep(caller: CommandCaller, orderId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<{ order: OrderView; undone: number }> {
  const order = await officeOrder(caller, orderId, ORDERS_STEP)
  const standing = await caller.withClient((client) => client.salesOrderStepSet.findFirst({ where: { orderId: order.id, ...STANDING }, select: { groupId: true } }))
  if (standing?.groupId) {
    // The page's own version still guards the press: a stale page is told before the group moves.
    const now = await caller.withClient((client) => client.salesOrder.findUnique({ where: { id: order.id }, select: { version: true } }))
    if (now && now.version !== body.version) throw new StaleVersionError('SalesOrder', order.id, now.version, body.version)
    const group = await undoStepGroup(caller, standing.groupId, idempotencyKey)
    return { order: await recordAfter(caller, order.id), undone: group.undone.length }
  }
  await command(caller, { name: UNDO_STEP, idempotencyKey, input: { orderId: order.id, ...body } }, async (tools) => {
    const locked = await lockOrder(tools.tx, order.id, body.version)
    const row = await tools.tx.salesOrderStepSet.findFirst({ where: { orderId: order.id, ...STANDING }, select: { id: true, step: true, showCustomer: true, groupId: true, factStatusAtSet: true } })
    if (!row || !isHandStep(row.step) || !stepStands(locked.status, { step: row.step, factStatusAtSet: row.factStatusAtSet as SalesOrderStatus })) throw refusal('NONE_STANDS')
    await undoOneInCommand(tools, order, row, locked.status)
    return { orderId: order.id, undone: row.id }
  })
  return { order: await recordAfter(caller, order.id), undone: 1 }
}

/** The orders asked, as the caller may act on them (orders.step over each; out of reach: counted, never named). */
async function reachableOrders(caller: CommandCaller, orderIds: readonly string[]): Promise<{ readonly orders: OrderHead[]; readonly unseen: number }> {
  const context = officeContextOf(caller)
  const unique = [...new Set(orderIds)]
  return caller.withClient(async (client) => {
    const orders: OrderHead[] = []
    let unseen = 0
    for (const orderId of unique) {
      const row = await readOrder(client, orderId)
      try {
        await assertSees(client, context, ORDERS_STEP, row, { salesOrderId: row?.id ?? null })
        orders.push({ id: row!.id, number: row!.number, companyId: row!.companyId, partyId: row!.partyId })
      } catch {
        unseen += 1
      }
    }
    return { orders: orders.sort((a, b) => a.id.localeCompare(b.id)), unseen }
  })
}

/** POST /sales/orders/step-many (see the file's head). */
export async function setOrderSteps(caller: CommandCaller, body: StepBody & { readonly orderIds: readonly string[] }, idempotencyKey?: string) {
  officeContextOf(caller)
  askedOrThrow(body)
  if (new Set(body.orderIds).size > STEP_SET_MANY_MAX) throw new ValidationError(STEP_SET_REFUSAL_WORDS.TOO_MANY.en, [{ path: 'body/orderIds', ...inWords(STEP_SET_REFUSAL_WORDS.TOO_MANY.en, STEP_SET_REFUSAL_WORDS.TOO_MANY.it) }], STEP_SET_REFUSAL_WORDS.TOO_MANY.it)
  const { orders, unseen } = await reachableOrders(caller, body.orderIds)
  if (orders.length === 0) throw new NotFoundError('Sales order not found.')
  const { result } = await command(caller, { name: SET_STEP, idempotencyKey, input: { ...body } }, async (tools) => {
    // Made inside the command, never in its input: a retry with the same Idempotency-Key has the same request and reads the same answer.
    const groupId = newId()
    const moved: { orderId: string; number: string }[] = []
    const stay: { orderId: string; number: string; code: StepSetRefusal; message: string }[] = []
    for (const order of orders) {
      const outcome = await setOneInCommand(tools, order, body, groupId, undefined)
      if (outcome.moved) moved.push({ orderId: order.id, number: order.number })
      else stay.push({ orderId: order.id, number: order.number, code: outcome.code, ...inWords(STEP_SET_REFUSAL_WORDS[outcome.code].en, STEP_SET_REFUSAL_WORDS[outcome.code].it) })
    }
    // Nothing moved: nothing is written (the command refuses a run without a history row), and the stays say why.
    if (moved.length === 0) {
      throw new DomainError(
        'invalid_state',
        stay.length === 1 ? stay[0]!.message : `None of the ${stay.length} orders can move to this step: ${stay.map((entry) => `${entry.number}: ${entry.message}`).join(' ')}`,
        stay.map((entry) => ({ path: `refusal/${entry.code}/${entry.number}`, ...inWords(entry.message, STEP_SET_REFUSAL_WORDS[entry.code].it) })), stay.length === 1 ? STEP_SET_REFUSAL_WORDS[stay[0]!.code] : { en: `None of the ${stay.length} orders can move to this step: ${stay.map((entry) => `${entry.number}: ${entry.message}`).join(' ')}`, it: `Nessuno dei ${stay.length} ordini può passare a questa fase.` },
      )
    }
    return { groupId, moved, stay, unseen }
  })
  return result
}

/** POST /sales/orders/step-many/:groupId/undo (see the file's head). */
export async function undoStepGroup(caller: CommandCaller, groupId: string, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  // Every row of the group, ended ones too: a retry of an Undo that went through reads its stored answer (the command ends standing rows only).
  const rows = await caller.withClient((client) => client.salesOrderStepSet.findMany({ where: { groupId }, select: { orderId: true } }))
  if (rows.length === 0) throw refusal('NONE_STANDS')
  const { orders, unseen } = await reachableOrders(caller, rows.map((row) => row.orderId))
  if (orders.length === 0) throw new NotFoundError('Sales order not found.')
  const { result } = await command(caller, { name: UNDO_STEP, idempotencyKey, input: { groupId } }, async (tools) => {
    const undone: { orderId: string; number: string }[] = []
    for (const order of orders) {
      const locked = await lockOrder(tools.tx, order.id)
      const row = await tools.tx.salesOrderStepSet.findFirst({ where: { orderId: order.id, groupId, ...STANDING }, select: { id: true, step: true, showCustomer: true, groupId: true, factStatusAtSet: true } })
      if (!row || !isHandStep(row.step) || !stepStands(locked.status, { step: row.step, factStatusAtSet: row.factStatusAtSet as SalesOrderStatus })) continue
      if (!mayOn(context, ORDERS_STEP, order)) continue
      await undoOneInCommand(tools, order, row, locked.status)
      undone.push({ orderId: order.id, number: order.number })
    }
    if (undone.length === 0) throw refusal('NONE_STANDS')
    return { groupId, undone, unseen }
  })
  return result
}
