import type { CommandTools, CommandTx } from '../../core/command'
import { restOnGoodsInvoiceInCommand } from '../sales/deposits/deposits'
import { allGoodsLeft, depositPlacesOf, goodsInvoicedOf } from './deposit-waiting'
import { lockAll } from './locks'

interface OrderOf {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
}

/** What stops asking: these requests, and the steps of the plan nobody asked for yet (`beforeShipping`: "pay before shipping" too). */
export interface AdvancesOnInvoice {
  readonly requestIds: readonly string[]
  readonly bare: number
  readonly beforeShipping: boolean
}

/**
 * The advances of an order that its invoices ask for: once all its goods are invoiced, what a deposit still asks for is on that invoice, so it
 * stops asking (else the customer is asked twice). One with money on it that is on no invoice yet keeps asking: that money is placed, or given
 * back, first. "Pay before shipping" also holds the goods: it stops only when they are gone, or when nothing is open any more.
 * `among`: only these requests; `settled`: what still lies on them is on their own invoices (./deposit-free.ts has just taken off the rest). Null: nothing stops.
 */
export async function advancesOnInvoice(db: CommandTx, order: OrderOf, among: readonly string[] | null = null, settled = false): Promise<AdvancesOnInvoice | null> {
  const open = await db.depositRequest.findMany({ where: { orderId: order.id, status: 'OPEN', ...(among === null ? {} : { id: { in: [...among] } }) }, select: { id: true, fiscalDocument: true }, orderBy: { id: 'asc' } })
  const steps = await db.salesOrderMilestone.findMany({ where: { orderId: order.id, status: 'OPEN', kind: { in: ['DEPOSIT', 'BEFORE_SHIPPING'] } }, select: { kind: true, depositRequestId: true } })
  if (open.length === 0 && (among !== null || steps.length === 0)) return null
  const goods = await goodsInvoicedOf(db, { orderId: order.id, companyId: order.companyId, partyId: order.partyId })
  if (goods?.stillToInvoice !== 0) return null
  const paid = goods.refused !== true && goods.open.every((left) => left === 0)
  const beforeShipping = paid || (await allGoodsLeft(db, order.id))
  const holds = new Set(beforeShipping ? [] : steps.flatMap((step) => (step.kind === 'BEFORE_SHIPPING' && step.depositRequestId ? [step.depositRequestId] : [])))
  const requestIds: string[] = []
  for (const request of open.filter((row) => !holds.has(row.id))) {
    const lies = (await db.paymentAllocation.aggregate({ where: { depositRequestId: request.id }, _sum: { amount: true } }))._sum.amount ?? 0
    if (settled || lies === 0 || (request.fiscalDocument === 'TD02' && (await depositPlacesOf(db, request.id)).length === 0)) requestIds.push(request.id)
  }
  const bare = steps.filter((step) => step.depositRequestId === null && (beforeShipping || step.kind === 'DEPOSIT')).length
  return requestIds.length === 0 && (among !== null || bare === 0) ? null : { requestIds, bare, beforeShipping }
}

/** Inside a command that holds these deposits' money locks: those the invoice of their goods asks for stop asking. */
export async function letTheInvoiceAsk(tools: CommandTools, requestIds: readonly string[], settled = false): Promise<string[]> {
  const { tx } = tools
  const orders = await tx.salesOrder.findMany({ where: { depositRequests: { some: { id: { in: [...requestIds] }, status: 'OPEN' } } }, select: { id: true, companyId: true, partyId: true }, orderBy: { id: 'asc' } })
  const done: string[] = []
  for (const order of orders) {
    const free = await advancesOnInvoice(tx, order, requestIds, settled)
    if (free) done.push(...(await restOnGoodsInvoiceInCommand(tools, order.id, free.requestIds, free.beforeShipping)))
  }
  return done
}

/** The same for a whole order: every advance of it, also a step nobody asked for yet. Null: nothing changed. */
export async function letTheInvoiceAskForOrder(tools: CommandTools, order: OrderOf): Promise<string[] | null> {
  const { tx } = tools
  const ids = (await tx.depositRequest.findMany({ where: { orderId: order.id, status: 'OPEN' }, select: { id: true }, orderBy: { id: 'asc' } })).map((row) => row.id)
  await lockAll(tx, tools.context, 'deposit', ids)
  const free = await advancesOnInvoice(tx, order)
  return free ? restOnGoodsInvoiceInCommand(tools, order.id, free.requestIds, free.beforeShipping) : null
}
