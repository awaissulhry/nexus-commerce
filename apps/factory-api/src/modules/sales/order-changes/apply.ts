import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toMinorUnits, type CurrencyCode } from '@nexus/factory-domain/core/money'
import { isMarkedJson, markMoney } from '@nexus/factory-domain/money/marked'
import { depositFiscalOf } from '@nexus/factory-domain/sales/deposits/deposits'
import { amendmentDiff, type OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { FROZEN_OVERRIDE, frozenBlockedOnly, frozenProblems } from '@nexus/factory-domain/sales/order-changes/freeze'
// owr-ov-b2 (BLOCKS B45; the override kit): "Change anyway" past a freeze rule's lock for good.
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import { ORDERS_FREEZE_OVERRIDE } from '@nexus/factory-domain/sales/orders/permissions'
import { actorOf as actorOfContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { extraDepositOf, feeMinorOf, PENITENTIAL_FISCAL_REASON, PENITENTIAL_KIND, PENITENTIAL_OFF_WORDS, pricedInputProblems, pricedPartsOf, type PricedInput, type PricedPart } from '@nexus/factory-domain/sales/order-changes/priced'
import { addDays, type DepositKind } from '@nexus/factory-domain/sales/quotes/quotes'
import { DEPOSIT_DUE_DAYS } from '@nexus/factory-domain/sales/quotes/terms'
import type { CommandTools } from '../../../core/command'
import { planInCommand } from '../customer-materials/store'
import { caparraPenitenzialeOn, ORDER_DEPOSIT_ONLY, penitentialFiscal } from '../deposits/deposits'
import type { AmendmentPlan } from '../orders/amend'
import { lockStepRequests, remakeScheduleInCommand } from '../orders/schedule'
import { lockOrder, readOrder, type OrderRow } from '../orders/store'
import { quotePartyOf } from '../quotes/store'
import { frozenChangesOf } from './freeze'
import { pendingChangeYes } from './yes'
import { companyDay } from '../../../core/zones'

/**
 * What an order change adds to W2a's amendment (B-W2b-309; SAL-218, SAL-219, SAL-221, SAL-190, SAL-306), called by
 * modules/sales/orders/amend.ts `amendInCommand` in its own command, in three places:
 *
 *   before the writes   one change at a time (a change whose yes still waits holds the next one: B-OP-010, a request asked
 *                       before office changes applied at once, until it is decided or taken back); the company's freeze rules
 *                       against the change (BLOCKED refused; CHANGE_REQUEST refused unless the change is priced — B-OL-016: a
 *                       priced change may cost nothing, "no charge")
 *   the amendment row   a priced change's parts (one per line whose net moved, in the office's words when given) and its
 *                       fee; the extra deposit of a bigger order (B-OL-016: only when the office asks it — the order's own
 *                       percent of the gross growth for `{}`, else the percent or amount it names; its kind the order's
 *                       deposit's, a caparra penitenziale only while switched on)
 *                       — named on the append-only row. B-OP-010 (order page plan N2, decision D2): no yes is asked any
 *                       more, an office change applies at once (reapprovalTaskId stays null)
 *   after               sales_order.change_priced; the order's customer-supplied rows of the lines it changed planned again
 *                       when the order keeps them (customer_material rows follow the sizes)
 *
 * A split (B-W2b-303: lines move to new orders of the same customer, `reacceptance: false`) is none of these: it changes
 * nothing the customer ordered. A put-back (./put-back.ts) restores the order as it was: no yes is asked again and a
 * CHANGE_REQUEST field may go back without a price (a BLOCKED one may not).
 */

export interface ChangeOptions {
  /** B-W2b-303's split (no re-acceptance): nothing of this file applies. */
  readonly split: boolean
  /** owr-ov-b2 (BLOCKS B45; the override kit): the office's "Change anyway" past a freeze rule's lock for good (FROZEN), with a reason. */
  readonly override?: OverrideInput | null
  /** A priced change request (POST …/priced-changes): its money. */
  readonly priced: PricedInput | null
  /** A put-back of a turned-down or refused change. */
  readonly putBack: boolean
  /** The door asks the customer by itself when the price goes up (the Prices page): for a price that is the request a rule wants. */
  readonly asksItself?: boolean
  /** A second person of the factory answers about the new sum first: the customer is asked for no money before (changeMoneyAfterYesInCommand). */
  readonly secondFirst?: boolean
}

const conflict = (message: string, it: string, path = 'body') => new DomainError('conflict', message, [{ path, ...inWords(message, it) }], { en: message, it })

/** owr-ov-b2 (BLOCKS B45): the person holds orders.freeze.override over the order (its company and customer). */
export const mayChangeFrozen = (tools: Pick<CommandTools, 'context'>, order: Pick<OrderRow, 'companyId' | 'partyId'>): boolean =>
  tools.context.audience === 'office' && can(actorOfContext(tools.context), ORDERS_FREEZE_OVERRIDE, { companyId: order.companyId, partyId: order.partyId })

/** Before W2a writes the lines (see the file's head). */
export async function beforeAmendmentWrites(tools: CommandTools, order: OrderRow, plan: AmendmentPlan, options: ChangeOptions): Promise<void> {
  if (options.split) return
  if (!options.putBack) {
    const waiting = await pendingChangeYes(tools.tx, order.id)
    if (waiting) throw conflict(`${order.number}'s last change waits for its yes (request of ${await companyDay(tools.tx, order.companyId, waiting.requestedAt)}): ask the approver, or take the request back, before another change.`, `L’ultima modifica di ${order.number} aspetta il suo sì: prima di un’altra chiedi a chi approva, o ritira la richiesta.`)
  }
  if (options.priced) {
    const issues = pricedInputProblems(options.priced, order.currency)
    if (issues.length > 0) throw new DomainError('validation_failed', issues[0]!.message, issues)
  }
  const frozen = await frozenChangesOf(tools.tx, order, plan.diff)
  const changes = options.asksItself ? frozen.changes.filter((change) => !(change.field === 'PRICE' && change.verdict.state === 'CHANGE_REQUEST')) : frozen.changes
  const pricedOrBack = options.priced !== null || options.putBack
  const issues = frozenProblems(changes, pricedOrBack)
  // owr-ov-a5 (BLOCKS A40): the amendment's own warnings (a line's colour or product changed in place, the plan's `checks`) are
  // passed in the SAME pass as the freeze rules' — one window per press.
  const warnings: CheckResult[] = [...(plan.checks ?? [])]
  if (issues.length > 0) {
    // owr-ov-b2 (BLOCKS B45): locked for good only, and the person holds orders.freeze.override: "Change anyway" with a reason
    // (409 override/FROZEN without one; with it the change goes on, every audit row of the act keeping `after.overridden`).
    if (frozenBlockedOnly(changes, pricedOrBack) && mayChangeFrozen(tools, order)) {
      warnings.push({ code: FROZEN_OVERRIDE, words: issues.map((issue) => issue.message).join(' '), said: { en: issues.map((issue) => issue.words?.en ?? issue.message).join(' '), it: issues.map((issue) => issue.words?.it ?? issue.message).join(' ') }, overridable: true })
    } else {
      throw new DomainError('conflict', issues.length === 1 ? issues[0]!.message : `${issues.length} changes are frozen at the stage production reached: ${issues[0]!.message}`, issues, issues.length === 1 ? undefined : { en: `${issues.length} changes are frozen at the stage production reached: ${issues[0]!.message}`, it: `${issues.length} modifiche sono ferme perché la produzione è già avanti.` })
    }
  }
  if (warnings.length > 0) await passChecks(tools, warnings, options.override)
}

export interface AmendmentExtras {
  readonly priceDeltaLines: Prisma.InputJsonValue | undefined
  readonly feeAmount: number | null
  readonly depositRequestId: string | null
  readonly priced: boolean
  /** B-OL-016 (order lines plan O8; 18 F25): a priced change with no part and no fee — "no charge" (the amendment's audit says so). */
  readonly noCharge: boolean
}

/** The order's deposit percent and kind (its first deposit request: the version's or the order's own). */
async function orderDepositOf(tools: CommandTools, order: OrderRow): Promise<{ pct: string | null; kind: DepositKind | null }> {
  const first = await tools.tx.depositRequest.findFirst({
    where: { AND: [{ OR: [{ orderId: order.id }, ...(order.quoteVersionId ? [{ quoteVersionId: order.quoteVersionId }] : [])] }, ORDER_DEPOSIT_ONLY], status: { not: 'CANCELLED' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { depositPct: true, kind: true },
  })
  return { pct: first?.depositPct ? first.depositPct.toString() : null, kind: (first?.kind as DepositKind | undefined) ?? null }
}

const tenantOf = (tools: CommandTools): string => {
  const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : undefined
  if (!tenantId) throw new Error('order changes: a command outside a tenant')
  return tenantId
}
const actorOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The extra deposit of a bigger order, written OPEN on the order (SAL-221); null when none is asked. */
async function extraDepositInCommand(tools: CommandTools, order: OrderRow, input: { readonly growth: number; readonly revision: number | null; readonly asked: PricedInput['deposit']; /** Our second person answers first: the order's total before the change; nothing is asked now. */ readonly waitsFrom?: number }): Promise<string | null> {
  const own = await orderDepositOf(tools, order)
  const plan = extraDepositOf({ growth: input.growth, currency: order.currency, orderPct: own.pct, asked: input.asked })
  if (plan === null) return null
  if ('path' in plan) throw new DomainError('validation_failed', plan.message, [plan])
  const kind = ((input.asked?.kind as DepositKind | undefined) ?? own.kind ?? 'ACCONTO') as DepositKind
  if (!['ACCONTO', 'CAPARRA', PENITENTIAL_KIND].includes(kind)) throw new DomainError('validation_failed', 'A deposit is an acconto, a caparra confirmatoria or a caparra penitenziale.', [{ path: 'body/deposit/kind', ...inWords('ACCONTO, CAPARRA or CAPARRA_PENITENZIALE.', 'Acconto, caparra confirmatoria o caparra penitenziale.') }], { en: 'A deposit is an acconto, a caparra confirmatoria or a caparra penitenziale.', it: 'Un acconto è un acconto, una caparra confirmatoria o una caparra penitenziale.' })
  let fiscal: { fiscalDocument: 'TD02' | 'NONE'; fiscalRule: string; reason: string }
  if (kind === PENITENTIAL_KIND) {
    // B-W2b-309 (SAL-248): built switched off until the accountant's wording (GATE-ACCOUNTANT).
    if (!(await caparraPenitenzialeOn(tools.tx, tenantOf(tools), order.companyId)).on) throw conflict(PENITENTIAL_OFF_WORDS.en, PENITENTIAL_OFF_WORDS.it, 'body/deposit/kind')
    fiscal = penitentialFiscal(PENITENTIAL_FISCAL_REASON)
  } else {
    const party = await quotePartyOf(tools.tx, order.partyId, tools.now, order.companyId)
    fiscal = depositFiscalOf(kind, party?.profile ?? null)
  }
  const dueDate = input.asked?.dueDate ?? addDays(await companyDay(tools.tx, order.companyId, tools.now), DEPOSIT_DUE_DAYS)
  if (dueDate < await companyDay(tools.tx, order.companyId, tools.now)) throw new DomainError('validation_failed', 'The extra deposit is due today or later.', [{ path: 'body/deposit/dueDate', ...inWords('Today or later.', 'Oggi o più avanti.') }], { en: 'The extra deposit is due today or later.', it: 'L’acconto in più scade oggi o più avanti.' })
  if (input.waitsFrom !== undefined) {
    tools.audit({ action: DEPOSIT_WAITS_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { revision: input.revision, grossBefore: markMoney('price', input.waitsFrom), growth: markMoney('price', input.growth), asked: markMoney('price', input.asked ? { ...input.asked } : null) } })
    return null
  }
  const id = newId()
  await tools.tx.depositRequest.create({
    data: { id, companyId: order.companyId, partyId: order.partyId, orderId: order.id, kind, depositPct: plan.pct, currency: order.currency, amount: plan.amount, dueDate: new Date(`${dueDate}T00:00:00.000Z`), fiscalDocument: fiscal.fiscalDocument, fiscalRule: fiscal.fiscalRule, createdAt: tools.now, updatedAt: tools.now, createdById: actorOf(tools) },
    select: { id: true },
  })
  tools.audit({
    action: 'sales.deposits.request',
    recordType: 'DepositRequest',
    recordId: id,
    companyId: order.companyId,
    after: { orderId: order.id, extraFor: { revision: input.revision, growth: markMoney('price', input.growth), basis: plan.basis }, kind, depositPct: plan.pct, currency: order.currency, amount: markMoney('price', plan.amount), dueDate, fiscalDocument: fiscal.fiscalDocument, fiscalRule: fiscal.fiscalRule, reason: fiscal.reason, status: 'OPEN' },
  })
  tools.emit({ type: 'deposit_request.created_for_order', subject: id, companyId: order.companyId, payload: { depositRequestId: id, orderId: order.id, number: order.number, partyId: order.partyId, stepKind: 'DEPOSIT', fiscalDocument: fiscal.fiscalDocument, dueDate } })
  return id
}

const DEPOSIT_WAITS_ACTION = 'orders.extraDepositWaits'
const DEPOSIT_OUT_ACTION = 'orders.extraDepositAfterYes'
const NOT_ASKED_NOW: readonly string[] = ['PENDING_APPROVAL', 'CANCELLED', 'CLOSED']
const valueOf = (marked: unknown): unknown => (isMarkedJson(marked) ? marked.value : null)

/**
 * Our second person said yes to the sum (or nobody is asked about it any more): the money of the changes that waited for it is asked now. The extra
 * deposit on what the order grew by and still is above, as the office asked it: a sum that is more than that by now, or a day that has passed, is
 * asked as usual. And the payment steps are made again for the total of today. Nothing waited: nothing happens. `wholeAsked`: a deposit on the whole
 * order was asked just now, so what waited is in it: it is not asked a second time.
 */
export async function changeMoneyAfterYesInCommand(tools: CommandTools, orderId: string, wholeAsked = false): Promise<void> {
  const { tx } = tools
  await lockStepRequests(tools, orderId)
  await lockOrder(tx, orderId)
  const order = await readOrder(tx, orderId)
  if (!order || NOT_ASKED_NOW.includes(order.status)) return
  const rows = await tx.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: [DEPOSIT_WAITS_ACTION, DEPOSIT_OUT_ACTION] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, after: true, at: true, actorId: true } })
  const out = rows.findIndex((row) => row.action === DEPOSIT_OUT_ACTION)
  const since = out < 0 ? rows : rows.slice(0, out)
  const waited = since.map((row) => (row.after ?? {}) as { readonly grossBefore?: unknown; readonly growth?: unknown; readonly asked?: unknown })
  if (waited.length > 0) {
    // A part that was split off meanwhile took some of the sum along: the order grew by the whole all the same.
    const grossNow = order.grossAmount + (await grossSplitOffSince(tx, orderId, since.at(-1)!.at))
    const grown = Math.min(grossNow - Number(valueOf(waited.at(-1)!.grossBefore) ?? order.grossAmount), waited.reduce((sum, row) => sum + Number(valueOf(row.growth) ?? 0), 0))
    const asked = stillRight(valueOf(waited[0]!.asked) as PricedInput['deposit'], grown, order.currency, await companyDay(tx, order.companyId, tools.now))
    // A kind of deposit that was switched off meanwhile is not asked, and never stands in the way of the yes: who wanted it hears it.
    const off = !wholeAsked && grown > 0 && asked && (asked.kind ?? (await orderDepositOf(tools, order)).kind) === PENITENTIAL_KIND && !(await caparraPenitenzialeOn(tx, tenantOf(tools), order.companyId)).on
    const depositRequestId = off || wholeAsked ? null : await extraDepositInCommand(tools, order, { growth: grown, revision: null, asked })
    // The share they typed for the change alone is not asked beside the one on the whole order: they hear that too.
    const unsaid = off ? 'DEPOSIT' : wholeAsked && grown > 0 && asked ? 'DEPOSIT_IN_WHOLE' : null
    if (unsaid && since[0]!.actorId) tools.emit({ type: 'sales_order.price_not_asked', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, what: unsaid, setById: since[0]!.actorId, partyId: order.partyId } })
    tools.audit({ action: DEPOSIT_OUT_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { depositRequestId } })
  }
  await remakeScheduleInCommand(tools, order, order.grossAmount, null, { note: 'A second person said yes to the sum: the steps were made again for it.' })
}

/** The sums of the orders that were split off this one since then, and off those again. */
async function grossSplitOffSince(tx: CommandTools['tx'], orderId: string, since: Date): Promise<number> {
  const from = [orderId]
  // The list grows while it is read: a part may have been split again.
  for (const one of from) {
    const parts = await tx.auditLog.findMany({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', at: { gte: since }, after: { path: ['splitFrom'], equals: one } }, select: { recordId: true } })
    from.push(...parts.flatMap((row) => (row.recordId ? [row.recordId] : [])))
  }
  const ids = from.slice(1)
  return ids.length === 0 ? 0 : ((await tx.salesOrder.aggregate({ where: { id: { in: ids }, status: { not: 'CANCELLED' } }, _sum: { grossAmount: true } }))._sum.grossAmount ?? 0)
}

/** What the office asked for then, as far as it can still be asked. */
function stillRight(asked: PricedInput['deposit'], grown: number, currency: string, today: string): PricedInput['deposit'] {
  if (!asked) return asked
  const { amount, dueDate, ...rest } = asked
  return { ...rest, ...(amount !== undefined && toMinorUnits(amount, currency as CurrencyCode) <= grown ? { amount } : {}), ...(dueDate !== undefined && dueDate >= today ? { dueDate } : {}) }
}

/** Just before the amendment row (see the file's head): what the row names. `after` is the snapshot with the new lines' ids. */
export async function amendmentExtras(
  tools: CommandTools,
  order: OrderRow,
  input: { readonly revision: number; readonly before: OrderSnapshot; readonly after: OrderSnapshot },
  options: ChangeOptions,
): Promise<AmendmentExtras> {
  const none: AmendmentExtras = { priceDeltaLines: undefined, feeAmount: null, depositRequestId: null, priced: false, noCharge: false }
  if (options.split) return none
  const diff = amendmentDiff(input.before, input.after)
  let parts: PricedPart[] | null = null
  let feeAmount: number | null = null
  let depositRequestId: string | null = null
  if (options.priced) {
    parts = pricedPartsOf(diff.lines, new Map(Object.entries(options.priced.labels ?? {})))
    feeAmount = feeMinorOf(options.priced.fee, order.currency)
    // B-OL-016 (order lines plan O8; 18 F25): a priced change may cost nothing (no part, no fee): it passes a CHANGE_REQUEST freeze
    // verdict as "no charge" — also from a writer without the price grain, who sends no money field (the grain filter refuses one).
    if (parts.length > 100) throw conflict('A priced change is priced in at most 100 parts: change fewer lines at once.', 'Una modifica con prezzi ha al massimo 100 parti: cambia meno righe alla volta.', 'body/lines')
    depositRequestId = await extraDepositInCommand(tools, order, { growth: diff.grossAfter - diff.grossBefore, revision: input.revision, asked: options.priced.deposit, ...(options.secondFirst ? { waitsFrom: diff.grossBefore } : {}) })
  }
  return { priceDeltaLines: parts && parts.length > 0 ? (parts as unknown as Prisma.InputJsonValue) : undefined, feeAmount, depositRequestId, priced: options.priced !== null, /* B-OL-016 */ noCharge: options.priced !== null && (parts ?? []).length === 0 && feeAmount === null }
}

/** After the amendment row (see the file's head). */
export async function afterAmendment(tools: CommandTools, order: OrderRow, input: { readonly amendmentId: string; readonly revision: number; readonly changedLineIds: readonly string[]; readonly extras: AmendmentExtras }): Promise<void> {
  if (input.extras.priced) {
    tools.emit({
      type: 'sales_order.change_priced',
      subject: order.id,
      companyId: order.companyId,
      // B-OP-010: no change asks a yes any more (the event keeps its field for the changes priced before: null now).
      payload: { orderId: order.id, number: order.number, amendmentId: input.amendmentId, revision: input.revision, hasFee: input.extras.feeAmount !== null, depositRequestId: input.extras.depositRequestId, reapprovalTaskId: null, partyId: order.partyId /* B-SA-001: the order row's own */ },
    })
  }
  // The customer's materials follow the sizes, when the order keeps them.
  if (input.changedLineIds.length > 0 && (await tools.tx.customerMaterial.count({ where: { orderId: order.id } })) > 0) {
    const lines = (await tools.tx.salesOrderLine.findMany({ where: { id: { in: [...input.changedLineIds] } }, select: { id: true } })).map((row) => row.id)
    if (lines.length > 0) await planInCommand(tools, order, lines)
  }
}
