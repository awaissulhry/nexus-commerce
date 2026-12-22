import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** The two small cards the list has itself: until when a customer cancels or changes an order, and what a supplier's invoice may ask more. */

export const UNTIL = ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const
export type Until = (typeof UNTIL)[number]
const until = z.enum(UNTIL).nullable()
const cutoffs = z.object({ cancelCutoffStatus: until, cancelCutoffDays: z.number().nullable(), changeCutoffStatus: until, cancelFeePct: z.string().nullable() })
export type Cutoffs = z.infer<typeof cutoffs>
const cutoffsAnswer = z.object({ source: z.enum(['COMPANY', 'TENANT', 'NONE']), inForce: cutoffs, row: z.object({ version: z.number() }).nullable() })
export type CutoffsRead = z.infer<typeof cutoffsAnswer>

export const readCutoffs = (api: ApiClient, companyId: string): Promise<CutoffsRead> => api.get('/sales/change-requests/settings', { query: { companyId }, schema: cutoffsAnswer })
/** PUT /sales/change-requests/settings: the version read (0: the company has no sales settings of its own yet, they are made with what holds now). */
export const saveCutoffs = (api: ApiClient, companyId: string, read: CutoffsRead, next: Cutoffs, idempotencyKey: string): Promise<CutoffsRead> =>
  api.request('PUT', '/sales/change-requests/settings', { body: { companyId, version: read.row?.version ?? 0, ...next }, schema: cutoffsAnswer, idempotencyKey })

const invoicesAnswer = z.object({
  company: z.object({ version: z.number() }).nullable(),
  effective: z.object({ quantityTolerancePct: z.string(), priceTolerancePct: z.string(), /** A cost: absent for who may not see it. */ differenceToleranceAmount: z.number().optional() }),
  mayManage: z.boolean(),
})
export type InvoicesRead = z.infer<typeof invoicesAnswer>
export interface InvoiceLimits {
  readonly quantityTolerancePct?: string
  readonly priceTolerancePct?: string
  readonly differenceToleranceAmount?: number
}
export const readInvoiceLimits = (api: ApiClient, companyId: string): Promise<InvoicesRead> => api.get('/payables/settings', { query: { companyId }, schema: invoicesAnswer })
/** PUT /payables/settings: only what changed; without a version the company's own row is made. */
export const saveInvoiceLimits = (api: ApiClient, companyId: string, read: InvoicesRead, changed: InvoiceLimits, idempotencyKey: string): Promise<InvoicesRead> =>
  api.request('PUT', '/payables/settings', { body: { companyId, ...(read.company ? { version: read.company.version } : {}), ...changed }, schema: invoicesAnswer, idempotencyKey })
