import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * What is set once about a company's money, one short fact for each topic (GET /invoicing/settings/topics, invoices.view). A topic the
 * reader has no right to see is null; an amount without its grain is absent, never zero.
 */
export const topicsSchema = z.object({
  companyId: z.string(),
  currency: z.string(),
  inItaly: z.boolean(),
  topics: z.object({
    bank: z.object({ set: z.boolean(), bankName: z.string().nullable() }).nullable(),
    terms: z.object({ active: z.number() }).nullable(),
    reminders: z.object({ on: z.boolean(), steps: z.number(), ready: z.boolean(), maySwitch: z.boolean(), mayManage: z.boolean() }).nullable(),
    deposits: z.object({ defaultPct: z.string().nullable() }).nullable(),
    differences: z.object({ amount: z.number().nullable().optional() }).nullable(),
    tax: z.object({ codes: z.number(), reasons: z.number(), toConfirm: z.number() }),
    taxOffice: z.object({ linked: z.boolean(), practice: z.boolean(), accountant: z.boolean().optional(), stopped: z.enum(['paused', 'several']).nullable().optional() }).nullable(),
    currencies: z.object({ base: z.string(), others: z.array(z.string()) }).nullable(),
    suppliers: z.object({ twoPeopleAbove: z.number().optional(), currency: z.string() }).nullable(),
  }),
})
export type MoneyTopics = z.infer<typeof topicsSchema>

export function getMoneyTopics(api: ApiClient, companyId: string, signal?: AbortSignal): Promise<MoneyTopics> {
  return api.get('/invoicing/settings/topics', { query: { companyId }, schema: topicsSchema, signal })
}
