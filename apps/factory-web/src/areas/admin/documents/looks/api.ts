import { z } from 'zod'
import { lookAnswer, lookPage, looksPage, lookWithDesign, stoppedAnswer, usedAnswer, type LookPage, type LooksPage, type LookView, type LookWithDesign } from '@nexus/factory-domain/documents/look/contracts'
import { READY_LOOKS, type PaperDesign, type ReadyLook } from '@nexus/factory-domain/documents/look/design'
import type { Paper } from '@nexus/factory-domain/documents/look/papers'
import { DOCUMENT_LANGUAGES, type DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/**
 * How the papers look: the calls (apps/factory-api platform/documents/looks and modules/invoicing/look.ts). Every answer is checked
 * against factory-domain's own shapes.
 */
const seg = (value: string): string => encodeURIComponent(value)

export const getLooksPage = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<LooksPage> => api.get('/documents/looks', { query: { companyId }, schema: looksPage, signal })
export const getLook = (api: ApiClient, lookId: string, signal?: AbortSignal): Promise<LookPage> => api.get(`/documents/looks/${seg(lookId)}`, { schema: lookPage, signal })
export const listVersions = (api: ApiClient, companyId: string, partyId: string | null, signal?: AbortSignal): Promise<LookWithDesign[]> =>
  api.get('/documents/looks/versions', { query: { companyId, partyId: partyId ?? undefined }, schema: z.object({ looks: z.array(lookWithDesign) }), signal }).then((answer) => answer.looks)

/** A draft of these people's look: the one they have begun; asked for a ready look or a version, that one. `fresh`: always a new one. */
export const draftLook = (api: ApiClient, body: { companyId: string; partyId?: string; from?: string; ready?: ReadyLook; fresh?: boolean }): Promise<LookWithDesign> =>
  api.post('/documents/looks', { body, schema: lookAnswer, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.look)
export const saveDesign = (api: ApiClient, lookId: string, version: number, design: PaperDesign): Promise<LookWithDesign> =>
  api.request('PUT', `/documents/looks/${seg(lookId)}`, { body: { version, design }, schema: lookAnswer, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.look)
export const deleteDraft = (api: ApiClient, look: { id: string; version: number }): Promise<void> =>
  api.request('DELETE', `/documents/looks/${seg(look.id)}`, { query: { version: look.version }, schema: z.object({ deleted: z.string() }), idempotencyKey: newIdempotencyKey() }).then(() => undefined)

const used = (answer: { look: LookView }): LookView => answer.look
export const applyReady = (api: ApiClient, companyId: string, ready: ReadyLook, idempotencyKey: string): Promise<LookView> => api.post('/documents/looks/use-ready', { body: { companyId, ready }, schema: usedAnswer, idempotencyKey }).then(used)
export const applyLook = (api: ApiClient, lookId: string, body: { version: number; partyId?: string; papers: readonly Paper[] }, idempotencyKey: string): Promise<LookView> =>
  api.post(`/documents/looks/${seg(lookId)}/use`, { body, schema: usedAnswer, idempotencyKey }).then(used)
export const applyAgain = (api: ApiClient, lookId: string, idempotencyKey: string): Promise<LookView> => api.post(`/documents/looks/${seg(lookId)}/use-again`, { schema: usedAnswer, idempotencyKey }).then(used)
/** The way back of a use. `discard`: a version made and used in one press leaves no draft behind. */
export const takeBack = (api: ApiClient, lookId: string, discard: boolean, idempotencyKey: string): Promise<void> =>
  api.post(`/documents/looks/${seg(lookId)}/take-back`, { body: { discard }, schema: z.object({ state: z.string() }), idempotencyKey }).then(() => undefined)
export const stopLooks = (api: ApiClient, companyId: string, partyId: string | null, idempotencyKey: string): Promise<string[]> =>
  api.post('/documents/looks/stop', { body: { companyId, ...(partyId ? { partyId } : {}) }, schema: stoppedAnswer, idempotencyKey }).then((answer) => answer.lookIds)
export const resumeLooks = (api: ApiClient, companyId: string, lookIds: readonly string[], idempotencyKey: string): Promise<void> =>
  api.post('/documents/looks/resume', { body: { companyId, lookIds }, schema: stoppedAnswer, idempotencyKey }).then(() => undefined)

/** The PDF of a look with a made-up paper, and with a real invoice (a new tab: the browser sends the session's cookie). */
export const samplePdfHref = (lookId: string, paper: Paper, language: DocumentLanguage): string => `/api/documents/looks/${seg(lookId)}/preview?paper=${paper}&language=${language}`
export const invoicePdfHref = (invoiceId: string, lookId: string, language: DocumentLanguage): string => `/api/invoicing/invoices/${seg(invoiceId)}/paper-preview?lookId=${seg(lookId)}&language=${language}`

// ── invoices and their paper ─────────────────────────────────────────────────────────────────────────────────────────

const party = z.object({ id: z.string(), name: z.string() })
const shownPaper = z.object({ id: z.string(), number: z.string().nullable(), draft: z.boolean(), party })
export type ShownPaper = z.infer<typeof shownPaper>
export type BillPaper = 'INVOICE' | 'CREDIT_NOTE'

/** The invoices or credit notes a look can be shown with, the newest first (invoices.view). */
export const listPapers = (api: ApiClient, query: { companyId: string; paper: BillPaper; partyId?: string; q?: string }, signal?: AbortSignal): Promise<ShownPaper[]> =>
  api.get('/invoicing/papers', { query, schema: z.object({ papers: z.array(shownPaper) }), signal }).then((answer) => answer.papers)

const invoicePaper = z.object({
  invoiceId: z.string(),
  version: z.number(),
  number: z.string().nullable(),
  draft: z.boolean(),
  party,
  paper: z.enum(['INVOICE', 'CREDIT_NOTE']),
  language: z.enum(DOCUMENT_LANGUAGES),
  /** The look it has of its own (a draft) or was issued with; `look`: the one its paper has, or would have now. */
  lookId: z.string().nullable(),
  look: z.object({ id: z.string(), revision: z.number(), ready: z.enum(READY_LOOKS).nullable(), own: z.boolean() }).nullable(),
  ownColumns: z.array(z.object({ key: z.string(), label: z.object({ it: z.string(), en: z.string() }) })),
  lineNames: z.array(z.string()),
  lineKeys: z.array(z.string()),
  paperWords: z.record(z.string(), z.record(z.string(), z.string())),
  /** What the paper says; absent for a person without the price right, null while the invoice names no buyer. */
  document: z.record(z.string(), z.unknown()).nullable().optional(),
  mayChange: z.boolean(),
})
export type InvoicePaper = z.infer<typeof invoicePaper>

export const getInvoicePaper = (api: ApiClient, invoiceId: string, language?: DocumentLanguage, signal?: AbortSignal): Promise<InvoicePaper> => api.get(`/invoicing/invoices/${seg(invoiceId)}/paper`, { query: { language }, schema: invoicePaper, signal })
export const savePaperWords = (api: ApiClient, invoiceId: string, words: InvoicePaper['paperWords']): Promise<number> =>
  api.request('PUT', `/invoicing/invoices/${seg(invoiceId)}/paper-words`, { body: { words }, schema: z.object({ version: z.number() }), idempotencyKey: newIdempotencyKey() }).then((answer) => answer.version)
/** A look for one draft invoice: its draft, its use, and its way back (`back`: the look the invoice had of its own before). */
export const draftInvoiceLook = (api: ApiClient, invoiceId: string): Promise<string> => api.post(`/invoicing/invoices/${seg(invoiceId)}/look`, { schema: z.object({ lookId: z.string() }), idempotencyKey: newIdempotencyKey() }).then((answer) => answer.lookId)
export const applyInvoiceLook = (api: ApiClient, invoiceId: string, lookId: string, idempotencyKey: string): Promise<void> =>
  api.request('PUT', `/invoicing/invoices/${seg(invoiceId)}/look`, { body: { lookId }, schema: z.object({ version: z.number(), lookId: z.string() }), idempotencyKey }).then(() => undefined)
export const dropInvoiceLook = (api: ApiClient, invoiceId: string, back: string | null, idempotencyKey: string): Promise<number> =>
  api.request('DELETE', `/invoicing/invoices/${seg(invoiceId)}/look`, { query: { back: back ?? undefined }, schema: z.object({ version: z.number(), lookId: z.string().nullable() }), idempotencyKey }).then((answer) => answer.version)

/** Active customers of the company by name (parties.view), for a look of their own. */
export const listCustomers = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<{ id: string; name: string }[]> =>
  api
    .get('/parties', { query: { role: 'CUSTOMER,BRAND', status: 'ACTIVE', companyId, limit: 200 }, schema: z.object({ parties: z.array(z.object({ id: z.string(), legalName: z.string(), tradeName: z.string().nullable() })) }), signal })
    .then((answer) => answer.parties.map((row) => ({ id: row.id, name: row.tradeName?.trim() || row.legalName })))
