import type { Prisma } from '@nexus/factory-db'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { asMoney, markMoney, money } from '@nexus/factory-domain/money/marked'
import { depositFreePlan, FREE_STOP_WORDS } from '@nexus/factory-domain/payments/deposit-free'
import { PAYMENTS_RECORD, PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { z } from 'zod'
import { command, type CommandCaller, type CommandTx } from '../../core/command'
import { ordersOfRequests, settleOrders } from '../invoicing/from-shipment/settlement'
import { reopenDepositInCommand } from '../sales/deposits/deposits'
import { letTheInvoiceAsk } from './deposit-asked'
import { liveRequestAllocations } from './deposit-money'
import { depositPlacesOf, goodsInvoicedOf, notOntoOf, orderInvoicesOpen } from './deposit-waiting'
import { lockAll, lockMoney } from './locks'
import { assertMay, officeContextOf } from './store'

/**
 * Money on a deposit that no invoice of its order takes any more, freed by a person (the rule: factory-domain payments/deposit-free).
 *
 *   POST /payments/deposit-requests/:depositRequestId/free   payments.record (on the request's company AND customer): ONE command. The money
 *        locks in the carry's order (payments, request, the goods' invoices), everything read again under them. A paid deposit opens first
 *        (money only comes off an open one); each row that holds free money is taken back whole, and what the deposit's own invoices say is put
 *        on it again as a plain row: it was not moved anywhere, so it names no carry, and it is no new money, so no event says it was paid. Then
 *        the deposit stops asking: its goods are invoiced and paid. If it would ask again, nothing is written.
 *
 * There is no way back onto the same deposit (it asks for nothing any more). The money has no place, like any other that came in: given back
 * (Payments, Refunds) or put on another bill. The page says so before the press.
 *
 * The rows of the page Invoices (invoicing/work) come from the same plan: what is shown can be freed.
 */
export const freeDepositContract = defineContract({
  params: input({ depositRequestId: id() }),
  body: input({ note: z.string().trim().max(500).nullish() }),
  response: { 200: output({ depositRequestId: id(), orderId: id(), amount: money.price(z.number().int()), currency: z.string(), payments: z.array(output({ paymentId: id(), amount: money.price(z.number().int()) })) }) },
})

const REQUEST = { id: true, companyId: true, partyId: true, status: true, fiscalDocument: true, orderId: true, currency: true, order: { select: { id: true, number: true } } } as const
type RequestRow = Prisma.DepositRequestGetPayload<{ select: typeof REQUEST }>

async function planOf(db: CommandTx, request: RequestRow) {
  return depositFreePlan({
    status: request.status,
    fiscalDocument: request.fiscalDocument,
    hasOrder: request.orderId !== null,
    drafted: (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0,
    lies: await liveRequestAllocations(db, request.id),
    places: await depositPlacesOf(db, request.id),
    goods: await goodsInvoicedOf(db, request, await notOntoOf(db, request.id)),
  })
}

const stopped = (stop: keyof typeof FREE_STOP_WORDS): never => {
  const words = FREE_STOP_WORDS[stop]
  throw new DomainError('conflict', words.en, [{ path: `free/${stop}`, message: words.en, words }], words)
}

export async function freeDeposit(caller: CommandCaller, depositRequestId: string, body: { readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = isUuid(depositRequestId) ? await caller.withClient((client) => client.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true } })) : null
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_RECORD, seen, 'Deposit request')
  const { result } = await command(caller, { name: 'payments.freeDeposit', idempotencyKey, input: { depositRequestId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const paymentIds = (await tx.paymentAllocation.findMany({ where: { depositRequestId }, select: { paymentId: true }, distinct: ['paymentId'] })).map((row) => row.paymentId)
    await lockAll(tx, tools.context, 'payment', paymentIds)
    await lockMoney(tx, tools.context, 'deposit', depositRequestId)
    const request = await tx.depositRequest.findUniqueOrThrow({ where: { id: depositRequestId }, select: REQUEST })
    if (request.orderId) await lockAll(tx, tools.context, 'invoice', (await orderInvoicesOpen(tx, { companyId: request.companyId, partyId: request.partyId, orderId: request.orderId })).map((invoice) => invoice.id))
    const plan = await planOf(tx, request)
    if (plan.stop) return stopped(plan.stop)

    const note = body.note?.trim() || `Freed: no invoice of order ${request.order!.number} takes this money.`
    await reopenDepositInCommand(tools, request.id, note)
    for (const step of plan.steps) {
      const row = { companyId: request.companyId, partyId: request.partyId, paymentId: step.paymentId, depositRequestId: request.id, note, createdAt: now, createdById: context.actorId }
      const reversalId = newId()
      await tx.paymentAllocation.create({ data: { ...row, id: reversalId, amount: -step.holds, reversalOfId: step.allocationId }, select: { id: true } })
      tools.emit({ type: 'payment.allocation_reversed', subject: step.paymentId, companyId: request.companyId, payload: { paymentId: step.paymentId, allocationId: reversalId, reversalOfId: step.allocationId, target: 'DEPOSIT_REQUEST', targetId: request.id, partyId: request.partyId } })
      const stays = step.holds - step.free
      const staysId = stays > 0 ? newId() : null
      if (staysId) await tx.paymentAllocation.create({ data: { ...row, id: staysId, amount: stays }, select: { id: true } })
      tools.audit({ action: 'payments.freeDeposit', recordType: 'PaymentAllocation', recordId: reversalId, companyId: request.companyId, after: { paymentId: step.paymentId, depositRequestId: request.id, orderId: request.orderId, reversalOfId: step.allocationId, free: markMoney('price', step.free), stays: markMoney('price', stays), staysId }, reason: note })
    }
    // Its goods are invoiced: it stops asking. One that would ask again (the customer paid it once) is not freed.
    if (!(await letTheInvoiceAsk(tools, [request.id], true)).includes(request.id)) return stopped('ASKED_BEFORE_SHIPPING')
    await settleOrders(tools, await ordersOfRequests(tx, [request.id]))
    return {
      depositRequestId: request.id,
      orderId: request.orderId!,
      amount: asMoney('price', plan.amount),
      currency: request.currency,
      payments: [...new Set(plan.steps.map((step) => step.paymentId))].map((paymentId) => ({ paymentId, amount: asMoney('price', plan.steps.reduce((sum, step) => sum + (step.paymentId === paymentId ? step.free : 0), 0)) })),
    }
  })
  return result
}

export interface FreeMoney {
  readonly depositRequestId: string
  readonly companyId: string
  readonly partyId: string
  readonly order: { readonly id: string; readonly number: string }
  readonly currency: string
  readonly amount: number
}

/** The deposits that hold money no invoice takes, the oldest first. `where`: which the reader may see. Read only. */
export async function freeMoneyOf(db: CommandTx, where: Prisma.DepositRequestWhereInput): Promise<FreeMoney[]> {
  // First by the sums alone: a deposit whose own invoices say all its money leaves here (nearly every one).
  const held = await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequest: { AND: [where, { orderId: { not: null }, status: { in: ['OPEN', 'PAID'] } }] } }, _sum: { amount: true } })
  const ids = held.flatMap((row) => (row.depositRequestId && (row._sum.amount ?? 0) > 0 ? [row.depositRequestId] : []))
  if (ids.length === 0) return []
  const own = await db.invoice.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: ids }, docType: 'TD02', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } })
  const open = ids.filter((requestId) => (held.find((row) => row.depositRequestId === requestId)?._sum.amount ?? 0) > (own.find((row) => row.depositRequestId === requestId)?._sum.grossTotal ?? 0))
  if (open.length === 0) return []
  const requests = await db.depositRequest.findMany({ where: { id: { in: open } }, select: REQUEST, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  // Then by the goods: while no invoice of the order has its number, the next one takes the money. (One company may hold hundreds of such deposits.)
  const orderIds = [...new Set(requests.map((request) => request.orderId!))]
  const invoiced = await db.invoice.findMany({
    where: { docType: { in: ['TD01', 'TD24'] }, status: { not: 'DRAFT' }, OR: [{ salesOrderId: { in: orderIds } }, { lines: { some: { salesOrderLine: { orderId: { in: orderIds } } } } }] },
    select: { salesOrderId: true, lines: { where: { salesOrderLine: { orderId: { in: orderIds } } }, select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  const begun = new Set(invoiced.flatMap((invoice) => [invoice.salesOrderId, ...invoice.lines.map((line) => line.salesOrderLine!.orderId)]))
  const out: FreeMoney[] = []
  for (const request of requests) {
    if (!begun.has(request.orderId)) continue
    const plan = await planOf(db, request)
    if (plan.stop === null && plan.amount > 0) out.push({ depositRequestId: request.id, companyId: request.companyId, partyId: request.partyId, order: request.order!, currency: request.currency, amount: plan.amount })
  }
  return out
}
