import { newId } from '@nexus/factory-domain/core/ids'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { asksMoreThan, salesOrderFacts, type OrderShape } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { recheck, withdrawPending } from '../../../platform/approvals/engine'
import { saidYesToThis } from '../../../platform/approvals/kinds/sales-order'
import { askOrderApproval, planOrderApproval, priceTaskOf, priceYesOverInCommand, priceWholeOf, wholeShapeOf, type OrderApprovalPlan, type OrderBefore, type PriceTask } from '../orders-depth/approval'
import { askRevisedInCommand, prepareRevisedAsk } from '../orders/ask-revised'
import { changeMoneyAfterYesInCommand } from '../order-changes/apply'
import { ASKED_ANEW, depositAfterYesInCommand } from '../orders/first-price'
import { askedAnew, askPriceInCommand, heardInPortal, withdrawPriceAsks } from './ask'
import { givenForLines, priceFactsOf, priceRecordOf, type GivenLine, type PriceRecord } from './facts'
import { auditGiven } from './write'

const GOES_ON = (status: string): boolean => !['PENDING_APPROVAL', 'CANCELLED', 'CLOSED'].includes(status)

/**
 * THE SECOND PERSON SAID YES to a price of an order that went on meanwhile (in their own command): what waited for it goes out now, for the order
 * and every part split off it since — the deposit, and the question to the customer, when who set the price wanted it asked. The customer reads
 * the prices as they stand today: typed again since, that newer price asks by itself. A no sends nothing out: who set the price is told, and sets
 * another one. `but`: the order of it whose price is set right now, which asks by itself; `changing`: the one that is changed right now, whose own last
 * step asks the customer about the change.
 */
export async function afterPriceYesInCommand(tools: CommandTools, orderId: string, but: string | null = null, changing: string | null = null): Promise<void> {
  if (tools.context.audience !== 'office') return
  const context = tools.context as OfficeContext
  for (const id of await priceWholeOf(tools.tx, orderId)) if (id !== but) await pricesGoOutInCommand(tools, context, id, id === changing)
}

async function pricesGoOutInCommand(tools: CommandTools, context: OfficeContext, orderId: string, changing: boolean): Promise<void> {
  const { tx, now } = tools
  const record = await priceRecordOf(tx, 'ORDER', orderId)
  if (!record || !GOES_ON(record.status)) return
  const whole = await depositAfterYesInCommand(tools, orderId)
  await changeMoneyAfterYesInCommand(tools, orderId, whole !== null)
  const given = await givenForLines(tx, record)
  // A changed order that nobody asked the customer about yet: it shows every price as it stood then, so it is the one question for them. The change
  // of this very press asks its own. A first price given after it is not on it: that one keeps its own question.
  const change = await changeToAsk(tools, orderId)
  if (change) {
    if (changing) return
    const asked = await askChangedInCommand(tools, context, record, change.createdById)
    // Of the same press, or before it.
    const shown = given !== null && (given.pressId === change.requestId || given.at <= change.createdAt)
    if (asked && shown && given.askAfterYes) auditGiven(tools, record, newId(), given.lines, asked, null)
    if (!given || shown) return
  }
  if (!given?.askAfterYes || given.lines.length === 0) return
  // They read the prices as they stand today: one corrected since is asked as it is now. A line without a price yet: the question goes with its price.
  const facts = await priceFactsOf(tx, record, now, { holds: false })
  if (facts.lines.length === 0 || facts.lines.some((line) => line.price === null)) return
  const today = facts.lines.map((line): GivenLine => {
    const was = given.lines.find((one) => one.lineId === line.lineId)
    return was && samePrice(was.price, line.price) ? was : { lineId: line.lineId, before: was ? was.before : line.price, byHand: line.byHand, price: line.price!, bySize: line.bySize ?? null }
  })
  // Asked in the name of who set the price: the answer comes to them.
  const setter: OfficeContext = { ...context, actorId: given.byId ?? context.actorId }
  const ask = await prepareRevisedAsk(insideOf(tools), setter, record, 'quiet')
  // Nobody of the customer can answer here: who set the price hears it and asks them; the invoice waits for that answer.
  if (ask.to === null && !(await heardInPortal(tx, setter.tenantId, record, now))) {
    tools.emit({ type: 'sales_order.price_not_asked', subject: record.id, companyId: record.companyId, payload: { orderId: record.id, number: record.number ?? '', what: 'PRICE', setById: setter.actorId, partyId: record.partyId } })
    return
  }
  await withdrawPriceAsks(tools, setter, record, askedAnew(ask.locale))
  await askPriceInCommand(tools, setter, record, ask)
  auditGiven(tools, record, newId(), today, ask.requestId, null)
}

/** The newest change of an order that waits for the customer, when they were not asked about it; one they read, or answered, is not asked twice. */
async function changeToAsk({ tx }: CommandTools, orderId: string): Promise<{ readonly createdAt: Date; readonly createdById: string | null; readonly requestId: string | null } | null> {
  const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { reapprovalNeededAt: true } })
  if (!order?.reapprovalNeededAt) return null
  const newest = await tx.salesOrderAmendment.findFirst({ where: { orderId }, orderBy: { revision: 'desc' }, select: { id: true, createdAt: true, createdById: true, requestId: true } })
  if (!newest) return null
  const asked = await tx.approvalRequest.findFirst({ where: { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: newest.id, status: { notIn: ['WITHDRAWN', 'EXPIRED'] } }, select: { id: true } })
  return asked ? null : newest
}

/** The changed order's question, in the name of who changed it: the answer comes to them. Its id; null: it was not asked. */
async function askChangedInCommand(tools: CommandTools, context: OfficeContext, record: PriceRecord, changedById: string | null): Promise<string | null> {
  const asker: OfficeContext = { ...context, actorId: changedById ?? context.actorId }
  return (await askRevisedInCommand(tools, asker, record.id, await prepareRevisedAsk(insideOf(tools), asker, record, 'quiet')))?.requestId ?? null
}
const insideOf = ({ tx }: CommandTools): CommandCaller => ({ withClient: (run: (client: typeof tx) => unknown) => run(tx) }) as unknown as CommandCaller

/**
 * THE SUM A SECOND PERSON SAYS YES TO IS ANOTHER ONE NOW: the lines or the prices of an order that goes on changed. A question still open is asked
 * anew on the sum of today (their yes is never for a sum they did not see), so is what they refused once it is something else: another price, other
 * pieces. What they said yes to before is not asked again. With no question
 * open, they are asked when the rule holds now and did not before, or what it looks at is more than it was (a higher sum, a bigger discount) and
 * more than they said yes to. Nobody is asked about the sum of today, or who decides has set it themselves: what waited goes out.
 */
export async function yesOnNewSumInCommand(tools: CommandTools, orderId: string, change: SumChange): Promise<void> {
  const sum = await newSumOf(tools, orderId, change)
  if (sum === null || sum === 'STANDS') return
  const { task, root, rule } = sum
  await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: root, byId: tools.context.audience === 'office' ? tools.context.actorId : null, words: ASKED_ANEW })
  const asked = await askOrderApproval(tools, root, rule, { goesOn: true })
  if (asked === null && task !== null && !task.over && task.status !== 'APPROVED') {
    priceYesOverInCommand(tools, { task, companyId: sum.companyId, byOrderId: orderId })
    await afterPriceYesInCommand(tools, root, null, orderId)
  }
}

export interface SumChange {
  readonly was: OrderBefore
}

/**
 * After this change a second person of the factory answers first (they are asked now, or their question or their no stands): the customer is asked for
 * no money of it before (orders/amend: no extra deposit, the payment steps as they were). Asked once the new lines and sums are written.
 */
export async function secondAnswersFirst(tools: CommandTools, orderId: string, change: SumChange): Promise<boolean> {
  const sum = await newSumOf(tools, orderId, change)
  return sum === 'STANDS' || (sum !== null && sum.rule.waits && sum.rule.askable)
}

const ASKED_COLUMNS = { kind: true, recordType: true, recordId: true, preview: true, fingerprint: true } as const

/** What the sum of today means for the second person's yes: null: nothing to ask; STANDS: their open question, or their no, is still right; else ask by this rule. */
async function newSumOf(tools: CommandTools, orderId: string, change: SumChange): Promise<null | 'STANDS' | { readonly task: PriceTask | null; readonly root: string; readonly companyId: string; readonly rule: OrderApprovalPlan }> {
  const { tx } = tools
  const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true, companyId: true } })
  if (!order || !GOES_ON(order.status)) return null
  const task = await priceTaskOf(tx, orderId)
  const root = task?.recordId ?? orderId
  if (task?.status === 'PENDING') {
    const open = await tx.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: root, status: 'PENDING' }, select: ASKED_COLUMNS })
    if (open && (await recheck(tx, open)).state === 'CURRENT') return 'STANDS'
  }
  const shape = await wholeShapeOf(tx, root)
  const rule = await planOrderApproval(tools, { companyId: order.companyId, shape })
  const held = task !== null && !task.over && task.status !== 'APPROVED'
  if (held && rule.waits) {
    // The very pieces and prices they said yes to before: they are not asked about them again, and an open question or a no is over with that.
    const yes = await tx.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: root, status: 'APPROVED' }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: ASKED_COLUMNS })
    if (yes && (await saidYesToThis(tx, yes))) return { task, root, companyId: order.companyId, rule: { ...rule, waits: false } }
    // A no, or a question taken back, stands for what it was about. Other pieces or another price are another question.
    if (task.status !== 'PENDING') {
      const last = await tx.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: root }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: ASKED_COLUMNS })
      if (last && (await recheck(tx, last)).state === 'CURRENT') return 'STANDS'
    }
  }
  if (!held) {
    if (!rule.waits) return null
    const before = await wholeShapeOf(tx, root, change.was)
    const heldBefore = (await planOrderApproval(tools, { companyId: order.companyId, shape: before })).waits
    if (heldBefore && !asksMoreThan(rule.fields, salesOrderFacts(before), salesOrderFacts(shape))) return null
    if (task !== null && task.status === 'APPROVED' && saidYesTo(task.preview, rule.fields, shape)) return null
  }
  return { task, root, companyId: order.companyId, rule }
}

/** They said yes to this, or to more: what the rules ask about, as they saw it in the request. */
const saidYesTo = (preview: unknown, fields: readonly string[], now: OrderShape): boolean => {
  const facts = (preview as { readonly facts?: unknown } | null)?.facts
  if (!Array.isArray(facts)) return false
  const seen = Object.fromEntries((facts as readonly { readonly field?: unknown; readonly value?: unknown }[]).map((fact) => [String(fact.field), fact.value])) as ReturnType<typeof salesOrderFacts>
  return !asksMoreThan(fields, seen, salesOrderFacts(now))
}
