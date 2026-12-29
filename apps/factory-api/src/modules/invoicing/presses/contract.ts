import { z } from 'zod'
import { bothWords, businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { DEPOSIT_STAYS } from '@nexus/factory-domain/documents/model'
import { INVOICE_DOC_TYPES } from '@nexus/factory-domain/invoicing/invoices'
import { MAIL_NOT_SENT, MAIL_STATES, MAX_PRESSES, PRESS_KINDS, PRESS_STATUSES, TAX_OFFICE_STATES } from '@nexus/factory-domain/invoicing/presses/rules'
import { money } from '@nexus/factory-domain/money/marked'

/** The routes of the presses that wait on the server ("Invoice and send", "Send the reminder"), and of what stands beside them. */

/** `said`: the sentence in both languages, for a question the page asks in the server's words ("Do it anyway"). */
const problem = output({ code: z.string(), path: z.string(), message: z.string(), said: bothWords().optional() })
const mailProblem = z.enum(Object.keys(MAIL_NOT_SENT) as [keyof typeof MAIL_NOT_SENT])
export const contactView = output({ id: id(), name: z.string(), email: z.string() })

export const pressView = output({
  id: id(),
  kind: z.enum(PRESS_KINDS),
  recordId: id(),
  companyId: id(),
  party: output({ id: id(), name: z.string() }),
  status: z.enum(PRESS_STATUSES),
  goesAt: instant(),
  askedAt: instant(),
  askedBy: output({ id: id(), name: z.string().nullable() }),
  /** Undo takes away a draft that was made for the press. */
  madeRecord: z.boolean(),
  /** The invoice's number once it has one; before that, the number it will get if nobody is faster. */
  number: z.string().nullable(),
  mail: output({ state: z.enum(MAIL_STATES).nullable(), problem: mailProblem.nullable(), to: z.array(z.string()) }),
  taxOffice: output({ state: z.enum(TAX_OFFICE_STATES).nullable(), problem: z.string().nullable() }),
  problems: z.array(problem),
  /** Its time is long over and it is not done: a person looks. */
  late: z.boolean(),
  /** The reader may take it back now. */
  mayUndo: z.boolean(),
})

/** What is invoiced: delivery notes of one customer, a shipment that left without one, or a draft. Exactly one. */
const goods = {
  ddtIds: z.array(id()).min(1).max(100).optional(),
  shipmentId: id().optional(),
  /** Of a shipment that carries several orders: the one this invoice bills. */
  salesOrderId: id().optional(),
  invoiceId: id().optional(),
  /** The draft's version as the person saw it. */
  version: z.number().int().min(1).optional(),
}

export const askInvoicesContract = defineContract({
  body: input({
    items: z
      .array(
        input({
          ...goods,
          contactId: id().optional(),
          /** What the person saw (VAT included beside the list, the goods alone on a ticked row): another sum now is refused, "look again". */
          seen: money.price(input({ gross: z.number().int().optional(), goods: z.number().int().optional() })).optional(),
          /** The day the person saw on it: another day is another date and another number. */
          seenDay: businessDate().optional(),
        }),
      )
      .min(1)
      .max(MAX_PRESSES),
    /** The mail to the customer with the PDF. */
    mail: z.boolean().default(true),
    /** A sentence of the person in that mail. */
    message: z.string().trim().max(1000).optional(),
    /** The e-invoice file to the tax office. Left out: each invoice goes there when its own company is linked. False: to the customer only, on purpose. */
    taxOffice: z.boolean().optional(),
    override: overrideField().optional(),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 201: output({ results: z.array(output({ index: z.number().int(), press: pressView.nullable(), problems: z.array(problem) })), waitSeconds: z.number().int() }) },
})

export const checkInvoiceContract = defineContract({
  body: input(goods),
  response: {
    200: output({
      companyId: id(),
      party: output({ id: id(), name: z.string() }),
      docType: z.enum(INVOICE_DOC_TYPES),
      currency: z.string(),
      netTotal: money.price(z.number().int()),
      vatTotal: money.price(z.number().int()),
      grossTotal: money.price(z.number().int()),
      /** Deposits already taken off. */
      issueDate: businessDate(),
      dueDate: z.string().nullable(),
      /** The number it will get if nobody is faster. */
      numberPreview: z.string().nullable(),
      /** The deposit's own invoices the press makes first, with the numbers they will get: this one takes them off. */
      /** What they paid for these goods before that is not placed on an invoice (a deposit without one of its own): the mail does not ask for it again. */
      paidBefore: money.price(z.number().int()),
      /** What they paid before that this invoice does not take: it stays for the next one. */
      depositKept: money.price(z.number().int()),
      /** What becomes of it: it waits for the next invoice; it is more than the orders ask; or it is not on an invoice that is still open. */
      depositStays: z.enum(DEPOSIT_STAYS),
      depositsFirst: z.array(output({ number: z.string(), gross: money.price(z.number().int()) })),
      orders: z.array(output({ id: id(), number: z.string() })),
      problems: z.array(problem),
      /** Nothing stops it (a warning may still ask for a reason). */
      ready: z.boolean(),
      mail: output({ contacts: z.array(contactView), problem: mailProblem.nullable() }),
      /** `none`: no connection; `practice`: linked, nothing leaves; `linked`. Null: a company outside Italy, no file is made. */
      /** `paused`, `several`: a link that is there and does not work now (paused by an admin; two of them). */
      /** `accountant`: the company's accountant gives the invoices in; nothing is asked for one invoice. */
      taxOffice: z.enum(['accountant', 'none', 'paused', 'several', 'practice', 'linked']).nullable(),
      /** It does not say where to pay: the company has no bank account yet. Said before the press; it stops nobody. */
      noAccount: z.boolean(),
      /** The numbers of the deposit invoices it takes off that nobody gave to the tax office yet: they go with it. */
      depositsUnsent: z.array(z.string()),
      /** Those the tax office refused: a person repairs them first, and this invoice waits. */
      depositsRefused: z.array(z.string()),
      /** From a company outside the EU: the EU country whose import VAT the customer pays at the customs. */
      importVatIn: z.string().nullable(),
      /** The paper as the customer will see it (factory-domain documents: the screen draws it by the same rules as the PDF). */
      paper: money.price(output({ document: z.record(z.string(), z.unknown()), language: z.enum(['it', 'en']), lookId: id().nullable() }).nullable()),
    }),
  },
})

export const undoPressContract = defineContract({ params: input({ pressId: id() }), response: { 200: output({ press: pressView }) } })
export const undoManyContract = defineContract({ body: input({ pressIds: z.array(id()).min(1).max(MAX_PRESSES) }), response: { 200: output({ takenBack: z.number().int(), refused: z.array(output({ id: id(), code: z.string(), number: z.string().nullable() })) }) } })
export const listPressesContract = defineContract({ querystring: input({ companyId: id().optional() }), response: { 200: output({ presses: z.array(pressView) }) } })

export const askRemindersContract = defineContract({
  body: input({
    items: z.array(input({ id: id(), version: z.number().int().min(1), subject: z.string().trim().min(1).max(200).optional(), body: money.price(z.string().trim().min(1).max(8000)).optional() })).min(1).max(MAX_PRESSES),
    /** "Send it anyway", with why: money that may pay it, "I paid" … A stop somebody recorded is lifted, not passed. */
    override: overrideField().optional(),
  }),
  response: { 201: output({ results: z.array(output({ index: z.number().int(), press: pressView.nullable(), problems: z.array(problem) })), waitSeconds: z.number().int() }) },
})

/** Sends an issued invoice (again) by mail: its PDF to a person of the customer. */
export const mailInvoiceContract = defineContract({
  params: input({ invoiceId: id() }),
  body: input({ contactId: id().optional(), message: z.string().trim().max(1000).optional() }),
  response: { 201: output({ emailId: id(), to: z.array(z.string()) }) },
})

/** Who an issued invoice can go to and how it went before; a link to its paper for WhatsApp or by hand. */
export const mailStateContract = defineContract({
  params: input({ invoiceId: id() }),
  response: {
    200: output({
      contacts: z.array(contactView),
      problem: mailProblem.nullable(),
      phone: z.string().nullable(),
      sent: z.array(output({ id: id(), at: instant(), to: z.array(z.string()), status: z.string(), by: z.string().nullable() })),
      maySend: z.boolean(),
    }),
  },
})
export const paperLinkContract = defineContract({
  params: input({ invoiceId: id() }),
  response: { 201: output({ url: z.string(), expiresAt: instant() }) },
})
