import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** What confirmed orders lack before their print, for the person who solves it (the API's production/print-start/needs). */
const needsSchema = z.object({
  rows: z.array(
    z.object({
      kind: z.enum(['CUSTOMER_ASKS', 'PROTECTION', 'CERTIFICATE', 'PRODUCT', 'MATERIAL']),
      on: z.object({ id: z.string(), name: z.string() }),
      /** CUSTOMER_ASKS: what the customer asked, in both languages. */
      said: z.object({ en: z.string(), it: z.string() }).nullable(),
      /** It stands on this order of ours, which nobody sent yet. */
      written: z.object({ id: z.string(), number: z.string() }).nullable(),
      amount: z.object({ quantity: z.string(), uom: z.string() }).nullable(),
      orders: z.array(z.object({ id: z.string(), number: z.string() })),
      count: z.number().int(),
      /** The print cannot start without it (the server says so); a material that is short passes with a reason. */
      stopsPrint: z.boolean(),
      /** The reader may solve it; else the row says who does, without a button. */
      maySolve: z.boolean(),
      /** The roles that solve it, where the reader may not; none: nobody can yet. */
      solvedBy: z.array(z.object({ key: z.string(), name: z.string() })),
    }),
  ),
})
export type PrintNeedRow = z.infer<typeof needsSchema>['rows'][number]
export const readPrintNeeds = async (api: ApiClient, signal?: AbortSignal): Promise<readonly PrintNeedRow[]> => (await api.get('/production/print-start/needs', { schema: needsSchema, signal })).rows
