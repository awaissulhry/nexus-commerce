import { newId } from '@nexus/factory-domain/core/ids'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { asksMoreThan, salesOrderFacts, type OrderShape } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { recheck, withdrawPending } from '../../../platform/approvals/engine'
import { askOrderApproval, planOrderApproval, priceTaskOf, priceWholeOf, wholeShapeOf, type OrderBefore } from '../orders-depth/approval'
import { askRevisedInCommand, prepareRevisedAsk } from '../orders/ask-revised'
import { ASKED_ANEW, depositAfterYesInCommand } from '../orders/first-price'
import { askedAnew, askPriceInCommand, heardInPortal, withdrawPriceAsks } from './ask'
import { givenForLines, priceFactsOf, priceRecordOf, type PriceRecord } from './facts'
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
  await depositAfterYesInCommand(tools, orderId)
  // A changed order that waits for the customer shows every price of it: that is the one question. The change of this very press asks its own.
  const changed = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { reapprovalNeededAt: true } })
  const given = await givenForLines(tx, record)
  if (changed?.reapprovalNeededAt) {
    const asked = changing ? null : await askChangedInCommand(tools, context, record)
    // The answer to it is the answer to the price that waited too.
    if (asked && given?.askAfterYes) auditGiven(tools, record, newId(), given.lines, asked, null)
    return
  }
  if (!given?.askAfterYes || given.lines.length === 0) return
  const facts = await priceFactsOf(tx, record, now, { holds: false })
  if (!facts.lines.every((line) => given.lines.some((one) => one.lineId === line.lineId && samePrice(one.price, line.price)))) return
  // Asked in the name of who set the price: the answer comes to them.
  const setter: OfficeContext = { ...context, actorId: given.byId ?? context.actorId }
  const ask = await prepareRevisedAsk(insideOf(tools), setter, record, 'quiet')
  if (ask.to === null && !(await heardInPortal(tx, setter.tenantId, record, now))) return
  await withdrawPriceAsks(tools, setter, record, askedAnew(ask.locale))
  await askPriceInCommand(tools, setter, record, ask)
  auditGiven(tools, record, newId(), given.lines, ask.requestId, null)
}

/** The changed order's question, in the name of who changed it: the answer comes to them. One that is asked already stays. Its id; null: none was asked now. */
async function askChangedInCommand(tools: CommandTools, context: OfficeContext, record: PriceRecord): Promise<string | null> {
  const newest = await tools.tx.salesOrderAmendment.findFirst({ where: { orderId: record.id }, orderBy: { revision: 'desc' }, select: { createdById: true } })
  const asker: OfficeContext = { ...context, actorId: newest?.createdById ?? context.actorId }
  return (await askRevisedInCommand(tools, asker, record.id, await prepareRevisedAsk(insideOf(tools), asker, record, 'quiet')))?.requestId ?? null
}
const insideOf = ({ tx }: CommandTools): CommandCaller => ({ withClient: (run: (client: typeof tx) => unknown) => run(tx) }) as unknown as CommandCaller

/**
 * THE SUM A SECOND PERSON SAYS YES TO IS ANOTHER ONE NOW: the lines or the prices of an order that goes on changed. A question still open is asked
 * anew on the sum of today (their yes is never for a sum they did not see), so is a price they refused once it is another one. With no question
 * open, they are asked when the rule holds now and did not before, or what it looks at is more than it was (a higher sum, a bigger discount) and
 * more than they said yes to. Nobody is asked about the sum of today, or who decides has set it themselves: what waited goes out.
 */
export async function yesOnNewSumInCommand(tools: CommandTools, orderId: string, change: { readonly priceMoved: boolean; readonly was: OrderBefore }): Promise<void> {
  const { tx } = tools
  const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true, companyId: true } })
  if (!order || !GOES_ON(order.status)) return
  const task = await priceTaskOf(tx, orderId)
  const root = task?.recordId ?? orderId
  if (task?.status === 'PENDING') {
    const open = await tx.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: root, status: 'PENDING' }, select: { kind: true, recordType: true, recordId: true, preview: true, fingerprint: true } })
    if (open && (await recheck(tx, open)).state === 'CURRENT') return
  } else if (task !== null && task.status !== 'APPROVED' && !change.priceMoved) return
  const shape = await wholeShapeOf(tx, root)
  const rule = await planOrderApproval(tools, { companyId: order.companyId, shape })
  if (task === null || task.status === 'APPROVED') {
    if (!rule.waits) return
    const before = await wholeShapeOf(tx, root, change.was)
    const heldBefore = (await planOrderApproval(tools, { companyId: order.companyId, shape: before })).waits
    if (heldBefore && !asksMoreThan(rule.fields, salesOrderFacts(before), salesOrderFacts(shape))) return
    if (task !== null && saidYesTo(task.preview, rule.fields, shape)) return
  }
  await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: root, byId: tools.context.audience === 'office' ? tools.context.actorId : null, words: ASKED_ANEW })
  const asked = await askOrderApproval(tools, root, rule, { goesOn: true })
  if (asked === null && task !== null && task.status !== 'APPROVED') await afterPriceYesInCommand(tools, root, null, orderId)
}
/** They said yes to this, or to more: what the rules ask about, as they saw it in the request. */
const saidYesTo = (preview: unknown, fields: readonly string[], now: OrderShape): boolean => {
  const facts = (preview as { readonly facts?: unknown } | null)?.facts
  if (!Array.isArray(facts)) return false
  const seen = Object.fromEntries((facts as readonly { readonly field?: unknown; readonly value?: unknown }[]).map((fact) => [String(fact.field), fact.value])) as ReturnType<typeof salesOrderFacts>
  return !asksMoreThan(fields, seen, salesOrderFacts(now))
}
