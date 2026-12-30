import { saidAlways, inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { ORDERS_MONEY_PLAN, ORDERS_WAIVE } from '@nexus/factory-domain/sales/orders/permissions'
import { MILESTONE_WORDS, paymentScheduleOf, remadeSchedule, stepRequestFor, type PlannedMilestone, type StoredMilestone } from '@nexus/factory-domain/sales/orders/schedule'
import { instalmentsOf } from '@nexus/factory-domain/sales/terms/terms'
import type { CustomerTaxProfile } from '@nexus/factory-domain/tax/vat-treatment'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { lockAll } from '../../payments/locks'
import { REST_ON_INVOICE } from '../deposits/deposits'
import { quotePartyOf } from '../quotes/store'
import { officeOrder } from './moves'
import { asDay, dayOf, dayOrNull, lockOrder, readOrder, type OrderRow, type Reader } from './store'
// B-OP-043 (order page N6, lines-derived): an order's shipments through their lines.
import { shipmentsOfOrderWhere } from '../../shipping/shipments/orders-of'
// B-OM-004 (order money tab M4-B1, B12, M3 §2c): the plan read — paid per step, ON_* covered, hand tags, payments per request.
import { can } from '@nexus/factory-domain/core/permissions'
import { PAYMENTS_RECORD, PAYMENTS_VIEW, PAYMENTS_VOID } from '@nexus/factory-domain/payments/permissions'
import { orderMoneyPartsOf } from '@nexus/factory-domain/sales/orders/later-columns'
import { depositInvoiceHolds, coverageOf, overdueOf, planByHandMarkOf, PLAN_BY_HAND_ACTION, settledByOf, undoVerdictOf, type PlanByHandMark, type PlanStep } from '@nexus/factory-domain/sales/orders/money-plan'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officeContextOf } from './access'
import { hearsWaitsOf } from './money-waits'
import { orderMoneyFactsOf } from './later-columns'
// B-OM-024 (order money tab W-01, W-02): a request short, within the company's write-off tolerance (the rule ACCEPT_SHORT uses).
import { beyondToleranceOf, sharePctOf, shortOf } from '@nexus/factory-domain/sales/orders/money-plan'
import { toleranceOf } from '../../payments/write-offs/sums'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
// B-OM-027 (order money tab W-14): the TD02 issued for each payment (the issuing rule), its number for invoices.view.
import { depositInvoicePaymentsOf } from '@nexus/factory-domain/invoicing/from-shipment/settlement'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { companyDay } from '../../../core/zones'

/**
 * An order's payment schedule (B-W2a-30; SAL-216; the design's order.money.schedule card): its SalesOrderMilestone rows,
 * made from its payment terms and deposit (factory-domain sales/orders/schedule) in the command that makes the order (at
 * acceptance, make.ts; typed by the office, manual.ts), made again after an amendment (amend.ts), a DEPOSIT step PAID
 * when its deposit request is (the worker's handler on payment.deposit_paid, handlers.ts), the OPEN steps cancelled with
 * the order (moves.ts cancelOrder). Steps are never deleted: a remade or cancelled step keeps its row with why
 * (statusNote). Amounts are price grain.
 *
 * B-W2a-F2 (DPR 633/1972 art. 6 c.4: a payment received before the goods leave is an advance, invoiced for the amount
 * paid): a BEFORE_SHIPPING step has a deposit request of its own, so the money module's deposit flow (payments
 * deposit-received: payment → request PAID → TD02 issued → deducted on the goods' invoice) bills it exactly as it bills
 * the deposit, and the same handler marks the step PAID. The request (an ACCONTO of the step's amount, due on the step's
 * day, the deposit's fiscal rule: factory-domain `stepRequestFor`) is made with the step wherever steps are written —
 * at acceptance, at manual entry and when an amendment makes the steps again (`insertSteps`) — when the step has its
 * day; a step without one (its order had no promise date) and a step of an order made before this step get theirs when
 * the office opens the step: POST /sales/orders/:orderId/schedule/:milestoneId/request (`requestStep`). An amendment
 * cancels an unpaid before-shipping step together with its request (under the request's money lock, taken before the
 * order's row: `lockStepRequests`) and keeps a part-paid one.
 */

export const MILESTONE_COLUMNS = {
  id: true,
  orderId: true,
  seq: true,
  kind: true,
  label: true,
  sharePct: true,
  amount: true,
  dueDate: true,
  depositRequestId: true,
  status: true,
  paidAt: true,
  statusNote: true,
  version: true,
  createdAt: true,
} as const

type MilestoneRow = Awaited<ReturnType<typeof readMilestones>>[number]

export async function readMilestones(db: Reader, orderId: string) {
  return db.salesOrderMilestone.findMany({ where: { orderId }, select: MILESTONE_COLUMNS, orderBy: { seq: 'asc' } })
}

const stored = (row: MilestoneRow, paid: ReadonlyMap<string, number>, hand: ReadonlySet<string> = new Set(), ofWaive: ReadonlySet<string> = new Set()): StoredMilestone => ({
  id: row.id,
  seq: row.seq,
  kind: row.kind,
  status: row.status,
  amount: row.amount,
  dueDate: dayOrNull(row.dueDate),
  depositRequestId: row.depositRequestId,
  requestPaid: row.depositRequestId === null ? 0 : (paid.get(row.depositRequestId) ?? 0),
  byHand: hand.has(row.id), // B-OM-015
  ofWaive: ofWaive.has(row.id),
})

// ── B-OM-015 (order money tab R1): the steps set by hand stay when the schedule is made again ──
/** The steps a hand change of the money plan named (its `orders.planByHand` audit rows): "Set by hand", no column. */
export async function handStepIdsOf(db: Reader, orderId: string): Promise<Set<string>> {
  return new Set((await planMarksOf(db, orderId)).flatMap((mark) => mark.milestoneIds))
}

/** Every hand change of the order's money plan, as its audit rows say. */
export async function planMarksOf(db: Reader, orderId: string): Promise<PlanByHandMark[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, action: PLAN_BY_HAND_ACTION }, select: { after: true } })
  return rows.flatMap((row) => planByHandMarkOf(row.after) ?? [])
}
// ── end B-OM-015 ──

/**
 * B-W2a-F2: the money locks of the deposit requests of an order's OPEN before-shipping steps (payments/locks.ts, id
 * order), taken BEFORE the order's row: a payment holds a request's lock and then needs the order's row (its TD02 names
 * the order), so taking them after the row could deadlock. An amendment calls it first; what is paid on them is then
 * read under the locks (no payment lands on a request being cancelled).
 */
export async function lockStepRequests(tools: Pick<CommandTools, 'tx' | 'context'>, orderId: string): Promise<void> {
  const steps = await tools.tx.salesOrderMilestone.findMany({ where: { orderId, kind: 'BEFORE_SHIPPING', status: 'OPEN', depositRequestId: { not: null } }, select: { depositRequestId: true } })
  await lockAll(tools.tx, tools.context, 'deposit', steps.flatMap((step) => (step.depositRequestId ? [step.depositRequestId] : [])))
}

/** The terms' instalments of an order (none: no library terms, or terms not found). */
export async function instalmentsOfOrder(db: Reader, paymentTermsId: string | null) {
  if (paymentTermsId === null) return null
  const row = await db.paymentTerms.findUnique({ where: { id: paymentTermsId }, select: { instalments: true } })
  return row ? instalmentsOf(row.instalments) : null
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

type StepOrder = Pick<OrderRow, 'id' | 'number' | 'companyId' | 'partyId' | 'currency'>

/** The customer's tax profile now (the fiscal decision of a step's request), read once per command. B-OM-011: + the money plan's. */
export async function profileNow(tx: CommandTx, partyId: string, now: Date, companyId: string): Promise<CustomerTaxProfile | null> {
  return (await quotePartyOf(tx, partyId, now, companyId))?.profile ?? null
}

/**
 * B-W2a-F2: the deposit request of a before-shipping step (factory-domain `stepRequestFor`), named on the order (no
 * quote version), OPEN. Null when the step asks none (no day yet, nothing to pay). Inside the command that writes the step.
 */
async function createStepRequest(tools: CommandTools, order: StepOrder, step: Pick<PlannedMilestone, 'kind' | 'amount' | 'sharePct' | 'dueDate'>, profile: CustomerTaxProfile | null, milestoneId: string): Promise<string | null> {
  const draft = stepRequestFor(step, order.currency, profile)
  if (!draft) return null
  const id = newId()
  await tools.tx.depositRequest.create({
    data: {
      id,
      companyId: order.companyId,
      partyId: order.partyId,
      orderId: order.id,
      kind: draft.kind,
      depositPct: draft.depositPct,
      currency: draft.currency,
      amount: draft.amount,
      dueDate: asDay(draft.dueDate),
      fiscalDocument: draft.fiscalDocument,
      fiscalRule: draft.fiscalRule,
      createdAt: tools.now,
      updatedAt: tools.now,
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  tools.audit({
    action: 'sales.deposits.request',
    recordType: 'DepositRequest',
    recordId: id,
    companyId: order.companyId,
    after: { orderId: order.id, milestoneId, stepKind: step.kind, kind: draft.kind, depositPct: draft.depositPct, currency: draft.currency, amount: markMoney('price', draft.amount), dueDate: draft.dueDate, fiscalDocument: draft.fiscalDocument, fiscalRule: draft.fiscalRule, reason: draft.reason, status: 'OPEN' },
  })
  // B-W2b-16: a request made on the order has its own event (deposit_request.created needs a quote version).
  tools.emit({
    type: 'deposit_request.created_for_order',
    subject: id,
    companyId: order.companyId,
    payload: { depositRequestId: id, orderId: order.id, number: order.number, partyId: order.partyId, stepKind: 'BEFORE_SHIPPING', fiscalDocument: draft.fiscalDocument, dueDate: draft.dueDate },
  })
  return id
}

export async function insertSteps(tools: CommandTools, order: StepOrder, steps: readonly PlannedMilestone[]): Promise<string[]> {
  const ids: string[] = []
  // B-W2a-F2: a before-shipping step with its day gets its own deposit request, made first (the step names it).
  const profile = steps.some((step) => step.kind === 'BEFORE_SHIPPING' && step.depositRequestId === null && step.dueDate !== null) ? await profileNow(tools.tx, order.partyId, tools.now, order.companyId) : null
  for (const step of steps) {
    const id = newId()
    const depositRequestId = step.depositRequestId ?? (step.kind === 'BEFORE_SHIPPING' ? await createStepRequest(tools, order, step, profile, id) : null)
    await tools.tx.salesOrderMilestone.create({
      data: {
        id,
        companyId: order.companyId,
        orderId: order.id,
        partyId: order.partyId,
        seq: step.seq,
        kind: step.kind,
        sharePct: step.sharePct,
        amount: step.amount,
        dueDate: step.dueDate === null ? null : asDay(step.dueDate),
        depositRequestId,
        createdAt: tools.now,
        updatedAt: tools.now,
        createdById: actorIdOf(tools),
      },
      select: { id: true },
    })
    ids.push(id)
  }
  return ids
}

const stepAudit = (steps: readonly PlannedMilestone[]) => markMoney('price', steps.map((step) => ({ seq: step.seq, kind: step.kind, sharePct: step.sharePct, amount: step.amount, dueDate: step.dueDate, depositRequestId: step.depositRequestId })))

/**
 * Inside the command that made the order: its schedule from its terms and its deposit request (the request's amount and
 * due date), when anything falls due before the invoice. Returns the steps written (none: paid on invoice terms).
 */
export async function makeScheduleInCommand(
  tools: CommandTools,
  order: Pick<OrderRow, 'id' | 'number' | 'companyId' | 'partyId' | 'currency' | 'grossAmount' | 'promiseDate' | 'paymentTermsId'>,
  deposit: { readonly id: string; readonly amount: number; readonly dueDate: Date; readonly depositPct: { toString(): string } | null } | null,
): Promise<string[]> {
  if ((await tools.tx.salesOrderMilestone.count({ where: { orderId: order.id } })) > 0) return []
  const steps = paymentScheduleOf({
    gross: order.grossAmount,
    instalments: await instalmentsOfOrder(tools.tx, order.paymentTermsId),
    deposit: deposit ? { requestId: deposit.id, amount: deposit.amount, dueDate: dayOf(deposit.dueDate), sharePct: deposit.depositPct === null ? null : decimalText(deposit.depositPct.toString()) } : null,
    promiseDate: dayOrNull(order.promiseDate),
  })
  if (steps.length === 0) return []
  const ids = await insertSteps(tools, order, steps)
  tools.audit({ action: 'orders.schedule', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { change: 'MADE', paymentTermsId: order.paymentTermsId, steps: stepAudit(steps) } })
  tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'MADE', milestoneIds: ids, partyId: order.partyId /* B-SA-001: the order row's own */ } })
  return ids
}

/**
 * Inside an amendment's command, after the order's new totals: its OPEN steps made again for the new gross (the deposit,
 * the settled steps and a part-paid before-shipping step stay; factory-domain `remadeSchedule`). A cancelled step's
 * unpaid deposit request is cancelled with it (B-W2a-F2; the caller took the requests' locks first, `lockStepRequests`),
 * and a new before-shipping step gets its own. Returns what changed (nothing for an order without a schedule or an
 * unchanged plan) and what the kept steps cover beyond the new gross.
 */
export async function remakeScheduleInCommand(
  tools: CommandTools,
  order: Pick<OrderRow, 'id' | 'number' | 'companyId' | 'partyId' | 'currency' | 'promiseDate' | 'paymentTermsId'>,
  gross: number,
  revision: number | null,
  // B-OM-011 / B-OM-015: a hand change of the plan remakes it too (the deposit replaced, the terms changed), with its own note.
  options: { readonly note?: string; /** The steps the same command just set by hand: no audit row names them yet. */ readonly hand?: readonly string[] } = {},
) {
  const rows = await readMilestones(tools.tx, order.id)
  const requestIds = rows.flatMap((row) => (row.status === 'OPEN' && row.kind === 'BEFORE_SHIPPING' && row.depositRequestId ? [row.depositRequestId] : []))
  // Re-entrant: the amendment took these before the order's row; a request named since is locked here.
  await lockAll(tools.tx, tools.context, 'deposit', requestIds)
  const paid = await paidOnDeposits(tools.tx, requestIds)
  const marks = await planMarksOf(tools.tx, order.id)
  const hand = new Set([...marks.flatMap((mark) => mark.milestoneIds), ...(options.hand ?? [])]) // B-OM-015: an amendment, or new terms, keep the steps set by hand
  const plan = remadeSchedule(
    rows.map((row) => stored(row, paid, hand, new Set(marks.flatMap((mark) => (mark.insteadOf.length > 0 ? mark.milestoneIds : []))))),
    { gross, instalments: await instalmentsOfOrder(tools.tx, order.paymentTermsId), promiseDate: dayOrNull(order.promiseDate) },
  )
  if (plan.cancel.length === 0 && plan.insert.length === 0) return { cancelled: [] as string[], inserted: [] as string[], overpaid: plan.overpaid }
  const note = options.note ?? `Amendment ${revision}: the schedule was made again for the new total.`
  const cancelledRequests: string[] = []
  for (const id of plan.cancel) {
    await tools.tx.salesOrderMilestone.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CANCELLED', statusNote: note, updatedAt: tools.now, version: { increment: 1 } } })
    const requestId = rows.find((row) => row.id === id)?.depositRequestId ?? null
    if (requestId === null || (paid.get(requestId) ?? 0) !== 0) continue
    const { count } = await tools.tx.depositRequest.updateMany({ where: { id: requestId, status: 'OPEN' }, data: { status: 'CANCELLED', statusNote: note, updatedAt: tools.now, version: { increment: 1 } } })
    if (count !== 1) continue
    cancelledRequests.push(requestId)
    tools.audit({ action: 'orders.cancelDeposit', recordType: 'DepositRequest', recordId: requestId, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'CANCELLED', orderId: order.id, milestoneId: id }, reason: note })
  }
  const inserted = await insertSteps(tools, order, plan.insert)
  tools.audit({ action: 'orders.schedule', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { change: 'REMADE', revision, cancelled: plan.cancel, cancelledDepositRequestIds: cancelledRequests, steps: stepAudit(plan.insert), overpaid: markMoney('price', plan.overpaid) } })
  tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'REMADE', milestoneIds: [...plan.cancel, ...inserted], partyId: order.partyId /* B-SA-001 */ } })
  return { cancelled: [...plan.cancel], inserted, overpaid: plan.overpaid }
}

/** Inside the cancel's command: the OPEN steps cancelled with the order (statusNote says why). */
export async function cancelScheduleInCommand(tools: CommandTools, order: Pick<OrderRow, 'id' | 'number' | 'companyId' | /* B-SA-001 */ 'partyId'>, reason: string, note = `Order ${order.number} cancelled: ${reason}`): Promise<string[]> {
  const open = await tools.tx.salesOrderMilestone.findMany({ where: { orderId: order.id, status: 'OPEN' }, select: { id: true }, orderBy: { seq: 'asc' } })
  if (open.length === 0) return []
  await tools.tx.salesOrderMilestone.updateMany({ where: { id: { in: open.map((row) => row.id) }, status: 'OPEN' }, data: { status: 'CANCELLED', statusNote: note, updatedAt: tools.now, version: { increment: 1 } } })
  const ids = open.map((row) => row.id)
  tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'CANCELLED', milestoneIds: ids, partyId: order.partyId /* B-SA-001 */ } })
  return ids
}

/**
 * The steps of a deposit request follow it once it is PAID (the money module marks the request; the step's state has no
 * database tie to it): OPEN → PAID with the request's paidAt — the DEPOSIT step and, B-W2a-F2, a BEFORE_SHIPPING step
 * (its own request). Inside a command of the system or the office.
 */
export async function followDepositInCommand(tools: CommandTools, depositRequestId: string): Promise<string[]> {
  const request = await tools.tx.depositRequest.findUnique({ where: { id: depositRequestId }, select: { status: true, paidAt: true } })
  if (!request || request.status !== 'PAID' || request.paidAt === null) return []
  const steps = await tools.tx.salesOrderMilestone.findMany({ where: { depositRequestId, status: 'OPEN' }, select: { id: true, orderId: true, companyId: true }, orderBy: { id: 'asc' } })
  const paid: string[] = []
  for (const step of steps) {
    const { count } = await tools.tx.salesOrderMilestone.updateMany({ where: { id: step.id, status: 'OPEN' }, data: { status: 'PAID', paidAt: request.paidAt, updatedAt: tools.now, version: { increment: 1 } } })
    if (count !== 1) continue
    paid.push(step.id)
    const order = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: step.orderId }, select: { number: true, /* B-SA-001 */ partyId: true } })
    tools.audit({ action: 'orders.schedulePaid', recordType: 'SalesOrder', recordId: step.orderId, companyId: step.companyId, before: { milestoneId: step.id, status: 'OPEN' }, after: { milestoneId: step.id, status: 'PAID', paidAt: toUtcIso(request.paidAt), depositRequestId } })
    tools.emit({ type: 'sales_order.schedule_changed', subject: step.orderId, companyId: step.companyId, payload: { orderId: step.orderId, number: order.number, change: 'PAID', milestoneIds: [step.id], partyId: order.partyId /* B-SA-001 */ } })
  }
  return paid
}

/** A step as the record's schedule card shows it. */
export function milestoneView(row: MilestoneRow) {
  return {
    id: row.id,
    seq: row.seq,
    kind: row.kind,
    label: row.label ?? MILESTONE_WORDS[row.kind],
    sharePct: row.sharePct === null ? null : decimalText(row.sharePct.toString()),
    amount: asMoney('price', row.amount),
    dueDate: dayOrNull(row.dueDate),
    depositRequestId: row.depositRequestId,
    status: row.status,
    paidAt: row.paidAt === null ? null : toUtcIso(row.paidAt),
    statusNote: row.statusNote,
    onInvoice: row.status === 'WAIVED' && row.statusNote === REST_ON_INVOICE,
    version: row.version,
  }
}

// ── B-OM-004 (order money tab M4-B1, B12, M3 §2c; 13-backend §1): the plan read ──────────────────────────────────────────────
/** A hand change of the plan as the read names it: the act, when, the office person (never a worker), the reason (price grain). */
interface ByHandRow {
  readonly at: Date
  readonly audience: string
  readonly actorId: string
  readonly reason: string | null
  readonly mark: PlanByHandMark
}

/** The order's hand changes of its plan, newest first (its `orders.planByHand` audit rows), with the office people's names. */
async function handChangesOf(db: Reader, orderId: string) {
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, action: PLAN_BY_HAND_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, audience: true, actorId: true, reason: true, after: true } })
  const marked: ByHandRow[] = rows.flatMap((row) => {
    const mark = planByHandMarkOf(row.after)
    return mark ? [{ at: row.at, audience: row.audience, actorId: row.actorId, reason: row.reason, mark }] : []
  })
  const officeIds = [...new Set(marked.filter((row) => row.audience === 'OFFICE').map((row) => row.actorId))]
  const names = new Map((officeIds.length > 0 ? await db.user.findMany({ where: { id: { in: officeIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName]))
  const view = (row: ByHandRow | undefined) => (row ? { act: row.mark.act, at: toUtcIso(row.at), by: row.audience === 'OFFICE' ? (names.get(row.actorId) ?? null) : null, reason: asMoney('price', row.reason) } : null)
  return {
    ofStep: (milestoneId: string) => view(marked.find((row) => row.mark.milestoneIds.includes(milestoneId))),
    ofRequest: (requestId: string) => view(marked.find((row) => row.mark.depositRequestIds.includes(requestId))),
    /** The request made in place of this one by hand (its newest replacement), or null. */
    replacedBy: (requestId: string): string | null => marked.flatMap((row) => row.mark.replacements).find((pair) => pair.from === requestId)?.to ?? null,
    /** The ACCEPT_SHORT row of a request (its reason, why, who and when), or null. */
    acceptedShortOf: (requestId: string) => {
      const row = marked.find((entry) => entry.mark.act === 'ACCEPT_SHORT' && entry.mark.depositRequestIds.includes(requestId))
      return row ? { at: toUtcIso(row.at), by: row.audience === 'OFFICE' ? (names.get(row.actorId) ?? null) : null, reason: row.reason, why: row.mark.why } : null
    },
  }
}

const REQUEST_COLUMNS = { id: true, kind: true, status: true, amount: true, dueDate: true, fiscalDocument: true, paidAt: true, version: true } as const

/**
 * The plan's facts beside the steps: every deposit request of the order (on the order or its accepted quote version, live and
 * earlier), what is paid on each and by which payments (live allocations), the change that asked it, its deposit invoices,
 * write-offs and HARD month locks (the undo verdict), the order's money (B-OM-002's one rule: still to pay, goods' money for the
 * ON_* steps) and the hand changes. One query per kind.
 */
async function planFactsOf(db: Reader, order: OrderRow, rows: readonly MilestoneRow[]) {
  const requests = await db.depositRequest.findMany({ where: { OR: [{ orderId: order.id }, ...(order.quoteVersionId ? [{ quoteVersionId: order.quoteVersionId }] : [])] }, select: REQUEST_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const ids = [...new Set([...requests.map((row) => row.id), ...rows.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : []))])]
  const paid = await paidOnDeposits(db, ids)
  const changes = ids.length > 0 ? await db.salesOrderAmendment.findMany({ where: { orderId: order.id, depositRequestId: { in: ids } }, select: { id: true, revision: true, depositRequestId: true } }) : []
  const td02s = ids.length > 0 ? await db.invoice.findMany({ where: { docType: 'TD02', depositRequestId: { in: ids } }, select: { id: true, status: true, grossTotal: true, depositRequestId: true, /* B-OM-027 */ number: true }, orderBy: { id: 'asc' } }) : []
  const issued = td02s.filter((row) => row.status !== 'DRAFT')
  const credits = issued.length > 0 ? await db.invoice.findMany({ where: { docType: 'TD04', status: { not: 'DRAFT' }, creditOfId: { in: issued.map((row) => row.id) } }, select: { creditOfId: true, grossTotal: true } }) : []
  const allocations = ids.length > 0
    ? await db.paymentAllocation.findMany({
        where: { depositRequestId: { in: ids } },
        select: { id: true, amount: true, reversalOfId: true, depositRequestId: true, payment: { select: { id: true, receivedOn: true, externalRef: true, method: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    : []
  const reversed = new Set(allocations.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  const live = allocations.filter((row) => row.reversalOfId === null && !reversed.has(row.id))
  // What was moved from a deposit onto an invoice is still what was paid on it: listed with it, and undone with it.
  const movedRows = ids.length > 0 ? await db.paymentAllocation.findMany({ where: { invoiceId: { not: null }, carriedFrom: { depositRequestId: { in: ids } } }, select: { id: true, amount: true, carriedFrom: { select: { depositRequestId: true } }, payment: { select: { id: true, receivedOn: true, externalRef: true, method: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : []
  const movedBack = new Set((movedRows.length > 0 ? await db.paymentAllocation.findMany({ where: { reversalOfId: { in: movedRows.map((row) => row.id) } }, select: { reversalOfId: true } }) : []).map((row) => row.reversalOfId))
  const moved = movedRows.flatMap((row) => (movedBack.has(row.id) ? [] : [{ id: row.id, amount: row.amount, depositRequestId: row.carriedFrom!.depositRequestId, payment: row.payment }]))
  const paymentIds = [...new Set([...live, ...moved].map((row) => row.payment.id))]
  const writtenOff = new Set((paymentIds.length > 0 ? await db.paymentWriteOff.findMany({ where: { paymentId: { in: paymentIds }, reversalOfId: null, reversals: { none: {} } }, select: { paymentId: true } }) : []).map((row) => row.paymentId))
  const hardLocks = paymentIds.length > 0 ? await db.periodLock.findMany({ where: { companyId: order.companyId, status: 'LOCKED', level: 'HARD' }, select: { periodStart: true, periodEnd: true } }) : []
  const lines = await db.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, orderId: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true, vatAmount: true } })
  const money = await orderMoneyFactsOf(db, [order.id], lines)
  const parts = orderMoneyPartsOf(money.factsOf({ id: order.id, grossAmount: order.grossAmount, status: order.status }))
  const hand = await handChangesOf(db, order.id)
  const tolerance = (await toleranceOf(db, order.companyId)).amount // B-OM-024
  // B-OM-027 (order money tab W-14): the TD02 issued for each payment, by the issuing rule (factory-domain depositInvoicePaymentsOf).
  const creditedOf = (invoiceId: string) => credits.filter((credit) => credit.creditOfId === invoiceId).reduce((sum, credit) => sum + credit.grossTotal, 0)
  const issuedFor = depositInvoicePaymentsOf(
    live.map((row) => ({ allocationId: row.id, depositRequestId: row.depositRequestId ?? '', amount: row.amount })),
    issued.map((row) => ({ id: row.id, depositRequestId: row.depositRequestId ?? '', gross: row.grossTotal, credited: creditedOf(row.id) })),
  ).invoiceOf
  return {
    requests,
    paid,
    hand,
    /** B-OM-024: the company's write-off tolerance in force (minor units), null when it sets none. */
    tolerance,
    /** The order's still to pay (B-OM-002) and what its goods' invoices paid (less refunds, plus written off): the ON_* steps' money. */
    stillOpen: parts.balance,
    goodsMoney: money.goodsMoneyOf(order.id, parts),
    fromChangeOf: (requestId: string) => {
      const change = changes.find((row) => row.depositRequestId === requestId)
      return change ? { amendmentId: change.id, revision: change.revision } : null
    },
    /** What its issued deposit invoices still say, their credit notes taken off: this much of the money stays on it. */
    depositInvoiced: (requestId: string) =>
      issued.filter((row) => row.depositRequestId === requestId && row.status !== 'REJECTED').reduce((sum, row) => sum + row.grossTotal - credits.filter((credit) => credit.creditOfId === row.id).reduce((of, credit) => of + credit.grossTotal, 0), 0),
    depositInvoiceDraft: (requestId: string) => td02s.some((row) => row.depositRequestId === requestId && row.status === 'DRAFT'),
    /** Each payment on a request once: what of it lies there (`lies`), and with it what was moved from there onto an invoice (`amount`). */
    paymentsOf: (requestId: string) => {
      const by = new Map<string, { id: string; amount: number; lies: number; payment: (typeof live)[number]['payment'] }>()
      for (const row of live.filter((entry) => entry.depositRequestId === requestId)) {
        const seen = by.get(row.payment.id)
        by.set(row.payment.id, { id: seen?.id ?? row.id, amount: (seen?.amount ?? 0) + row.amount, lies: (seen?.lies ?? 0) + row.amount, payment: row.payment })
      }
      for (const row of moved.filter((entry) => entry.depositRequestId === requestId)) {
        const seen = by.get(row.payment.id)
        by.set(row.payment.id, { id: seen?.id ?? row.id, amount: (seen?.amount ?? 0) + row.amount, lies: seen?.lies ?? 0, payment: row.payment })
      }
      return [...by.values()].sort((a, b) => a.payment.receivedOn.getTime() - b.payment.receivedOn.getTime() || a.payment.id.localeCompare(b.payment.id))
    },
    liesOn: (requestId: string) => live.filter((row) => row.depositRequestId === requestId).reduce((sum, row) => sum + row.amount, 0),
    writeOffStanding: (paymentId: string) => writtenOff.has(paymentId),
    hardLocked: (day: Date) => hardLocks.some((lock) => lock.periodStart <= day && lock.periodEnd >= day),
    /** B-OM-027: the TD02 issued for a payment (its allocation on the request), or null. */
    td02Of: (allocationId: string) => {
      const invoiceId = issuedFor.get(allocationId)
      return invoiceId ? (issued.find((row) => row.id === invoiceId) ?? null) : null
    },
  }
}
// ── end B-OM-004 ──

const PLAN_RIGHT_WORDS = saidAlways('You do not read the payments of this order.', 'I pagamenti di questo ordine non li leggi con il tuo ruolo.')

/**
 * orders.view: the order's payment schedule (the design's order.money.schedule card): its steps in order, the open total,
 * and `steps` empty for an order paid on invoice terms. Cancelled steps (remade or cancelled with the order) are listed
 * with their note, after the live ones.
 *
 * B-OM-004 (order money tab: ONE payment plan): + per step what is paid on its request so far, how it is settled (its payment;
 * an ON_DELIVERY / ON_INVOICE step "Paid with the invoices" when the goods' invoices cover it, derived, factory-domain
 * money-plan coverageOf) and its newest hand change ("Set by hand", from the audit); every deposit request of the order (live
 * and earlier: a step's, a priced change's extra deposit with its change, one replaced by hand and the one in its place, one
 * accepted short) with its payments (payments.view; each with whether it may be undone here, held in words); the order's
 * still to pay (B-OM-002's one rule) and what is overdue (Europe/Rome day). Amounts and reasons with the price grain only.
 */
export async function getSchedule(caller: CommandCaller, orderId: string) {
  return planOf(caller, orderId, false)
}

/** The plan after an act on it: who may change a step reads what they changed (the act asked its own right). */
export const planAfterAct = (caller: CommandCaller, orderId: string) => planOf(caller, orderId, true)

async function planOf(caller: CommandCaller, orderId: string, acted: boolean) {
  const order = await officeOrder(caller, orderId)
  const actor = actorOf(officeContextOf(caller)) // B-OM-004
  const place = { companyId: order.companyId, partyId: order.partyId }
  // What is paid and what is still open, step by step: only for who hears that the order waits for money.
  if (!acted && !hearsWaitsOf(actor, place)) throw new ForbiddenError(PLAN_RIGHT_WORDS)
  const seesPayments = can(actor, PAYMENTS_VIEW, place)
  const mayUndo = can(actor, PAYMENTS_RECORD, place) && can(actor, PAYMENTS_VOID, place)
  const seesInvoices = can(actor, INVOICES_VIEW, place) // B-OM-027: a TD02's number only for invoices.view
  return caller.withClient(async (client) => {
    const rows = await readMilestones(client, order.id)
    const live = rows.filter((row) => row.status !== 'CANCELLED')
    // ── B-OM-004 ──
    const facts = await planFactsOf(client, order, rows)
    const planStep = (row: MilestoneRow): PlanStep => ({ id: row.id, seq: row.seq, kind: row.kind, status: row.status, amount: row.amount, dueDate: dayOrNull(row.dueDate), paidSoFar: row.depositRequestId === null ? null : (facts.paid.get(row.depositRequestId) ?? 0) })
    const coverage = coverageOf(live.map(planStep), facts.goodsMoney)
    const stepView = (row: MilestoneRow) => {
      const step = planStep(row)
      const covered = coverage.get(row.id) ?? 0
      return { ...milestoneView(row), paidSoFar: asMoney('price', step.paidSoFar), settledBy: settledByOf(step, covered), coveredByInvoices: asMoney('price', covered), byHand: facts.hand.ofStep(row.id) }
    }
    const stepOf = (requestId: string) => live.find((row) => row.depositRequestId === requestId) ?? rows.find((row) => row.depositRequestId === requestId) ?? null
    const requests = facts.requests.map((request) => {
      const step = stepOf(request.id)
      const paid = facts.paid.get(request.id) ?? 0
      const short = facts.hand.acceptedShortOf(request.id)
      // B-OM-024: an OPEN request with money on it and less than asked is short; within the tolerance or not (the word stays without prices).
      const missing = shortOf({ status: request.status, amount: request.amount, paid })
      return {
        id: request.id,
        milestoneId: step?.id ?? null,
        kind: request.kind,
        stepKind: step?.kind ?? null,
        status: request.status,
        amount: asMoney('price', request.amount),
        paid: asMoney('price', paid),
        dueDate: dayOrNull(request.dueDate),
        paidAt: request.paidAt === null ? null : toUtcIso(request.paidAt),
        fiscalDocument: request.fiscalDocument,
        version: request.version,
        fromChange: facts.fromChangeOf(request.id),
        replacedBy: facts.hand.replacedBy(request.id),
        // Accepted short by hand (PR S2's ACCEPT_SHORT): PAID with less than asked; the rest stays owed on the goods' invoice.
        acceptedShort: request.status === 'PAID' && paid < request.amount ? { short: asMoney('price', request.amount - paid), reason: asMoney('price', short?.reason ?? null), why: short?.why ?? null, at: short?.at ?? (request.paidAt === null ? null : toUtcIso(request.paidAt)), by: short?.by ?? null } : null,
        byHand: facts.hand.ofRequest(request.id),
        short: missing === null ? null : { amount: asMoney('price', missing), withinTolerance: beyondToleranceOf(missing, facts.tolerance) === null }, // B-OM-024
        payments: !seesPayments
          ? []
          : facts.paymentsOf(request.id).map((allocation) => {
              // B-OM-027 (W-14): the TD02 issued for this payment; its number with invoices.view only (as the TD02 step says it).
              const td02 = facts.td02Of(allocation.id)
              const td02Number = seesInvoices ? (td02?.number ?? null) : null
              return {
                paymentId: allocation.payment.id,
                allocationId: allocation.id,
                receivedOn: dayOf(allocation.payment.receivedOn),
                externalRef: allocation.payment.externalRef,
                method: allocation.payment.method,
                amount: asMoney('price', allocation.amount),
                td02: td02 ? { id: td02.id, number: td02Number } : null,
                undo: undoVerdictOf({
                  mayAct: mayUndo,
                  request: { status: request.status, fiscalDocument: request.fiscalDocument },
                  depositInvoiceIssued: depositInvoiceHolds({ paid: facts.liesOn(request.id), taking: allocation.lies, invoiced: facts.depositInvoiced(request.id) }),
                  depositInvoiceDraft: facts.depositInvoiceDraft(request.id),
                  writeOffStanding: facts.writeOffStanding(allocation.payment.id),
                  hardLocked: facts.hardLocked(allocation.payment.receivedOn),
                  // B-OM-027: held by that very TD02 (issued, not rejected): the words name its number.
                  depositInvoiceNumber: td02 && td02.status !== 'REJECTED' ? td02Number : null,
                }),
              }
            }),
      }
    })
    const today = await companyDay(client, order.companyId, serverClock.now())
    // ── end B-OM-004 ──
    return {
      orderId: order.id,
      number: order.number,
      currency: order.currency,
      grossAmount: asMoney('price', order.grossAmount),
      steps: live.map(stepView),
      cancelled: rows.filter((row) => row.status === 'CANCELLED').map(stepView),
      openAmount: asMoney('price', live.filter((row) => row.status === 'OPEN').reduce((sum, row) => sum + row.amount, 0)),
      paidAmount: asMoney('price', live.filter((row) => row.status === 'PAID').reduce((sum, row) => sum + row.amount, 0)),
      // ── B-OM-004 ──
      requests,
      stillOpen: asMoney('price', facts.stillOpen),
      overdue: asMoney('price', overdueOf(live.map(planStep), coverage, today)),
      // ── end B-OM-004 ──
      tolerance: asMoney('price', facts.tolerance), // B-OM-024: the company's write-off tolerance (null: none set)
    }
  })
}

// ---- the office opens a before-shipping step (B-W2a-F2) -----------------------------------------------------------------

/** The order states a before-shipping step is opened in: nothing has left yet (PARTLY_SHIPPED and later: goods left). */
const OPENABLE = ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const

export interface StepRequestBody {
  /** The step's version (the schedule's `version`): a stale one is refused. */
  readonly version: number
  /** The day it falls due; none: the step's own day (refused when it has none). */
  readonly dueDate?: BusinessDate | null | undefined
}

/**
 * orders.moneyPlan (B-OM-018; was orders.manage): a BEFORE_SHIPPING step's deposit request made now (B-W2a-F2), for a step that has none — an order made
 * before this step, or a step without its day when the order was made (no promise date): the customer can then pay it
 * as an advance before the goods leave, and the deposit flow issues its TD02 (DPR 633/1972 art. 6 c.4). ONE command: the
 * order's row, the step at its version (OPEN, BEFORE_SHIPPING, no request yet), the order still before shipping (no
 * goods left), the request (`stepRequestFor`: the step's amount, due the day given or the step's own, the deposit's
 * fiscal rule for the customer now), the step names it (and takes the day given), audit + sales_order.schedule_changed
 * REQUESTED. Refused in words: another kind of step (the deposit's request is made with the order; on delivery and on
 * the invoice fall due with the goods' invoice), a step settled or with its request already, goods that left, no day.
 */
export async function requestStep(caller: CommandCaller, orderId: string, milestoneId: string, body: StepRequestBody, idempotencyKey?: string) {
  const order = await officeOrder(caller, orderId, ORDERS_MONEY_PLAN) // B-OM-018
  const { result } = await command(caller, { name: 'orders.requestStep', idempotencyKey, input: { orderId, milestoneId, ...body } }, async (tools) => {
    const { tx } = tools
    const locked = await lockOrder(tx, order.id)
    const step = isUuid(milestoneId) ? await tx.salesOrderMilestone.findFirst({ where: { id: milestoneId, orderId: order.id }, select: { ...MILESTONE_COLUMNS, companyId: true, partyId: true } }) : null
    if (!step) throw new NotFoundError('Payment schedule step not found on this order.')
    if (step.version !== body.version) throw new StaleVersionError('SalesOrderMilestone', step.id, step.version, body.version)
    if (step.kind !== 'BEFORE_SHIPPING') {
      throw new InvalidStateError(
        step.kind === 'DEPOSIT'
          ? `The deposit step of order ${order.number} has its request from the order itself: only a step before shipping is opened here.`
          : `This step of order ${order.number} falls due with the invoice of the shipped goods (${MILESTONE_WORDS[step.kind].toLowerCase()}): it has no deposit request; only a step before shipping is opened here.`, step.kind === 'DEPOSIT' ? `L’acconto dell’ordine ${order.number} ha già la sua richiesta: qui si apre solo una rata prima della spedizione.` : `Questa rata dell’ordine ${order.number} si paga con la fattura della merce spedita: non ha una richiesta di acconto. Qui si apre solo una rata prima della spedizione.`,
      )
    }
    if (step.status !== 'OPEN') throw new InvalidStateError(`This step of order ${order.number} is ${step.status.toLowerCase()}: there is nothing to ask.`, `Questa rata dell’ordine ${order.number} è già a posto: non c’è niente da chiedere.`)
    if (step.depositRequestId !== null) throw new InvalidStateError(`This step of order ${order.number} has its deposit request already: the customer pays it (payments: deposit received).`, `Questa rata dell’ordine ${order.number} ha già la sua richiesta: la paga il cliente.`)
    if (!(OPENABLE as readonly string[]).includes(locked.status)) {
      throw new InvalidStateError(`Order ${order.number} is ${locked.status.toLowerCase().replace('_', ' ')}: a step before shipping is opened only while nothing has left (confirmed, in production or ready).`, `Una rata prima della spedizione dell’ordine ${order.number} si apre solo finché non è partito niente (confermato, in produzione o pronto).`)
    }
    // B-OP-043 (order page N6): goods of the order left on any shipment made for it or carrying its garments.
    const left = await tx.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(order.id), shippedAt: { not: null } }, orderBy: { shippedAt: 'asc' }, select: { shippedAt: true } })
    if (left?.shippedAt) {
      throw new InvalidStateError(`Goods of order ${order.number} left on ${await companyDay(tx, order.companyId, left.shippedAt)}: what is still due is paid on the goods' invoice, not as an advance before shipping.`, `La merce dell’ordine ${order.number} è partita il ${await companyDay(tx, order.companyId, left.shippedAt)}: il resto si paga con la fattura della merce, non prima della spedizione.`)
    }
    const dueDate = body.dueDate ?? dayOrNull(step.dueDate)
    if (dueDate === null) {
      throw new ValidationError('Say the day this step falls due.', [{ path: 'body/dueDate', ...inWords(`This step of order ${order.number} has no due day (the order had no promise date when it was made): give the day the customer pays it.`, `Questa rata dell’ordine ${order.number} non ha una scadenza (l’ordine non aveva una data promessa): scrivi il giorno in cui il cliente paga.`) }], 'Scrivi il giorno in cui scade questa rata.')
    }
    const profile = await profileNow(tx, step.partyId, tools.now, order.companyId)
    const requestId = await createStepRequest(tools, { id: order.id, number: order.number, companyId: order.companyId, partyId: order.partyId, currency: order.currency }, { kind: step.kind, amount: step.amount, sharePct: step.sharePct === null ? null : step.sharePct.toFixed(4), dueDate }, profile, step.id)
    if (requestId === null) throw new InvalidStateError(`This step of order ${order.number} asks nothing.`, `Questa rata dell’ordine ${order.number} non chiede niente.`)
    await tx.salesOrderMilestone.update({ where: { id: step.id }, data: { depositRequestId: requestId, dueDate: asDay(dueDate), updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'orders.requestStep',
      recordType: 'SalesOrder',
      recordId: order.id,
      companyId: order.companyId,
      before: { milestoneId: step.id, depositRequestId: null, dueDate: dayOrNull(step.dueDate) },
      after: { milestoneId: step.id, depositRequestId: requestId, dueDate },
    })
    tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'REQUESTED', milestoneIds: [step.id], partyId: order.partyId /* B-SA-001 */ } })
    return { requestId }
  })
  return { ...(await planAfterAct(caller, order.id)), depositRequestId: result.requestId }
}

// ---- the owner waives a deposit or a step before shipping (B-W2b-16) ----------------------------------------------------

export interface WaiveBody {
  /** The step's version (a step), or the request's (a deposit request without a step). */
  readonly version: number
  /** Why it is waived (stays on the step and the request). */
  readonly reason: string
  /** Who asks the money now: the steps that are left (the default), or the invoice of the goods. */
  readonly rest?: 'STEPS' | 'INVOICE' | undefined
}

/** What can be waived: an advance (the deposit, a balance before shipping), not a step that falls due with the invoice. */
const WAIVABLE_KINDS = ['DEPOSIT', 'BEFORE_SHIPPING'] as const

/**
 * orders.waive (+ a fresh step-up; design orders.depositRequest "Waive… (Owner)", quote.docs.deposit "Waive (Owner,
 * reason)"; B-W2a-F2's gap "no waive route for a step or a balance request"): the customer need not pay an advance. A
 * deposit or a before-shipping step (`target.milestoneId`), or a deposit request no step names (an order made before the
 * payment schedule, `target.requestId`). ONE command: the request's money lock FIRST (a payment holds it, then needs the
 * order's row for its TD02: the same order as the amendment's `lockStepRequests`), then the order's row, the step or the
 * request at its version; what payments placed on the request read under the lock: nothing (a part-paid request is
 * refused in words: the rest is billed on the goods' invoice); the step OPEN → WAIVED and its OPEN request → WAIVED, both
 * with the reason (statusNote; the database wants it). A waived deposit lets production start (the release's deposit
 * gate takes PAID or WAIVED). What was waived is still owed: the steps that are left are made again with it, or, when none is
 * left, a step on the goods' invoice (`remakeScheduleInCommand`). Events sales_order.schedule_changed
 * WAIVED (a step) and deposit_request.waived (a request); audit rows on the order and the request.
 */
export async function waiveDeposit(
  caller: CommandCaller,
  orderId: string,
  target: { readonly milestoneId: string } | { readonly requestId: string },
  body: WaiveBody,
  stepUp: () => void | Promise<void>,
  idempotencyKey?: string,
) {
  const order = await officeOrder(caller, orderId, ORDERS_WAIVE)
  const reason = body.reason.trim()
  if (reason.length < 3 || reason.length > 500) throw new ValidationError('Say why it is waived.', [{ path: 'body/reason', ...inWords('Say why the customer need not pay it in advance (it stays on the step and the request).', 'Scrivi perché il cliente non deve pagarla prima (resta sulla rata e sulla richiesta).') }], 'Scrivi perché non si chiede più.')
  await stepUp()
  const { result } = await command(caller, { name: 'orders.waiveDeposit', idempotencyKey, input: { orderId, ...target, ...body } }, async (tools) => {
    const { tx, now } = tools
    const stepColumns = { ...MILESTONE_COLUMNS, companyId: true, partyId: true } as const
    const seenStep = 'milestoneId' in target ? (isUuid(target.milestoneId) ? await tx.salesOrderMilestone.findFirst({ where: { id: target.milestoneId, orderId: order.id }, select: stepColumns }) : null) : null
    if ('milestoneId' in target && !seenStep) throw new NotFoundError('Payment schedule step not found on this order.')
    const requestId = 'requestId' in target ? target.requestId : (seenStep?.depositRequestId ?? null)
    // The request's money lock before the order's row (a payment takes them in that order).
    // With them the requests of the steps that are left: the waived money is asked with those.
    const others = await tx.salesOrderMilestone.findMany({ where: { orderId: order.id, kind: 'BEFORE_SHIPPING', status: 'OPEN', depositRequestId: { not: null } }, select: { depositRequestId: true } })
    await lockAll(tx, tools.context, 'deposit', [...new Set([...(requestId !== null && isUuid(requestId) ? [requestId] : []), ...others.map((row) => row.depositRequestId!)])])
    const locked = await lockOrder(tx, order.id)
    const request = requestId !== null && isUuid(requestId) ? await tx.depositRequest.findFirst({ where: { id: requestId, orderId: order.id }, select: { id: true, status: true, version: true } }) : null
    if ('requestId' in target && !request) throw new NotFoundError('Deposit request not found on this order.')
    const step = seenStep ? await tx.salesOrderMilestone.findUniqueOrThrow({ where: { id: seenStep.id }, select: stepColumns }) : null
    const steps = step ? [step] : await tx.salesOrderMilestone.findMany({ where: { orderId: order.id, depositRequestId: request!.id, status: 'OPEN' }, select: stepColumns })
    const versioned = step ?? request!
    if (versioned.version !== body.version) throw new StaleVersionError(step ? 'SalesOrderMilestone' : 'DepositRequest', versioned.id, versioned.version, body.version)
    if (locked.status === 'CANCELLED' || locked.status === 'CLOSED') throw new InvalidStateError(`Order ${order.number} is ${locked.status.toLowerCase()}: nothing on it is waived any more.`, `Sull’ordine ${order.number} non si toglie più nessuna rata: è chiuso o annullato.`)
    for (const entry of steps) {
      if (!(WAIVABLE_KINDS as readonly string[]).includes(entry.kind)) {
        throw new InvalidStateError(`This step of order ${order.number} falls due with the invoice of the shipped goods (${MILESTONE_WORDS[entry.kind].toLowerCase()}): it is billed there, so there is no advance to waive.`, `Questa rata dell’ordine ${order.number} si paga con la fattura della merce spedita: non c’è un anticipo da togliere.`)
      }
      if (entry.status !== 'OPEN') throw new InvalidStateError(`This step of order ${order.number} is ${entry.status.toLowerCase()}: there is nothing to waive.`, `Questa rata dell’ordine ${order.number} è già a posto: non c’è niente da togliere.`)
    }
    if (request && request.status !== 'OPEN' && steps.length === 0) throw new InvalidStateError(`The deposit request is ${request.status.toLowerCase()}: there is nothing to waive.`, 'Questa richiesta di acconto non è più aperta: non c’è niente da togliere.')
    const paid = request ? ((await paidOnDeposits(tx, [request.id])).get(request.id) ?? 0) : 0
    if (paid !== 0) {
      throw new InvalidStateError(`Money is already placed on this deposit request: it is not waived (the rest is billed on the goods' invoice, or take the allocation back in Finance first).`, 'Su questa richiesta di acconto c’è già del denaro: non si toglie. Il resto va nella fattura della merce, o prima si toglie l’abbinamento in Finanza.')
    }
    const note = `Waived: ${reason}`
    for (const entry of steps) {
      await tx.salesOrderMilestone.update({ where: { id: entry.id }, data: { status: 'WAIVED', statusNote: note, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    }
    let waivedRequest: string | null = null
    if (request && request.status === 'OPEN') {
      await tx.depositRequest.update({ where: { id: request.id }, data: { status: 'WAIVED', statusNote: note, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      waivedRequest = request.id
      tools.audit({ action: 'orders.waiveDeposit', recordType: 'DepositRequest', recordId: request.id, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'WAIVED', orderId: order.id, milestoneIds: steps.map((entry) => entry.id) }, reason })
      tools.emit({ type: 'deposit_request.waived', subject: request.id, companyId: order.companyId, payload: { depositRequestId: request.id, orderId: order.id, number: order.number, partyId: order.partyId, milestoneIds: steps.map((entry) => entry.id) } })
    }
    await tx.salesOrder.update({ where: { id: order.id }, data: { updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'orders.waiveStep',
      recordType: 'SalesOrder',
      recordId: order.id,
      companyId: order.companyId,
      before: { steps: steps.map((entry) => ({ milestoneId: entry.id, kind: entry.kind, status: 'OPEN' })), depositRequestId: request?.id ?? null },
      after: { steps: steps.map((entry) => ({ milestoneId: entry.id, kind: entry.kind, status: 'WAIVED', amount: markMoney('price', entry.amount) })), depositRequestId: waivedRequest },
      reason,
    })
    if (steps.length > 0) tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'WAIVED', milestoneIds: steps.map((entry) => entry.id), partyId: order.partyId /* B-SA-001 */ } })
    // It is still owed: the steps that are left ask it (none left: the invoice), or, when the person says so, a step on the invoice of its own.
    const fresh = (await readOrder(tx, order.id))!
    const waived = steps.reduce((sum, entry) => sum + entry.amount, 0)
    if (steps.length > 0 && body.rest === 'INVOICE') {
      const last = await tx.salesOrderMilestone.findFirst({ where: { orderId: order.id }, orderBy: { seq: 'desc' }, select: { seq: true } })
      const [added] = await insertSteps(tools, fresh, [{ seq: (last?.seq ?? 0) + 10, kind: 'ON_INVOICE', sharePct: sharePctOf(waived, fresh.grossAmount), amount: waived, dueDate: null, depositRequestId: null }])
      // Set by hand: an amendment shares the rest again and keeps this one.
      tools.audit({ action: PLAN_BY_HAND_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { act: 'ADD_STEP', milestoneIds: [added!], depositRequestIds: [], replacements: [], insteadOf: steps.map((entry) => entry.id), steps: markMoney('price', [{ milestoneId: added!, kind: 'ON_INVOICE', status: 'OPEN', amount: waived }]) }, reason })
    } else if (steps.length > 0) await remakeScheduleInCommand(tools, fresh, fresh.grossAmount, null, { note: 'An advance was waived: its money is asked with the steps that are left.' })
    return { milestoneIds: steps.map((entry) => entry.id), depositRequestId: waivedRequest }
  })
  return { ...(await planAfterAct(caller, order.id)), waived: result }
}
