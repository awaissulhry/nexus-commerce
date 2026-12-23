import type { Prisma } from '@nexus/factory-db'
import { can, holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { tileWhere, weekEnd } from '../../payables/invoices'
import { unplacedPayments } from '../../payments/matching/unapplied'
import { payableWall } from '../../payables/store'
import { openInvoices } from '../../receivables/store'
import { mayOn, officeContextOf } from '../store'

/**
 * GET /invoicing/numbers (any of its rights): the four numbers on top of Invoices and Money: what customers owe, what of it is late, what
 * came in this month, what must be paid this week. Each number is read with the right of the page behind it and is null without it: a person
 * who may not see it is not told that it is hidden. Sums per currency, never added up across currencies. Read only.
 */

const sums = <G extends 'price' | 'cost'>(grain: G, rows: Iterable<{ readonly currency: string; readonly amount: number }>) => {
  const by = new Map<string, number>()
  for (const row of rows) by.set(row.currency, (by.get(row.currency) ?? 0) + row.amount)
  return [...by.entries()].filter(([, amount]) => amount !== 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([currency, amount]) => ({ currency, amount: asMoney(grain, amount) }))
}

export async function moneyNumbers(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const today = businessDate(now)
  const company = query.companyId ? { companyId: query.companyId } : {}
  const price = holds(actor, 'money.price')
  return caller.withClient(async (db) => {
    let owed = null
    if (price && holds(actor, RECEIVABLES_VIEW)) {
      const open = (await openInvoices(db, { companyId: query.companyId ?? null, partyId: null, asOf: today })).filter((row) => mayOn(context, RECEIVABLES_VIEW, row))
      const late = open.flatMap((row) => row.instalments.filter((instalment) => instalment.open > 0 && instalment.dueDate !== null && instalment.dueDate < today).map((instalment) => ({ currency: row.currency, amount: instalment.open, partyId: row.partyId })))
      owed = {
        sums: sums('price', open.map((row) => ({ currency: row.currency, amount: row.instalments.reduce((sum, instalment) => sum + instalment.open, 0) }))),
        late: sums('price', late),
        invoices: open.length,
        lateCustomers: new Set(late.map((row) => row.partyId)).size,
      }
    }
    let cameIn = null
    if (price && holds(actor, PAYMENTS_VIEW)) {
      const from = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`)
      const rows = await db.payment.groupBy({ by: ['currency'], where: { AND: [scopeWhere(actor, PAYMENTS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.PaymentWhereInput, company, { status: 'RECEIVED', receivedOn: { gte: from } }] }, _sum: { amount: true }, _count: { _all: true } })
      cameIn = { month: today.slice(0, 7), sums: sums('price', rows.map((row) => ({ currency: row.currency, amount: row._sum.amount ?? 0 }))), payments: rows.reduce((sum, row) => sum + row._count._all, 0) }
    }
    let toPay = null
    if (holds(actor, 'money.cost') && holds(actor, PAYABLES_VIEW)) {
      const rows = await db.supplierInvoice.findMany({ where: { AND: [payableWall(actor, PAYABLES_VIEW), company, tileWhere('DUE_THIS_WEEK', now)] }, select: { currency: true, grossTotal: true, withholdingAmount: true, kind: true } })
      // A credit note of a supplier takes off; what is kept back for the tax office is not paid to the supplier.
      toPay = { by: weekEnd(now), sums: sums('cost', rows.map((row) => ({ currency: row.currency, amount: (row.kind === 'CREDIT_NOTE' ? -1 : 1) * (Math.abs(row.grossTotal) - Math.abs(row.withholdingAmount ?? 0)) }))), invoices: rows.length }
    }
    // What waits behind each tab of Money: money without a place, lines of the bank to match, supplier invoices to look at or to pay this week.
    const waiting = {
      cameIn: holds(actor, PAYMENTS_VIEW) ? (await unplacedPayments(db, actor, { companyId: query.companyId })).length : null,
      bank: query.companyId && can(actor, 'payments.bank.view', { companyId: query.companyId }) ? await db.bankLine.count({ where: { companyId: query.companyId, asides: { none: { backAt: null } }, matches: { none: { acceptedAt: { not: null }, reversedAt: null } } } }) : null,
      toPay: holds(actor, PAYABLES_VIEW)
        ? await db.supplierInvoice.count({ where: { AND: [payableWall(actor, PAYABLES_VIEW), company, { kind: 'INVOICE' }, { OR: [{ status: { in: ['RECEIVED', 'DISPUTED'] } }, { status: 'APPROVED', OR: [{ dueDate: null }, { dueDate: { lte: new Date(`${weekEnd(now)}T00:00:00.000Z`) } }] }] }] } })
        : null,
    }
    return { asOf: today, owed, cameIn, toPay, waiting }
  })
}
