import type { CommandTools } from '../../core/command'
import { restOnGoodsInvoiceInCommand } from '../sales/deposits/deposits'
import { depositPlacesOf, goodsInvoicedOf } from './deposit-waiting'
import { lockAll } from './locks'

/**
 * Inside a command that holds these deposits' money locks: once all goods of their order are invoiced, what they still ask for is on that
 * invoice, so they stop asking (else the customer is asked twice). One with money on it that is on no invoice yet keeps asking: that money
 * is placed, or given back, first.
 */
export async function letTheInvoiceAsk(tools: CommandTools, requestIds: readonly string[]): Promise<string[]> {
  const { tx } = tools
  const open = await tx.depositRequest.findMany({ where: { id: { in: [...requestIds] }, status: 'OPEN', orderId: { not: null } }, select: { id: true, orderId: true, companyId: true, partyId: true, fiscalDocument: true }, orderBy: { id: 'asc' } })
  const done: string[] = []
  for (const orderId of [...new Set(open.map((row) => row.orderId!))].sort()) {
    const own = open.filter((row) => row.orderId === orderId)
    if ((await goodsInvoicedOf(tx, own[0]!))?.stillToInvoice !== 0) continue
    const free: string[] = []
    for (const request of own) {
      const lies = (await tx.paymentAllocation.aggregate({ where: { depositRequestId: request.id }, _sum: { amount: true } }))._sum.amount ?? 0
      if (lies === 0 || (request.fiscalDocument === 'TD02' && (await depositPlacesOf(tx, request.id)).length === 0)) free.push(request.id)
    }
    if (free.length > 0) done.push(...(await restOnGoodsInvoiceInCommand(tools, orderId, free)))
  }
  return done
}

/** The same for a whole order right after an invoice of its goods: every advance of it, also a step nobody asked for yet. Null: nothing changed. */
export async function letTheInvoiceAskForOrder(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }): Promise<string[] | null> {
  const { tx } = tools
  const ids = (await tx.depositRequest.findMany({ where: { orderId: order.id, status: 'OPEN' }, select: { id: true }, orderBy: { id: 'asc' } })).map((row) => row.id)
  await lockAll(tx, tools.context, 'deposit', ids)
  const done = await letTheInvoiceAsk(tools, ids)
  const bare = await tx.salesOrderMilestone.count({ where: { orderId: order.id, status: 'OPEN', kind: { in: ['DEPOSIT', 'BEFORE_SHIPPING'] }, depositRequestId: null } })
  if (bare > 0 && (await goodsInvoicedOf(tx, { orderId: order.id, companyId: order.companyId, partyId: order.partyId }))?.stillToInvoice === 0) await restOnGoodsInvoiceInCommand(tools, order.id, [])
  else if (done.length === 0) return null
  return done
}
