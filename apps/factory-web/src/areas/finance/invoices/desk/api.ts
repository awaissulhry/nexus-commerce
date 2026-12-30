import { z } from 'zod'
import { paperBasics } from '@nexus/factory-domain/documents/look/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { SeenSums } from '@nexus/factory-domain/invoicing/presses/rules'
import { paperDesign } from '@nexus/factory-domain/documents/look/design'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { depositWaitSchema } from '../../../_shared/invoice-waits/api'
import { orderVatSchema } from '../../../_shared/vat-check/api'

/**
 * What the page Invoices reads and presses beside the list of all invoices: what waits (GET /invoicing/work), the presses that wait on the
 * server (/invoicing/presses…), the paper beside the list, the mail of an invoice, the papers of an order by any number.
 */
const party = z.object({ id: z.string(), name: z.string() })
const order = z.object({ id: z.string(), number: z.string() })
const group = <T extends z.ZodType>(row: T) => z.object({ count: z.number(), rows: z.array(row) }).nullable()

const goodsRow = z.object({ key: z.string(), ddtId: z.string().nullable(), shipmentId: z.string().nullable(), salesOrderId: z.string().nullable(), companyId: z.string(), party, orders: z.array(order), pieces: z.string(), what: z.string().nullable(), leftOn: z.string(), terms: z.string(), amount: z.number().optional(), currency: z.string(), noPrice: z.boolean(), until: z.string().nullable(), daysLeft: z.number().nullable(), monthly: z.boolean() })
const refusedRow = z.object({ id: z.string(), number: z.string().nullable(), companyId: z.string(), party, gross: z.number().optional(), currency: z.string(), state: z.enum(['REJECTED', 'ERROR']), code: z.string().nullable(), words: z.string().nullable(), until: z.string().nullable() })
const notSentRow = z.object({ id: z.string(), number: z.string().nullable(), companyId: z.string(), party, docType: z.string(), gross: z.number().optional(), currency: z.string(), issueDate: z.string(), why: z.enum(['NO_LINK', 'NOT_ASKED', 'NOT_SENT']), problem: z.string().nullable(), until: z.string(), daysLeft: z.number() })
const saidRow = z.object({ id: z.string(), version: z.number(), companyId: z.string(), party, order, amount: z.number().optional(), currency: z.string(), paidOn: z.string(), method: z.string().nullable(), note: z.string().nullable(), hasFile: z.boolean(), at: z.string() })
const lateRow = z.object({ id: z.string(), number: z.string(), companyId: z.string(), party, order: order.nullable(), open: z.number().optional(), lateOpen: z.number().optional(), currency: z.string(), dueDate: z.string(), dueDateKnown: z.boolean().optional(), daysLate: z.number(), reminded: z.number(), remindedAt: z.string().nullable(), reminder: z.object({ id: z.string(), version: z.number(), action: z.enum(['EMAIL', 'CALL', 'LETTER']), status: z.enum(['PREPARED', 'APPROVED']) }).nullable() })
const draftRow = z.object({ id: z.string(), version: z.number(), docType: z.string(), companyId: z.string(), party, orders: z.array(order), pieces: z.string(), gross: z.number().optional(), currency: z.string(), startedAt: z.string(), startedBy: z.string().nullable(), until: z.string().nullable(), daysLeft: z.number().nullable() })
export type GoodsRow = z.infer<typeof goodsRow>
export type RefusedRow = z.infer<typeof refusedRow>
export type NotSentRow = z.infer<typeof notSentRow>
export type SaidRow = z.infer<typeof saidRow>
/** Money on a deposit that no invoice of its order takes any more. */
const freeRow = z.object({ depositRequestId: z.string(), companyId: z.string(), party: z.object({ id: z.string(), name: z.string() }), order: z.object({ id: z.string(), number: z.string() }), amount: z.number().optional(), currency: z.string(), mayFree: z.boolean() })
export type FreeRow = z.infer<typeof freeRow>
export type LateRow = z.infer<typeof lateRow>
export type DraftRow = z.infer<typeof draftRow>

export const workSchema = z.object({ asOf: z.string(), goods: group(goodsRow), /** Paid deposits whose invoice waits, and why. */ deposits: group(depositWaitSchema).default(null), free: group(freeRow).default(null), /** Deposits whose VAT is not the one their order says: a person's word first. */ vat: group(orderVatSchema), refused: group(refusedRow), notSent: group(notSentRow), said: group(saidRow), late: group(lateRow), remindersOn: z.array(z.string()), drafts: group(draftRow) })
export type Work = z.infer<typeof workSchema>
/** Takes it off the deposit: it has no place then (payments.record). */
export const freeDeposit = (api: ApiClient, depositRequestId: string, idempotencyKey: string): Promise<unknown> => api.post(`/payments/deposit-requests/${encodeURIComponent(depositRequestId)}/free`, { body: {}, schema: z.object({ depositRequestId: z.string() }).passthrough(), idempotencyKey })
export const getWork = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<Work> => api.get('/invoicing/work', { query: { companyId }, schema: workSchema, signal })

// ── the presses ──────────────────────────────────────────────────────────────────────────────────────────────────────

const problem = z.object({ code: z.string(), path: z.string(), message: z.string(), said: z.object({ en: z.string(), it: z.string() }).optional() })
export type PressProblem = z.infer<typeof problem>
export const pressSchema = z.object({
  id: z.string(),
  kind: z.enum(['INVOICE_SEND', 'REMINDER_SEND']),
  recordId: z.string(),
  companyId: z.string(),
  party,
  status: z.enum(['WAITING', 'TAKEN_BACK', 'REFUSED', 'ACTED', 'DONE']),
  goesAt: z.string(),
  askedAt: z.string(),
  askedBy: z.object({ id: z.string(), name: z.string().nullable() }),
  madeRecord: z.boolean(),
  number: z.string().nullable(),
  mail: z.object({ state: z.enum(['NOT_ASKED', 'QUEUED', 'NOT_SENT']).nullable(), problem: z.string().nullable(), to: z.array(z.string()) }),
  taxOffice: z.object({ state: z.enum(['NOT_ASKED', 'SENT', 'NOT_SENT']).nullable(), problem: z.string().nullable() }),
  problems: z.array(problem),
  late: z.boolean(),
  mayUndo: z.boolean(),
})
export type Press = z.infer<typeof pressSchema>
const asked = z.object({ results: z.array(z.object({ index: z.number(), press: pressSchema.nullable(), problems: z.array(problem) })), waitSeconds: z.number() })
export type Asked = z.infer<typeof asked>

/** What one press invoices: delivery notes of one customer, a shipment without one, or a draft. */
export interface Goods {
  readonly ddtIds?: readonly string[]
  readonly shipmentId?: string
  readonly salesOrderId?: string
  readonly invoiceId?: string
  readonly version?: number
}
export interface InvoiceAsk {
  readonly items: readonly (Goods & { readonly contactId?: string; /** The sums the person saw: another one now is refused. */ readonly seen?: SeenSums; /** The day the person saw on it. */ readonly seenDay?: string })[]
  readonly mail: boolean
  readonly message?: string
  /** Left out: each invoice goes there when its own company is linked. False: to the customer only, a person's word. */
  readonly taxOffice?: boolean
  /** "Do it anyway", with the reason: only for a warning that may be passed. */
  readonly override?: OverrideInput
}

export const listPresses = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<Press[]> => api.get('/invoicing/presses', { query: { companyId }, schema: z.object({ presses: z.array(pressSchema) }), signal }).then((answer) => answer.presses)
export const askInvoices = (api: ApiClient, body: InvoiceAsk, idempotencyKey: string): Promise<Asked> => api.post('/invoicing/presses/invoices', { body, schema: asked, idempotencyKey })
export const askReminders = (api: ApiClient, items: readonly { readonly id: string; readonly version: number; readonly subject?: string; readonly body?: string }[], idempotencyKey: string, override?: OverrideInput): Promise<Asked> => api.post('/invoicing/presses/reminders', { body: { items, ...(override ? { override } : {}) }, schema: asked, idempotencyKey })
export const undoPresses = (api: ApiClient, pressIds: readonly string[], idempotencyKey: string): Promise<{ takenBack: number; refused: { id: string; code: string; number: string | null }[] }> =>
  api.post('/invoicing/presses/undo', { body: { pressIds }, schema: z.object({ takenBack: z.number(), refused: z.array(z.object({ id: z.string(), code: z.string(), number: z.string().nullable() })) }), idempotencyKey })

const contact = z.object({ id: z.string(), name: z.string(), email: z.string() })
export type MailContact = z.infer<typeof contact>
export const lookSchema = z.object({
  companyId: z.string(),
  party,
  docType: z.string(),
  currency: z.string(),
  netTotal: z.number().optional(),
  vatTotal: z.number().optional(),
  grossTotal: z.number().optional(),
  issueDate: z.string(),
  dueDate: z.string().nullable(),
  numberPreview: z.string().nullable(),
  /** The deposit's own invoices the press makes first (their money waited): this one takes them off. */
  /** Paid before, not on an invoice yet: the mail does not ask for it again. */
  paidBefore: z.number().optional(),
  depositsUnsent: z.array(z.string()).optional(),
  /** It does not say where to pay. */
  noAccount: z.boolean().optional(),
  depositsRefused: z.array(z.string()).optional(),
  depositKept: z.number().optional(),
  depositStays: z.enum(['NEXT', 'OVER', 'NOT_HERE']).optional(),
  depositsFirst: z.array(z.object({ number: z.string(), gross: z.number().optional() })),
  orders: z.array(order),
  problems: z.array(problem),
  ready: z.boolean(),
  mail: z.object({ contacts: z.array(contact), problem: z.string().nullable() }),
  taxOffice: z.enum(['accountant', 'none', 'paused', 'several', 'practice', 'linked']).nullable(),
  importVatIn: z.string().nullable().optional(),
  paper: z.object({ document: z.record(z.string(), z.unknown()), language: z.enum(['it', 'en']), lookId: z.string().nullable() }).nullable().optional(),
})
export type Look = z.infer<typeof lookSchema>
/** Only what is invoiced goes with the question: the sum somebody saw belongs to the press, and the server refuses a word it does not know. */
export const lookBefore = (api: ApiClient, { ddtIds, shipmentId, salesOrderId, invoiceId, version }: Goods, signal?: AbortSignal): Promise<Look> =>
  api.post('/invoicing/presses/check', { body: { ddtIds, shipmentId, salesOrderId, invoiceId, version }, schema: lookSchema, idempotencyKey: newIdempotencyKey(), signal })

export const frameSchema = z.object({ basics: paperBasics, design: paperDesign.nullable() })
export type PaperFrame = z.infer<typeof frameSchema>
export const getPaperFrame = (api: ApiClient, companyId: string, lookId: string | null, signal?: AbortSignal): Promise<PaperFrame> => api.get('/invoicing/paper-frame', { query: { companyId, lookId: lookId ?? undefined }, schema: frameSchema, signal })

// ── the mail of an invoice, and without one ──────────────────────────────────────────────────────────────────────────

export const mailStateSchema = z.object({ contacts: z.array(contact), problem: z.string().nullable(), phone: z.string().nullable(), sent: z.array(z.object({ id: z.string(), at: z.string(), to: z.array(z.string()), status: z.string(), by: z.string().nullable() })), maySend: z.boolean() })
export type MailState = z.infer<typeof mailStateSchema>
const seg = encodeURIComponent
export const getMailState = (api: ApiClient, invoiceId: string, signal?: AbortSignal): Promise<MailState> => api.get(`/invoicing/invoices/${seg(invoiceId)}/mail`, { schema: mailStateSchema, signal })
export const mailInvoice = (api: ApiClient, invoiceId: string, body: { contactId?: string; message?: string }, idempotencyKey: string): Promise<{ emailId: string; to: string[] }> =>
  api.post(`/invoicing/invoices/${seg(invoiceId)}/mail`, { body, schema: z.object({ emailId: z.string(), to: z.array(z.string()) }), idempotencyKey })
export const paperLink = (api: ApiClient, invoiceId: string): Promise<{ url: string; expiresAt: string }> => api.post(`/invoicing/invoices/${seg(invoiceId)}/paper-link`, { body: {}, schema: z.object({ url: z.string(), expiresAt: z.string() }), idempotencyKey: newIdempotencyKey() })

// ── the papers of an order, by any number ────────────────────────────────────────────────────────────────────────────

export const foundSchema = z.object({
  orders: z.array(z.object({ id: z.string(), number: z.string(), customerRef: z.string().nullable(), companyId: z.string(), party, foundBy: z.enum(['ORDER', 'INVOICE', 'DDT']), found: z.string().nullable() })),
  invoices: z.array(z.object({ id: z.string(), number: z.string().nullable(), docType: z.string(), companyId: z.string(), party, issueDate: z.string().nullable() })),
  more: z.boolean(),
})
export type Found = z.infer<typeof foundSchema>
export const findPapers = (api: ApiClient, companyId: string, q: string, signal?: AbortSignal): Promise<Found> => api.get('/invoicing/order-papers', { query: { companyId, q }, schema: foundSchema, signal })

/** The office's answer to "I paid", once (POST /sales/orders/:id/payment-notices/:id/answer): it says the notice was dealt with, it books no money. */
export const answerNotice = (api: ApiClient, notice: { id: string; version: number; orderId: string }, state: 'RECORDED' | 'DISMISSED', words: string | null, idempotencyKey: string): Promise<void> =>
  api.post(`/sales/orders/${seg(notice.orderId)}/payment-notices/${seg(notice.id)}/answer`, { body: { version: notice.version, state, ...(words ? { words } : {}) }, schema: z.unknown(), idempotencyKey }).then(() => undefined)

/** An issued invoice goes to the tax office now (invoices.issue and a fresh code). */
export const sendNow = (api: ApiClient, invoiceId: string, idempotencyKey: string): Promise<void> => api.post(`/invoicing/invoices/${seg(invoiceId)}/sdi/send`, { body: {}, schema: z.unknown(), idempotencyKey }).then(() => undefined)
/** "It went another way": the bookkeeper sent the file; `sent: false` takes the word back. */
export const saySentElsewhere = (api: ApiClient, invoiceIds: readonly string[], sent: boolean, idempotencyKey: string): Promise<void> =>
  api.post('/invoicing/invoices/sent-elsewhere', { body: { invoiceIds, sent }, schema: z.unknown(), idempotencyKey }).then(() => undefined)
