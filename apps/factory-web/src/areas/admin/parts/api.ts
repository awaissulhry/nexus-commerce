import { z } from 'zod'
import { PARTS, type Part } from '@nexus/factory-domain/org/parts'
import type { ApiClient } from '../../../lib/api/client'

/** The parts of the app a company uses (apps/factory-api platform/admin/parts). */

const partSchema = z.object({
  part: z.enum(PARTS),
  on: z.boolean(),
  inUse: z.boolean(),
  /** Switched off with this much work of it not finished yet. */
  open: z.number().optional(),
  chosen: z.boolean().nullable(),
  version: z.number(),
  changedAt: z.string().nullable(),
  changedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
})
export type PartFact = z.infer<typeof partSchema>
const listSchema = z.object({ parts: z.array(partSchema), mayChange: z.boolean() })
export type PartList = z.infer<typeof listSchema>
const choiceSchema = z.object({ part: partSchema, before: z.boolean().nullable() })

const of = (companyId: string) => `/org/companies/${encodeURIComponent(companyId)}/parts`
export const readParts = (api: ApiClient, companyId: string): Promise<PartList> => api.get(of(companyId), { schema: listSchema })
/** `on: null` takes a choice back. */
export const choosePart = (api: ApiClient, companyId: string, part: Part, body: { readonly on: boolean | null; readonly version: number }, idempotencyKey: string) =>
  api.request('PUT', `${of(companyId)}/${part}`, { body, schema: choiceSchema, idempotencyKey })
