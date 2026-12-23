import { businessDate } from '@nexus/factory-domain/core/time'
import { waitingDepositMoney, type WaitingDepositMoney } from '@nexus/factory-domain/invoicing/deposit'
import type { CommandTx } from '../../core/command'
import { companiesAbroad } from '../invoicing/abroad'
// An order's shipments through their lines.
import { shipmentsOfOrderWhere } from '../shipping/shipments/orders-of'

/** When the order's first goods left (any shipment made for it or carrying its garments), or null. */
export async function goodsLeftAt(db: CommandTx, orderId: string | null): Promise<{ readonly at: Date; readonly on: string } | null> {
  if (!orderId) return null
  const first = await db.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(orderId), shippedAt: { not: null } }, orderBy: { shippedAt: 'asc' }, select: { shippedAt: true } })
  return first?.shippedAt ? { at: first.shippedAt, on: businessDate(first.shippedAt) } : null
}

/** A deposit request whose money waits for its own invoice. */
export interface WaitingDeposit {
  readonly depositRequestId: string
  readonly orderId: string
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly money: readonly WaitingDepositMoney[]
  /** A person drafts its invoice: theirs goes. */
  readonly drafted: boolean
}

/** The money of these orders' deposits that has no invoice of its own yet and one is due for it. Read only. */
export async function waitingDepositsOf(db: CommandTx, orderIds: readonly string[]): Promise<WaitingDeposit[]> {
  if (orderIds.length === 0) return []
  const requests = await db.depositRequest.findMany({
    where: { orderId: { in: [...orderIds] }, fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, orderId: true, companyId: true, partyId: true, currency: true, fiscalDocument: true, fiscalRule: true },
    orderBy: { id: 'asc' },
  })
  // A company outside Italy makes no deposit invoice, whatever its request said when it was asked: nothing waits for one.
  const abroad = await companiesAbroad(db, requests.map((request) => request.companyId))
  const waiting: WaitingDeposit[] = []
  for (const request of requests) {
    if (abroad.has(request.companyId)) continue
    const rows = await db.paymentAllocation.findMany({ where: { depositRequestId: request.id }, select: { paymentId: true, amount: true, payment: { select: { receivedOn: true, createdAt: true } } } })
    const payments = new Map<string, { paymentId: string; paidOn: string; writtenAt: Date; amount: number }>()
    for (const row of rows) {
      const known = payments.get(row.paymentId)
      payments.set(row.paymentId, { paymentId: row.paymentId, paidOn: row.payment.receivedOn.toISOString().slice(0, 10), writtenAt: row.payment.createdAt, amount: (known?.amount ?? 0) + row.amount })
    }
    if (payments.size === 0) continue
    const money = waitingDepositMoney(
      {
        fiscalDocument: request.fiscalDocument,
        fiscalRule: request.fiscalRule,
        payments: [...payments.values()],
        invoicedOnce: (await db.invoice.aggregate({ where: { depositRequestId: request.id, docType: 'TD02', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0,
        goodsLeftAt: await goodsLeftAt(db, request.orderId),
      },
    )
    if (money.length === 0) continue
    waiting.push({
      depositRequestId: request.id,
      orderId: request.orderId!,
      companyId: request.companyId,
      partyId: request.partyId,
      currency: request.currency,
      money,
      drafted: (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0,
    })
  }
  return waiting
}
