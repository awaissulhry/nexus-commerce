import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** A scan that a tablet sent and the app refused (apps/factory-api modules/production/scans/contract.ts), read and put away by who looks after the floor's scans. */
const refusalSchema = z.object({
  id: z.string(),
  code: z.string(),
  /** The server's own words, for a code the page has no words for. */
  message: z.string(),
  scanned: z.string().nullable(),
  goodQuantity: z.number(),
  scrapQuantity: z.number(),
  reworkQuantity: z.number(),
  device: z.object({ name: z.string() }),
  worker: z.object({ name: z.string() }).nullable(),
  serverTime: z.string(),
  discardedAt: z.string().nullable(),
  resolvedByScanId: z.string().nullable(),
  resolvedByRequestId: z.string().nullable(),
})
export type RefusedScan = z.infer<typeof refusalSchema>

const at = (id: string): string => `/production/scans/refusals/${encodeURIComponent(id)}`
export const readRefusedScan = async (api: ApiClient, id: string, signal?: AbortSignal): Promise<RefusedScan> => (await api.get(at(id), { schema: z.object({ refusal: refusalSchema }), signal })).refusal
export const putAway = async (api: ApiClient, id: string, idempotencyKey: string): Promise<void> => void (await api.post(`${at(id)}/discard`, { schema: z.object({ refusal: z.object({ id: z.string() }) }), idempotencyKey }))

/** What became of it: it still waits, somebody put it away, or the same scan went through later. */
export const stateOf = (scan: Pick<RefusedScan, 'discardedAt' | 'resolvedByScanId' | 'resolvedByRequestId'>): 'WAITS' | 'AWAY' | 'WENT_THROUGH' => (scan.resolvedByScanId || scan.resolvedByRequestId ? 'WENT_THROUGH' : scan.discardedAt ? 'AWAY' : 'WAITS')
