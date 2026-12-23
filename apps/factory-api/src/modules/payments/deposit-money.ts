import type { CarryAllocation } from '@nexus/factory-domain/payments/deposit-carry'
import { companiesAbroad } from '../invoicing/abroad'
import { depositPlacesOf, notOntoOf } from './deposit-waiting'
import type { Reader } from './store'

/**
 * What lies on deposits and may go onto an invoice of their goods, read only: for the open items, the mails, the ladder, the paper and the
 * command that moves it (deposit-carry.ts). It imports no command and no settlement: those read this, never the other way round.
 */

/** The request's live allocations (above 0, not reversed), oldest first. */
export async function liveRequestAllocations(db: Reader, depositRequestId: string): Promise<CarryAllocation[]> {
  const rows = await db.paymentAllocation.findMany({ where: { depositRequestId }, select: { id: true, paymentId: true, amount: true, reversalOfId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const reversed = new Set(rows.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  return rows.filter((row) => row.amount > 0 && !reversed.has(row.id)).map((row) => ({ id: row.id, paymentId: row.paymentId, amount: row.amount }))
}

/**
 * What of a deposit may be placed on an invoice of its goods: all of one that never has an invoice of its own (NONE); of one that has
 * (TD02) only the money no invoice of its own is due for, because the goods left or were invoiced before it.
 */
export async function movable(db: Reader, request: { readonly id: string; readonly fiscalDocument: string }): Promise<CarryAllocation[]> {
  const live = await liveRequestAllocations(db, request.id)
  if (request.fiscalDocument === 'NONE') return live
  // A person drafts its invoice: theirs goes, or they delete it.
  if (live.length === 0 || (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0) return []
  const free = (await depositPlacesOf(db, request.id)).filter((place) => place.goes !== 'OWN_INVOICE')
  return live.flatMap((row) => {
    const amount = free.reduce((sum, place) => sum + (place.allocationId === row.id ? place.amount : 0), 0)
    return amount > 0 ? [{ ...row, amount, holds: row.amount }] : []
  })
}

/**
 * For the open items, the mails and the ladder: per order, the money its deposits hold that belongs on an invoice of the goods and is not there
 * yet, per request (`notOnto`: the invoices a person took it off again): a PAID deposit without an invoice of its own (NONE), and money that came after the goods left or were invoiced.
 */
export async function depositsToCarry(db: Reader, orderIds: readonly string[]): Promise<Map<string, { depositRequestId: string; amount: number; ownInvoice: boolean; notOnto: ReadonlySet<string> }[]>> {
  const out = new Map<string, { depositRequestId: string; amount: number; ownInvoice: boolean; notOnto: ReadonlySet<string> }[]>()
  if (orderIds.length === 0) return out
  const requests = await db.depositRequest.findMany({
    where: { orderId: { in: [...new Set(orderIds)] }, status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, orderId: true, fiscalDocument: true, companyId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (requests.length === 0) return out
  // From outside Italy no deposit has an invoice of its own, whatever its request said when it was asked: no step comes for it later.
  const abroad = await companiesAbroad(db, requests.map((request) => request.companyId))
  const ids = requests.map((request) => request.id)
  const sums = await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: ids } }, _sum: { amount: true } })
  const invoiced = await db.invoice.findMany({ where: { depositRequestId: { in: ids }, docType: 'TD02', status: { not: 'DRAFT' } }, select: { depositRequestId: true, grossTotal: true, credits: { where: { docType: 'TD04', status: { not: 'DRAFT' } }, select: { grossTotal: true } } } })
  for (const request of requests) {
    const held = sums.find((entry) => entry.depositRequestId === request.id)?._sum.amount ?? 0
    const asked = request.fiscalDocument === 'TD02'
    const ownInvoice = asked && !abroad.has(request.companyId)
    // Most deposits have their own invoice for all their money: nothing more is read for them.
    if (held <= invoiced.filter((entry) => entry.depositRequestId === request.id).reduce((sum, entry) => sum + entry.grossTotal - entry.credits.reduce((notes, note) => notes + note.grossTotal, 0), 0)) continue
    const amount = asked ? (await movable(db, request)).reduce((sum, row) => sum + row.amount, 0) : held
    if (amount > 0) out.set(request.orderId!, [...(out.get(request.orderId!) ?? []), { depositRequestId: request.id, amount, ownInvoice, notOnto: await notOntoOf(db, request.id) }])
  }
  return out
}
