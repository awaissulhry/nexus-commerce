import { businessDayRange, businessDate } from '@nexus/factory-domain/core/time'
import { priceInWords } from '@nexus/factory-domain/threads/price-check'
import { reasonForCustomer } from '@nexus/factory-domain/sales/orders/turned-down'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { withdrawOpenInCancel } from '../../../platform/approvals-out/office'
import { closeOne, closeTasksInCommand, moveDueInCommand, openTaskInCommand, reopenInCommand, TASK_COLUMNS, tasksOfRecord, type TaskRow } from '../../../platform/portal/tasks/store'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { lockOrderLines } from '../../production/work-orders/store' // s2-lines-tabs
import { endRequestsWithOrder, requestsToEnd } from '../change-requests/close-on-cancel' // s2-lines-tabs
import { endLineAsksInCommand } from '../line-asks/refuse' // s2-lines-tabs
import type { FactoryClient } from '@nexus/factory-db'
import { DEPOSIT_REQUEST_SOURCE, FLOOR_ASK_SOURCE, floorAskKeysOf, ORDER_ASK_PREFIXES, payRequestKey, REST_REQUEST_SOURCE } from './ask-sources'
import { lockOrder } from './store'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break", items 3, 6 and 13) — what we asked a customer about an order follows
 * the order's facts, in the worker, each in its own command as the system. Read again under the order's lock, so a repeat or a late
 * event changes nothing; an event is only the trigger. No amount is written, emitted or told anywhere here.
 *
 *   sales.customerPaysDeposit   each deposit or rest before shipping asked for on a live order is ONE task of the customer's people who
 *                               see prices and pay or tell us they paid (a notice and a mail: "<Company> asks you: pay the deposit for
 *                               #12", by its due day), moved with its due day, DONE when it is paid or they told us they paid it (our
 *                               turn: "not found" opens it again), CANCELLED when it is waived or the order ended. An order that still waits for OUR yes asks nothing yet.
 *   sales.asksEndWithOrder      the order closed or cancelled: what still waits for the customer's answer on it (the order, its lines,
 *                               its changes, the Draft or Sent order it came from) is withdrawn with why; its open tasks go. A Draft
 *                               or Sent order refused or withdrawn: its own asks the same. What was answered stays as it is, and an
 *                               answer after that is refused in words (the approval is WITHDRAWN). s2-lines-tabs: the customer's own
 *                               change requests and the new lines it asked for that still wait end here too, as WITHDRAWN with why (a
 *                               closed order has no other door; a cancel ends them in its own command, so after it none is left but
 *                               one asked at the same moment): one rule, ../change-requests/close-on-cancel.ts and ../line-asks/refuse.ts.
 *                               A counter-offer of ours the customer agreed to and nobody finished stays, named once in the history.
 *   sales.floorAskAnswered      the customer's reply in the order's chat answers a worker's question: the message it quotes, or the only
 *                               question open on the order. The question is done; which message answered it is kept on the call's
 *                               history (`orders.floorAsk.customerReplied`), and the office reads it beside the question.
 *   sales.floorAskEnds          the worker's call was answered or taken back meanwhile: the question no longer waits for the customer.
 */

type Client = FactoryClient | CommandTx

/** The end of a business day (Europe/Rome), the last millisecond: asked for that day, it is overdue the next (as PAY_INVOICE). */
const endOfDay = (day: Date): Date => new Date(businessDayRange(businessDate(day)).end.getTime() - 1)
const sameTime = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null)

export const ENDED = Object.freeze(['CLOSED', 'CANCELLED'] as const)
const isEnded = (status: string): status is (typeof ENDED)[number] => (ENDED as readonly string[]).includes(status)
/** Not asked of the customer to pay: the order still waits for our yes, or it ended. */
const asksNoMoney = (status: string): boolean => status === 'PENDING_APPROVAL' || isEnded(status)

// ---- item 13: the deposit and the rest before shipping -----------------------------------------------------------------------------

export type PayMove = { readonly key: string; readonly do: 'open' | 'reopen' | 'move' | 'done' | 'cancel'; readonly dueAt: Date | null }

/** What the tasks need to follow the requests (pure): one task per request of the order, by its key. `said`: an "I paid" about it waits for us. */
export function payMovesOf(
  order: { readonly status: string },
  requests: readonly { readonly id: string; readonly status: string; readonly dueDate: Date; readonly rest: boolean; readonly said?: boolean }[],
  tasks: readonly Pick<TaskRow, 'sourceKey' | 'status' | 'dueAt'>[],
): PayMove[] {
  return requests.flatMap((request): PayMove[] => {
    const key = payRequestKey(request.rest ? 'BEFORE_SHIPPING' : 'DEPOSIT', request.id)
    const task = tasks.find((row) => row.sourceKey === key)
    const dueAt = endOfDay(request.dueDate)
    if (request.status === 'OPEN' && !asksNoMoney(order.status)) {
      if (request.said) return task?.status === 'OPEN' ? [{ key, do: 'done', dueAt: null }] : []
      if (!task) return [{ key, do: 'open', dueAt }]
      if (task.status !== 'OPEN') return [{ key, do: 'reopen', dueAt }]
      return sameTime(task.dueAt, dueAt) ? [] : [{ key, do: 'move', dueAt }]
    }
    return task?.status === 'OPEN' ? [{ key, do: request.status === 'PAID' ? 'done' : 'cancel', dueAt: null }] : []
  })
}

async function payFacts(db: Client, orderId: string) {
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, number: true, companyId: true, partyId: true, status: true } })
  if (!order) return null
  const rows = await db.depositRequest.findMany({ where: { orderId, partyId: order.partyId }, select: { id: true, status: true, dueDate: true, milestones: { select: { id: true, kind: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const notices = await db.paymentNotice.findMany({ where: { salesOrderId: orderId, partyId: order.partyId, state: 'OPEN' }, select: { depositRequestId: true, milestoneId: true } })
  const said = new Set(notices.flatMap((row) => [row.depositRequestId, row.milestoneId].filter((id): id is string => id !== null)))
  const tasks = (await tasksOfRecord(db, 'SalesOrder', orderId, { kinds: ['PAY_INVOICE'] })).filter((task) => [DEPOSIT_REQUEST_SOURCE.prefix, REST_REQUEST_SOURCE.prefix].includes(task.sourceKey.split(':', 1)[0] ?? ''))
  const requests = rows.map((row) => ({ id: row.id, status: row.status as string, dueDate: row.dueDate, rest: row.milestones.length > 0 && row.milestones.every((step) => step.kind === 'BEFORE_SHIPPING'), said: said.has(row.id) || row.milestones.some((step) => said.has(step.id)) }))
  return { order, tasks, moves: payMovesOf(order, requests, tasks) }
}

/** Keeps the order's tasks to pay to its deposit requests. Returns how many it moved. */
export async function followPayRequests(caller: CommandCaller, orderId: string, causationId?: string): Promise<number> {
  const planned = await caller.withClient((db) => payFacts(db, orderId))
  if (!planned || planned.moves.length === 0) return 0
  const done = await command(caller, { name: 'orders.payRequestTasks', input: { orderId }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    await lockOrder(tools.tx, orderId)
    const facts = await payFacts(tools.tx, orderId)
    // Another event of the same order was quicker: nothing is left to do, and nothing is written.
    if (!facts || facts.moves.length === 0) throw new NothingChanged()
    for (const move of facts.moves) {
      const task = facts.tasks.find((row) => row.sourceKey === move.key)
      if (move.do === 'open') await openTaskInCommand(tools, { companyId: facts.order.companyId, partyId: facts.order.partyId, kind: 'PAY_INVOICE', record: { type: 'SalesOrder', id: orderId, label: facts.order.number }, sourceKey: move.key, dueAt: move.dueAt, askedBy: null })
      else if (!task) continue
      else if (move.do === 'move') await moveDueInCommand(tools, task, move.dueAt)
      else if (move.do === 'reopen') {
        await reopenInCommand(tools, task, false)
        if (!sameTime(task.dueAt, move.dueAt)) await moveDueInCommand(tools, { ...task, status: 'OPEN', version: task.version + 1 }, move.dueAt)
      } else await closeOne(tools, task, move.do === 'done' ? 'DONE' : 'CANCELLED', null, false)
    }
    tools.audit({ action: 'orders.payRequestTasks', recordType: 'SalesOrder', recordId: orderId, companyId: facts.order.companyId, after: { moves: facts.moves.map((move) => ({ key: move.key, do: move.do })) } })
    return { moved: facts.moves.length }
  }).catch(ifNothingChanged(() => null))
  return done?.result.moved ?? 0
}

// ---- item 6: an ended order asks nothing --------------------------------------------------------------------------------------------

/** Why an ask ended with its order, in the customer's language (they read it on the approval). A reason that names an amount is left out: not
 *  everybody there sees prices. */
export function endedWhy(what: 'CLOSED' | 'CANCELLED' | 'REFUSED' | 'WITHDRAWN', reason: string | null, language: string | null): string {
  const en = { CLOSED: 'The order was closed', CANCELLED: 'The order was cancelled', REFUSED: 'The order was not accepted', WITHDRAWN: 'The order was withdrawn' }[what]
  const it = { CLOSED: 'L’ordine è stato chiuso', CANCELLED: 'L’ordine è stato annullato', REFUSED: 'L’ordine non è stato accettato', WITHDRAWN: 'L’ordine è stato ritirato' }[what]
  const why = (reason !== null && priceInWords(reason) === null ? reason : null)?.trim().replace(/[.!?…]+$/u, '') || null
  return `${language === 'en' ? en : it}${why ? `: ${why}` : ''}.`.slice(0, 500)
}

interface Ended {
  readonly partyId: string
  readonly companyId: string
  readonly why: string
  readonly approvals: readonly string[]
  readonly tasks: readonly TaskRow[]
  /** s2-lines-tabs: the new lines of the order that still wait for our answer. */
  readonly lineAsks: number
  /** s2-lines-tabs: the customer's change requests of the order that still wait for an answer, or were agreed and never finished (named once). */
  readonly changeRequests: number
}

type EndedRecord = { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string }

/** What still waits for the customer on an ended record (its own party's only), or null when it did not end. */
async function waitingOnEnded(db: Client, record: EndedRecord): Promise<Ended | null> {
  let about: { partyId: string; companyId: string; why: string; records: { recordType: string; recordId: string | { in: string[] } }[] } | null = null
  if (record.type === 'SalesOrder') {
    const order = await db.salesOrder.findUnique({ where: { id: record.id }, select: { id: true, companyId: true, partyId: true, status: true, cancelReason: true, party: { select: { language: true } }, lines: { select: { id: true } } } })
    if (!order || !isEnded(order.status)) return null
    const amendments = await db.salesOrderAmendment.findMany({ where: { orderId: order.id }, select: { id: true } })
    const requests = await db.portalOrderRequest.findMany({ where: { salesOrderId: order.id, partyId: order.partyId }, select: { id: true } })
    about = {
      partyId: order.partyId,
      companyId: order.companyId,
      why: endedWhy(order.status, order.status === 'CANCELLED' ? reasonForCustomer(order.cancelReason) : null, order.party.language),
      records: [
        { recordType: 'SalesOrder', recordId: order.id },
        { recordType: 'SalesOrderLine', recordId: { in: order.lines.map((line) => line.id) } },
        { recordType: 'SalesOrderAmendment', recordId: { in: amendments.map((row) => row.id) } },
        { recordType: 'PortalOrderRequest', recordId: { in: requests.map((row) => row.id) } },
      ],
    }
  } else {
    const request = await db.portalOrderRequest.findUnique({ where: { id: record.id }, select: { id: true, companyId: true, partyId: true, status: true, refuseReason: true, party: { select: { language: true } } } })
    if (!request || (request.status !== 'REFUSED' && request.status !== 'WITHDRAWN')) return null
    about = { partyId: request.partyId, companyId: request.companyId, why: endedWhy(request.status, request.status === 'REFUSED' ? request.refuseReason : null, request.party.language), records: [{ recordType: 'PortalOrderRequest', recordId: request.id }] }
  }
  const approvals = await db.approvalRequest.findMany({ where: { status: 'OPEN', partyId: about.partyId, OR: about.records }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const tasks = await db.partnerTask.findMany({ where: { status: 'OPEN', partyId: about.partyId, recordType: record.type, recordId: record.id, OR: ORDER_ASK_PREFIXES.map((prefix) => ({ sourceKey: { startsWith: `${prefix}:` } })) }, select: TASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const lineAsks = record.type === 'SalesOrder' ? await db.orderLineAsk.count({ where: { orderId: record.id, partyId: about.partyId, status: 'ASKED' } }) : 0 // s2-lines-tabs
  const changeRequests = record.type === 'SalesOrder' ? await requestsToEnd(db, record.id) : 0 // s2-lines-tabs
  return { partyId: about.partyId, companyId: about.companyId, why: about.why, approvals: approvals.map((row) => row.id), tasks, lineAsks, changeRequests }
}

/** Ends what still waits for the customer on a record that ended. Returns how many asks ended. */
export async function endAsksOf(caller: CommandCaller, record: EndedRecord, causationId?: string): Promise<number> {
  const planned = await caller.withClient((db) => waitingOnEnded(db, record))
  if (!planned || planned.approvals.length + planned.tasks.length + planned.lineAsks + planned.changeRequests === 0) return 0
  const done = await command(caller, { name: 'orders.endAsks', input: { recordType: record.type, recordId: record.id }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    if (record.type === 'SalesOrder') {
      // s2-lines-tabs: the lines' locks first, as a Confirm of new lines and the cancel take them (it holds the asks, then the order).
      const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : ''
      await lockOrderLines(tools.tx, tenantId, (await tools.tx.salesOrderLine.findMany({ where: { orderId: record.id }, select: { id: true } })).map((line) => line.id))
      await lockOrder(tools.tx, record.id)
    }
    const ended = await waitingOnEnded(tools.tx, record)
    if (!ended || ended.approvals.length + ended.tasks.length + ended.lineAsks + ended.changeRequests === 0) throw new NothingChanged()
    const withdrawn: string[] = []
    for (const id of ended.approvals) if (await withdrawOpenInCancel(tools, id, null, ended.why)) withdrawn.push(id)
    for (const task of ended.tasks) await closeOne(tools, task, 'CANCELLED', null, false)
    const lineAskIds = record.type === 'SalesOrder' ? await endLineAsksInCommand(tools, { id: record.id, companyId: ended.companyId, partyId: ended.partyId }, ended.why, null) : [] // s2-lines-tabs
    const requests = record.type === 'SalesOrder' ? await endRequestsWithOrder(tools, { id: record.id, companyId: ended.companyId }, ended.why) : { ended: [], agreed: [] } // s2-lines-tabs
    tools.audit({ action: 'orders.endAsks', recordType: record.type, recordId: record.id, companyId: ended.companyId, reason: ended.why, after: { approvalRequestIds: withdrawn, taskIds: ended.tasks.map((task) => task.id), ...(lineAskIds.length > 0 ? { lineAskIds } : {}), ...(requests.ended.length > 0 ? { changeRequestIds: requests.ended } : {}), ...(requests.agreed.length > 0 ? { agreedRequestIds: requests.agreed } : {}) } })
    return { ended: withdrawn.length + ended.tasks.length + lineAskIds.length + requests.ended.length }
  }).catch(ifNothingChanged(() => null))
  return done?.result.ended ?? 0
}

// ---- item 3: a worker's question to the customer ------------------------------------------------------------------------------------

const keyParts = (sourceKey: string): { readonly callId: string; readonly messageId: string } => {
  const [, callId = '', messageId = ''] = sourceKey.split(':')
  return { callId, messageId }
}

/** The question a customer's message answers (pure): the one it quotes, else the only one open; null: none, or not told which. */
export function questionAnswered<T extends { readonly sourceKey: string }>(open: readonly T[], replyToMessageId: string | null): T | null {
  const quoted = replyToMessageId === null ? undefined : open.find((task) => keyParts(task.sourceKey).messageId === replyToMessageId)
  return quoted ?? (open.length === 1 ? open[0]! : null)
}

const openQuestions = (db: Client, orderId: string, partyId: string): Promise<TaskRow[]> =>
  db.partnerTask.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, partyId, kind: 'ANSWER_MESSAGE', status: 'OPEN', sourceKey: { startsWith: `${FLOOR_ASK_SOURCE.prefix}:` } }, select: TASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })

async function answeredBy(db: Client, input: { readonly orderId: string; readonly messageId: string }): Promise<{ readonly task: TaskRow; readonly authorId: string | null } | null> {
  const message = await db.message.findUnique({ where: { id: input.messageId }, select: { direction: true, audience: true, partyId: true, authorKind: true, authorId: true, replyToMessageId: true, at: true, thread: { select: { recordType: true, recordId: true } } } })
  if (!message || message.direction !== 'INBOUND' || message.audience !== 'PARTNER' || !message.partyId || message.thread.recordType !== 'SalesOrder' || message.thread.recordId !== input.orderId) return null
  // The customer's own ask ("Ask for a change") is a message too: it answers no question.
  if ((await db.orderChangeRequest.count({ where: { askMessageId: input.messageId } })) > 0) return null
  const open = (await openQuestions(db, input.orderId, message.partyId)).filter((task) => task.createdAt.getTime() <= message.at.getTime())
  const task = questionAnswered(open, message.replyToMessageId)
  if (!task) return null
  const author = message.authorKind === 'PARTY' && message.authorId ? await db.user.findUnique({ where: { id: message.authorId }, select: { id: true, partyId: true } }) : null
  return { task, authorId: author?.partyId === message.partyId ? author.id : null }
}

/** The customer's reply in the order's chat: the question it answers is done, and the call's history names the reply. */
export async function followFloorReply(caller: CommandCaller, input: { readonly orderId: string; readonly messageId: string }, causationId?: string): Promise<boolean> {
  if (!(await caller.withClient((db) => answeredBy(db, input)))) return false
  const done = await command(caller, { name: 'orders.floorAsk.customerReplied', input, ...(causationId ? { causationId } : {}) }, async (tools: CommandTools) => {
    await lockOrder(tools.tx, input.orderId)
    const found = await answeredBy(tools.tx, input)
    if (!found) throw new NothingChanged()
    const { callId, messageId } = keyParts(found.task.sourceKey)
    await closeOne(tools, found.task, 'DONE', found.authorId, false)
    tools.audit({ action: 'orders.floorAsk.customerReplied', recordType: 'HelpCall', recordId: callId, companyId: found.task.companyId, after: { orderId: input.orderId, questionMessageId: messageId, replyMessageId: input.messageId } })
    return { answered: true }
  }).catch(ifNothingChanged(() => null))
  return done?.result.answered ?? false
}

/** A call no longer open: its question waits for nobody. */
export async function endFloorQuestion(caller: CommandCaller, callId: string, causationId?: string): Promise<number> {
  const find = (db: Client) => db.partnerTask.findMany({ where: { recordType: 'SalesOrder', kind: 'ANSWER_MESSAGE', status: 'OPEN', sourceKey: { startsWith: floorAskKeysOf(callId) } }, select: { id: true, recordId: true, sourceKey: true } })
  const open = await caller.withClient(find)
  if (open.length === 0) return 0
  const done = await command(caller, { name: 'orders.floorAsk.end', input: { callId }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    let closed = 0
    for (const task of await find(tools.tx)) closed += await closeTasksInCommand(tools, { recordType: 'SalesOrder', recordId: task.recordId, kinds: ['ANSWER_MESSAGE'], sourceKey: task.sourceKey, status: 'CANCELLED', doneById: null })
    // Another event of the same call was quicker.
    if (closed === 0) throw new NothingChanged()
    return { closed }
  }).catch(ifNothingChanged(() => null))
  return done?.result.closed ?? 0
}

// ---- the handlers -------------------------------------------------------------------------------------------------------------------

const ORDER_PAY_EVENTS = ['sales_order.created', 'sales_order.status_changed', 'sales_order.schedule_changed', 'deposit_request.created_for_order', 'deposit_request.waived', 'payment.deposit_paid', 'payment_notice.sent', 'payment_notice.taken_back', 'payment_notice.answered'] as const
const CALL_DONE = new Set(['SOLVED', 'CANCELLED'])

export function askHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: 'sales.customerPaysDeposit',
      events: [...ORDER_PAY_EVENTS],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { orderId?: string | null; salesOrderId?: string } // an "I paid" names its order `salesOrderId`
        const orderId = payload.orderId ?? payload.salesOrderId
        if (orderId) await followPayRequests(caller, orderId, event.eventId)
      },
    }),
    defineHandler({
      name: 'sales.asksEndWithOrder',
      events: ['sales_order.status_changed', 'portal_order_request.refused', 'portal_order_request.withdrawn'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { orderId?: string; requestId?: string; to?: string }
        if (event.type === 'sales_order.status_changed') {
          if (payload.orderId && payload.to && isEnded(payload.to)) await endAsksOf(caller, { type: 'SalesOrder', id: payload.orderId }, event.eventId)
        } else if (payload.requestId) await endAsksOf(caller, { type: 'PortalOrderRequest', id: payload.requestId }, event.eventId)
      },
    }),
    defineHandler({
      name: 'sales.floorAskAnswered',
      events: ['thread.message_posted'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { messageId: string; recordType: string; recordId: string; direction: string; audience: string; approvalRequestId?: string }
        // An answer to an approval is a message too: it answers no question.
        if (payload.direction !== 'INBOUND' || payload.audience !== 'PARTNER' || payload.recordType !== 'SalesOrder' || payload.approvalRequestId !== undefined) return
        await followFloorReply(caller, { orderId: payload.recordId, messageId: payload.messageId }, event.eventId)
      },
    }),
    defineHandler({
      name: 'sales.floorAskEnds',
      events: ['help_call.answered'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { callId: string; status: string }
        if (CALL_DONE.has(payload.status)) await endFloorQuestion(caller, payload.callId, event.eventId)
      },
    }),
  ]
}
