import { z } from 'zod'
import { OPEN_CODES, OPEN_STOPS } from '@nexus/factory-domain/product/new-product/open'
import { COVER_WAITS, type NewProductPart } from '@nexus/factory-domain/product/new-product/rules'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * "A new product" (product/new-product on the server): what the window shows, a copy that goes into use in one press, a customer's design
 * filled from a product like it, the way back, and what is still open on a product. No price and no cost in any answer.
 */

const party = z.object({ id: z.string(), name: z.string() }).nullable()
const picture = z.object({ fileId: z.string(), src: z.string().nullable() }).nullable()

const productSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  productType: z.string(),
  kind: z.string().nullable(),
  kindId: z.string().nullable(),
  customer: party,
  picture,
  ordered: z.string().nullable(),
  sizes: z.array(z.string()),
  madeToMeasure: z.boolean(),
  colours: z.array(z.string()),
  parts: z.object({ steps: z.number(), materials: z.number(), label: z.string().nullable(), pictures: z.number() }),
  certificates: z.array(z.string()),
  needsCertificate: z.boolean(),
})
export type LikeProduct = z.infer<typeof productSchema>

const designSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  productType: z.string(),
  kind: z.string().nullable(),
  kindId: z.string().nullable(),
  customer: party,
  picture,
  order: z.object({ id: z.string(), number: z.string() }).nullable(),
  madeOn: z.string(),
  files: z.number(),
})
export type Design = z.infer<typeof designSchema>

export const offerSchema = z.object({ products: z.array(productSchema), designs: z.array(designSchema), guess: z.string().nullable(), may: z.object({ release: z.boolean(), certificate: z.boolean() }) })
export type Offer = z.infer<typeof offerSchema>

const ASKS = ['RELEASE', 'CERTIFICATE'] as const
export type AskWhat = (typeof ASKS)[number]
export interface Ask {
  readonly what: AskWhat
  readonly title: string
}

const madeSchema = z.object({
  product: z.object({ id: z.string(), code: z.string(), name: z.string(), version: z.number() }),
  released: z.boolean(),
  stops: z.array(z.object({ code: z.string(), words: z.string() })),
  copied: z.object({ steps: z.number(), materials: z.number(), colours: z.number(), label: z.boolean(), pictures: z.number(), certificates: z.array(z.string()) }),
  certificateWaits: z.enum(COVER_WAITS).nullable(),
  notes: z.array(z.string()),
  asked: z.array(z.object({ what: z.enum(ASKS), name: z.string().nullable() })),
  askFailed: z.boolean(),
  mayUndo: z.boolean(),
})
export type Made = z.infer<typeof madeSchema>

export interface LikeBody {
  readonly fromStyleId: string
  readonly name: string
  readonly brandPartyId: string | null
  /** The customer whose order or quote asks for it. */
  readonly ownCustomer?: true
  readonly kindId?: string
  readonly parts: readonly NewProductPart[]
  readonly certificate?: boolean
  readonly asks?: readonly Ask[]
}
export type FillBody = Pick<LikeBody, 'fromStyleId' | 'parts' | 'certificate' | 'asks'>

const BASE = '/product/new-product'
const enc = encodeURIComponent

export const readOffer = (api: ApiClient, query: { readonly designId?: string | undefined; readonly customerId?: string | undefined; readonly find?: string | undefined }, signal?: AbortSignal): Promise<Offer> =>
  api.get(BASE, { query: { designId: query.designId, customerId: query.customerId, find: query.find?.trim() || undefined }, schema: offerSchema, signal })
export const makeLike = (api: ApiClient, body: LikeBody, idempotencyKey: string): Promise<Made> => api.post(BASE, { body, schema: madeSchema, idempotencyKey })
export const fillDesign = (api: ApiClient, styleId: string, body: FillBody, idempotencyKey: string): Promise<Made> => api.post(`${BASE}/${enc(styleId)}/fill`, { body, schema: madeSchema, idempotencyKey })
export const undoMade = (api: ApiClient, styleId: string, idempotencyKey: string) => api.post(`${BASE}/${enc(styleId)}/undo`, { body: {}, schema: z.object({ product: z.object({ id: z.string(), version: z.number() }) }), idempotencyKey })
export const askAbout = (api: ApiClient, styleId: string, ask: Ask, idempotencyKey: string) =>
  api.post(`${BASE}/${enc(styleId)}/ask`, { body: ask, schema: z.object({ task: z.object({ id: z.string(), version: z.number() }), asked: z.string().nullable() }), idempotencyKey })

export const openSchema = z.object({
  things: z.array(z.object({ code: z.enum(OPEN_CODES), stops: z.enum(OPEN_STOPS), words: z.string().nullable(), mine: z.boolean(), who: z.string().nullable(), ask: z.enum(ASKS).nullable() })),
  waits: z.boolean(),
  like: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  has: z.object({ sizes: z.number(), steps: z.number(), materials: z.number(), colours: z.number(), label: z.boolean() }),
})
export type StillOpen = z.infer<typeof openSchema>
export type OpenRow = StillOpen['things'][number]
export const readStillOpen = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<StillOpen> => api.get(`${BASE}/${enc(styleId)}/open`, { schema: openSchema, signal })
