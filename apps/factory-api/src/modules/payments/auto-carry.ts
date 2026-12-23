import { command, type CommandCaller } from '../../core/command'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import { sellerAbroadOf } from '../invoicing/abroad'
import { ordersOfInvoices } from '../invoicing/from-shipment/settlement'
import { collectionsOf } from '../receivables/notices/settings'
import { carryInCommand, carryRefused, depositsToCarry, orderInvoicesOpen } from './deposit-carry'

/**
 * B-W2b-GB02 (G088; B-W2b-21's gap "no auto-carry"): the worker's `payments.autoCarry` (background.ts W2B_GB02_HANDLERS).
 * On invoice.issued of a TD01 or TD24, while the company's switch ReceivablesSettings.depositAutoCarryOn is on (OFF by
 * default; the collections switches, PUT /receivables/collections/settings), each PAID deposit of the invoice's orders that
 * issues no deposit invoice (NONE) and still holds money is carried as a person would carry it (deposit-carry.ts
 * `carryInCommand`: the money locks, each live allocation reversed and placed on the oldest invoice of the order that takes
 * it whole), ONE system command per deposit. A deposit that cannot be carried (an invoice open for less than it holds) is
 * left to a person, its reason audited on the request; nothing is retried by itself.
 */
export function autoCarryHandler(): EventHandler {
  return defineHandler({
    name: 'payments.autoCarry',
    events: ['invoice.issued', 'payment.deposit_paid'],
    attempts: 10,
    async handle(event, { caller }) {
      if (event.type === 'payment.deposit_paid') return carryPaidLater(caller, event.payload as { depositRequestId: string; orderId: string | null }, event.eventId)
      const { invoiceId } = event.payload as { invoiceId: string }
      const deposits = await caller.withClient(async (db) => {
        const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, select: { companyId: true, docType: true } })
        if (!invoice || (invoice.docType !== 'TD01' && invoice.docType !== 'TD24')) return []
        // No deposit of a company outside Italy has an invoice of its own: its money always goes onto the goods' invoice.
        if (!(await collectionsOf(db, invoice.companyId)).depositAutoCarryOn && !(await sellerAbroadOf(db, invoice.companyId))) return []
        const held = await depositsToCarry(db, await ordersOfInvoices(db, [invoiceId]))
        return [...held.values()].flat().map((entry) => entry.depositRequestId)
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
    },
  })
}

/**
 * A deposit paid after the invoice of its goods: from a company outside Italy it has no invoice of its own, so its money goes onto that one
 * at once, else the invoice would go on asking for all of it. No such invoice yet: it is carried when that is issued.
 */
async function carryPaidLater(caller: CommandCaller, paid: { readonly depositRequestId: string; readonly orderId: string | null }, causationId: string): Promise<void> {
  const { depositRequestId, orderId } = paid
  if (!orderId) return
  const carries = await caller.withClient(async (db) => {
    const request = await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: { companyId: true, partyId: true, fiscalDocument: true } })
    if (!request || request.fiscalDocument !== 'NONE' || !(await sellerAbroadOf(db, request.companyId))) return false
    return (await orderInvoicesOpen(db, { companyId: request.companyId, partyId: request.partyId, orderId })).some((invoice) => invoice.open > 0)
  })
  if (!carries) return
  await command(caller, { name: 'payments.autoCarry', input: { depositRequestId }, causationId }, async (tools) => {
    const outcome = await carryInCommand(tools, depositRequestId, {})
    if (carryRefused(outcome)) tools.audit({ action: 'payments.autoCarry', recordType: 'DepositRequest', recordId: depositRequestId, after: { carried: false, problem: outcome.problem } })
    return { carried: !carryRefused(outcome) }
  })
}
