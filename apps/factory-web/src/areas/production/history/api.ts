import { z } from 'zod'
import { BASKET_TRACK_ACTS } from '@nexus/factory-domain/production/history/track'
import type { ApiClient } from '../../../lib/api/client'

/**
 * Production › Who had what (S5 N26): GET /production/history (apps/factory-api production/history/contract.ts), with this web's own
 * zod. Newest first, a page of 50 and `nextBefore` for the next one. Never a money field, never a figure of one person.
 */

const person = z.object({ kind: z.enum(['OFFICE', 'WORKER', 'FLOOR', 'SYSTEM', 'RULE']), id: z.string().nullable(), name: z.string().nullable(), hidden: z.boolean() })
export type HistoryPerson = z.infer<typeof person>

const named = z.object({ id: z.string(), name: z.string().nullable() })
const numbered = z.object({ id: z.string(), number: z.string().nullable() })
const department = z.object({ id: z.string(), name: z.string().nullable(), shortName: z.string().nullable() })

export const historyRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  act: z.enum(BASKET_TRACK_ACTS),
  siteId: z.string(),
  basket: z.object({ id: z.string(), code: z.string().nullable() }).nullable(),
  order: numbered.nullable(),
  customer: z.object({ id: z.string(), code: z.string().nullable(), name: z.string().nullable() }).nullable(),
  step: named.nullable(),
  department: department.nullable(),
  toStep: named.nullable(),
  toDepartment: department.nullable(),
  team: named.nullable(),
  to: person.nullable(),
  from: person.nullable(),
  by: person,
  byDevice: z.enum(['TABLET', 'HANDHELD', 'PC']).nullable().optional(),
  reason: z.string().nullable(),
  held: z.object({ from: z.string(), to: z.string().nullable() }).nullable(),
  workerHidden: z.boolean(),
})
export type HistoryRow = z.infer<typeof historyRowSchema>

const pageSchema = z.object({ rows: z.array(historyRowSchema), nextBefore: z.string().nullable(), searchCut: z.boolean() })
export type HistoryAnswer = z.infer<typeof pageSchema>

export interface HistoryAsk {
  readonly q?: string | undefined
  readonly f?: string | undefined
  readonly site?: string | null | undefined
  readonly before?: string | null | undefined
  readonly limit?: number
}

export const readHistory = (api: ApiClient, ask: HistoryAsk, signal?: AbortSignal): Promise<HistoryAnswer> =>
  api.get('/production/history', { query: { q: ask.q || undefined, f: ask.f || undefined, site: ask.site ?? undefined, before: ask.before ?? undefined, limit: ask.limit ?? 50 }, schema: pageSchema, signal })
