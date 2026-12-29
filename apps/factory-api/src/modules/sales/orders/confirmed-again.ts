import { newId } from '@nexus/factory-domain/core/ids'
import { fromMinorUnits, toMinorUnits, type CurrencyCode } from '@nexus/factory-domain/core/money'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { depositRequestFor } from '@nexus/factory-domain/sales/deposits/deposits'
import { CONFIRM_AGAIN_ACTION, CONFIRM_ASKED_ACTION, CONFIRM_BACK_ACTION } from '@nexus/factory-domain/sales/orders/confirm-back'
import { paymentScheduleOf } from '@nexus/factory-domain/sales/orders/schedule'
import type { DepositKind } from '@nexus/factory-domain/sales/quotes/quotes'
import { DEPOSIT_DUE_DAYS } from '@nexus/factory-domain/sales/quotes/terms'
import { depositDueDaysOf } from '@nexus/factory-domain/sales/terms/terms'
import { Dec, HUNDRED } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import { insertSteps, instalmentsOfOrder, profileNow } from './schedule'
import { asDay, dayOrNull, type Reader } from './store'
import { companyDay } from '../../../core/zones'

/**
 * "CONFIRMED AGAIN": the ONE move of a waiting order to CONFIRMED. Every command that says the yes calls it — the approver's yes, a rule that
 * is gone, the credit let through, the measures checked or left for later, and the office's own second yes after a confirm was taken back —
 * so none of them forgets what the yes makes: the status with its audit row and event, and the money plan a take-back closed (its deposit asks
 * and payment steps, for the order's total of today). An order that never was taken back keeps the plan its making gave it.
 */
export interface GoOn {
  readonly action: string
  readonly by?: 'person' | 'system'
  /** What else the audit row says of the yes. */
  readonly before?: Record<string, unknown>
  readonly after?: Record<string, unknown>
  readonly reason?: string
}

/**
 * The confirm was taken back and the office has not said yes since: nothing else may confirm the order (a review of its measures, a second
 * person's yes given before, the credit let through): the office took its word back, only the office gives it again.
 */
export async function takenBackNoYesSince(db: Reader, orderId: string): Promise<boolean> {
  const last = await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: [CONFIRM_BACK_ACTION, CONFIRM_AGAIN_ACTION, CONFIRM_ASKED_ACTION] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true } })
  return last?.action === CONFIRM_BACK_ACTION
}

/** Answers whether it went on; false: it still waits for the office's own yes, and the history says what came meanwhile. */
export async function confirmedAgainInCommand(tools: CommandTools, order: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string }, yes: GoOn): Promise<boolean> {
  if (yes.action !== CONFIRM_AGAIN_ACTION && (await takenBackNoYesSince(tools.tx, order.id))) {
    tools.audit({ action: yes.action, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { status: 'PENDING_APPROVAL', ...yes.after, stillWaitsFor: 'OFFICE' }, ...(yes.reason ? { reason: yes.reason } : {}) })
    return false
  }
  await tools.tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CONFIRMED', version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  const plan = await moneyPlanAgainInCommand(tools, order.id)
  tools.audit({
    action: yes.action,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { status: 'PENDING_APPROVAL', ...yes.before },
    after: { status: 'CONFIRMED', ...yes.after, ...(plan ? { depositRequestId: plan.depositRequestId, milestoneIds: plan.milestoneIds } : {}) },
    ...(yes.reason ? { reason: yes.reason } : {}),
  })
  // The schedule of an order that waited follows this event (the worker's sales.orderSchedule), and the customer is told by it.
  tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: yes.by ?? 'person', partyId: order.partyId } })
  return true
}

/** What the last take-back closed (its audit row says it). */
export interface ClosedPlan {
  readonly milestoneIds: readonly string[]
  readonly depositRequestIds: readonly string[]
  /** The deposit of the order itself (never a later step's request). */
  readonly depositRequestId: string | null
}

const idsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [])

/** The plan the newest take-back of the confirm closed; null: none was taken back, or it closed nothing. */
async function closedPlanOf(db: Reader, orderId: string): Promise<ClosedPlan | null> {
  const back = await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: CONFIRM_BACK_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  const closed = (back?.after as { closed?: Record<string, unknown> } | null)?.closed
  if (!closed) return null
  const plan = { milestoneIds: idsIn(closed.milestoneIds), depositRequestIds: idsIn(closed.depositRequestIds), depositRequestId: typeof closed.depositRequestId === 'string' ? closed.depositRequestId : null }
  return plan.milestoneIds.length + plan.depositRequestIds.length === 0 ? null : plan
}

/** The deposit ask and the payment steps a take-back closed, made new for the order as it is now; null: nothing to make. */
async function moneyPlanAgainInCommand(tools: CommandTools, orderId: string): Promise<{ readonly depositRequestId: string | null; readonly milestoneIds: readonly string[] } | null> {
  const { tx } = tools
  const closed = await closedPlanOf(tx, orderId)
  if (!closed) return null
  const rows = await tx.salesOrderMilestone.findMany({ where: { orderId }, select: { seq: true, status: true } })
  // A plan that stands (made again already, or a new one typed while it waited) is never doubled.
  if (rows.some((row) => row.status !== 'CANCELLED') || (await tx.depositRequest.count({ where: { orderId, status: { in: ['OPEN', 'PAID'] } } })) > 0) return null
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, number: true, companyId: true, partyId: true, currency: true, grossAmount: true, promiseDate: true, paymentTermsId: true } })
  const instalments = await instalmentsOfOrder(tx, order.paymentTermsId)
  const deposit = closed.depositRequestId === null ? null : await depositAgainInCommand(tools, order, closed.depositRequestId, depositDueDaysOf(instalments, DEPOSIT_DUE_DAYS))
  if (closed.milestoneIds.length === 0) return { depositRequestId: deposit?.id ?? null, milestoneIds: [] }
  const last = Math.max(0, ...rows.map((row) => row.seq))
  const steps = paymentScheduleOf({
    gross: order.grossAmount,
    instalments,
    deposit: deposit ? { requestId: deposit.id, amount: deposit.amount, dueDate: deposit.dueDate, sharePct: deposit.depositPct } : null,
    promiseDate: dayOrNull(order.promiseDate),
  }).map((step) => ({ ...step, seq: step.seq + last }))
  if (steps.length === 0) return { depositRequestId: deposit?.id ?? null, milestoneIds: [] }
  const milestoneIds = await insertSteps(tools, order, steps)
  tools.audit({ action: 'orders.schedule', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { change: 'MADE', again: true, paymentTermsId: order.paymentTermsId, milestoneIds } })
  tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'MADE', milestoneIds, partyId: order.partyId } })
  return { depositRequestId: deposit?.id ?? null, milestoneIds }
}

/** The closed deposit asked again: the same share of today's total (else the same amount, never more than the total), its tax decided anew. */
async function depositAgainInCommand(tools: CommandTools, order: DepositOrder, closedId: string, dueDays: number) {
  const old = await tools.tx.depositRequest.findUnique({ where: { id: closedId }, select: { kind: true, depositPct: true, amount: true } })
  return old ? askDepositInCommand(tools, order, { pct: old.depositPct === null ? null : old.depositPct.toString(), amount: old.amount, kind: old.kind as DepositKind, again: closedId }, dueDays) : null
}

export interface DepositOrder {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly grossAmount: number
}

/** A deposit asked on the order's total of today: its share, else an amount (never more than the total); its legal kind and tax decided now. */
export async function askDepositInCommand(tools: CommandTools, order: DepositOrder, ask: { readonly pct: string | null; readonly amount: number; readonly kind: DepositKind; readonly again?: string }, dueDays: number) {
  const { tx, now } = tools
  const currency = order.currency as CurrencyCode
  const { pct } = ask
  const amount = pct === null ? Math.min(ask.amount, order.grossAmount) : toMinorUnits(fromMinorUnits(order.grossAmount, currency).times(new Dec(pct)).dividedBy(HUNDRED), currency)
  // A deposit with no share says its share of today's total (the rule of a request asks one).
  const shown = pct ?? (order.grossAmount > 0 ? new Dec(amount).dividedBy(order.grossAmount).times(HUNDRED).toDecimalPlaces(4).toFixed() : null)
  const draft = depositRequestFor({ depositPct: shown, depositKind: ask.kind, depositAmount: amount, currency }, await companyDay(tx, order.companyId, now), await profileNow(tx, order.partyId, now, order.companyId), dueDays)
  if (!draft) return null
  const id = newId()
  const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
  await tx.depositRequest.create({
    data: { id, companyId: order.companyId, partyId: order.partyId, orderId: order.id, kind: draft.kind, depositPct: pct, currency: draft.currency, amount: draft.amount, dueDate: asDay(draft.dueDate), fiscalDocument: draft.fiscalDocument, fiscalRule: draft.fiscalRule, createdAt: now, updatedAt: now, createdById },
    select: { id: true },
  })
  tools.audit({
    action: 'sales.deposits.request',
    recordType: 'DepositRequest',
    recordId: id,
    companyId: order.companyId,
    after: { orderId: order.id, ...(ask.again ? { again: ask.again } : {}), kind: draft.kind, depositPct: pct, currency: draft.currency, amount: markMoney('price', draft.amount), dueDate: draft.dueDate, fiscalDocument: draft.fiscalDocument, fiscalRule: draft.fiscalRule, reason: draft.reason, status: 'OPEN' },
  })
  tools.emit({
    type: 'deposit_request.created_for_order',
    subject: id,
    companyId: order.companyId,
    payload: { depositRequestId: id, orderId: order.id, number: order.number, partyId: order.partyId, stepKind: 'DEPOSIT', fiscalDocument: draft.fiscalDocument, dueDate: draft.dueDate },
  })
  return { id, amount: draft.amount, dueDate: draft.dueDate, depositPct: pct }
}

