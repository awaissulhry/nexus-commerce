import { PRICE_YES_OVER_ACTION, SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { Prisma } from '@nexus/factory-db'
import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { chooseRules, parseCondition } from '@nexus/factory-domain/approvals/rules'
import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDER_STEPS } from '@nexus/factory-domain/sales/credit/credit'
import { SALES_ORDER_CHANGES, SALES_ORDER_FIELDS, salesOrderFacts, WAIT_WORDS, watchedBy, type OrderShape, type SalesOrderPriorityLevel, type WaitReason } from '@nexus/factory-domain/sales/orders-depth/rules'
import { TAKEN_BACK_WORDS } from '@nexus/factory-domain/sales/orders/confirm-back'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { TURNED_DOWN_REASON } from '@nexus/factory-domain/sales/orders/turned-down'
import { PRICE_NO_ACTION } from '@nexus/factory-domain/sales/order-log/payments'
import { readsPriceWords } from '../orders/money-waits'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { askApproval, withdrawPending } from '../../../platform/approvals/engine'
import type { TaskRef } from '../../../platform/approvals/kinds/kind'
import { passChecks } from '../../../platform/overrides/overrides'
// B-OO-003: the standing credit hold lives beside the credit check (the cancel reads it too).
import { creditHoldOf } from '../credit/check'
import { officeContextOf } from '../orders/access'
import { confirmedAgainInCommand, takenBackNoYesSince } from '../orders/confirmed-again'
import { cancelOrderInCommand } from '../orders/moves'
import { officeOrder } from '../orders/moves'
import { readOrder, type Reader } from '../orders/store'
// B-W2b-358 (SAL-292): a made-to-measure unit's measures are confirmed before the order goes on.
import { measuresWait, measuresWaitOf, waitsForMeasures } from '../mtm/order-gate'

/**
 * Orders waiting for a yes (B-W2b-303; SAL-205 "pending approval status"; plan "An order that breaks a SALES_ORDER rule waits
 * as PENDING_APPROVAL and goes on with the yes"). The SALES_ORDER kind is platform/approvals/kinds/sales-order.ts; this file
 * is what the order does with it.
 *
 *   planOrderApproval(tools, …)   BEFORE the order row (nothing moves INTO PENDING_APPROVAL later: B-W2b-281's guard): the
 *                                 company's SALES_ORDER rules switched on and in force, tested on the order's facts as they
 *                                 will be written (factory-domain salesOrderFacts, the same function the request's re-read
 *                                 uses) — a rule that holds makes the order wait. No rule on: the order goes on as today.
 *   askOrderApproval(tools, …)    AFTER the order row, in the same command: the request (platform/approvals askApproval),
 *                                 asked by the person making the order — at an acceptance (the system's command) by the
 *                                 person who sent the quote. Nobody to ask (every rule that holds names that person, or
 *                                 no person): the order waits without a request; another office person asks for it.
 *   approvedInCommand             the yes (in the approver's command): CONFIRMED and W1's sales_order.status_changed
 *                                 {PENDING_APPROVAL → CONFIRMED} (B-W2b-294's handler carries the delivery schedule then),
 *                                 unless the order's credit HOLD still stands (B-W2b-304): it keeps waiting for that.
 *   rejectedInCommand             the no: CANCELLED with the approver's reason (W1's cancel: deposit requests and payment
 *                                 steps cancelled with it); the credit override asked on it is withdrawn (B-OO-003: by the
 *                                 cancel itself, as for any waiting order a person cancels).
 *   approvalState / askAgain / withdraw
 *                                 GET /sales/orders/:orderId/approval (why it waits and who decides), POST …/approval (ask
 *                                 again after a no-longer-standing request), POST …/approval/withdraw (the asker takes it
 *                                 back: the order keeps waiting, or is cancelled by W1's route).
 */

const RULE_COLUMNS = { id: true, companyId: true, sequence: true, createdAt: true, active: true, effectiveFrom: true, condition: true, approverRoleId: true, approverUserId: true } as const

const officeActor = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

export interface OrderApprovalPlan {
  /** A SALES_ORDER rule holds: the order is made PENDING_APPROVAL. */
  readonly waits: boolean
  /** Someone other than the asker may decide (a request can be asked now). */
  readonly askable: boolean
  readonly requesterId: string | null
  /** Who decides it by the rule; null: nobody but the asker. */
  readonly approver: { readonly roleId: string | null; readonly userId: string | null } | null
  /** The facts the rules that hold ask about. */
  readonly fields: readonly string[]
}

/** The SALES_ORDER rules on the order as it will be made (see the file's head). `requesterId`: who asks (default: the person acting). */
export async function planOrderApproval(tools: CommandTools, input: { readonly companyId: string; readonly shape: OrderShape; readonly requesterId?: string | null }): Promise<OrderApprovalPlan> {
  return orderRuleOf(tools.tx, { ...input, requesterId: input.requesterId !== undefined ? input.requesterId : officeActor(tools), actorId: officeActor(tools) }, tools.now)
}

/** The same, read only: the look at a Confirm says before the press that the order will wait, and for whom. */
export async function orderRuleOf(db: Reader, input: { readonly companyId: string; readonly shape: OrderShape; readonly requesterId: string | null; readonly actorId: string | null }, now: Date): Promise<OrderApprovalPlan> {
  const { requesterId } = input
  const rules = await db.approvalRule.findMany({ where: { kind: 'SALES_ORDER', active: true, OR: [{ companyId: null }, { companyId: input.companyId }] }, select: RULE_COLUMNS })
  if (rules.length === 0) return { waits: false, askable: false, requesterId, approver: null, fields: [] }
  const askers = [...new Set([requesterId, input.actorId].filter((id): id is string => id !== null))]
  const choice = chooseRules(rules, { companyId: input.companyId, facts: salesOrderFacts(input.shape), askers }, SALES_ORDER_FIELDS, now)
  return { waits: choice.matched.length > 0, askable: choice.deciding !== null && requesterId !== null, requesterId, approver: choice.deciding ? { roleId: choice.deciding.approverRoleId, userId: choice.deciding.approverUserId } : null, fields: [...new Set(choice.matched.flatMap((rule) => watchedBy(parseCondition(rule.condition)?.rows.map((row) => row.field) ?? [])))] }
}

/**
 * THE SECOND PERSON'S YES TO A PRICE THAT CAME LATER: the order went on meanwhile, so what it still lacks is asked where the work starts and where
 * the goods leave — its words, never a stop. WAITS: asked, no answer yet (also one that was taken back while its rule still holds). NO: refused,
 * and the sum of today would be asked again. Null: nobody was asked, the yes is there, or who decides has set the price of today themselves.
 * The question is about the whole they saw: a part that was split off since asks it with the order it came from (`priceWholeOf`).
 */
export async function priceYesOpen(db: Reader, orderId: string): Promise<'WAITS' | 'NO' | null> {
  const task = await priceTaskOf(db, orderId)
  if (!task || task.status === 'APPROVED' || task.over) return null
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { status: true, companyId: true } })
  if (!order || order.status === 'PENDING_APPROVAL' || order.status === 'CANCELLED') return null
  if (task.status === 'PENDING') return 'WAITS'
  const by = task.status === 'REJECTED' ? null : task.withdrawnById
  const rule = await orderRuleOf(db, { companyId: order.companyId, shape: await wholeShapeOf(db, task.recordId), requesterId: by, actorId: by }, serverClock.now())
  if (!rule.waits || (by !== null && rule.approver === null)) return null
  return task.status === 'REJECTED' ? 'NO' : 'WAITS'
}

const SPLITS_FOLLOWED = 10
export interface PriceTask {
  readonly id: string
  readonly status: string
  /** The order it was asked on: this one, or the one it was split from since. */
  readonly recordId: string
  readonly withdrawnById: string | null
  readonly decidedAt: Date | null
  readonly preview: unknown
  /** Nobody has to say yes any more: what they refused, or were asked, is not there now. */
  readonly over: boolean
}
/** The newest request for this order's yes: its own, else that of the order it was split from, as it stood at the split. */
export async function priceTaskOf(db: Reader, orderId: string): Promise<PriceTask | null> {
  let id = orderId
  let until: Date | undefined
  for (let step = 0; step <= SPLITS_FOLLOWED; step += 1) {
    const first = await db.approvalTask.findFirst({ where: { ...ON_ORDER, recordId: id }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], select: { requestedAt: true } })
    // Asked before the split: the question, and what became of it since, is about this part too.
    if (first && (until === undefined || first.requestedAt <= until)) {
      const newest = await db.approvalTask.findFirstOrThrow({ where: { ...ON_ORDER, recordId: id }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, recordId: true, withdrawnById: true, decidedAt: true, preview: true } })
      return { ...newest, over: (await yesOverOf(db, id)).has(newest.id) }
    }
    const split: { readonly at: Date; readonly after: unknown } | null = await db.auditLog.findFirst({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: id }, select: { at: true, after: true } })
    const from = ((split?.after ?? {}) as { readonly splitFrom?: unknown }).splitFrom
    if (!split || typeof from !== 'string') return null
    until = split.at
    id = from
  }
  return null
}
const ON_ORDER = { kind: 'SALES_ORDER', recordType: 'SalesOrder' } as const

/**
 * Nobody has to say yes any more to what this question asked, or to what was refused: what is asked later is a new question. The mark names the very
 * question it ends. Its row is written when the press ends, so within the press it is kept beside its transaction.
 */
export function priceYesOverInCommand(tools: CommandTools, input: { readonly task: PriceTask; readonly companyId: string; readonly byOrderId: string }): void {
  tools.audit({ action: PRICE_YES_OVER_ACTION, recordType: 'SalesOrder', recordId: input.task.recordId, companyId: input.companyId, after: { taskId: input.task.id, by: input.byOrderId } })
  OVER_IN_PRESS.set(tools.tx, new Set([...(OVER_IN_PRESS.get(tools.tx) ?? []), input.task.id]))
}
const OVER_IN_PRESS = new WeakMap<object, ReadonlySet<string>>()

/** The questions on this order that are over. */
async function yesOverOf(db: Reader, orderId: string): Promise<ReadonlySet<string>> {
  const rows = await db.auditLog.findMany({ where: { action: PRICE_YES_OVER_ACTION, recordType: 'SalesOrder', recordId: orderId }, select: { after: true } })
  const ids = rows.map((row) => ((row.after ?? {}) as { readonly taskId?: unknown }).taskId).filter((id): id is string => typeof id === 'string')
  return new Set([...ids, ...(OVER_IN_PRESS.get(db) ?? [])])
}

/**
 * When the question began that waits now, or got a no: the first request since the last yes, or since nobody had to be asked any more. What was
 * written from then on is what our second person has not said yes to. Null: nobody was asked.
 */
export async function openYesSince(db: Reader, orderId: string): Promise<Date | null> {
  const task = await priceTaskOf(db, orderId)
  if (!task) return null
  const over = await yesOverOf(db, task.recordId)
  let since: Date | null = null
  for (const one of await db.approvalTask.findMany({ where: { ...ON_ORDER, recordId: task.recordId }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, requestedAt: true } })) {
    if (one.status === 'APPROVED' || over.has(one.id)) break
    since = one.requestedAt
  }
  return since
}

/** What a yes to this order's price is about: the order, and every part split off it (or off such a part) since that yes was first asked. */
export async function priceWholeOf(db: Reader, orderId: string): Promise<string[]> {
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { companyId: true, partyId: true } })
  const first = order ? await db.approvalTask.findFirst({ where: { ...ON_ORDER, recordId: orderId }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], select: { requestedAt: true } }) : null
  if (!order || !first) return [orderId]
  const later = await db.salesOrder.findMany({ where: { companyId: order.companyId, partyId: order.partyId, createdAt: { gte: first.requestedAt }, id: { not: orderId } }, select: { id: true } })
  const splits = later.length === 0 ? [] : await db.auditLog.findMany({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: { in: later.map((row) => row.id) } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  const whole = [orderId]
  // Oldest first: a part of a part comes after it.
  for (const split of splits) if (whole.includes(String((split.after as { readonly splitFrom?: unknown } | null)?.splitFrom))) whole.push(split.recordId)
  return whole
}

/** One order of the whole as it stood before a change of it: its sum and its lines of then. */
export interface OrderBefore {
  readonly orderId: string
  readonly netAmount: number
  readonly lines: readonly { readonly id: string; readonly kind: string; readonly quantity: number; readonly unitPrice: string }[]
}

/** The facts of that whole, as the rules for a second person read them; `was`: with this order of it as it stood before. */
export async function wholeShapeOf(db: Reader, orderId: string, was?: OrderBefore): Promise<OrderShape> {
  const found = await db.salesOrder.findMany({ where: { id: { in: await priceWholeOf(db, orderId) } }, select: { id: true, partyId: true, currency: true, netAmount: true, priorityLevel: true, quoteVersionId: true } })
  const rows = found.map((row) => (row.id === was?.orderId ? { ...row, netAmount: was.netAmount } : row))
  const own = rows.find((row) => row.id === orderId)
  if (!own) throw new NotFoundError('Sales order not found.')
  const shapeOf = (row: (typeof rows)[number]) => orderShapeOf(db, row, row.id === was?.orderId ? was.lines : undefined)
  const shape = await shapeOf(own)
  const parts = await Promise.all(rows.filter((row) => row.id !== orderId).map(shapeOf))
  return { ...shape, netAmount: rows.reduce((sum, row) => sum + row.netAmount, 0), lines: [...shape.lines, ...parts.flatMap((part) => part.lines)] }
}

/** A rule on the money of an order that has no price yet: who is asked once the price is there. Null: no such rule. */
export async function yesWhenPriced(db: Reader, companyId: string, now: Date): Promise<{ readonly roleId: string | null; readonly userId: string | null } | null> {
  const money = new Set(SALES_ORDER_FIELDS.filter((field) => field.grain === 'price').map((field) => field.id))
  const rules = await db.approvalRule.findMany({ where: { kind: 'SALES_ORDER', active: true, effectiveFrom: { lte: now }, OR: [{ companyId: null }, { companyId }] }, select: RULE_COLUMNS, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] })
  const rule = rules.find((row) => parseCondition(row.condition)?.rows.some((entry) => money.has(entry.field)))
  return rule ? { roleId: rule.approverRoleId, userId: rule.approverUserId } : null
}

/** The request after the order row (see the file's head): the task's id, or null when nobody could ask. */
export async function askOrderApproval(tools: CommandTools, orderId: string, plan: OrderApprovalPlan | null, options: { readonly goesOn?: boolean; readonly note?: string | null } = {}): Promise<string | null> {
  if (!plan?.waits || !plan.askable || plan.requesterId === null) return null
  const outcome = await askApproval(tools, { kind: 'SALES_ORDER', recordId: orderId, requester: { userId: plan.requesterId }, changes: SALES_ORDER_CHANGES, ...(options.note ? { note: options.note } : {}), ...(options.goesOn ? { evenIfHeld: true } : {}) })
  return outcome.asked ? outcome.taskId : null
}

/** The order's shape from its rows (the request's re-read, the record's read): the same facts the plan saw. */
export async function orderShapeOf(db: Reader, order: { readonly id: string; readonly partyId: string; readonly currency: string; readonly netAmount: number; readonly priorityLevel: string; readonly quoteVersionId: string | null }, was?: OrderBefore['lines']): Promise<OrderShape> {
  const stored = await db.salesOrderLine.findMany({ where: { orderId: order.id, ...(was ? { id: { in: was.map((line) => line.id) } } : { takenOut: false }) }, select: { id: true, kind: true, quantity: true, unitPrice: true, priceSteps: true, quoteLineId: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  // A price typed later takes the line's own steps away (the database): the list price it is a discount of still stands on its quote line.
  const quoted = stored.flatMap((line) => (line.priceSteps === null && line.quoteLineId !== null ? [line.quoteLineId] : []))
  const ofQuote = new Map((quoted.length === 0 ? [] : await db.quoteLine.findMany({ where: { id: { in: quoted } }, select: { id: true, priceSteps: true } })).map((line) => [line.id, line.priceSteps]))
  const stepsOf = new Map(stored.map((line) => [line.id, line.priceSteps ?? (line.quoteLineId === null ? null : (ofQuote.get(line.quoteLineId) ?? null))]))
  const lines = was ?? stored
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { code: true } })
  return {
    currency: order.currency,
    netAmount: order.netAmount,
    customerCode: party?.code ?? null,
    priorityLevel: order.priorityLevel as SalesOrderPriorityLevel,
    fromQuote: order.quoteVersionId !== null,
    lines: lines.map((line) => ({ kind: line.kind, quantity: line.quantity, unitPrice: line.unitPrice.toString(), priceSteps: (stepsOf.get(line.id) ?? null) as unknown })),
  }
}

const lockRow = (tx: CommandTx, orderId: string) => tx.$queryRaw`SELECT 1 FROM "SalesOrder" WHERE id = ${orderId}::uuid FOR UPDATE`

/**
 * SALES_ORDER's yes (platform/approvals/kinds/sales-order.ts onApproved), in the approver's command. True: the order had gone on already, so what
 * waited for this yes goes out now (order-price/after-yes). An order that waited for it asked everything when it was made.
 */
export async function approvedInCommand(tools: CommandTools, task: TaskRef): Promise<boolean> {
  const { tx } = tools
  await lockRow(tx, task.recordId)
  const order = await tx.salesOrder.findUnique({ where: { id: task.recordId }, select: { id: true, number: true, status: true, companyId: true, /* B-SA-001 */ partyId: true } })
  if (!order) throw new InvalidStateError('The order this yes is about does not wait any more: nothing to let go on.', 'L’ordine di questa richiesta non aspetta più: non c’è niente da far andare avanti.')
  // Asked once its price was there: the order went on meanwhile, the yes stands in its history.
  if (order.status !== 'PENDING_APPROVAL') {
    tools.audit({ action: 'orders.priceApprovalYes', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { taskId: task.id, decidedById: task.decidedById } })
    return true
  }
  const hold = await creditHoldOf(tx, order.id)
  if (hold) {
    tools.audit({ action: 'orders.approvalYes', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { taskId: task.id, status: 'PENDING_APPROVAL', stillWaitsFor: 'CREDIT', creditCheckId: hold.checkId } })
    return false
  }
  // B-W2b-358: the yes is kept; the order waits for the factory review of a made-to-measure unit (the CONFIRM lets it go on).
  if (await waitsForMeasures(tx, order.id)) {
    tools.audit({ action: 'orders.approvalYes', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { taskId: task.id, status: 'PENDING_APPROVAL', stillWaitsFor: 'MEASUREMENTS' } })
    return false
  }
  await confirmedAgainInCommand(tools, order, { action: 'orders.approvalYes', after: { taskId: task.id, decidedById: task.decidedById } })
  return false
}

/** SALES_ORDER's no (onRejected), in the approver's command: the waiting order is cancelled; its reason says only that it was turned down. */
export async function rejectedInCommand(tools: CommandTools, task: TaskRef): Promise<void> {
  const row = await tools.tx.approvalTask.findUnique({ where: { id: task.id }, select: { rejectReason: true } })
  const order = await readOrder(tools.tx, task.recordId)
  if (!order) return
  // The no and its words stand in the history, for who may read them (orders/log).
  tools.audit({ action: PRICE_NO_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { taskId: task.id, decidedById: task.decidedById }, ...(row?.rejectReason?.trim() ? { reason: row.rejectReason.trim() } : {}) })
  // Asked once its price was there: the work went on meanwhile and stays (who asked is told).
  if (order.status !== 'PENDING_APPROVAL') return
  // B-OO-003: the cancel of a waiting order withdraws the credit override asked on it (first, before the order's locks, as here).
  await cancelOrderInCommand(tools, tenantOf(tools), order, { reason: TURNED_DOWN_REASON })
}

const tenantOf = (tools: Pick<CommandTools, 'context'>): string => (tools.context as { tenantId: string }).tenantId

// ---- the routes ---------------------------------------------------------------------------------------------------------

async function waitOf(db: Reader, orderId: string) {
  const tasks = await db.approvalTask.findMany({
    where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: orderId },
    orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: { id: true, status: true, requestedAt: true, requestedById: true, approverRoleId: true, approverUserId: true, dueAt: true, decidedAt: true, decidedById: true, rejectReason: true, version: true },
  })
  const pending = tasks.find((task) => task.status === 'PENDING') ?? null
  const hold = await creditHoldOf(db, orderId)
  // B-W2b-368 (XF1:02): a made-to-measure unit's measures not yet confirmed by the factory review (B-W2b-358's waitsForMeasures).
  const measures = await measuresWaitOf(db, orderId)
  const reasons: WaitReason[] = reasonsOf(pending !== null, hold !== null, measures) // B-SA-012: one order of the reasons
  return { tasks, pending, hold, reasons }
}

// ---- B-SA-012 (sales page plan N8, picks P12, P13; 12-lists-board §3.3): why each waiting order of a page waits ----------------

/** The reasons in their one order (waitOf's): a request for a yes standing, the credit HOLD, the factory review. */
const reasonsOf = (pending: boolean, hold: boolean, measures: 'MEASUREMENTS' | 'MORE_MEASURES' | null): WaitReason[] => [...(pending ? (['REQUEST_PENDING'] as const) : []), ...(hold ? (['CREDIT_HOLD'] as const) : []), ...(measures ? [measures] : [])]

/**
 * Why each PENDING_APPROVAL order of a list page waits — the facts waitOf reads for one order (GET /sales/orders/:id/approval),
 * read for the whole page at once: one query per fact (the standing SALES_ORDER requests; the newest credit check of the order
 * steps, a HOLD with no override standing; the made-to-measure units' profiles not confirmed by the factory review). An order
 * that waits for none of them waits for a yes nobody asked (NO_REQUEST), as the record says. The caller passes only orders the
 * reader may see (the list's rows under scopeWhere).
 */
export async function waitsOfOrders(db: Reader, orderIds: readonly string[]): Promise<Map<string, WaitReason[]>> {
  const out = new Map<string, WaitReason[]>()
  if (orderIds.length === 0) return out
  const ids = [...new Set(orderIds)]
  const [pending, checks, units] = await Promise.all([
    db.approvalTask.findMany({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: { in: ids }, status: 'PENDING' }, select: { recordId: true } }),
    db.creditCheck.findMany({ where: { recordType: 'SalesOrder', recordId: { in: ids }, step: { in: [...ORDER_STEPS] } }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }], select: { recordId: true, result: true, overridesCheckId: true } }),
    db.salesOrderLine.findMany({ where: { orderId: { in: ids }, takenOut: false /* s2-lines-tabs */, kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null } }, select: { orderId: true, measurementProfileId: true } }),
  ])
  const asked = new Set(pending.map((task) => task.recordId))
  // creditHoldOf: the newest check of the order steps decides (the newest of its step is that same row): a HOLD not itself an override.
  const held = new Set<string>()
  const newest = new Set<string>()
  for (const check of checks) {
    if (newest.has(check.recordId)) continue
    newest.add(check.recordId)
    if (check.result === 'HOLD' && check.overridesCheckId === null) held.add(check.recordId)
  }
  // waitsForMeasures: a unit made to measures the factory has not confirmed (or a profile this read cannot find).
  const profileIds = [...new Set(units.map((unit) => unit.measurementProfileId!))]
  const reviews = new Map(profileIds.length > 0 ? (await db.measurementProfile.findMany({ where: { id: { in: profileIds } }, select: { id: true, reviewStatus: true } })).map((row) => [row.id, row.reviewStatus as string]) : [])
  const measuresOf = (orderId: string) => measuresWait(units.filter((unit) => unit.orderId === orderId).map((unit) => reviews.get(unit.measurementProfileId!) ?? null))
  for (const orderId of ids) {
    const reasons = reasonsOf(asked.has(orderId), held.has(orderId), measuresOf(orderId))
    out.set(orderId, reasons.length > 0 ? reasons : ['NO_REQUEST'])
  }
  return out
}
// ---- end B-SA-012

/** What a waiting order waits for, as an answer to the person who confirmed it says it; null: it waits for nothing of these. */
export async function whatItWaitsFor(db: Reader, orderId: string): Promise<'CREDIT' | 'YES' | 'MEASUREMENTS' | null> {
  const [first] = (await waitsOfOrders(db, [orderId])).get(orderId) ?? []
  return first === undefined ? null : first === 'CREDIT_HOLD' ? 'CREDIT' : first === 'MEASUREMENTS' || first === 'MORE_MEASURES' ? 'MEASUREMENTS' : 'YES'
}

/** Of these waiting orders, the ones that wait for the customer alone: we asked for more measures, and no yes and no credit is open. */
export async function waitingForMeasuresOnly(db: Reader, where: Prisma.SalesOrderWhereInput): Promise<string[]> {
  const orders = await db.salesOrder.findMany({ where: { AND: [where, { status: 'PENDING_APPROVAL', lines: { some: { kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null }, takenOut: false } } }] }, select: { id: true } })
  const waits = await waitsOfOrders(db, orders.map((order) => order.id))
  return orders.flatMap((order) => (waits.get(order.id)?.every((reason) => reason === 'MORE_MEASURES') ? [order.id] : []))
}

async function namesOf(db: Reader, userIds: readonly (string | null)[], roleIds: readonly (string | null)[]) {
  const users = [...new Set(userIds.filter((id): id is string => id !== null))]
  const roles = [...new Set(roleIds.filter((id): id is string => id !== null))]
  return {
    users: new Map((users.length > 0 ? await db.user.findMany({ where: { id: { in: users } }, select: { id: true, displayName: true } }) : []).map((row) => [row.id, row.displayName])),
    roles: new Map((roles.length > 0 ? await db.role.findMany({ where: { id: { in: roles } }, select: { id: true, name: true } }) : []).map((row) => [row.id, row.name])),
  }
}

const unaskedWhileItGoesOn = async (db: Reader, order: { readonly id: string; readonly status: string }): Promise<boolean> =>
  order.status !== 'PENDING_APPROVAL' && (await priceYesOpen(db, order.id)) === 'WAITS' && (await db.approvalTask.count({ where: { ...ON_ORDER, recordId: (await priceTaskOf(db, order.id))!.recordId, status: 'PENDING' } })) === 0

/** GET /sales/orders/:orderId/approval (orders.view): why the order waits, its requests, who decides, what the caller may do. */
export async function approvalState(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId)
  const words = readsPriceWords(actorOf(context), { companyId: order.companyId, partyId: order.partyId })
  return caller.withClient(async (db) => {
    const { tasks, pending, hold, reasons } = await waitOf(db, order.id)
    // Its confirm was taken back and nothing else is open: it waits for "Confirm the order…", not for a second person's yes; none is asked.
    const waiting = order.status === 'PENDING_APPROVAL' && !(reasons.length === 0 && (await takenBackNoYesSince(db, order.id)))
    const all = waiting && reasons.length === 0 ? (['NO_REQUEST'] as WaitReason[]) : reasons
    const names = await namesOf(db, tasks.flatMap((task) => [task.requestedById, task.approverUserId, task.decidedById]), tasks.map((task) => task.approverRoleId))
    return {
      orderId: order.id,
      number: order.number,
      status: order.status,
      waiting,
      reasons: waiting ? all.map((reason) => ({ reason, words: WAIT_WORDS[reason] })) : [],
      creditHold: hold ? { checkId: hold.checkId, requestTaskId: hold.pendingTaskId } : null,
      requests: tasks.map((task) => ({
        id: task.id,
        status: task.status,
        requestedAt: toUtcIso(task.requestedAt),
        requestedBy: task.requestedById ? (names.users.get(task.requestedById) ?? null) : null,
        approver: task.approverUserId ? (names.users.get(task.approverUserId) ?? null) : task.approverRoleId ? (names.roles.get(task.approverRoleId) ?? null) : null,
        dueAt: task.dueAt ? toUtcIso(task.dueAt) : null,
        decidedAt: task.decidedAt ? toUtcIso(task.decidedAt) : null,
        decidedBy: task.decidedById ? (names.users.get(task.decidedById) ?? null) : null,
        // What was typed with a no may name a price: for who asked, who reads prices and who has the order in hand.
        reason: words || task.requestedById === context.actorId ? task.rejectReason : null,
        mine: task.requestedById === context.actorId,
      })),
      may: {
        // Also an order that went on, whose question about its price was taken back.
        ask: (waiting && pending === null && !hold) || (await unaskedWhileItGoesOn(db, order)),
        // owr-ov-a5 (BLOCKS A29): the person who asked, or one who decides requests (approvals.decide) — "Do it anyway…" with a reason.
        withdraw: pending !== null && (pending.requestedById === context.actorId || mayDecide(context, order.companyId)),
      },
    }
  })
}

const noteOf = (note: string | null | undefined): string | null => {
  const words = note?.trim() ? note.trim() : null
  if (words && words.length > 4000) throw new ValidationError('At most 4000 characters.', [{ path: 'body/note', ...inWords('At most 4000 characters.', 'Al massimo 4000 caratteri.') }])
  return words
}

/** The question about the price of an order that went on, asked again after it was taken back; one that is open still is not asked twice. */
async function askWhileItGoesOn(tools: CommandTools, input: { readonly id: string; readonly companyId: string; readonly requesterId: string; readonly note: string | null }) {
  const root = (await priceTaskOf(tools.tx, input.id))!.recordId
  if ((await tools.tx.approvalTask.count({ where: { ...ON_ORDER, recordId: root, status: 'PENDING' } })) > 0) throw new DomainError('conflict', 'A yes is asked on this order already.', [{ path: 'approval', ...inWords('Asked already.', 'Già chiesto.') }], { en: 'A yes is asked on this order already.', it: 'Per questo ordine un sì è già stato chiesto.' })
  const plan = await planOrderApproval(tools, { companyId: input.companyId, shape: await wholeShapeOf(tools.tx, root), requesterId: input.requesterId })
  if (plan.waits && !plan.askable) throw new DomainError('conflict', 'The rule names you to approve this order, and nobody approves their own request: another office person asks for the yes.', [{ path: 'approval', ...inWords('Nobody else to decide.', 'Non c’è nessun altro che decide.') }], { en: 'The rule names you to approve this order, and nobody approves their own request: another office person asks for the yes.', it: 'La regola indica te per approvare questo ordine, e nessuno approva la propria richiesta: il sì lo chiede un’altra persona dell’ufficio.' })
  const taskId = await askOrderApproval(tools, root, plan, { goesOn: true, note: input.note })
  tools.audit({ action: 'orders.askApproval', recordType: 'SalesOrder', recordId: input.id, companyId: input.companyId, after: { taskId } })
  return { taskId, confirmed: false, waitsFor: null }
}

/** POST /sales/orders/:orderId/approval (orders.manage): a yes asked for a waiting order that has no request standing. */
export async function askAgain(caller: CommandCaller, orderId: string, body: { readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const note = noteOf(body.note)
  const { result } = await command(caller, { name: 'orders.askApproval', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    await lockRow(tools.tx, order.id)
    const fresh = await tools.tx.salesOrder.findUnique({ where: { id: order.id }, select: { status: true, companyId: true, partyId: true, currency: true, netAmount: true, priorityLevel: true, quoteVersionId: true } })
    // An order that went on, whose question was taken back: it is asked again, on what it is today.
    if (fresh && fresh.status !== 'PENDING_APPROVAL' && (await priceYesOpen(tools.tx, order.id)) === 'WAITS') return askWhileItGoesOn(tools, { id: order.id, companyId: fresh.companyId, requesterId: context.actorId, note })
    if (!fresh || fresh.status !== 'PENDING_APPROVAL') throw new InvalidStateError(`${order.number} does not wait for a yes.`, `${order.number} non aspetta un sì.`)
    // Taken back: the Confirm asks everything again (the customer blocked or on hold, their number, the credit), and asks the second person itself.
    if (await takenBackNoYesSince(tools.tx, order.id)) throw new InvalidStateError(TAKEN_BACK_WORDS.en, TAKEN_BACK_WORDS.it)
    const { pending } = await waitOf(tools.tx, order.id)
    if (pending) throw new DomainError('conflict', 'A yes is asked on this order already.', [{ path: 'approval', ...inWords('Asked already.', 'Già chiesto.') }], { en: 'A yes is asked on this order already.', it: 'Per questo ordine un sì è già stato chiesto.' })
    const plan = await planOrderApproval(tools, { companyId: fresh.companyId, shape: await orderShapeOf(tools.tx, { id: order.id, ...fresh }), requesterId: context.actorId })
    // owr-ov-a5 (BLOCKS A28, a bug): no rule asks a yes any more — the order goes on, as the yes would let it.
    if (!plan.waits) return goOnWithoutRule(tools, { ...order, partyId: fresh.partyId })
    if (!plan.askable) throw new DomainError('conflict', 'The rule names you to approve this order, and nobody approves their own request: another office person asks for the yes.', [{ path: 'approval', ...inWords('Nobody else to decide.', 'Non c’è nessun altro che decide.') }], { en: 'The rule names you to approve this order, and nobody approves their own request: another office person asks for the yes.', it: 'La regola indica te per approvare questo ordine, e nessuno approva la propria richiesta: il sì lo chiede un’altra persona dell’ufficio.' })
    const outcome = await askApproval(tools, { kind: 'SALES_ORDER', recordId: order.id, requester: { userId: context.actorId }, note, changes: SALES_ORDER_CHANGES })
    if (!outcome.asked) return goOnWithoutRule(tools, { ...order, partyId: fresh.partyId })
    tools.audit({ action: 'orders.askApproval', recordType: 'SalesOrder', recordId: order.id, companyId: fresh.companyId, after: { taskId: outcome.taskId } })
    return { taskId: outcome.taskId, confirmed: false, waitsFor: null }
  })
  return result
}

/**
 * POST /sales/orders/:orderId/approval/withdraw (orders.manage): the person who asked takes the request back. owr-ov-a5 (BLOCKS A29;
 * the override kit): another person who decides requests (approvals.decide over the order's company) takes it back for an absent
 * colleague with "Do it anyway…" and a reason (WITHDRAW_OTHERS_REQUEST; the reason is the withdrawal's words and the audit's);
 * anyone else, as before.
 */
export async function withdrawApproval(caller: CommandCaller, orderId: string, body: { readonly words?: string | null | undefined; readonly override?: OverrideInput | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const { result } = await command(caller, { name: 'orders.withdrawApproval', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { pending } = await waitOf(tools.tx, order.id)
    if (!pending) throw new NotFoundError('No request for a yes waits on this order.')
    if (pending.requestedById !== context.actorId) {
      if (!mayDecide(context, order.companyId)) throw new DomainError('forbidden', 'Only the person who asked for this request takes it back.', [{ path: 'approval', ...inWords('Not your request.', 'Non è una tua richiesta.') }], { en: 'Only the person who asked for this request takes it back.', it: 'Questa richiesta la ritira solo chi l’ha fatta.' })
      await passChecks(tools, [othersRequestCheck(await requesterNameOf(tools.tx, pending.requestedById))], body.override)
    }
    const typed = body.words?.trim() ? body.words.trim() : body.override?.reason.trim() || null
    const words = typed ? typed.slice(0, 2000) : null
    const count = await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: order.id, byId: context.actorId, words })
    tools.audit({ action: 'orders.withdrawApproval', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { taskId: pending.id, withdrawn: count } })
    return { withdrawn: count }
  })
  return result
}

/** owr-ov-a5 (BLOCKS A29): the person decides requests for a yes over the order's company (approvals.decide). */
const mayDecide = (context: ReturnType<typeof officeContextOf>, companyId: string): boolean => can(actorOf(context), APPROVALS_DECIDE, { companyId })

/** owr-ov-a5 (BLOCKS A29): the kit's code of a request taken back for the person who asked it. */
export const WITHDRAW_OTHERS_REQUEST = 'WITHDRAW_OTHERS_REQUEST'
const othersRequestCheck = (asker: string | null): CheckResult => ({
  code: WITHDRAW_OTHERS_REQUEST,
  words: `${asker ?? 'Another person'} asked for this yes: you take the request back for them.`,
  said: { en: `${asker ?? 'Another person'} asked for this yes: you take the request back for them.`, it: `Questo sì l’ha chiesto ${asker ?? 'un’altra persona'}: ritiri la richiesta al suo posto.` },
  overridable: true,
})
const requesterNameOf = async (tx: CommandTx, userId: string | null): Promise<string | null> =>
  userId ? ((await tx.user.findUnique({ where: { id: userId }, select: { displayName: true } }))?.displayName ?? null) : null

/**
 * owr-ov-a5 (BLOCKS A28, a bug): no SALES_ORDER rule asks a yes for the waiting order any more — it goes on to CONFIRMED as the yes
 * would (approvedInCommand's move, its audit action and W1's event), unless its credit HOLD or a made-to-measure unit's factory
 * review still holds it: then it keeps waiting for that, and says so.
 */
async function goOnWithoutRule(tools: CommandTools, order: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string }): Promise<{ taskId: null; confirmed: boolean; waitsFor: 'CREDIT' | 'MEASUREMENTS' | null }> {
  const { tx } = tools
  const at = { recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId } as const
  const hold = await creditHoldOf(tx, order.id)
  if (hold) {
    tools.audit({ action: 'orders.approvalYes', ...at, after: { status: 'PENDING_APPROVAL', noRule: true, stillWaitsFor: 'CREDIT', creditCheckId: hold.checkId } })
    return { taskId: null, confirmed: false, waitsFor: 'CREDIT' }
  }
  if (await waitsForMeasures(tx, order.id)) {
    tools.audit({ action: 'orders.approvalYes', ...at, after: { status: 'PENDING_APPROVAL', noRule: true, stillWaitsFor: 'MEASUREMENTS' } })
    return { taskId: null, confirmed: false, waitsFor: 'MEASUREMENTS' }
  }
  await confirmedAgainInCommand(tools, order, { action: 'orders.approvalYes', after: { noRule: true } })
  return { taskId: null, confirmed: true, waitsFor: null }
}

/** The SALES_ORDER kind's subject columns (the request's re-read). */
export const SUBJECT_COLUMNS = {
  id: true,
  number: true,
  status: true,
  companyId: true,
  partyId: true,
  currency: true,
  netAmount: true,
  grossAmount: true,
  priorityLevel: true,
  urgentReason: true,
  quoteVersionId: true,
  customerRef: true,
  promiseDate: true,
  shipTo: true,
  seasonId: true,
} as const satisfies Prisma.SalesOrderSelect
