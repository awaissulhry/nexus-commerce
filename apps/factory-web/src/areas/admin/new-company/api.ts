import { z } from 'zod'
import { COMPANY_STANDING } from '@nexus/factory-domain/org/start'
import type { ApiClient } from '../../../lib/api/client'
import { SITE_KINDS } from '../shared/api'

/** A company from one window (apps/factory-api platform/admin/new-company): what the app works out, the press, what is missing, the way back. */

const count = z.number()
const status = z.enum(['ACTIVE', 'ARCHIVED'])
const LEFT = ['numbers', 'places', 'looks'] as const

const factsSchema = z.object({
  companyCodes: z.array(z.string()),
  siteCodes: z.array(z.string()),
  beside: z.object({ id: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), looks: count }).nullable(),
  numbers: count,
  departments: count,
  places: count,
  may: z.object({ numbers: z.boolean(), places: z.boolean(), looks: z.boolean() }),
})
export type NewCompanyFacts = z.infer<typeof factsSchema>

const madeSchema = z.object({
  company: z.object({ id: z.string(), code: z.string(), name: z.string(), version: count }),
  site: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.enum(SITE_KINDS) }),
  made: z.object({ numbers: count, places: count, helpCalls: count, workCentres: count, departments: count, looks: count }),
  looksOf: z.string().nullable(),
  left: z.array(z.enum(LEFT)),
})
export type MadeCompany = z.infer<typeof madeSchema>

const said = z.object({ set: z.boolean(), may: z.boolean() }).nullable()
export const UNSEEN = ['numbers', 'bank', 'mail', 'notices', 'basis', 'people'] as const
const people = z.array(z.object({ id: z.string(), name: z.string() }))
const startSchema = z.object({
  company: z.object({ id: z.string(), code: z.string(), name: z.string(), country: z.string(), status, version: count }),
  sites: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(SITE_KINDS), status })),
  takesOrders: z.boolean(),
  /** The numbers of its invoices and delivery notes; every other paper makes its own with the first one. */
  lawNumbers: z.enum(['THERE', 'MISSING', 'CLOSED']).optional(),
  numbers: z.object({ missing: count, may: z.boolean() }).nullable(),
  papers: z.object({ missing: z.array(z.string()), may: z.boolean() }),
  invoices: z.object({ missing: z.array(z.string()) }),
  bank: said,
  mail: z.enum(['WORKS', 'TEST', 'PAUSED', 'STOPPED', 'NONE']).nullable(),
  letter: said,
  portalTerms: said,
  /** The signed paper on the workers' data. */
  dataPaper: said.optional(),
  /** The sites where nobody recorded why a worker may be named. */
  basis: z.object({ sites: z.array(z.string()), may: z.boolean() }).nullish(),
  /** What may be missing and this person may not see. */
  unseen: z.array(z.enum(UNSEEN)).optional(),
  who: z.object({ numbers: people, places: people, looks: people, bank: people, notices: people, basis: people.optional() }).optional(),
  workers: count.nullable(),
  putAway: z.object({ may: z.boolean(), last: z.boolean(), standing: z.array(z.object({ what: z.enum(COMPANY_STANDING), count, names: z.array(z.string()) })) }),
})
export type CompanyStart = z.infer<typeof startSchema>

const awaySchema = z.object({ company: z.object({ id: z.string(), name: z.string(), status, version: count }), sites: count })
export type AwayAnswer = z.infer<typeof awaySchema>

export interface NewCompanyBody {
  readonly name: string
  readonly country: string
  readonly kind: (typeof SITE_KINDS)[number]
  readonly street: string
  readonly postalCode: string
  readonly city: string
  readonly province?: string
  readonly taxNumber?: string
  readonly starts?: ReadonlyArray<{ readonly kind: 'INVOICE' | 'DDT'; readonly startValue: number }>
  readonly code?: string
  readonly siteName?: string
  readonly currency?: string
  readonly timezone?: string
  readonly locale?: 'it' | 'en'
}

const of = (companyId: string) => `/org/companies/${encodeURIComponent(companyId)}`
export const readNewCompanyFacts = (api: ApiClient): Promise<NewCompanyFacts> => api.get('/org/new-company', { schema: factsSchema })
export const makeCompany = (api: ApiClient, body: NewCompanyBody, idempotencyKey: string): Promise<MadeCompany> => api.post('/org/new-company', { body, schema: madeSchema, idempotencyKey })
export const readCompanyStart = (api: ApiClient, companyId: string): Promise<CompanyStart> => api.get(`${of(companyId)}/start`, { schema: startSchema })
export const putCompanyAway = (api: ApiClient, company: { readonly id: string; readonly version: number }, idempotencyKey: string): Promise<AwayAnswer> => api.post(`${of(company.id)}/put-away`, { body: { version: company.version }, schema: awaySchema, idempotencyKey })
export const openCompanyAgain = (api: ApiClient, company: { readonly id: string; readonly version: number }, idempotencyKey: string): Promise<AwayAnswer> => api.post(`${of(company.id)}/open-again`, { body: { version: company.version }, schema: awaySchema, idempotencyKey })
