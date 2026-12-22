import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'

/** `POST /compliance/labels/standard` (compliance.labels.manage): one product's garment label from its own facts; one it has is kept. */
const madeSchema = z.object({ label: z.object({ id: z.string(), code: z.string(), revision: z.number() }), made: z.boolean() })
export type StandardLabel = z.infer<typeof madeSchema>

export const makeStandardLabel = (api: ApiClient, body: { readonly styleId: string; readonly companyId?: string }, idempotencyKey: string): Promise<StandardLabel> =>
  api.request('POST', '/compliance/labels/standard', { body, schema: madeSchema, idempotencyKey })
