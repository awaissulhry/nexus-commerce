import { newId } from '@nexus/factory-domain/core/ids'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { salesOrderFacts, type OrderShape } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { recheck, withdrawPending } from '../../../platform/approvals/engine'
import { askOrderApproval, planOrderApproval, priceTaskOf, priceWholeOf, wholeShapeOf } from '../orders-depth/approval'
import { prepareRevisedAsk } from '../orders/ask-revised'
import { ASKED_ANEW, depositAfterYesInCommand } from '../orders/first-price'
import { askedAnew, askPriceInCommand, heardInPortal, withdrawPriceAsks } from './ask'
import { givenForLines, priceFactsOf, priceRecordOf } from './facts'
import { auditGiven } from './write'

const GOES_ON = (status: string): boolean => !['PENDING_APPROVAL', 'CANCELLED', 'CLOSED'].includes(status)

/**
 * THE SECOND PERSON SAID YES to a price of an order that went on meanwhile (in their own command): what waited for it goes out now, for the order
 * and every part split off it since — the deposit, and the question to the customer, when who set the price wanted it asked. The customer reads
 * the prices as they stand today: typed again since, that newer price asks by itself. A no sends nothing out: who set the price is told, and sets
 * another one. `but`: the order of it whose price is set right now, which asks by itself.
 */
export async function afterPriceYesInCommand(tools: CommandTools, orderId: string, but: string | null = null): Promise<void> {
  if (tools.context.audience !== 'office') return
  const context = tools.context as OfficeContext
  for (const id of await priceWholeOf(tools.tx, orderId)) if (id !== but) await pricesGoOutInCommand(tools, context, id)
}

async function pricesGoOutInCommand(tools: CommandTools, context: OfficeContext, orderId: string): Promise<void> {
  const { tx, now } = tools
  const record = await priceRecordOf(tx, 'ORDER', orderId)
  if (!record || !GOES_ON(record.status)) return
  await depositAfterYesInCommand(tools, orderId)
  const given = await givenForLines(tx, record)
  if (!given?.askAfterYes || given.lines.length === 0) return
  const facts = await priceFactsOf(tx, record, now, { holds: false })
  if (!facts.lines.every((line) => given.lines.some((one) => one.lineId === line.lineId && samePrice(one.price, line.price)))) return
  // Asked in the name of who set the price: the answer comes to them.
  const setter: OfficeContext = { ...context, actorId: given.byId ?? context.actorId }
  const inside = { withClient: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as CommandCaller
  const ask = await prepareRevisedAsk(inside, setter, record, 'quiet')
  if (ask.to === null && !(await heardInPortal(tx, setter.tenantId, record, now))) return
  await withdrawPriceAsks(tools, setter, record, askedAnew(ask.locale))
  await askPriceInCommand(tools, setter, record, ask)
  auditGiven(tools, record, newId(), given.lines, ask.requestId, null)
}

/**
 * THE SUM A SECOND PERSON SAYS YES TO IS ANOTHER ONE NOW: the lines or the prices of an order that goes on changed. A question still open is asked
 * anew on the sum of today (their yes is never for a sum they did not see), so is a price they refused once it is another one, and a price that
 * went up over what they said yes to. Nobody is asked about the sum of today, or who decides has set it themselves: what waited goes out.
 */
export async function yesOnNewSumInCommand(tools: CommandTools, orderId: string, change: { readonly priceMoved: boolean; readonly wentUp: boolean }): Promise<void> {
  const { tx } = tools
  const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true, companyId: true } })
  if (!order || !GOES_ON(order.status)) return
  const task = await priceTaskOf(tx, orderId)
  const root = task?.recordId ?? orderId
  if (task?.status === 'PENDING') {
    const open = await tx.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: root, status: 'PENDING' }, select: { kind: true, recordType: true, recordId: true, preview: true, fingerprint: true } })
    if (open && (await recheck(tx, open)).state === 'CURRENT') return
  } else if (task === null || task.status === 'APPROVED' ? !change.wentUp : !change.priceMoved) return
  const shape = await wholeShapeOf(tx, root)
  const rule = await planOrderApproval(tools, { companyId: order.companyId, shape })
  if (task?.status === 'APPROVED' && saidYesTo(task.preview, shape)) return
  await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: root, byId: tools.context.audience === 'office' ? tools.context.actorId : null, words: ASKED_ANEW })
  const asked = await askOrderApproval(tools, root, rule, { goesOn: true })
  if (asked === null && task !== null && task.status !== 'APPROVED') await afterPriceYesInCommand(tools, root)
}
/** They said yes to this sum, or to a higher one: the sum as they saw it, in the request. */
const saidYesTo = (preview: unknown, now: OrderShape): boolean => {
  const facts = (preview as { readonly facts?: unknown } | null)?.facts
  const seen = (Array.isArray(facts) ? (facts as readonly { readonly field?: unknown; readonly value?: unknown }[]) : []).find((fact) => fact.field === 'orderValue')?.value
  return seen !== undefined && Number(seen) >= Number(salesOrderFacts(now).orderValue)
}
