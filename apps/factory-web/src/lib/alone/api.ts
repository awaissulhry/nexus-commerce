import { z } from 'zod'
import type { ApiClient } from '../api/client'
import { newIdempotencyKey } from '../api/client'

/** The switch "alone" of a company (apps/factory-api platform/admin/alone). */
const aloneSchema = z.object({
  companyId: z.string(),
  company: z.string(),
  on: z.object({ at: z.string(), by: z.string().nullable() }).nullable(),
  offAt: z.string().nullable(),
  /** Another active person could say yes now: it does nothing at the moment. */
  others: z.boolean(),
  /** The reader is the Owner: only they switch it on. */
  maySwitchOn: z.boolean(),
  /** The workers of the reader's own name on this company's floor, joined to nobody: counted as somebody else until the Owner says who they are. */
  workers: z.array(z.object({ id: z.string(), name: z.string(), site: z.string() })),
  /** There is exactly one: the question comes ticked. */
  sure: z.boolean(),
  /** A worker the reader makes now under their own name is joined to them at once. */
  joinsNew: z.boolean(),
})
export type AloneState = z.infer<typeof aloneSchema>
/**
 * What a page is told of an ask of one's own: the yes is theirs (MAY), or would be with the switch (SWITCH). PROTECTS: of garments or materials that
 * protect, a second person says it all the same. Null: a second person can.
 */
export type AloneSays = 'MAY' | 'SWITCH' | 'PROTECTS' | null

const path = (companyId: string) => `/org/companies/${encodeURIComponent(companyId)}/alone`
export const readAlone = (api: ApiClient, companyId: string): Promise<AloneState> => api.get(path(companyId), { schema: aloneSchema })
/** On, and joining a worker, ask a fresh code (403 `stepUp`); off never does. */
export const setAlone = (api: ApiClient, companyId: string, asked: { readonly on: boolean; readonly workerIds?: readonly string[] }, key: string = newIdempotencyKey()): Promise<AloneState> =>
  api.request('PUT', path(companyId), { body: asked, schema: aloneSchema, idempotencyKey: key })
/** A second person opened the list of the yeses said alone: their Today says it no more. */
export const lookedAlone = (api: ApiClient, companyId: string): Promise<unknown> => api.post(`${path(companyId)}/looked`, { schema: z.object({ looked: z.boolean() }) })
