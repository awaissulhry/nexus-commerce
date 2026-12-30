import { saidAlways, ConflictError } from '@nexus/factory-domain/core/errors'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { DEPOSIT_DUE_DAYS } from '@nexus/factory-domain/sales/quotes/terms'
import { BY_HAND_NOTES } from '@nexus/factory-domain/sales/orders/money-plan'
import { ORDER_STEPS } from '@nexus/factory-domain/sales/credit/credit'
import { paymentScheduleOf } from '@nexus/factory-domain/sales/orders/schedule'
import { FIRST_PRICE_ACTION, SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { depositDueDaysOf, quoteDefaultsOf } from '@nexus/factory-domain/sales/terms/terms'
import type { CommandTools } from '../../../core/command'
import { withdrawPending } from '../../../platform/approvals/engine'
import { planCredit, recordOrderCredit } from '../credit/check'
import { afterPriceYesInCommand } from '../order-price/after-yes'
import { askOrderApproval, planOrderApproval, priceTaskOf, priceYesOverInCommand, wholeShapeOf } from '../orders-depth/approval'
import { withCompanyTerms } from '../../parties/company-terms/in-force'
import { quoteRulesFor } from '../quotes/rules'
import { quotePartyOf } from '../quotes/store'
import { usableTerms } from '../terms/store'
import { askDepositInCommand } from './confirmed-again'
import { changeMoneyAfterYesInCommand } from '../order-changes/apply'
import { moneyWithFirstPrices } from './pricing'
import { cancelScheduleInCommand, handStepIdsOf, insertSteps, instalmentsOfOrder, lockStepRequests, remakeScheduleInCommand } from './schedule'
import { dayOrNull, lockOrder, readLines, readOrder } from './store'

/**
 * THE FIRST PRICE of an order's lines whose price was "to follow". It is no change of the order (an amendment): the lines, the pieces and the
 * customer's yes stand, a price is only there now. So it may come at any time until the line is invoiced, also after the goods left: the
 * database lets exactly this step pass (from "to follow" to a price, once, nothing else of the line; 202612231413).
 *
 * With it comes everything the order would have asked had it had its price at the Confirm, on the real sum:
 *   the deposit    the customer's usual share of the whole order, asked while the goods are still here (an unpaid ask on a part of the order is
 *                  replaced; one that was paid, waived or taken away by hand stays as it is); its payment steps
 *   the credit     checked and kept; over the limit, its yes is asked. The release and the shipment ask the credit themselves, as ever
 *                  while a second person is asked about the sum, it waits for their yes
 *   the rules      a rule for a second person is asked; one still waiting for a yes on a part of the order is taken back first, the credit's too. The order goes on meanwhile; a no is told to who set the price
 * An order that still waits for our yes asks the credit and the rules with that yes, not here.
 */
export const NOT_TO_FOLLOW = saidAlways('This line has a price already: change it as an amendment of the order.', 'Questa riga ha già un prezzo: cambialo come modifica dell’ordine.')

const HERE: readonly string[] = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY']

export interface FirstPrice {
  readonly price: string
  /** The agreed price it was typed over; null: none. */
  readonly agreed: string | null
}

export async function firstPriceInCommand(tools: CommandTools, orderId: string, prices: ReadonlyMap<string, FirstPrice>, version?: number): Promise<{ readonly depositRequestId: string | null; readonly asked: readonly ('CREDIT' | 'YES')[] }> {
  const { tx, now } = tools
  await lockStepRequests(tools, orderId)
  await lockOrder(tx, orderId, version)
  const order = (await readOrder(tx, orderId))!
  if (order.status === 'CANCELLED') throw new ConflictError('This order is cancelled.', 'Questo ordine è annullato.')
  const lines = await readLines(tx, order.id)
  for (const id of prices.keys()) if (!lines.some((line) => line.id === id && line.priceToFollow && !line.takenOut)) throw new ConflictError(NOT_TO_FOLLOW)
  const money = moneyWithFirstPrices(order, lines, new Map([...prices].map(([id, entry]) => [id, entry.price])))
  for (const line of money.lines) {
    const first = line.id === null ? undefined : prices.get(line.id)
    if (!first) continue
    await tx.salesOrderLine.update({
      where: { id: line.id! },
      data: { unitPrice: line.unitPrice, netAmount: line.netAmount, vatAmount: line.vatAmount, vatRatePct: line.vatRatePct, vatNature: line.vatNature, priceSource: 'HAND', agreedUnitPrice: first.agreed, priceToFollow: false, updatedAt: now, version: { increment: 1 } },
      select: { id: true },
    })
  }
  await tx.salesOrder.update({ where: { id: order.id }, data: { netAmount: money.netAmount, vatAmount: money.vatAmount, grossAmount: money.grossAmount, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  const priced = { ...order, netAmount: money.netAmount, grossAmount: money.grossAmount }
  const { asked, over } = order.status === 'PENDING_APPROVAL' ? { asked: [], over: false } : await askWhatThePriceAsks(tools, priced)
  // Who has to say yes to the sum of the factory's side says it first: the customer is asked for no money before (depositAfterYesInCommand).
  const deposit = asked.includes('YES') ? null : await moneyPlanInCommand(tools, priced)
  // Nobody is asked any more: an extra deposit of an earlier change that waited for that yes goes out too, or is in the one on the whole order.
  if (over) await changeMoneyAfterYesInCommand(tools, order.id, deposit !== null)
  tools.audit({
    action: FIRST_PRICE_ACTION,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { netAmount: markMoney('price', order.netAmount), grossAmount: markMoney('price', order.grossAmount) },
    after: { lineIds: [...prices.keys()], netAmount: markMoney('price', money.netAmount), grossAmount: markMoney('price', money.grossAmount), depositRequestId: deposit, asked },
  })
  tools.emit({ type: 'sales_order.priced', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, lineIds: [...prices.keys()], partyId: order.partyId } })
  return { depositRequestId: deposit, asked }
}

/**
 * The second person said yes to the price: now the deposit and the payment steps, as the first price would have asked them. Only when they waited
 * for this yes: an order that never asked a deposit asks none now, and one that is asked already stays as it is.
 */
export async function depositAfterYesInCommand(tools: CommandTools, orderId: string): Promise<string | null> {
  await lockStepRequests(tools, orderId)
  await lockOrder(tools.tx, orderId)
  const order = await readOrder(tools.tx, orderId)
  if (order === null || order.status === 'PENDING_APPROVAL' || order.status === 'CANCELLED' || order.status === 'CLOSED' || !(await depositWaits(tools.tx, orderId))) return null
  const depositRequestId = await moneyPlanInCommand(tools, order)
  tools.audit({ action: AFTER_YES_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { depositRequestId } })
  return depositRequestId
}
const AFTER_YES_ACTION = 'orders.depositAfterYes'
const SPLITS_FOLLOWED = 10

/** The newest first price of the order (or of the one it was split from, before the split) asked a second person, and nothing went out since. */
async function depositWaits(tx: CommandTools['tx'], orderId: string): Promise<boolean> {
  let id = orderId
  let until: Date | undefined
  for (let step = 0; step <= SPLITS_FOLLOWED; step += 1) {
    const row = await tx.auditLog.findFirst({ where: { action: { in: [FIRST_PRICE_ACTION, AFTER_YES_ACTION] }, recordType: 'SalesOrder', recordId: id, ...(until ? { at: { lte: until } } : {}) }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, after: true } })
    const after = (row?.after ?? {}) as { readonly asked?: unknown; readonly depositRequestId?: unknown }
    if (row) return row.action === FIRST_PRICE_ACTION && Array.isArray(after.asked) && after.asked.includes('YES') && after.depositRequestId === null
    const split = await tx.auditLog.findFirst({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: id }, select: { at: true, after: true } })
    const from = ((split?.after ?? {}) as { readonly splitFrom?: unknown }).splitFrom
    if (!split || typeof from !== 'string') return false
    until = split.at
    id = from
  }
  return false
}

type Priced = NonNullable<Awaited<ReturnType<typeof readOrder>>>

/** The deposit and the payment steps for the whole order; the deposit's id when one is asked now. */
async function moneyPlanInCommand(tools: CommandTools, order: Priced): Promise<string | null> {
  const { tx } = tools
  const requests = await tx.depositRequest.findMany({ where: { orderId: order.id }, select: { id: true, status: true, statusNote: true, depositPct: true, kind: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const steps = await tx.salesOrderMilestone.findMany({ where: { orderId: order.id }, select: { seq: true, status: true } })
  // What a person decided stays. A deposit this app cancelled itself (a price that came before, a confirm or a cancel taken back) is no decision.
  const byHand = requests.some((row) => row.status === 'PAID' || row.status === 'WAIVED' || (row.status === 'CANCELLED' && BY_HAND.has(row.statusNote ?? ''))) || (await handStepIdsOf(tx, order.id)).size > 0
  const touched = byHand || steps.some((step) => step.status === 'PAID' || step.status === 'WAIVED')
  const paidSome = requests.length > 0 && ((await tx.paymentAllocation.aggregate({ where: { depositRequestId: { in: requests.map((row) => row.id) } }, _sum: { amount: true } }))._sum.amount ?? 0) !== 0
  if (!HERE.includes(order.status) || touched || paidSome) {
    // The goods left, or a deposit was paid, waived or taken away: what stands stays, the open steps follow the new total.
    if (steps.length > 0) await remakeScheduleInCommand(tools, order, order.grossAmount, null, { note: NOTE })
    return null
  }
  const waiting = requests.filter((row) => row.status === 'OPEN')
  const open = waiting[0] ?? null
  const share = open?.depositPct?.toString() ?? (await usualShareOf(tools, order))
  for (const row of waiting) {
    await tx.depositRequest.update({ where: { id: row.id }, data: { status: 'CANCELLED', statusNote: NOTE, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.cancelDeposit', recordType: 'DepositRequest', recordId: row.id, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'CANCELLED', orderId: order.id }, reason: NOTE })
  }
  if (steps.length > 0) await cancelScheduleInCommand(tools, order, 'the price came', NOTE)
  const instalments = await instalmentsOfOrder(tx, order.paymentTermsId)
  const deposit = share === null || order.grossAmount === 0 ? null : await askDepositInCommand(tools, order, { pct: share, amount: 0, kind: open?.kind ?? 'ACCONTO', ...(open ? { again: open.id } : {}) }, depositDueDaysOf(instalments, DEPOSIT_DUE_DAYS))
  if (deposit && !order.depositRequired) await tx.salesOrder.update({ where: { id: order.id }, data: { depositRequired: true }, select: { id: true } })
  const last = Math.max(0, ...steps.map((step) => step.seq))
  const plan = paymentScheduleOf({
    gross: order.grossAmount,
    instalments,
    deposit: deposit ? { requestId: deposit.id, amount: deposit.amount, dueDate: deposit.dueDate, sharePct: deposit.depositPct } : null,
    promiseDate: dayOrNull(order.promiseDate),
  }).map((step) => ({ ...step, seq: step.seq + last }))
  if (plan.length > 0) {
    const milestoneIds = await insertSteps(tools, order, plan)
    tools.audit({ action: 'orders.schedule', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { change: 'MADE', paymentTermsId: order.paymentTermsId, milestoneIds } })
    tools.emit({ type: 'sales_order.schedule_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'MADE', milestoneIds, partyId: order.partyId } })
  }
  return deposit?.id ?? null
}
const NOTE = 'The price came: asked again on the whole order.'
const BY_HAND: ReadonlySet<string> = new Set(Object.values(BY_HAND_NOTES))

/** The share a new order of this customer asks (its own, else its terms', else the company's); null: none. */
async function usualShareOf(tools: CommandTools, order: Priced): Promise<string | null> {
  const party = await withCompanyTerms(tools.tx, await quotePartyOf(tools.tx, order.partyId, tools.now, order.companyId), order.companyId)
  if (!party) return null
  const rules = await quoteRulesFor(tools.tx, order.companyId)
  return quoteDefaultsOf({ partyDepositPct: party.row.defaultDepositPct === null ? null : party.row.defaultDepositPct.toString(), terms: await usableTerms(tools.tx, order.paymentTermsId, order.companyId), partyTermsText: party.row.paymentTerms, settingsDepositPct: rules.defaultDepositPct, language: order.language === 'en' ? 'en' : 'it' }).depositPct
}

export const ASKED_ANEW = 'Another price of this order came: a yes is asked on the new sum.'

async function askWhatThePriceAsks(tools: CommandTools, order: Priced): Promise<{ readonly asked: ('CREDIT' | 'YES')[]; readonly over: boolean }> {
  const { tx, now } = tools
  const asker = tools.context.audience === 'office' ? tools.context.actorId : null
  // A yes that is still waited for was asked on a part of the order: it is taken back, and asked on the sum as it is now.
  const checks = await tx.creditCheck.findMany({ where: { recordType: 'SalesOrder', recordId: order.id, step: { in: [...ORDER_STEPS] }, result: 'HOLD' }, select: { id: true } })
  for (const open of checks.length === 0 ? [] : await tx.approvalTask.findMany({ where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) }, status: 'PENDING' }, select: { recordId: true } })) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: open.recordId, byId: asker, words: ASKED_ANEW })
  // The question is about the whole: a part that was split off meanwhile asks it with the order it came from.
  const waiting = await priceTaskOf(tx, order.id)
  const root = waiting?.recordId ?? order.id
  await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: root, byId: asker, words: ASKED_ANEW })
  const credit = await planCredit(tx, { step: 'ORDER', partyId: order.partyId, companyId: order.companyId, subject: { amount: order.grossAmount, currency: order.currency }, exclude: [order.id], now, askers: asker ? [asker] : [] })
  await recordOrderCredit(tools, credit, order.id)
  const rule = await planOrderApproval(tools, { companyId: order.companyId, shape: await wholeShapeOf(tx, root) })
  const task = await askOrderApproval(tools, root, rule, { goesOn: true })
  const over = task === null && waiting !== null && !waiting.over && waiting.status !== 'APPROVED' ? waiting : null
  if (over) priceYesOverInCommand(tools, { task: over, companyId: order.companyId, byOrderId: order.id })
  if (task === null && root !== order.id && waiting?.status !== 'APPROVED') await afterPriceYesInCommand(tools, root, order.id)
  return { asked: [...(credit?.result === 'HOLD' ? (['CREDIT'] as const) : []), ...(task ? (['YES'] as const) : [])], over: over !== null }
}
