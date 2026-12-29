import { z } from 'zod'
import { FIRST_PRICE_NO } from '@nexus/factory-domain/sales/pricelists/pricelists'
import type { ApiClient } from '../../../../lib/api/client'

/** The first price of a product (the API's sales/first-price): where it stands today, the press, its way back. Only with the price right. */
const place = {
  no: z.enum(FIRST_PRICE_NO).nullable(),
  /** Left out for a person without the price right (their window never asks). */
  price: z.string().nullable().optional(),
  others: z.boolean(),
  list: z.object({ id: z.string(), name: z.string() }).nullable(),
  until: z.string().nullable(),
}
const productSchema = z.object({ id: z.string(), code: z.string(), name: z.string() })
const answerSchema = z.object({
  company: z.object({ id: z.string(), name: z.string() }),
  currency: z.string(),
  product: productSchema.extend({ open: z.boolean(), oneBrand: z.boolean(), found: z.enum(['YES', 'DRAFT', 'NO_SIZES']) }).nullable(),
  products: z.array(productSchema),
  closes: z.number().int().nullable(),
  everyone: z.object(place).nullable(),
  notReached: z.number().int(),
  own: z.array(z.object({ id: z.string(), name: z.string(), price: z.string().nullable().optional(), others: z.boolean() })),
  ownMore: z.number().int(),
  customer: z.object({ id: z.string(), name: z.string(), ...place, may: z.boolean() }).nullable(),
  may: z.object({ everyone: z.boolean(), customer: z.boolean() }),
})
export type FirstPrice = z.infer<typeof answerSchema>
export type PricePlace = NonNullable<FirstPrice['everyone']>
export type PricedProduct = z.infer<typeof productSchema>

export interface FirstPriceAsk {
  readonly companyId: string
  readonly styleId?: string | undefined
  readonly partyId?: string | undefined
}
export const readFirstPrice = (api: ApiClient, ask: FirstPriceAsk, signal?: AbortSignal): Promise<FirstPrice> => api.get('/sales/first-price', { query: { ...ask }, schema: answerSchema, signal })

export interface FirstPriceBody {
  readonly companyId: string
  readonly styleId: string
  readonly unitPrice: string
  readonly partyId: string | null
  readonly listName: string
}
const madeSchema = z.object({ entryId: z.string(), list: z.object({ id: z.string(), name: z.string() }), until: z.string().nullable() })
export const setFirstPrice = (api: ApiClient, body: FirstPriceBody, idempotencyKey: string): Promise<z.infer<typeof madeSchema>> => api.post('/sales/first-price', { body, schema: madeSchema, idempotencyKey })
export const takeFirstPriceBack = (api: ApiClient, entryId: string, idempotencyKey: string): Promise<{ readonly took: number }> => api.post(`/sales/first-price/${encodeURIComponent(entryId)}/take-back`, { body: {}, schema: z.object({ undone: z.literal(true), took: z.number().int() }), idempotencyKey })
