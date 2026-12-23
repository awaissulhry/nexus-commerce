import { DEPOSIT_INVOICE_WAIT_MINUTES } from '@nexus/factory-domain/invoicing/deposit'
import { command, type CommandCaller } from '../../core/command'
import { serverClock } from '../../core/time'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import { sellerAbroadOf } from '../invoicing/abroad'
import { ordersOfInvoices } from '../invoicing/from-shipment/settlement'
import { collectionsOf } from '../receivables/notices/settings'
import { letTheInvoiceAskForOrder } from './deposit-asked'
import { carryInCommand, carryRefused, depositsToCarry } from './deposit-carry'
import { goodsInvoicedOf, orderInvoicesOpen } from './deposit-waiting'
import type { Reader } from './store'

/**
 * B-W2b-GB02 (G088; B-W2b-21's gap "no auto-carry"): the worker's `payments.autoCarry` (background.ts W2B_GB02_HANDLERS).
 * On invoice.issued of a TD01 or TD24, while the company's switch ReceivablesSettings.depositAutoCarryOn is on (ON by
 * default; the collections switches, PUT /receivables/collections/settings), each deposit of the invoice's orders that
 * issues no deposit invoice (NONE) and holds money is carried as a person would carry it (deposit-carry.ts `carryInCommand`:
 * the money locks, each live allocation reversed and placed on the oldest invoices of the order as far as they are open, the
 * rest on the deposit again), ONE system command per deposit. A deposit that cannot be carried is left to a person, its reason
 * audited on the request; nothing is retried by itself.
 *
 * And once all goods of an order are invoiced its advances stop asking for what was not paid: the invoice asks for it (a customer is never asked
 * twice for the same money).
 *
 * Whatever the switch says: money of a deposit WITH an invoice of its own that came after the goods left is never invoiced again; it goes onto
 * this invoice (the switch is about deposits that never have one).
 */
export function autoCarryHandler(): EventHandler {
  return defineHandler({
    name: 'payments.autoCarry',
    events: ['invoice.issued', 'payment.deposit_paid', 'payment.allocated'],
    attempts: 10,
    async handle(event, { caller }) {
      if (event.type === 'payment.deposit_paid') return carryPaidLater(caller, event.payload as { depositRequestId: string; orderId: string | null }, event.eventId)
      if (event.type === 'payment.allocated') return carryPartPaidLater(caller, event.payload as { target: string; targetId: string }, event.eventId)
      const { invoiceId } = event.payload as { invoiceId: string }
      const deposits = await caller.withClient(async (db) => {
        const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, select: { companyId: true, docType: true } })
        if (!invoice || (invoice.docType !== 'TD01' && invoice.docType !== 'TD24')) return []
        const on = await placesByItself(db, invoice.companyId)
        const held = await depositsToCarry(db, await ordersOfInvoices(db, [invoiceId]))
        const wanted = [...held.values()].flat().filter((entry) => entry.ownInvoice || on)
        // Money written down minutes ago may still be taken back: its own step puts it on the invoice when they are over. (What an earlier
        // invoice did not take is no new money.)
        const young = new Set((await db.paymentAllocation.findMany({ where: { depositRequestId: { in: wanted.filter((entry) => entry.ownInvoice).map((entry) => entry.depositRequestId) }, amount: { gt: 0 }, carriedFromId: null, createdAt: { gt: new Date(serverClock.now().getTime() - DEPOSIT_INVOICE_WAIT_MINUTES * 60_000) } }, select: { depositRequestId: true } })).map((row) => row.depositRequestId))
        return wanted.filter((entry) => !young.has(entry.depositRequestId)).map((entry) => entry.depositRequestId)
      })
      for (const depositRequestId of deposits) {
        await command(caller, { name: 'payments.autoCarry', input: { depositRequestId, invoiceId }, causationId: event.eventId }, async (tools) => {
          const outcome = await carryInCommand(tools, depositRequestId, {})
          if (carryRefused(outcome)) {
            tools.audit({ action: 'payments.autoCarry', recordType: 'DepositRequest', recordId: depositRequestId, after: { carried: false, invoiceId, problem: outcome.problem } })
            return { carried: false }
          }
          return { carried: true }
        })
      }
      await askOnlyOnTheInvoice(caller, await caller.withClient((db) => ordersOfInvoices(db, [invoiceId])), event.eventId)
    },
  })
}

/** Whether deposits without an invoice of their own go onto the goods' invoice by themselves: by the company's switch; always from outside Italy. */
const placesByItself = async (db: Reader, companyId: string): Promise<boolean> => (await collectionsOf(db, companyId)).depositAutoCarryOn || (await sellerAbroadOf(db, companyId)) !== null

/**
 * A deposit without an invoice of its own that is paid after the invoice of its goods: its money goes onto that one at once, else the invoice would go on asking for all of it. No such invoice yet: it is carried when that is issued.
 */
async function carryPaidLater(caller: CommandCaller, paid: { readonly depositRequestId: string; readonly orderId: string | null }, causationId: string): Promise<void> {
  const { depositRequestId, orderId } = paid
  if (!orderId) return
  const carries = await caller.withClient(async (db) => {
    const request = await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: { companyId: true, partyId: true, fiscalDocument: true } })
    // One that has an invoice of its own waits its ten minutes first (deposit-invoice.ts); then its step puts it there.
    if (!request || (request.fiscalDocument !== 'NONE' && !(await sellerAbroadOf(db, request.companyId)))) return false
    if (!(await placesByItself(db, request.companyId))) return false
    return (await orderInvoicesOpen(db, { companyId: request.companyId, partyId: request.partyId, orderId })).some((invoice) => invoice.open > 0)
  })
  if (!carries) return
  await command(caller, { name: 'payments.autoCarry', input: { depositRequestId }, causationId }, async (tools) => {
    const outcome = await carryInCommand(tools, depositRequestId, {})
    if (carryRefused(outcome)) tools.audit({ action: 'payments.autoCarry', recordType: 'DepositRequest', recordId: depositRequestId, after: { carried: false, problem: outcome.problem } })
    return { carried: !carryRefused(outcome) }
  })
}

/** The same for a part of a deposit, which goes on asking for the rest. (Paid in full, payment.deposit_paid says it.) */
async function carryPartPaidLater(caller: CommandCaller, placed: { readonly target: string; readonly targetId: string }, causationId: string): Promise<void> {
  if (placed.target !== 'DEPOSIT_REQUEST') return
  const request = await caller.withClient((db) => db.depositRequest.findUnique({ where: { id: placed.targetId }, select: { id: true, orderId: true, status: true } }))
  if (request?.status === 'OPEN') await carryPaidLater(caller, { depositRequestId: request.id, orderId: request.orderId }, causationId)
}

/** After an invoice of goods: the advances of its orders that are invoiced whole stop asking (payments/deposit-asked). */
async function askOnlyOnTheInvoice(caller: CommandCaller, orderIds: readonly string[], causationId: string): Promise<void> {
  const orders = await caller.withClient(async (db) => {
    const asking = await db.salesOrder.findMany({
      where: { id: { in: [...orderIds] }, OR: [{ depositRequests: { some: { status: 'OPEN' } } }, { milestones: { some: { status: 'OPEN', kind: { in: ['DEPOSIT', 'BEFORE_SHIPPING'] } } } }] },
      select: { id: true, companyId: true, partyId: true },
      orderBy: { id: 'asc' },
    })
    const whole: typeof asking = []
    for (const order of asking) if ((await goodsInvoicedOf(db, { orderId: order.id, companyId: order.companyId, partyId: order.partyId }))?.stillToInvoice === 0) whole.push(order)
    return whole
  })
  for (const order of orders) await command(caller, { name: 'payments.depositRestOnInvoice', input: { orderId: order.id }, causationId }, async (tools) => {
      const waived = await letTheInvoiceAskForOrder(tools, order)
      // Every command leaves its row: here, that this order's deposits keep asking (money lies on them that is on no invoice yet).
      if (waived === null) tools.audit({ action: 'payments.depositRestKept', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { waived: 0 } })
      return { waived: waived?.length ?? 0 }
    })
}
