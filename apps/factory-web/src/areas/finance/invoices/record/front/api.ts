import { z } from 'zod'
import type { ApiClient } from '../../../../../lib/api/client'
import { newIdempotencyKey } from '../../../../../lib/api/client'

/** The language an invoice is written in (GET …/language-currency; PUT …/language on a draft; null: as the customer's). */
const languageSchema = z.object({ languageCurrency: z.object({ version: z.number(), language: z.object({ code: z.string(), source: z.enum(['INVOICE', 'CONTACT', 'CUSTOMER']), decided: z.object({ code: z.string() }) }) }) })
export interface InvoiceLanguage {
  readonly version: number
  readonly code: string
}
const said = (answer: z.infer<typeof languageSchema>): InvoiceLanguage => ({ version: answer.languageCurrency.version, code: answer.languageCurrency.language.code })
export const getLanguage = (api: ApiClient, invoiceId: string, signal?: AbortSignal): Promise<InvoiceLanguage> => api.get(`/invoicing/invoices/${encodeURIComponent(invoiceId)}/language-currency`, { schema: languageSchema, signal }).then(said)
export const putLanguage = (api: ApiClient, invoiceId: string, version: number, language: string): Promise<InvoiceLanguage> =>
  api.request('PUT', `/invoicing/invoices/${encodeURIComponent(invoiceId)}/language`, { body: { version, language }, schema: languageSchema, idempotencyKey: newIdempotencyKey() }).then(said)
