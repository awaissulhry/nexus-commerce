import { z } from 'zod'
import { CUSTOMS_PAPERS_BY } from '@nexus/factory-domain/shipping/customs/makers'
import { DESTINATION_CLASSES } from '@nexus/factory-domain/shipping/customs/rules'
import { NEEDED_PAPERS, PAPER_MAKERS, PAPER_STATES } from '@nexus/factory-domain/shipping/papers-needed/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/** The papers a shipment needs, each with who makes it (apps/factory-api modules/shipping/papers-needed). */

export const papersSchema = z.object({
  papers: z.array(
    z.object({
      paper: z.enum(NEEDED_PAPERS),
      state: z.enum(PAPER_STATES),
      by: z.enum(PAPER_MAKERS),
      stops: z.boolean(),
      passable: z.boolean().optional(),
      mine: z.boolean(),
      product: z.object({ styleId: z.string(), code: z.string(), name: z.string(), revision: z.number().nullable() }).nullable(),
      number: z.string().nullable(),
      asked: z.object({ name: z.string().nullable(), at: z.string() }).nullable(),
    }),
  ),
  stops: z.number(),
  customs: z.object({ from: z.string(), fromSaid: z.boolean().optional(), other: z.string().nullable().optional(), ownRules: z.boolean().optional(), site: z.string().nullable().optional(), to: z.string().nullable(), destination: z.enum(DESTINATION_CLASSES).nullable(), by: z.enum(CUSTOMS_PAPERS_BY) }),
})
export type Papers = z.infer<typeof papersSchema>
export type PaperRow = Papers['papers'][number]

export const readPapers = (api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Papers> => api.get(`/shipping/shipments/${encodeURIComponent(shipmentId)}/papers-needed`, { schema: papersSchema, signal })

/** "Ask Quality…": one task for who may make it; `name`: whom (null: nobody may yet, it waits on the record). */
export const askForPaper = (api: ApiClient, body: { readonly paper: PaperRow['paper']; readonly styleId?: string; readonly shipmentId?: string; readonly partId?: string; readonly salesOrderId?: string }): Promise<{ taskId: string; name: string | null }> =>
  api.post('/shipping/papers-needed/ask', { body, schema: z.object({ taskId: z.string(), name: z.string().nullable() }), idempotencyKey: newIdempotencyKey() })
