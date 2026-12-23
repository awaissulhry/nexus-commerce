import { z } from 'zod'
import { amountMinor, businessDate, defineContract, id, input, output, quantity, unitPrice } from '@nexus/factory-domain/core/contracts'
import { CREDIT_REASONS } from '@nexus/factory-domain/invoicing/credit-note/credit-note'
import { INVOICE_DOC_TYPES, MAX_CAUSALE, MAX_DESCRIPTION, PRICE_BASES } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICE_PAYMENT_STATES } from '@nexus/factory-domain/invoicing/from-shipment/settlement' // B-OM-023
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { INVOICE_TIMINGS } from '@nexus/factory-domain/sales/terms/terms'
import { deadlineView, invoiceView, paymentInput } from '../contract'

/**
 * The contracts of B-W1-51's routes (A2 SCR-080 "Shipped, not invoiced", "Invoice shipped goods", SCR-081 "Credit note
 * for …", "Deposits & payments"): money marked with the price grain (dropped for staff without it; a body that sends one
 * is refused).
 */

const shipType = z.enum(['TD01', 'TD24'])
const deadline = deadlineView

export const shippedNotInvoicedContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional() }),
  response: {
    200: output({
      asOf: businessDate(),
      customers: z.array(
        output({
          partyId: id(),
          companyId: id(),
          code: z.string(),
          name: z.string(),
          legalName: z.string(),
          /** B-W2a-54: how the customer is invoiced (Party.invoiceTiming) and the type its goods get by default. */
          invoiceTiming: z.enum(INVOICE_TIMINGS),
          preset: shipType,
          valueAmount: money.price(z.number().int()),
          oldestDate: z.string(),
          /** Per month of DDTs: the type the rule suggests for them together and its deadline. */
          months: z.array(output({ month: z.string(), ddtIds: z.array(id()), suggested: shipType.nullable(), allowed: z.array(shipType), deadline: deadline.nullable(), words: z.string() })),
          ddts: z.array(
            output({
              ddtId: id(),
              number: z.string(),
              date: z.string(),
              companyId: id(),
              partyId: id(),
              shipmentId: id(),
              shipmentNumber: z.string(),
              orders: z.array(output({ id: id(), number: z.string() })),
              lines: z.array(
                output({
                  salesOrderLineId: id(),
                  orderId: id().nullable(),
                  orderNumber: z.string().nullable(),
                  description: z.string().nullable(),
                  size: z.string(),
                  shipped: z.string(),
                  invoiced: z.string(),
                  inDraft: z.string(),
                  notInvoiced: z.string(),
                  unitPrice: money.price(z.string().nullable()),
                  netAmount: money.price(z.number().int().nullable()),
                  drafts: z.array(id()),
                }),
              ),
              valueAmount: money.price(z.number().int()),
              depositPaidAmount: money.price(z.number().int()),
              drafts: z.array(id()),
              /** The DDT's own limit as an immediate invoice (12 days). */
              immediate: deadline.nullable(),
              /** B-W2a-54 (FIN-065): its deadline by the customer's preset — the day the date timers count down to; null: a company outside Italy, no last day. */
              deadline: deadline.nullable(),
              /** B-W2a-54 (FIN-060): its shipment's freight (null: not decided), and whether an invoice or a draft bills it. */
              freight: output({ amount: money.price(z.number().int().nullable()), currency: z.string(), billed: z.boolean() }),
            }),
          ),
          // ---- B-W2b-GB02 (G148): the shipments that left WITHOUT a DDT (their immediate invoice) with goods to invoice.
          shipments: z.array(
            output({
              shipmentId: id(),
              number: z.string(),
              shippedOn: businessDate(),
              companyId: id(),
              partyId: id(),
              orders: z.array(output({ id: id(), number: z.string() })),
              lines: z.array(
                output({
                  salesOrderLineId: id(),
                  orderId: id().nullable(),
                  orderNumber: z.string().nullable(),
                  description: z.string().nullable(),
                  size: z.string(),
                  shipped: z.string(),
                  invoiced: z.string(),
                  inDraft: z.string(),
                  notInvoiced: z.string(),
                  unitPrice: money.price(z.string().nullable()),
                  netAmount: money.price(z.number().int().nullable()),
                  drafts: z.array(id()),
                }),
              ),
              valueAmount: money.price(z.number().int()),
              depositPaidAmount: money.price(z.number().int()),
              drafts: z.array(id()),
              /** Its immediate invoice's limit: 12 days after it left. B-OP-033: made elsewhere with a paper DDT — by the customer's terms (TD24 by the 15th of the next month, else TD01 within 12 days of the DDT); null: a company outside Italy. */
              deadline: deadline.nullable(),
              /** B-OP-033 (order page N5): recorded as made elsewhere, the paper DDT it left with (its invoice cites it); null: none. */
              paperDdt: output({ number: z.string(), date: z.string() }).nullable(),
              freight: output({ amount: money.price(z.number().int().nullable()), currency: z.string() }),
            }),
          ),
          // ---- end B-W2b-GB02
        }),
      ),
    }),
  },
})

// ---- B-W2b-GB02 (G148): the immediate invoice of a shipment that leaves without a DDT.
export const fromShipmentContract = defineContract({
  body: input({
    shipmentId: id(),
    /**
     * B-OP-045 (order page N6; pick P9: invoices stay one per order): the order whose goods of the shipment this draft bills;
     * required when the shipment carries several orders, else its one order. The freight goes on the first order's invoice.
     */
    salesOrderId: id().optional(),
    causale: z.string().trim().max(MAX_CAUSALE).nullish(),
    payment: paymentInput.nullish(),
    internalNote: z.string().trim().max(4000).nullish(),
  }),
  response: {
    201: output({
      invoice: invoiceView,
      /** The deposit invoices of the order not deducted here, and why. */
      deductions: z.array(output({ depositInvoiceId: id(), number: z.string().nullable(), reason: z.string() })),
      /** The shipment's freight when it is not billed here, and why. */
      freight: z.array(output({ reason: z.string() })),
    }),
  },
})
// ---- end B-W2b-GB02

const choice = output({
  docType: shipType.nullable(),
  suggested: shipType.nullable(),
  allowed: z.array(shipType),
  deadline: deadline.nullable(),
  immediate: deadline.nullable(),
  deferred: deadline.nullable(),
  words: z.string(),
})

/** B-W2a-54 (FIN-058): a part of the DDTs' goods: so many garments of a DDT's order line and size. */
const partInput = input({ ddtId: id(), salesOrderLineId: id(), size: z.string().trim().min(1).max(20), quantity: z.number().int().min(1).max(1_000_000) })
const freightLeft = output({ ddtId: id(), number: z.string(), reason: z.string() })

export const fromDdtsContract = defineContract({
  body: input({
    ddtIds: z.array(id()).min(1).max(100),
    /** The office's pick; left out: the customer's preset when the law allows it, else the rule's. */
    docType: shipType.optional(),
    /** B-W2a-54: only these garments (partial invoicing); left out: all that is left of the DDTs. */
    lines: z.array(partInput).min(1).max(500).optional(),
    /** B-W2a-54: the shipments' freight as charge lines (default true). */
    freight: z.boolean().optional(),
    causale: z.string().trim().max(MAX_CAUSALE).nullish(),
    payment: paymentInput.nullish(),
    internalNote: z.string().trim().max(4000).nullish(),
  }),
  response: {
    201: output({
      invoice: invoiceView,
      choice,
      /** The deposit invoices of the orders not deducted here, and why. */
      deductions: z.array(output({ depositInvoiceId: id(), number: z.string().nullable(), reason: z.string() })),
      /** B-W2a-54: the shipments' freight not billed here, and why. */
      freight: z.array(freightLeft),
    }),
  },
})

/** B-W2a-54 (FIN-059): the deferred invoices due — per customer, company and month, the DDTs a TD24 takes. */
export const deferredContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional() }),
  response: {
    200: output({
      asOf: businessDate(),
      /** The tile "Deferred invoices due by the 15th": how many are open, due within 3 days, late. */
      counts: output({ groups: z.number().int(), open: z.number().int(), dueSoon: z.number().int(), late: z.number().int() }),
      groups: z.array(
        output({
          companyId: id(),
          partyId: id(),
          code: z.string(),
          name: z.string(),
          legalName: z.string(),
          invoiceTiming: z.enum(INVOICE_TIMINGS),
          month: z.string(),
          ddts: z.array(output({ ddtId: id(), number: z.string(), date: z.string(), shipmentNumber: z.string() })),
          valueAmount: money.price(z.number().int()),
          /** The shipments' freight still to bill. */
          freightAmount: money.price(z.number().int()),
          drafts: z.array(id()),
          deadline: deadline.nullable(),
          words: z.string(),
        }),
      ),
    }),
  },
})

/** B-W2a-54 (FIN-059): one TD24 draft of a customer's month of DDTs. */
export const createDeferredContract = defineContract({
  body: input({
    companyId: id(),
    partyId: id(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Expected a month, YYYY-MM.' }),
    freight: z.boolean().optional(),
    causale: z.string().trim().max(MAX_CAUSALE).nullish(),
    payment: paymentInput.nullish(),
    internalNote: z.string().trim().max(4000).nullish(),
  }),
  response: {
    201: output({ invoice: invoiceView, choice, deductions: z.array(output({ depositInvoiceId: id(), number: z.string().nullable(), reason: z.string() })), freight: z.array(freightLeft) }),
  },
})

/** B-W2a-54 (FIN-058): the invoice of a step of an order's payment schedule (a deposit step, or B-W2a-F2 a before-shipping step: its TD02). */
export const fromMilestoneContract = defineContract({ body: input({ milestoneId: id() }), response: { 201: output({ invoice: invoiceView }) } })

export const removeDeductionContract = defineContract({
  params: input({ invoiceId: id(), lineId: id() }),
  querystring: input({ version: z.coerce.number().int().min(1).optional() }),
  response: { 200: output({ invoice: invoiceView }) },
})

const docType = z.enum(INVOICE_DOC_TYPES)

export const settlementContract = defineContract({
  params: input({ orderId: id() }),
  response: {
    200: output({
      settlement: output({
        orderId: id(),
        number: z.string(),
        settled: z.boolean(),
        /** What is missing, as codes (factory-domain invoicing/from-shipment/settlement SettlementGap). */
        gaps: z.array(z.string()),
        /** The same in words (they may name amounts: price grain). */
        missing: money.price(z.array(output({ code: z.string(), message: z.string() }))),
        fullyShipped: z.boolean(),
        fullyInvoiced: z.boolean(),
        documentsFinal: z.boolean(),
        lines: z.array(
          output({ salesOrderLineId: id(), seq: z.number().int(), description: z.string(), size: z.string().nullable(), ordered: z.number().int(), shipped: z.number().int(), invoiced: z.string(), toShip: z.number().int(), closedShort: z.number().int(), toInvoice: z.string() }),
        ),
        invoices: z.array(
          output({
            id: id(),
            docType,
            number: z.string().nullable(),
            status: z.string(),
            grossTotal: money.price(z.number().int()),
            creditedAmount: money.price(z.number().int()),
            paidAmount: money.price(z.number().int()),
            openAmount: money.price(z.number().int()),
            refundDueAmount: money.price(z.number().int()),
            /** B-OM-001 (order money tab M1-B1): the small differences written off on it (still standing); its open amount is less them. */
            writtenOffAmount: money.price(z.number().int()),
            /**
             * B-OM-023 (order money tab; Sales sees payment words, no amounts): where its payment stands, a word-code with no amount —
             * sent to every invoices.view reader, the price grain or not: OPEN · PART_PAID · PAID · CREDITED · REFUND_DUE.
             */
            paymentState: z.enum(INVOICE_PAYMENT_STATES),
            // ── B-OP-022 (order page plan N3; 13-backend §3): this order's part of it (the invoice's whole is grossTotal, its open openAmount) ──
            /** This order's share of the invoice: its gross with the charges on it, split by the net each order's lines carry on it. */
            share: money.price(z.number().int()),
            /** What of that share is still open: less its share of the credit notes and of what is paid (never below 0). */
            openShare: money.price(z.number().int()),
            /** Of that share, the transport and the other charges, VAT included: they are in no line of the order. */
            freight: money.price(z.number().int()),
            /** The other orders it bills — of the invoice's own buyer only — that the reader reaches (orders.view), by number. */
            otherOrders: z.array(output({ id: id(), number: z.string() })),
            /** Its buyer's other orders the reader does not reach: counted, never named. */
            otherOrdersHidden: z.number().int(),
            // ── end B-OP-022 ──
            // ── B-OM-028 (order money tab W-13): what it deducts and what it bills ──
            /** The deposit invoices (TD02) it deducts, in line order, each with the gross it takes off (its deduction lines; price grain). */
            deducts: z.array(output({ id: id(), number: z.string().nullable(), amount: money.price(z.number().int()) })),
            /** The shipments it bills (its goods lines' DDTs), by number; empty for goods invoiced without a DDT. */
            forShipments: z.array(output({ id: id(), number: z.string() })),
            // ── end B-OM-028 ──
          }),
        ),
        // ── B-OM-003 (order money tab M5-B3): the deposit invoices (TD02) of its requests and the credit notes (TD04) of its
        // documents, issued (not DRAFT); `status` is the SDI life (ISSUED → SENT → DELIVERED / NOT_DELIVERABLE / REJECTED / ERROR) ──
        depositInvoices: z.array(
          output({
            id: id(),
            number: z.string().nullable(),
            status: z.string(),
            issueDate: businessDate().nullable(),
            /** Its gross. */
            gross: money.price(z.number().int()),
            /** The gross of its issued credit notes. */
            credited: money.price(z.number().int()),
            /** What issued invoices deduct from it (net, positive). */
            deductedNet: money.price(z.number().int()),
            depositRequestId: id().nullable(),
            /**
             * B-OM-026 (order money tab W-12): where its payment stands, a word-code with no amount, for every invoices.view reader —
             * its request's money laid against its TD02s (B-OM-023's rule): PAID · CREDITED · REFUND_DUE (· OPEN when the money it
             * billed was taken back).
             */
            paymentState: z.enum(INVOICE_PAYMENT_STATES),
            /** B-OM-028 (W-13): the issued invoice that deducted it (the newest, when several did), or null. */
            deductedOn: output({ id: id(), number: z.string().nullable() }).nullable(),
            /** B-OM-028: the payment it was issued for (the issuing rule, as the plan read's `payments[].td02` says it) and its day, or null. */
            forPayment: output({ paymentId: id(), receivedOn: businessDate() }).nullable(),
          }),
        ),
        creditNotes: z.array(
          output({
            id: id(),
            number: z.string().nullable(),
            status: z.string(),
            issueDate: businessDate().nullable(),
            gross: money.price(z.number().int()),
            /** The invoice or deposit invoice it credits. */
            creditOfId: id(),
            /** B-OM-026: CREDITED, or REFUND_DUE while what it credits has a refund due its refunds did not give back (no amount). */
            paymentState: z.enum(INVOICE_PAYMENT_STATES),
          }),
        ),
        // ── end B-OM-003 ──
        invoicedAmount: money.price(z.number().int()),
        creditedAmount: money.price(z.number().int()),
        paidAmount: money.price(z.number().int()),
        depositsPaidWithoutInvoiceAmount: money.price(z.number().int()),
        balanceDueAmount: money.price(z.number().int()),
        refundDueAmount: money.price(z.number().int()),
        /** B-OM-001: the small differences written off on the order's invoices (still standing). */
        writtenOffAmount: money.price(z.number().int()),
        /**
         * B-OP-022 (order page plan N3): Money = this order's share, by the rule the orders list reads (its row's paid and balance):
         * paid (its deposit requests' payments and its share of its invoices' payments, less refunds), still to pay (its gross less
         * what will never be billed, its credit notes' share and what is paid; never below 0), its share of the issued invoices less
         * their credit notes, the deposits received.
         */
        thisOrder: output({
          paid: money.price(z.number().int()),
          stillToPay: money.price(z.number().int()),
          invoicedShare: money.price(z.number().int()),
          depositsPaid: money.price(z.number().int()),
          /** B-OM-001: this order's share of the small differences written off on its invoices (no longer owed). */
          writtenOff: money.price(z.number().int()),
        }),
      }),
    }),
  },
})

export const creditNoteContract = defineContract({
  params: input({ invoiceId: id() }),
  body: input({
    reason: z.enum(CREDIT_REASONS),
    reasonText: z.string().trim().max(500).nullish(),
    /** The whole invoice (nothing of it credited yet). */
    full: z.boolean().optional(),
    /** Some of its lines: each at most its quantity, at its price or lower. */
    lines: z.array(input({ lineId: id(), quantity: quantity().optional(), unitPrice: money.price(unitPrice()) })).max(500).optional(),
    /** An amount (minor units) at one of its VAT treatments, net or VAT included. */
    amount: money.price(amountMinor()),
    amountBasis: notMoney(z.enum(PRICE_BASES).optional()),
    vatRatePct: z.string().trim().max(6).optional(),
    vatNature: z.string().trim().max(5).nullish(),
    vatLegalRef: z.string().trim().max(100).nullish(),
    description: z.string().trim().max(MAX_DESCRIPTION).nullish(),
    internalNote: z.string().trim().max(4000).nullish(),
  }),
  response: { 201: output({ invoice: invoiceView, creditableAmount: money.price(z.number().int()), refundDueAmount: money.price(z.number().int()) }) },
})

// ---- B-TH-062 (threads plan TH-4, N21): the shipped goods of chosen orders, as the drafts Finance's From-DDTs dialog makes.
export const CANDIDATE_HELD_REASONS = ['NOTHING_SHIPPED', 'SHIPPED_WITHOUT_DDT', 'IN_DRAFT', 'INVOICED'] as const
/** Up to 100 orders, comma-separated (the rows picked on the orders list). */
const candidateOrderIds = z
  .string()
  .trim()
  .max(100 * 37)
  .transform((value) => [...new Set(value.split(',').map((part) => part.trim()).filter((part) => part !== ''))])
  .pipe(z.array(id()).min(1).max(100))

export const fromDdtsCandidatesContract = defineContract({
  querystring: input({ orderIds: candidateOrderIds }),
  response: {
    200: output({
      asOf: businessDate(),
      /** One draft per customer and company (and per calendar month of the DDTs, as one TD24 covers one month, and currency). */
      drafts: z.array(
        output({
          partyId: id(),
          companyId: id(),
          code: z.string(),
          name: z.string(),
          legalName: z.string(),
          month: z.string(),
          currency: z.string(),
          orders: z.array(output({ id: id(), number: z.string() })),
          ddts: z.array(output({ ddtId: id(), number: z.string(), date: z.string(), shipmentNumber: z.string(), orderNumber: z.string(), garments: z.string() })),
          /** Garments a new draft takes (shipped less what issued invoices and other drafts hold). */
          garments: z.string(),
          valueAmount: money.price(z.number().int()),
          /** The type the rule suggests for these DDTs together, the ones allowed and the deadline, in words. */
          choice: output({ suggested: shipType.nullable(), allowed: z.array(shipType), deadline: deadline.nullable(), words: z.string() }),
          /** What POST /invoicing/invoices/from-ddts takes for this draft: the dialog opens with it; nothing is made here. */
          body: output({ ddtIds: z.array(id()) }),
        }),
      ),
      /** The chosen orders with nothing to invoice from a DDT now, and why (orders the reader may not invoice are left out). */
      held: z.array(output({ orderId: id(), number: z.string(), reason: z.enum(CANDIDATE_HELD_REASONS), words: z.string(), drafts: z.array(id()) })),
    }),
  },
})
// ---- end B-TH-062
