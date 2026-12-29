import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { aheadOf, planAheadTakenBack, planPaidAhead, PLAN_BY_HAND_ACTION } from '@nexus/factory-domain/sales/orders/money-plan'
import { ORDERS_MONEY_PLAN } from '@nexus/factory-domain/sales/orders/permissions'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTools } from '../../../core/command'
import { lockAll } from '../../payments/locks'
import { applyInCommand, plannerFactsOf, refused } from './money-plan'
import { ORDER_COLUMNS, lockOrder, readOrder, type OrderRow, type Reader } from './store'

/**
 * Money that comes in for an order while no paper asks for it: the customer paid ahead, and nobody had asked for a deposit. It becomes the order's
 * deposit in the command that writes the money down: a step as a person adds it on the order's Money tab (./money-plan.ts), taken out of the
 * greatest open one, or of what falls due with the invoice, asked and paid at once. So the order says it, production does not wait for it, and its invoice follows the one rule of
 * every deposit. Who writes money down and may change what an order asks may say so; taken back, the step it was taken out of asks again.
 */

const mayPlan = (actor: Actor, scope: { readonly companyId: string; readonly partyId: string }): boolean => can(actor, ORDERS_MONEY_PLAN, scope) && heldGrains(actor).has('price')

/** So many orders are looked at: the newest ones. */
const LOOKED_AT = 40

/** The orders of a customer that can take money nobody asked for, the newest first, and how much of it. */
export async function aheadOrdersOf(db: Reader, actor: Actor, scope: { readonly companyId: string; readonly partyId: string }, now: Date) {
  if (!mayPlan(actor, scope)) return []
  const live = await db.salesOrder.findMany({
    where: { ...scope, status: { in: ['CONFIRMED', 'IN_PRODUCTION', 'READY'] }, milestones: { none: { kind: 'DEPOSIT', status: { in: ['OPEN', 'PAID'] } } } },
    select: ORDER_COLUMNS,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LOOKED_AT,
  })
  const invoiced = await invoicedOf(db, live.map((order) => order.id))
  const orders: { id: string; number: string; reference: string | null; currency: string; upTo: ReturnType<typeof asMoney<'price', number>> }[] = []
  for (const order of live) {
    if (invoiced.has(order.id)) continue
    const ahead = aheadOf((await plannerFactsOf(db, order as OrderRow, now)).facts)
    if (ahead) orders.push({ id: order.id, number: order.number, reference: order.customerRef, currency: order.currency, upTo: asMoney('price', ahead.upTo) })
  }
  return orders
}

/** The orders whose goods stand on an invoice already: it asks for the money, a deposit would ask twice. */
async function invoicedOf(db: Reader, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (orderIds.length === 0) return new Set()
  const ids = [...orderIds]
  const invoices = await db.invoice.findMany({
    where: { docType: { in: ['TD01', 'TD24'] }, OR: [{ salesOrderId: { in: ids } }, { lines: { some: { salesOrderLine: { orderId: { in: ids } } } } }] },
    select: { salesOrderId: true, lines: { select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  return new Set(invoices.flatMap((invoice) => [invoice.salesOrderId, ...invoice.lines.map((line) => line.salesOrderLine?.orderId ?? null)]).filter((id): id is string => id !== null))
}

const notNow = (message: string): DomainError => new DomainError('conflict', message, [{ path: 'refusal/ORDER_TAKES_NONE', message }])

/**
 * Inside the command that wrote the payment down, before it is placed: the order asks for this money as its deposit; answers the request. The money
 * locks come first, those of the papers the same payment goes on too (`alsoOn`), then the order's row, as every hand on an order's plan takes them.
 */
export async function askPaidAheadInCommand(
  tools: CommandTools,
  actor: Actor,
  input: { readonly orderId: string; readonly amount: number; readonly paymentId: string; readonly companyId: string; readonly partyId: string; readonly currency: string; readonly alsoOn: { readonly requests: readonly string[]; readonly invoices: readonly string[] } },
): Promise<string> {
  const { tx, now } = tools
  const seen = isUuid(input.orderId) ? await readOrder(tx, input.orderId) : null
  if (!seen || seen.companyId !== input.companyId || seen.partyId !== input.partyId || !mayPlan(actor, input)) throw new NotFoundError('Order not found.')
  const open = await tx.depositRequest.findMany({ where: { OR: [{ orderId: seen.id }, ...(seen.quoteVersionId ? [{ quoteVersionId: seen.quoteVersionId }] : [])], status: 'OPEN' }, select: { id: true } })
  await lockAll(tx, tools.context, 'deposit', [...open.map((row) => row.id), ...input.alsoOn.requests])
  await lockAll(tx, tools.context, 'invoice', input.alsoOn.invoices)
  await lockOrder(tx, seen.id)
  const order = (await readOrder(tx, seen.id))!
  const read = await plannerFactsOf(tx, order, now)
  if (!aheadOf(read.facts) || order.currency !== input.currency || (await invoicedOf(tx, [order.id])).has(order.id)) throw notNow(`Order ${order.number} takes no deposit now: it asks for one already, or its goods left or are invoiced. Look again.`)
  const outcome = planPaidAhead(read.facts, input.amount)
  if (!outcome.ok) throw outcome.refusal === 'BELOW_ZERO' ? notNow(`Order ${order.number} asks for less than this money. Look again.`) : refused(outcome.refusal)
  const { depositRequestIds } = await applyInCommand(tools, order, read, outcome.plan, { act: 'ADD_STEP' }, 'The customer paid ahead.', null, { paymentId: input.paymentId })
  return depositRequestIds[0]!
}

/**
 * Inside the command that takes a payment back, its places reversed: what it had asked by itself is not asked any more, and the step it was taken
 * out of asks again. A plan somebody changed since stays as it is. `askedBy` is read before the money locks (its requests are locked with them).
 */
export async function askedByPayment(db: Reader, paymentId: string, requestIds: readonly string[]): Promise<{ readonly orderId: string; readonly requestId: string; readonly depositId: string; readonly otherId: string | null } | null> {
  const orders = requestIds.length === 0 ? [] : await db.depositRequest.findMany({ where: { id: { in: [...requestIds] }, orderId: { not: null } }, select: { orderId: true } })
  if (orders.length === 0) return null
  const row = await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: { in: orders.map((order) => order.orderId!) }, action: PLAN_BY_HAND_ACTION, after: { path: ['paymentId'], equals: paymentId } }, orderBy: { at: 'desc' }, select: { recordId: true, after: true } })
  // The deposit is the first step it made; the second is the one it was taken out of.
  const after = row?.after as { depositRequestIds?: string[]; milestoneIds?: string[] } | null | undefined
  const [requestId, [depositId, otherId] = []] = [after?.depositRequestIds?.[0], after?.milestoneIds]
  return row?.recordId && requestId && depositId ? { orderId: row.recordId, requestId, depositId, otherId: otherId ?? null } : null
}

export async function unaskPaidAheadInCommand(tools: CommandTools, asked: NonNullable<Awaited<ReturnType<typeof askedByPayment>>>, reason: string): Promise<void> {
  await lockOrder(tools.tx, asked.orderId)
  const order = (await readOrder(tools.tx, asked.orderId))!
  const read = await plannerFactsOf(tools.tx, order, tools.now)
  const outcome = planAheadTakenBack(read.facts, asked)
  if (outcome?.ok) await applyInCommand(tools, order, read, outcome.plan, { act: 'REMOVE_STEP' }, reason, null)
}
