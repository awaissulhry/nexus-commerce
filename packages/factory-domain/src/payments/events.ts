import { z } from 'zod'
import { defineEvent, /* B-SA-004 */ livePartyId } from '../events/define'
import { PAYMENT_METHODS } from './payments'

/**
 * The payments module's events (plan A1 §3.4, §3.5; B-W1-28; FIN-121, FIN-066; Q12). apps/factory-api's
 * modules/payments emits them in the command that makes the change. Payloads carry ids and kinds only: never an amount
 * or a bank reference (a screen refetches what it shows, with its grain).
 *
 *   payment.recorded              a bank transfer received was recorded (B-W2b-F7: its method, a card or SEPA debit one
 *                                 recorded from a payment intent too)
 *   payment.allocated             part of a payment was allocated to a deposit request or an issued invoice (A2 SCR-080's
 *                                 Payment column, SCR-082)
 *   payment.allocation_reversed   an allocation was taken back by a reversal row
 *   payment.voided                a payment typed by mistake was voided
 *   payment.deposit_paid          the payments allocated to a deposit request cover it: the request is PAID (sales'
 *                                 order screens; the deposit gate before production, W2)
 *   payment.deposit_reopened      the money on a paid request was a mistake and is off it: the request is OPEN again
 *
 * B-W2a-61 (FIN-127 refunds, FIN-122 the credit balance; modules/payments/refunds.ts, credit-balance.ts):
 *   refund.recorded               a refund to a customer was recorded, DUE (to make) or PAID (made): its source is a
 *                                 credit note or a payment's unplaced part (the tile "Refunds to make", the record)
 *   refund.changed                a DUE refund's amount, due date, note or reason (B-W2b-21) changed
 *   refund.paid                   a DUE refund was paid: the bank's date and reference are recorded
 *   refund.cancelled              a DUE refund is not paid after all (the customer keeps the credit)
 *   refund.voided                 a refund recorded as paid by mistake was voided
 *   payment.overpayment_released  an invoice paid beyond what it is worth after a credit note gave the excess back to
 *                                 its payments' unplaced part: the customer's credit balance
 *
 * B-W2b-21 (Z8:01; modules/payments/deposit-carry.ts):
 *   payment.deposit_carried       a PAID deposit that issues no deposit invoice (fiscal document NONE) was carried onto its
 *                                 order's invoice (each allocation reversed and placed on the invoice: payment.allocation_
 *                                 reversed and payment.allocated are emitted too)
 */
const target = z.enum(['DEPOSIT_REQUEST', 'INVOICE'])
const live = { permission: 'payments.view', fields: ['paymentId'] } as const
const refundLive = { permission: 'payments.view', fields: ['refundId'] } as const
// ---- F-CM-S1 (customer MONEY tab, 13-backend §2.1): the customer's id travels with the money events that name it, so the customer's
// Money tab re-reads on its own customer's events only. The wall is unchanged (events/live.ts: a person limited to some customers gets
// a message only when every customer it names is theirs). payment.voided keeps `live` and refund.changed `refundLive` (no partyId:
// matched by the ids the tab holds); payment.allocated / allocation_reversed / voided stay as B-SA-004 pins them (never copied).
const recordedLive = { permission: 'payments.view', fields: ['paymentId', 'partyId'] } as const
const refundPartyLive = { permission: 'payments.view', fields: ['refundId', 'partyId'] } as const
// ---- end F-CM-S1

export const events = [
  defineEvent({
    type: 'payment.recorded',
    context: 'payments',
    description: 'A payment received (a bank transfer, or a card or SEPA debit payment of a payment intent) was recorded.',
    payload: z.strictObject({ paymentId: z.uuid(), partyId: z.uuid(), method: z.enum(PAYMENT_METHODS) }),
    live: recordedLive, // F-CM-S1
  }),
  defineEvent({
    type: 'payment.allocated',
    context: 'payments',
    description: 'Part of a payment was allocated to a deposit request or an issued invoice.',
    payload: z.strictObject({ paymentId: z.uuid(), allocationId: z.uuid(), target, targetId: z.uuid(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'payments.view', fields: ['paymentId', 'target', 'targetId'] },
  }),
  defineEvent({
    type: 'payment.allocation_reversed',
    context: 'payments',
    description: 'An allocation of a payment was taken back (a reversal row).',
    payload: z.strictObject({ paymentId: z.uuid(), allocationId: z.uuid(), reversalOfId: z.uuid(), target, targetId: z.uuid(), partyId: livePartyId() /* B-SA-004 */ }),
    live: { permission: 'payments.view', fields: ['paymentId', 'target', 'targetId'] },
  }),
  defineEvent({
    type: 'payment.voided',
    context: 'payments',
    description: 'A payment typed by mistake was voided (its allocations were all reversed).',
    payload: z.strictObject({ paymentId: z.uuid(), partyId: livePartyId() /* B-SA-004 */ }),
    live,
  }),
  defineEvent({
    type: 'payment.deposit_paid',
    context: 'payments',
    description: 'The payments allocated to a deposit request cover it: the request is PAID.',
    payload: z.strictObject({ depositRequestId: z.uuid(), partyId: z.uuid(), orderId: z.uuid().nullable() }),
    live: { permission: 'payments.view', fields: ['depositRequestId', 'partyId' /* F-CM-S1 */] },
  }),
  defineEvent({
    type: 'payment.deposit_reopened',
    context: 'payments',
    description: 'The money on a paid deposit request was a mistake and is off it: the request is asked for again.',
    payload: z.strictObject({ depositRequestId: z.uuid(), partyId: z.uuid(), orderId: z.uuid().nullable() }),
    live: { permission: 'payments.view', fields: ['depositRequestId', 'partyId'] },
  }),
  // B-W2a-61: refunds and the credit balance.
  defineEvent({
    type: 'refund.recorded',
    context: 'payments',
    description: 'A refund to a customer was recorded: due (to make) or paid (made), of a credit note or of a payment not placed.',
    payload: z.strictObject({ refundId: z.uuid(), partyId: z.uuid(), source: z.enum(['CREDIT_NOTE', 'PAYMENT']), sourceId: z.uuid(), status: z.enum(['DUE', 'PAID']) }),
    live: refundPartyLive, // F-CM-S1
  }),
  defineEvent({
    type: 'refund.changed',
    context: 'payments',
    description: "A due refund's amount, due date, note or reason changed.",
    payload: z.strictObject({ refundId: z.uuid(), fields: z.array(z.enum(['amount', 'dueDate', 'internalNote', 'reasonCode'])).min(1) }),
    live: refundLive,
  }),
  defineEvent({
    type: 'refund.paid',
    context: 'payments',
    description: "A due refund was paid: the transfer's value date and the bank's reference are recorded.",
    payload: z.strictObject({ refundId: z.uuid(), partyId: z.uuid() }),
    live: refundPartyLive, // F-CM-S1
  }),
  defineEvent({
    type: 'refund.cancelled',
    context: 'payments',
    description: 'A due refund is not paid after all (the customer keeps the credit).',
    payload: z.strictObject({ refundId: z.uuid(), partyId: z.uuid() }),
    live: refundPartyLive, // F-CM-S1
  }),
  defineEvent({
    type: 'refund.voided',
    context: 'payments',
    description: 'A refund recorded as paid by mistake was voided.',
    payload: z.strictObject({ refundId: z.uuid(), partyId: z.uuid() }),
    live: refundPartyLive, // F-CM-S1
  }),
  defineEvent({
    type: 'payment.overpayment_released',
    context: 'payments',
    description: "An invoice paid beyond what it is worth after a credit note gave the excess back to its payments' unplaced part (the customer's credit balance).",
    payload: z.strictObject({ invoiceId: z.uuid(), partyId: z.uuid(), paymentIds: z.array(z.uuid()).min(1) }),
    live: { permission: 'payments.view', fields: ['invoiceId', 'partyId' /* F-CM-S1 */] },
  }),
  // B-W2b-21: a deposit paid without a deposit invoice, carried onto the order's invoice.
  defineEvent({
    type: 'payment.deposit_carried',
    context: 'payments',
    description: "A paid deposit that issues no deposit invoice was carried onto its order's invoice (its allocations reversed and placed on the invoice).",
    payload: z.strictObject({ depositRequestId: z.uuid(), partyId: z.uuid(), orderId: z.uuid(), invoiceIds: z.array(z.uuid()).min(1), allocations: z.number().int().min(1) }),
    live: { permission: 'payments.view', fields: ['depositRequestId', 'orderId'] },
  }),
  defineEvent({
    type: 'deposit_request.link_sent',
    context: 'payments',
    description: 'The customer was mailed a DEPOSIT_INFO link to its deposit request: the amount, the due date and the bank details for the transfer (B-W2b-16: also for a request made on an order without a quote, orderId set, quoteId null).',
    payload: z.strictObject({ depositRequestId: z.uuid(), quoteId: z.uuid().nullable(), orderId: z.uuid().nullable(), partyId: z.uuid(), linkId: z.uuid() }),
    live: { permission: 'payments.view', fields: ['depositRequestId', 'quoteId'] },
  }),
  defineEvent({
    type: 'old_invoice.written',
    context: 'payments',
    description: 'An invoice of before the first day here that a customer still owes was written, or taken out again (nothing was paid on it). Ids only.',
    payload: z.strictObject({ depositRequestId: z.uuid(), partyId: z.uuid(), state: z.enum(['OPEN', 'TAKEN_OUT']) }),
    live: { permission: 'payments.view', fields: ['depositRequestId', 'partyId'] },
  }),
] as const
