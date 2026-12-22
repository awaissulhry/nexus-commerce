import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../../lib/api/client'
import type { BomLine } from '../api'

/** A product changed where it stands (product/save-and-use on the server): one press, the way back, and who gets the change. No money. */

const savedSchema = z.object({
  version: z.object({ id: z.string(), revision: z.number(), version: z.number() }),
  used: z.boolean(),
  made: z.boolean(),
  was: z.object({ id: z.string(), revision: z.number() }).nullable(),
  ordersMoved: z.number(),
  asked: z.string().nullable(),
  askFailed: z.boolean(),
})
export type Saved = z.infer<typeof savedSchema>

const orders = z.object({ count: z.number(), first: z.array(z.object({ id: z.string(), number: z.string() })) })
export const whoSchema = z.object({ inWork: orders, next: orders, may: z.object({ use: z.boolean(), materials: z.boolean(), route: z.boolean() }) })
export type WhoGetsIt = z.infer<typeof whoSchema>

/** What one press sends; the rows by the ids the page read. */
export interface SaveOut {
  readonly revisionId: string
  readonly version: number
  readonly route?: readonly { readonly stepId?: string; readonly departmentId: string }[]
  readonly materials?: {
    readonly change?: readonly { readonly lineId: string; readonly qty?: string; readonly sizes?: readonly { readonly size: string; readonly qty: string | null }[] }[]
    readonly add?: readonly { readonly itemId: string; readonly qty: string; readonly uom: BomLine['uom']; readonly placement?: string }[]
    readonly remove?: readonly string[]
  }
  readonly use: boolean
  readonly ask?: string
}

const seg = encodeURIComponent
const passed = (override: OverrideInput | null) => (override ? { override } : {})

export const readWhoGetsIt = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<WhoGetsIt> => api.get(`/product/styles/${seg(styleId)}/who-gets-it`, { schema: whoSchema, signal })
export const saveAndUse = (api: ApiClient, styleId: string, body: SaveOut, override: OverrideInput | null, idempotencyKey: string): Promise<Saved> =>
  api.post(`/product/styles/${seg(styleId)}/save-and-use`, { body: { ...body, ...passed(override) }, schema: savedSchema, idempotencyKey })
export const versionAgain = (api: ApiClient, styleId: string, revisionId: string, note: string, override: OverrideInput | null, idempotencyKey: string): Promise<Saved> =>
  api.post(`/product/styles/${seg(styleId)}/revisions/${seg(revisionId)}/use-again`, { body: { note, ...passed(override) }, schema: savedSchema, idempotencyKey })
