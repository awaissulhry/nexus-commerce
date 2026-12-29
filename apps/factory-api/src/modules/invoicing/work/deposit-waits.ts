import { z } from 'zod'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { askedAgain } from '@nexus/factory-domain/invoicing/deposit-waits'
import { INVOICES_ISSUE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney, money } from '@nexus/factory-domain/money/marked'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { groupToday, type GroupToday } from '../../../core/today'
import { depositsThatWait } from '../../payments/deposit-waits'
import { mayOn, officeContextOf, type Reader } from '../store'

/** A paid deposit whose own invoice waits, as the pages show it: on Invoices (./work.ts) and on its order (GET /invoicing/orders/:orderId/waits). */
export const depositWaitView = output({
  depositRequestId: id(),
  companyId: id(),
  party: output({ id: id(), name: z.string() }),
  order: output({ id: id(), number: z.string() }).nullable(),
  amount: money.price(z.number().int()),
  currency: z.string(),
  paidOn: businessDate(),
  /** The last day the law gives, 12 days after the money came. */
  until: businessDate(),
  daysLeft: z.number().int(),
  /** What stopped it; empty: nobody has tried yet. */
  problems: z.array(output({ code: z.string(), path: z.string(), message: z.string() })),
  /** A person's word on the VAT first (../order-vat). */
  vatFirst: z.boolean(),
  /** It is made by itself as soon as what stopped it is right; else a person makes it. */
  byItself: z.boolean(),
  /** This reader may make it with one press (POST /payments/deposit-requests/:id/invoice). */
  mayMake: z.boolean(),
})
export const orderWaitsContract = defineContract({ params: input({ orderId: id() }), response: { 200: output({ rows: z.array(depositWaitView) }) } })

export async function depositWaitRows(db: Reader, context: OfficeContext, where: { readonly companyId?: string; readonly orderId?: string }, days: GroupToday, now: Date) {
  const seen = (await depositsThatWait(db, where, days, now)).filter((row) => mayOn(context, INVOICES_VIEW, { companyId: row.companyId, partyId: row.partyId }))
  const names = new Map((seen.length === 0 ? [] : await db.party.findMany({ where: { id: { in: [...new Set(seen.map((row) => row.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })).map((row) => [row.id, row.tradeName?.trim() || row.legalName]))
  return seen.map((row) => ({
    depositRequestId: row.depositRequestId,
    companyId: row.companyId,
    party: { id: row.partyId, name: names.get(row.partyId) ?? '—' },
    order: row.order,
    amount: asMoney('price', row.amount),
    currency: row.currency,
    paidOn: row.paidOn,
    until: row.until,
    daysLeft: row.daysLeft,
    problems: row.problems.map((problem) => ({ code: problem.code, path: problem.path, message: problem.message })),
    vatFirst: row.vatFirst,
    byItself: row.refused && !row.vatFirst && askedAgain(row.problems),
    mayMake: mayOn(context, INVOICES_ISSUE, { companyId: row.companyId, partyId: row.partyId }),
  }))
}

/** GET /invoicing/orders/:orderId/waits (invoices.view, and who may see the order): the invoices of this order that are due and not made. */
export async function readOrderWaits(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const order = isUuid(orderId) ? await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true } }) : null
    if (!order || !mayOn(context, ORDERS_VIEW, order)) throw new NotFoundError('Order not found.')
    const now = serverClock.now()
    return { rows: await depositWaitRows(db, context, { orderId: order.id }, await groupToday(db, now), now) }
  })
}
