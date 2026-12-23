import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'

/** "Print without them": the labels of this work order print although a textile part has no fibres; one reason for all of them, kept. */
export const withoutFibresPath = (workOrderId: string): string => `/production/serials/work-orders/${encodeURIComponent(workOrderId)}/without-fibres`
export const withoutFibresSchema = z.object({ workOrderId: z.string(), labelTemplateId: z.string() })
export const sayWithoutFibres = (api: ApiClient, workOrderId: string, reason: string, idempotencyKey: string): Promise<unknown> => api.request('POST', withoutFibresPath(workOrderId), { body: { reason }, schema: withoutFibresSchema, idempotencyKey })

/** What a label's wait says of its fibres (the answer of the check and of the print). */
export interface FibresWhy {
  readonly parts?: readonly string[] | undefined
  readonly materials?: readonly { readonly id: string; readonly code: string; readonly name: string; readonly lacks: 'FIBRES' | 'WEIGHT' | 'SUBSTITUTE'; readonly by?: string | undefined }[] | undefined
}
