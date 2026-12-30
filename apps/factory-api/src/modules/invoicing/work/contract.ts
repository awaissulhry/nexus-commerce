import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { INVOICE_DOC_TYPES } from '@nexus/factory-domain/invoicing/invoices'
import { NOT_AT_TAX_OFFICE } from '@nexus/factory-domain/invoicing/sdi/transmit'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { depositWaitView } from './deposit-waits'
import { orderVatView } from '../order-vat/contract'

/** What waits on the page Invoices, the four numbers on top of the money pages, and the search by number (./work.ts, ./numbers.ts, ./find.ts). */

const party = output({ id: id(), name: z.string() })
const order = output({ id: id(), number: z.string() })
/** A group shows at most this many rows; `count` says how many there are. */
export const MAX_WORK_ROWS = 100
const group = <T extends z.ZodType>(row: T) => output({ count: z.number().int(), rows: z.array(row) }).nullable()

export const workContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      asOf: businessDate(),
      /** Goods that left and have no invoice and no draft: one row per delivery note, or per order of a shipment without one. */
      goods: group(
        output({
          key: z.string(),
          ddtId: id().nullable(),
          shipmentId: id().nullable(),
          salesOrderId: id().nullable(),
          companyId: id(),
          party,
          orders: z.array(order),
          pieces: z.string(),
          what: z.string().nullable(),
          leftOn: businessDate(),
          /** By which payment terms its orders are paid (a key): goods of other terms become another invoice. */
          terms: z.string(),
          /** Net, at the order's prices. */
          amount: money.price(z.number().int()),
          currency: z.string(),
          /** A line with no price yet, or with one the customer did not agree to (sales/order-price/may-invoice): the price first. */
          noPrice: notMoney(z.boolean()),
          /** The last day the law gives; null: a company outside Italy, none here. */
          until: businessDate().nullable(),
          daysLeft: z.number().int().nullable(),
          /** The customer gets one invoice for the month. */
          monthly: z.boolean(),
        }),
      ),
      /** Paid deposits whose own invoice is due and not made, the first day of the law first (../../payments/deposit-waits.ts). Those that wait for a word on the VAT are in `vat`. */
      deposits: group(depositWaitView),
      /** Money on a deposit that no invoice of its order takes any more (payments.view): a person frees it (../../payments/deposit-free.ts). */
      free: group(output({ depositRequestId: id(), companyId: id(), party, order, amount: money.price(z.number().int()), currency: z.string(), mayFree: z.boolean() })),
      /** Deposits whose invoice would have another VAT than their order says: a person checks the number, or makes it (../order-vat). */
      vat: group(orderVatView),
      /** The tax office said no, or the file did not get there. */
      refused: group(output({ id: id(), number: z.string().nullable(), companyId: id(), party, gross: money.price(z.number().int()), currency: z.string(), state: z.enum(['REJECTED', 'ERROR']), code: z.string().nullable(), words: z.string().nullable(), until: businessDate().nullable() })),
      /** It has its number and is not at the tax office: no connection, nobody asked for it, or the sending was refused before it began. */
      notSent: group(output({ id: id(), number: z.string().nullable(), companyId: id(), party, docType: z.enum(INVOICE_DOC_TYPES), gross: money.price(z.number().int()), currency: z.string(), issueDate: businessDate(), why: z.enum(NOT_AT_TAX_OFFICE), problem: z.string().nullable(), until: businessDate(), daysLeft: z.number().int() })),
      /** A customer says "I paid" (payments.view). */
      said: group(output({ id: id(), version: z.number().int(), companyId: id(), party, order, amount: money.price(z.number().int()), currency: z.string(), paidOn: businessDate(), method: z.string().nullable(), note: z.string().nullable(), hasFile: z.boolean(), at: instant() })),
      /** Invoices past their day (receivables.view), the oldest first, with the reminder that is ready. */
      late: group(
        output({
          id: id(),
          number: z.string(),
          companyId: id(),
          party,
          order: order.nullable(),
          open: money.price(z.number().int()),
          /** What of it is past its day: a reminder asks for this and no more. */
          lateOpen: money.price(z.number().int()),
          currency: z.string(),
          dueDate: businessDate(),
          /** False: nobody agreed on a day, so it counts from 30 days after the invoice's own date. */
          dueDateKnown: z.boolean(),
          daysLate: z.number().int(),
          reminded: z.number().int(),
          remindedAt: instant().nullable(),
          reminder: output({ id: id(), version: z.number().int(), action: z.enum(['EMAIL', 'CALL', 'LETTER']), status: z.enum(['PREPARED', 'APPROVED']) }).nullable(),
        }),
      ),
      /** The companies whose reminders are switched on. */
      remindersOn: z.array(id()),
      drafts: group(output({ id: id(), version: z.number().int(), docType: z.enum(INVOICE_DOC_TYPES), companyId: id(), party, orders: z.array(order), pieces: z.string(), gross: money.price(z.number().int()), currency: z.string(), startedAt: instant(), startedBy: z.string().nullable(), until: businessDate().nullable(), daysLeft: z.number().int().nullable() })),
    }),
  },
})

export const toInvoiceContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      rows: z.array(output({ orderId: id(), number: z.string(), companyId: id(), party, amount: money.price(z.number().int()), currency: z.string(), leftOn: businessDate(), pick: z.string(), draftId: id().nullable() })),
    }),
  },
})

const sum = output({ currency: z.string(), amount: money.price(z.number().int()) })
export const numbersContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      asOf: businessDate(),
      /** What customers owe, and what of it is late (receivables.view and the price right); null: not for this reader. */
      owed: output({ sums: z.array(sum), late: z.array(sum), invoices: z.number().int(), lateCustomers: z.number().int() }).nullable(),
      /** Received this month (payments.view). */
      cameIn: output({ month: z.string(), sums: z.array(sum), payments: z.number().int() }).nullable(),
      /** Supplier invoices due by Sunday, the late ones too (payables.view and the cost right). */
      toPay: output({ by: businessDate(), sums: z.array(output({ currency: z.string(), amount: money.cost(z.number().int()) })), invoices: z.number().int() }).nullable(),
      /** How many wait behind each tab of Money: money without a place, lines of the bank, supplier invoices. Null: not for this reader. */
      waiting: output({ cameIn: z.number().int().nullable(), bank: z.number().int().nullable(), toPay: z.number().int().nullable() }),
    }),
  },
})

export const findPapersContract = defineContract({
  querystring: input({ q: z.string().trim().min(2).max(80), companyId: id().optional() }),
  response: {
    200: output({
      /** The orders the words name: by their number, the customer's own number, the customer, an invoice or a delivery note of them. */
      orders: z.array(output({ id: id(), number: z.string(), customerRef: z.string().nullable(), companyId: id(), party, foundBy: z.enum(['ORDER', 'INVOICE', 'DDT']), found: z.string().nullable() })),
      /** Invoices of no order. */
      invoices: z.array(output({ id: id(), number: z.string().nullable(), docType: z.enum(INVOICE_DOC_TYPES), companyId: id(), party, issueDate: businessDate().nullable() })),
      more: z.boolean(),
    }),
  },
})

/** "It went another way" (the bookkeeper sent the file): the row leaves To do; `sent: false` takes the word back. */
export const sentElsewhereContract = defineContract({
  body: input({ invoiceIds: z.array(id()).min(1).max(MAX_WORK_ROWS), sent: z.boolean() }),
  response: { 200: output({ changed: z.array(id()) }) },
})
