import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** What confirmed orders lack before their print, for the person who solves it (the API's production/print-start/needs). */
const needsSchema = z.object({
  rows: z.array(
    z.object({
      kind: z.enum(['CERTIFICATE', 'PRODUCT', 'MATERIAL']),
      on: z.object({ id: z.string(), name: z.string() }),
      amount: z.object({ quantity: z.string(), uom: z.string() }).nullable(),
      orders: z.array(z.object({ id: z.string(), number: z.string() })),
      count: z.number().int(),
      /** The print cannot start without it (the server says so); a material that is short passes with a reason. */
      stopsPrint: z.boolean(),
      /** The reader may solve it; else the row says who does, without a button. */
      maySolve: z.boolean(),
    }),
  ),
})
export type PrintNeedRow = z.infer<typeof needsSchema>['rows'][number]
export const readPrintNeeds = async (api: ApiClient, signal?: AbortSignal): Promise<readonly PrintNeedRow[]> => (await api.get('/production/print-start/needs', { schema: needsSchema, signal })).rows
