import { z } from 'zod'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { amountMinor, businessDate, currency, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { ALLOCATION_TARGETS, MAX_ALLOCATIONS_PER_REQUEST, PAYMENT_METHODS, PAYMENT_STATUSES } from '@nexus/factory-domain/payments/payments'
import { REFUND_REASONS, REFUND_SOURCES, REFUND_STATUSES, REFUND_VIEWS } from '@nexus/factory-domain/payments/refunds'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { invoiceView } from '../invoicing/contract'

/**
 * The payments routes' contracts (B-W1-28; FIN-121, FIN-066; A2 SCR-082 "Payments", "Record a payment"): record a bank
 * transfer (and allocate it), allocate more, reverse an allocation, void; "deposit received" (record + allocate + PAID +
 * the TD02 when the rule requires one). Every amount is marked money.price. B-W2b-F7: a payment's method is a bank
 * transfer, a card or a SEPA debit (read and filtered); only a bank transfer is typed by hand.
 */

const version = z.number().int().min(1).optional()
const status = z.enum(PAYMENT_STATUSES)
const target = z.enum(ALLOCATION_TARGETS)

const allocationInput = input({ depositRequestId: id().optional(), invoiceId: id().optional(), amount: money.price(amountMinor()) })

/**
 * B-W2b-F7: the method of a payment typed by the office: BANK_TRANSFER (the default), CASH or BY_HAND. A CARD or SEPA_DEBIT payment is
 * recorded only from a succeeded payment intent (B-W2b-185): typed by hand it is refused in words (400, issue
 * `body/method/PROVIDER_ONLY`).
 */
const manualMethod = z.enum(PAYMENT_METHODS)

/** What a target is called: an invoice's number and type (and its order), a deposit request's order number. */
const targetLabel = output({ number: z.string().nullable(), docType: z.string().nullable(), orderNumber: z.string().nullable() })

const allocationView = output({
  id: id(),
  target,
  targetId: id(),
  amount: money.price(z.number().int()),
  reversalOfId: id().nullable(),
  /** B-W2b-21: this allocation carries a deposit paid without a deposit invoice onto the invoice (the reversal it carries). */
  carriedFromId: id().nullable(),
  /** A later row takes it back. */
  reversed: z.boolean(),
  note: z.string().nullable(),
  createdAt: instant(),
  createdById: id().nullable(),
  label: targetLabel.nullable(),
})

/** Per target, what the payment pays on it now (its allocations less their reversals, above 0). */
const placedOnView = z.array(output({ target, targetId: id(), amount: money.price(z.number().int()), number: z.string().nullable(), docType: z.string().nullable(), orderNumber: z.string().nullable() }))

export const paymentView = output({
  id: id(),
  version: z.number().int(),
  companyId: id(),
  partyId: id(),
  party: output({ code: z.string(), name: z.string(), legalName: z.string() }),
  method: z.enum(PAYMENT_METHODS),
  amount: money.price(z.number().int()),
  currency: z.string(),
  receivedOn: z.string(),
  externalRef: z.string(),
  status,
  voidedAt: instant().nullable(),
  voidReason: z.string().nullable(),
  internalNote: z.string().nullable(),
  allocated: money.price(z.number().int()),
  /** What pays nothing: the customer's credit balance on this payment (amount − allocations − B-W2a-61's live refunds). */
  unallocated: money.price(z.number().int()),
  /** B-W2a-61: what its live refunds (DUE or PAID) take of it, and those refunds. */
  refunded: money.price(z.number().int()),
  refunds: z.array(output({ id: id(), status: z.enum(REFUND_STATUSES), amount: money.price(z.number().int()), dueDate: z.string().nullable(), paidOn: z.string().nullable() })),
  allocations: z.array(allocationView),
  placedOn: placedOnView,
  createdAt: instant(),
  createdById: id().nullable(),
  /** Who recorded it and placed it (names inside the one record). */
  people: z.array(output({ id: id(), name: z.string() })),
})

const one = output({ payment: paymentView })
const paymentParams = input({ paymentId: id() })
const reference = z.string().trim().min(1).max(200)

export const listPaymentsContract = defineContract({
  querystring: input({
    companyId: id().optional(),
    partyId: id().optional(),
    status: status.optional(),
    /** B-W2b-F7: one method (a bank transfer, a card or a SEPA debit payment). */
    method: z.enum(PAYMENT_METHODS).optional(),
    from: businessDate().optional(),
    to: businessDate().optional(),
    f: filterTerm(), // N33: the filter bar (PAYMENT_FILTERS)
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      payments: z.array(
        output({
          id: id(),
          companyId: id(),
          partyId: id(),
          partyName: z.string(),
          method: z.enum(PAYMENT_METHODS),
          amount: money.price(z.number().int()),
          allocated: money.price(z.number().int()),
          unallocated: money.price(z.number().int()),
          refunded: money.price(z.number().int()),
          currency: z.string(),
          receivedOn: z.string(),
          externalRef: z.string(),
          status,
          placedOn: placedOnView,
          createdAt: instant(),
        }),
      ),
      nextCursor: id().nullable(),
    }),
  },
})

export const getPaymentContract = defineContract({ params: paymentParams, response: { 200: one } })

export const recordPaymentContract = defineContract({
  body: input({
    companyId: id(),
    partyId: id(),
    amount: money.price(amountMinor()),
    currency: currency().optional(),
    receivedOn: businessDate(),
    /** The bank's words of the transfer; absent: cash, or they are not at hand (the payment gets a reference of its own). */
    externalRef: reference.nullish(),
    method: manualMethod.optional(),
    /** The same customer, day and amount is booked already and this is other money. */
    notTheSame: z.boolean().optional(),
    internalNote: z.string().trim().max(2000).nullish(),
    allocations: z.array(allocationInput).max(MAX_ALLOCATIONS_PER_REQUEST).optional(),
    /** So much of it was paid ahead for this order, which asked for no deposit: it becomes the order's deposit (orders.moneyPlan). */
    forOrder: input({ orderId: id(), amount: money.price(amountMinor()) }).optional(),
    /** The customer's "I paid" this money answers; absent: the one that says this amount, when there is exactly one. */
    noticeId: id().optional(),
    /** The bank kept the little that is missing: what an invoice it goes on still asks is written off with it (payments.writeOff, within the company's limit). */
    closeShort: z.boolean().optional(),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 201: one },
})

export const allocateContract = defineContract({ params: paymentParams, body: input({ version, allocations: z.array(allocationInput).min(1).max(MAX_ALLOCATIONS_PER_REQUEST) }), response: { 200: one } })

export const reverseContract = defineContract({ params: input({ paymentId: id(), allocationId: id() }), body: input({ note: z.string().trim().min(1).max(500) }), response: { 200: one } })

// B-OM-017 (order money tab, lead L5): undo a payment on a deposit request (reversed, and voided when it then pays nothing).
export const undoPaymentContract = defineContract({
  params: paymentParams,
  body: input({
    depositRequestId: id(),
    reason: z.string().trim().min(3).max(500),
    /** The payment's version as read. */
    version,
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 200: output({ payment: paymentView, undone: output({ depositRequestId: id(), reversed: z.array(id()), voided: z.boolean() }) }) },
})

/** The whole payment taken back (./take-back.ts): off everything it paid, then out of the books, with why. */
export const takeBackContract = defineContract({
  params: paymentParams,
  body: input({ reason: z.string().trim().min(3).max(500), version, periodLockOverride: periodLockOverride.optional() }),
  response: { 200: output({ payment: paymentView, takenBack: output({ invoices: z.array(output({ id: id(), number: z.string().nullable() })), depositRequests: z.array(id()), bankLine: z.boolean() }) }) },
})

export const voidContract = defineContract({
  params: paymentParams,
  body: input({
    version,
    reason: z.string().trim().min(1).max(500),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 200: one },
})

export const depositReceivedContract = defineContract({
  body: input({
    depositRequestId: id(),
    amount: money.price(amountMinor()),
    receivedOn: businessDate(),
    /** The bank's words of the transfer; absent: cash, or they are not at hand (the payment gets a reference of its own). */
    externalRef: reference.nullish(),
    method: manualMethod.optional(),
    /** The same customer, day and amount is booked already and this is other money. */
    notTheSame: z.boolean().optional(),
    internalNote: z.string().trim().max(2000).nullish(),
    /** Default true: issue the TD02 now when the rule requires one (needs invoices.issue and a fresh step-up). B-W2b-F55: false, the worker issues it right after. */
    issueDepositInvoice: z.boolean().optional(),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: {
    201: output({
      payment: paymentView,
      depositRequest: output({ id: id(), status: z.string() }),
      depositInvoice: output({
        required: z.boolean(),
        reason: z.string(),
        ruleNow: z.string().nullable(),
        invoice: invoiceView.nullable(),
        filesPending: z.boolean(),
        filesProblem: z.string().nullable(),
      }),
    }),
  },
})


// ---- the deposit page by link (DEPOSIT_INFO) ---------------------------------------------------------------------------

/**
 * Office: mail the deposit page's link to the quote's contact (an OPEN request). The link's token is never in an answer.
 * B-W2b-16: a request made on an order (no quote) goes to `contactId`, else the INVOICES contact, else the ORDERS one.
 */
export const sendDepositLinkContract = defineContract({
  params: input({ depositRequestId: id() }),
  body: input({ message: z.string().trim().max(2000).optional(), contactId: id().optional() }),
  response: {
    201: output({
      link: output({ id: id(), expiresAt: instant(), to: z.string(), revokedLinkIds: z.array(id()) }),
      /** gh-s1-mail-links: null when no mail went (no ready sending address: mail off). */
      emailId: id().nullable(),
      /** How the mail went at once (email out's delivery outcome), `replayed` for a repeat of the request, null when no mail went. */
      delivery: z.enum(['sent', 'failed', 'retry', 'settled', 'replayed']).nullable(),
      /** gh-s1-mail-links (glitch hunt T1): the page's address ONCE when no mail carried it, for the office to pass on; else null. */
      linkOnce: output({ url: z.string() }).nullable(),
    }),
  },
})

/** The customer's deposit page: the request, the quote and order it belongs to, and how to pay (price grain). */
export const depositLinkViewContract = defineContract({
  response: {
    200: output({
      deposit: output({
        kind: z.string(),
        depositPct: z.string().nullable(),
        currency: currency(),
        amount: money.price(z.number().int()),
        dueDate: businessDate(),
        status: z.string(),
        paid: z.boolean(),
      }),
      /** B-W2b-16: null for a request made on an order without a quote (the order names it). */
      quote: output({ document: z.string() }).nullable(),
      order: output({ number: z.string() }).nullable(),
      from: output({ legalName: z.string(), tradeName: z.string().nullable() }),
      instructions: output({
        method: z.literal('BANK_TRANSFER'),
        amount: money.price(z.number().int()),
        currency: z.string(),
        dueDate: z.string(),
        reference: z.string(),
        bank: output({ accountHolder: z.string(), iban: z.string().nullable(), accountNumber: z.string().nullable().optional(), bic: z.string().nullable(), bankName: z.string().nullable() }).nullable(),
        text: z.string(),
      }),
      expiresAt: instant(),
    }),
  },
})

/**
 * A customer's open items, oldest first (A2 SCR-082 "Record a payment", step 2 "where it goes"): its OPEN deposit
 * requests and its issued TD01/TD24 invoices that still ask money, each with what is still open (the cap of an
 * allocation). A TD02 is paid through its deposit request; a TD04 asks nothing.
 */
export const openItemsContract = defineContract({
  querystring: input({
    companyId: id(),
    partyId: id(),
    /** B-W2a-61: the matcher's "Suggest" for this payment's unplaced part, or for an amount typed (minor units). */
    paymentId: id().optional(),
    amount: money.price(z.coerce.number().int().min(0).max(2_147_483_647)),
  }),
  response: {
    200: output({
      items: z.array(
        output({
          target,
          id: id(),
          /** The invoice's number; a deposit request has none (its order's number names it), but for one that stands for an invoice of before the first day here. */
          number: z.string().nullable(),
          fromBefore: z.boolean(),
          /** A deposit's own code, which its customer writes in the transfer; null for an invoice. */
          code: z.string().nullable(),
          docType: z.string().nullable(),
          /** A deposit request: the document its payment brings (TD02, or NONE by its VAT rule). */
          fiscalDocument: z.enum(['TD02', 'NONE']).nullable(),
          /** B-W2a-61: a deposit request's step of the payment schedule (B-W2a-F2: the balance before shipping too). */
          stepKind: z.enum(['DEPOSIT', 'BEFORE_SHIPPING']).nullable(),
          orderId: id().nullable(),
          orderNumber: z.string().nullable(),
          /** The invoice's issue date, the request's creation day. */
          date: z.string(),
          dueDate: z.string().nullable(),
          currency: z.string(),
          amount: money.price(z.number().int()),
          openAmount: money.price(z.number().int()),
          /** B-W2a-61: with paymentId or amount, what "Suggest" places on it (oldest first). */
          suggestedAmount: money.price(z.number().int()),
          /**
           * B-W2a-61: an invoice of an order whose deposit was paid on a request that issues no TD02 (NONE): what it still
           * holds; B-W2b-21: null once it is carried onto the invoice (POST /payments/deposit-requests/:id/carry).
           */
          noInvoiceDepositAmount: money.price(z.number().int().nullable()),
          /** B-W2b-21: the deposit requests whose money waits to be carried onto this invoice's order invoices, and how much. */
          depositToCarry: z.array(output({ depositRequestId: id(), amount: money.price(z.number().int()) })),
          /** A deposit asked for: the day the first goods of its order left, and the issued invoice of the goods its money goes onto, as far as that one is open. */
          goodsLeftOn: businessDate().nullable(),
          goodsInvoice: z.string().nullable(),
          /** Its own invoice: by itself in ten minutes; not needed (goods for a business of the EU); or first a person's word on its VAT. */
          ownInvoice: z.enum(['BY_ITSELF', 'NOT_NEEDED', 'VAT_FIRST']).nullable(),
          /** B-W2b-21: what carried deposits place on this invoice (part of what is paid on it). */
          carriedDepositAmount: money.price(z.number().int()),
        }),
      ),
      /** B-W2a-61: what is left to place, and what stays on the payment after the suggestion (the credit balance). */
      left: output({ amount: money.price(z.number().int()), afterSuggestion: money.price(z.number().int()) }).nullable(),
      /** B-W2a-61: the customer's credit balance per currency (its RECEIVED payments' unplaced parts). */
      creditBalance: z.array(output({ currency: z.string(), amount: money.price(z.number().int()) })),
      /** What this person may write off when a payment falls short by that much or less; null: nothing. */
      closeWithin: money.price(z.number().int().nullable()),
      /** Orders that asked for no deposit and can take money paid ahead, up to so much, the newest first; empty for who may not change what an order asks. */
      orders: z.array(output({ id: id(), number: z.string(), /** The customer's own number of it. */ reference: z.string().nullable(), currency: z.string(), upTo: money.price(z.number().int()), /** The invoice of such a deposit: by itself, not needed, or first a person's word on its VAT. */ ownInvoice: z.enum(['BY_ITSELF', 'NOT_NEEDED', 'VAT_FIRST']) })),
    }),
  },
})

// ---- B-W2a-61: refunds (FIN-127) and the credit balance (FIN-122) -------------------------------------------------------

const refundStatus = z.enum(REFUND_STATUSES)
const refundBase = {
  id: id(),
  version: z.number().int(),
  companyId: id(),
  partyId: id(),
  party: output({ code: z.string(), name: z.string(), legalName: z.string() }),
  source: z.enum(REFUND_SOURCES),
  creditNote: output({ id: id(), number: z.string().nullable(), issueDate: z.string().nullable(), creditOfId: id().nullable(), creditOfNumber: z.string().nullable(), creditOfDocType: z.string().nullable() }).nullable(),
  payment: output({ id: id(), receivedOn: z.string(), externalRef: z.string() }).nullable(),
  method: z.enum(PAYMENT_METHODS),
  amount: money.price(z.number().int()),
  currency: z.string(),
  dueDate: z.string().nullable(),
  status: refundStatus,
  paidOn: z.string().nullable(),
  externalRef: z.string().nullable(),
  paidAt: instant().nullable(),
  cancelledAt: instant().nullable(),
  cancelReason: z.string().nullable(),
  voidedAt: instant().nullable(),
  voidReason: z.string().nullable(),
  internalNote: z.string().nullable(),
  /** B-W2b-21 (Z8:02): why the money goes back (null: a refund recorded before W2b), and in words. */
  reasonCode: z.enum(REFUND_REASONS).nullable(),
  reasonWords: output({ it: z.string(), en: z.string() }).nullable(),
  createdAt: instant(),
}
const refundRow = output(refundBase)
/** The record: who recorded it and who paid it (names, inside the one record). */
export const refundView = output({ ...refundBase, createdById: id().nullable(), paidById: id().nullable(), people: z.array(output({ id: id(), name: z.string() })) })
const oneRefund = output({ refund: refundView })
const refundParams = input({ refundId: id() })
const requiredVersion = z.number().int().min(1)

export const listRefundsContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional(), view: z.enum(REFUND_VIEWS).optional(), creditNoteId: id().optional(), paymentId: id().optional(), f: filterTerm() /* N33: REFUND_FILTERS */, cursor: id().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  response: { 200: output({ refunds: z.array(refundRow), nextCursor: id().nullable() }) },
})

/** "Refunds to make": the DUE refunds and the credit notes with money left to refund (the tile's counts). */
export const openRefundsContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional() }),
  response: {
    200: output({
      counts: output({ refundsDue: z.number().int(), creditNotesToRefund: z.number().int() }),
      refundsDue: z.array(refundRow),
      creditNotesToRefund: z.array(
        output({
          creditNoteId: id(),
          number: z.string().nullable(),
          issueDate: z.string().nullable(),
          companyId: id(),
          partyId: id(),
          party: output({ code: z.string(), name: z.string(), legalName: z.string() }),
          currency: z.string(),
          grossTotal: money.price(z.number().int()),
          creditOfId: id(),
          creditOfNumber: z.string().nullable(),
          creditOfDocType: z.string(),
          orderNumber: z.string().nullable(),
          /** What its live refunds (DUE or PAID) take already, and what is left to refund. */
          refundedAmount: money.price(z.number().int()),
          refundableAmount: money.price(z.number().int()),
        }),
      ),
      asOf: instant(),
    }),
  },
})

export const getRefundContract = defineContract({ params: refundParams, response: { 200: oneRefund } })

export const recordRefundContract = defineContract({
  body: input({
    creditNoteId: id().optional(),
    paymentId: id().optional(),
    /** Absent: all that is refundable. */
    amount: money.price(amountMinor()),
    dueDate: businessDate().nullish(),
    internalNote: z.string().trim().max(2000).nullish(),
    /** B-W2b-21: why the money goes back; absent: the reason its source says (a return, a deposit, an overpayment …). */
    reasonCode: z.enum(REFUND_REASONS).optional(),
    /** Recorded as made already: the transfer's value date and the bank's reference (CRO / TRN). */
    paid: input({ paidOn: businessDate(), externalRef: reference }).optional(),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 201: oneRefund },
})

export const changeRefundContract = defineContract({
  params: refundParams,
  body: input({
    version: requiredVersion,
    amount: money.price(amountMinor()),
    dueDate: businessDate().nullish(),
    internalNote: z.string().trim().max(2000).nullish(),
    /** B-W2b-21: the reason, while DUE. */
    reasonCode: z.enum(REFUND_REASONS).optional(),
  }),
  response: { 200: oneRefund },
})

export const payRefundContract = defineContract({
  params: refundParams,
  body: input({
    version: requiredVersion,
    paidOn: businessDate(),
    externalRef: reference,
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 200: oneRefund },
})

export const cancelRefundContract = defineContract({ params: refundParams, body: input({ version: requiredVersion, reason: z.string().trim().min(1).max(500) }), response: { 200: oneRefund } })

export const voidRefundContract = defineContract({
  params: refundParams,
  body: input({
    version: requiredVersion,
    reason: z.string().trim().min(1).max(500),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 200: oneRefund },
})

const balances = z.array(output({ currency: z.string(), amount: money.price(z.number().int()) }))

/** A customer's credit balance in a company and the payments that hold it, oldest first. */
export const creditBalanceContract = defineContract({
  querystring: input({ companyId: id(), partyId: id() }),
  response: {
    200: output({
      companyId: id(),
      partyId: id(),
      balances,
      payments: z.array(
        output({
          id: id(),
          receivedOn: z.string(),
          externalRef: z.string(),
          currency: z.string(),
          amount: money.price(z.number().int()),
          allocated: money.price(z.number().int()),
          refunded: money.price(z.number().int()),
          unplacedAmount: money.price(z.number().int()),
        }),
      ),
    }),
  },
})

/** "Carry the credit": an invoice's overpayment after its credit notes goes back to its payments' unplaced part. */
export const releaseOverpaymentContract = defineContract({
  body: input({ invoiceId: id(), note: z.string().trim().min(1).max(500) }),
  response: {
    200: output({
      invoice: output({ id: id(), number: z.string().nullable(), paidAmount: money.price(z.number().int()), worthAmount: money.price(z.number().int()) }),
      releasedAmount: money.price(z.number().int()),
      payments: z.array(output({ paymentId: id(), unplacedAmount: money.price(z.number().int()) })),
      balances,
    }),
  },
})

// ---- B-W2b-21 (Z8:01): a deposit paid without a deposit invoice, carried onto its order's invoice ------------------------

/**
 * POST /payments/deposit-requests/:depositRequestId/carry: the PAID deposit of a request that issues no TD02 (NONE) placed on
 * its order's issued TD01 / TD24 in ONE command (a reversal of each live allocation + an allocation of the same payment to
 * the invoice naming it). `invoiceId` absent: the order's oldest invoices that take each allocation whole.
 */
// ---- B-W2b-GB02 (G088): what a carry would do now, written nowhere (the problem in words when it cannot).
export const carryPreviewContract = defineContract({
  params: input({ depositRequestId: id() }),
  querystring: input({ invoiceId: id().optional() }),
  response: {
    200: output({
      depositRequestId: id(),
      orderId: id().nullable(),
      orderNumber: z.string().nullable(),
      currency: z.string(),
      problem: z.string().nullable(),
      amount: money.price(z.number().int()),
      /** What fits on no invoice stays on the deposit, for a person. */
      stays: money.price(z.number().int()),
      steps: z.array(output({ allocationId: id(), paymentId: id(), invoiceId: id(), invoiceNumber: z.string().nullable(), amount: money.price(z.number().int()) })),
      invoices: z.array(output({ id: id(), number: z.string().nullable(), openAmount: money.price(z.number().int()), openAfter: money.price(z.number().int()) })),
    }),
  },
})
// ---- end B-W2b-GB02

export const carryDepositContract = defineContract({
  params: input({ depositRequestId: id() }),
  body: input({ invoiceId: id().optional(), note: z.string().trim().max(500).nullish() }),
  response: {
    200: output({
      depositRequestId: id(),
      orderId: id(),
      orderNumber: z.string().nullable(),
      amount: money.price(z.number().int()),
      stays: money.price(z.number().int()),
      carried: z.array(output({ paymentId: id(), reversalId: id(), allocationId: id(), invoiceId: id(), invoiceNumber: z.string().nullable(), amount: money.price(z.number().int()) })),
      invoices: z.array(output({ id: id(), number: z.string().nullable(), openAmount: money.price(z.number().int()) })),
    }),
  },
})

/** POST /payments/deposit-requests/:depositRequestId/invoice: the deposit's own invoice with the VAT of today, by a person's word. */
export const depositInvoiceByPersonContract = defineContract({
  params: input({ depositRequestId: id() }),
  /** Today's month is closed softly: why the invoice goes there all the same. */
  body: input({ periodLockOverride: periodLockOverride.optional() }).nullish(),
  response: { 200: output({ invoices: z.array(output({ id: id(), number: z.string(), gross: money.price(z.number().int()), currency: z.string() })) }) },
})
