import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** The four numbers on top of Invoices and Money (GET /invoicing/numbers): each is null for who has not the right of the page behind it. */
const sum = z.object({ currency: z.string(), amount: z.number().optional() })
export const numbersSchema = z.object({
  asOf: z.string(),
  owed: z.object({ sums: z.array(sum), late: z.array(sum), invoices: z.number(), lateCustomers: z.number() }).nullable(),
  cameIn: z.object({ month: z.string(), sums: z.array(sum), payments: z.number() }).nullable(),
  toPay: z.object({ by: z.string(), sums: z.array(sum), invoices: z.number() }).nullable(),
  waiting: z.object({ cameIn: z.number().nullable(), bank: z.number().nullable(), toPay: z.number().nullable() }).default({ cameIn: null, bank: null, toPay: null }),
})
export type MoneyNumbers = z.infer<typeof numbersSchema>
export type MoneySum = z.infer<typeof sum>

export const getMoneyNumbers = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<MoneyNumbers> => api.get('/invoicing/numbers', { query: { companyId }, schema: numbersSchema, signal })
