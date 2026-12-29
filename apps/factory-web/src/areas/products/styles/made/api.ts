import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { OPEN_CODES } from '@nexus/factory-domain/product/new-product/open'
import { STAY_WHYS } from '@nexus/factory-domain/product/save-and-use/rules'
import type { ApiClient } from '../../../../lib/api/client'
import type { BomLine } from '../api'

/** A product changed where it stands (product/save-and-use on the server): one press, the way back, and who gets the change. No money. */

const certificates = z.array(z.object({ number: z.string() }))
const waiting = { id: z.string(), number: z.string(), version: z.number(), yesTo: z.number().nullable() }

/** What the press would do: every order that waits, and the certificates that the change touches. */
export const lookSchema = z.object({
  orders: z.array(z.object({ ...waiting, why: z.enum(STAY_WHYS).nullable(), takes: z.boolean(), mayTick: z.boolean() })),
  certificates,
  /** What stays empty when it goes into use. */
  empty: z.array(z.enum(OPEN_CODES)),
  stops: z.array(z.object({ code: z.string().nullable().default(null), words: z.string(), said: z.object({ en: z.string(), it: z.string() }).nullable().default(null), asks: z.boolean() })),
  checker: z.string().nullable(),
})
export type Look = z.infer<typeof lookSchema>
export type WaitingOrder = Look['orders'][number]

const savedSchema = z.object({
  version: z.object({ id: z.string(), revision: z.number(), version: z.number() }),
  used: z.boolean(),
  made: z.boolean(),
  was: z.object({ id: z.string(), revision: z.number() }).nullable(),
  ordersMoved: z.number(),
  ordersStayed: z.array(z.object({ ...waiting, why: z.enum(STAY_WHYS) })),
  certificates,
  check: z.object({ asked: z.string().nullable(), failed: z.boolean() }).nullable(),
  asked: z.string().nullable(),
  askFailed: z.boolean(),
})
export type Saved = z.infer<typeof savedSchema>

const orders = z.object({ count: z.number(), first: z.array(z.object({ id: z.string(), number: z.string() })) })
/** Orders that stand on an older version. */
const older = z.array(z.object({ ...waiting, why: z.enum(STAY_WHYS).nullable(), mayTake: z.boolean() }))
export const whoSchema = z.object({ inWork: orders, next: orders, older, may: z.object({ use: z.boolean(), materials: z.boolean(), route: z.boolean() }) })
export type WhoGetsIt = z.infer<typeof whoSchema>

/** What one press sends; the rows by the ids the page read. */
export interface SaveOut {
  readonly revisionId: string
  readonly version: number
  readonly route?: readonly { readonly stepId?: string; readonly departmentId: string; readonly minutes?: string }[]
  readonly materials?: {
    readonly change?: readonly { readonly lineId: string; readonly itemId?: string; readonly itemColourId?: string | null; readonly colourDependent?: boolean; readonly colours?: readonly { readonly colourwayId: string; readonly itemColourId: string | null }[]; readonly qty?: string; readonly sizes?: readonly { readonly size: string; readonly qty: string | null }[] }[]
    readonly add?: readonly { readonly itemId: string; readonly qty: string; readonly uom: BomLine['uom']; readonly placement?: string; readonly itemColourId?: string; readonly colourDependent?: boolean; readonly colours?: readonly { readonly colourwayId: string; readonly itemColourId: string | null }[] }[]
    readonly remove?: readonly string[]
  }
  readonly use: boolean
  readonly ask?: string
  /** The person's own ticks on the orders that wait. */
  readonly orders?: { readonly take?: readonly string[]; readonly leave?: readonly string[] }
  /** The title of the card for who checks the certificate. */
  readonly checkAsk?: string
}

const seg = encodeURIComponent
const passed = (override: OverrideInput | null) => (override ? { override } : {})

export const readWhoGetsIt = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<WhoGetsIt> => api.get(`/product/styles/${seg(styleId)}/who-gets-it`, { schema: whoSchema, signal })
export const saveAndUse = (api: ApiClient, styleId: string, body: SaveOut, override: OverrideInput | null, idempotencyKey: string): Promise<Saved> =>
  api.post(`/product/styles/${seg(styleId)}/save-and-use`, { body: { ...body, ...passed(override) }, schema: savedSchema, idempotencyKey })
const takenSchema = z.object({ moved: z.array(z.object({ id: z.string(), number: z.string(), from: z.string() })), stayed: z.array(z.object({ ...waiting, why: z.enum(STAY_WHYS) })) })
export type Taken = z.infer<typeof takenSchema>
/** Orders put on this version of the product; with the version they had it is the Undo. */
export const takeVersion = (api: ApiClient, styleId: string, versionId: string, orders: readonly string[], idempotencyKey: string): Promise<Taken> =>
  api.post(`/product/styles/${seg(styleId)}/take-version`, { body: { versionId, orders }, schema: takenSchema, idempotencyKey })
/** The same body, before the press: nothing is written. */
export const lookBeforeSave = (api: ApiClient, styleId: string, body: SaveOut): Promise<Look> => api.post(`/product/styles/${seg(styleId)}/save-and-use/look`, { body, schema: lookSchema })
export const versionAgain = (api: ApiClient, styleId: string, revisionId: string, words: { readonly note: string; readonly checkAsk: string; /** An Undo: the version it takes back. */ readonly instead?: string }, override: OverrideInput | null, idempotencyKey: string): Promise<Saved> =>
  api.post(`/product/styles/${seg(styleId)}/revisions/${seg(revisionId)}/use-again`, { body: { ...words, ...passed(override) }, schema: savedSchema, idempotencyKey })
