import { z } from 'zod'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { ApiClient } from '../../../lib/api/client'

/**
 * The customer's catalogue in the portal (apps/factory-api modules/sales/portal-ordering, B-W2b-190; SAL-071; design
 * portal.customer.catalogue, SCR-226): the styles this customer may buy with its prices, the filters' values with their
 * counts, and one style with its colours, the sizes each offers and the price per colour. Prices are decimal strings and
 * come ONLY with the price grain (the API drops them for a role without it: `seesPrices` false). The API's English words
 * (`ppe.words`) are dropped: the page says the PPE category from its code.
 */

export const RANGES = ['ALL', 'OWN_LABEL', 'OPEN_RANGE'] as const
export type RangeFilter = (typeof RANGES)[number]
export const isRange = (value: unknown): value is RangeFilter => typeof value === 'string' && (RANGES as readonly string[]).includes(value)

const colour = z.object({ id: z.string(), code: z.string(), name: z.string() })
/** owb-pd-lm18 (lm18s): the colour library's hex of a style's colour (the card's coloured edge); absent until the read sends it. */
const cardColour = colour.extend({ hex: z.string().nullable().optional() })
export type CatalogueColour = z.infer<typeof colour>

export const styleCardSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  nameI18n: z.object({ it: z.string().optional(), en: z.string().optional() }).nullable(),
  productType: z.string(),
  season: z.string().nullable(),
  ownLabel: z.boolean(),
  /** The leathers it is offered in (absent: an older answer). */
  leathers: z.array(z.string()).optional().catch(undefined),
  colours: z.array(cardColour),
  sizes: z.array(z.string()),
  range: z.string(),
  /** Null: the factory did not say yet if it protects its rider. */
  ppe: z.object({ category: z.string(), standard: z.string().nullable(), class: z.string().nullable() }).nullable(),
  /**
   * owr-s4-33 (plan row 13; the Owner's 4A, 2026-12-02; design prod.js:42 `priceWord`, :82, :148): the customer's own AGREED prices of the
   * product, the lowest and the highest (owr-s4-1); null or absent: nothing agreed — no price is shown at all (the read's list price
   * `priceFrom` is not read any more). The price grain: absent for a person who does not see prices.
   */
  agreed: z.object({ low: z.string(), high: z.string() }).nullable().optional(),
  // ---- owb-pd-lm18 (lm18s; look match A8): optional until the server sends them ----
  /** The style's main picture (else its first colourway's); its bytes through `fetchCataloguePictures`. */
  picture: z.object({ fileId: z.string(), small: z.boolean() }).nullable().optional(),
  /** This customer's own orders with the product ("Order it again…" when above 0). */
  orders: z.number().int().nonnegative().optional(),
  /** The last order with it and that order's lines of it ("Order again"); null: never ordered, or the reader does not read orders. */
  last: z.object({ orderId: z.string(), lineIds: z.array(z.string()), yourNumber: z.object({ seq: z.number(), words: z.object({ it: z.string(), en: z.string() }) }).nullable(), day: z.string(), pieces: z.number() }).nullable().optional().catch(undefined),
  /** What an own design that cannot be bought yet waits for: the factory's work on it, or its price. */
  waitsFor: z.enum(['DESIGN', 'PRICE']).optional().catch(undefined),
  /** owr-s4-f8 (PRODUCTS row 3; prototype prod.js:149): the customer's own design not orderable yet — "The factory works on it", no Order. */
  worksOnIt: z.boolean().optional(),
})
export type StyleCard = z.infer<typeof styleCardSchema>

/**
 * owr-s4-f8 (PORTAL H10; prototype prod.js:165-167 `prodNew`): "A new design… → Ask the factory" makes the customer's own DRAFT product
 * (POST /portal/catalogue/designs); its page opens next. One press, one design (the Idempotency-Key of this press).
 */
export const askNewDesign = (api: ApiClient, body: { name: string; kind: string } | { name: string; productTypeId: string; pictureFileId?: string }, idempotencyKey: string = newIdempotencyKey()) => api.post('/portal/catalogue/designs', { body, schema: newDesignSchema, idempotencyKey })
/** Session 2 PR 2: `pictureWords` says in the reader's language why a picture did not come along (null: it did, or none was given). */
const newDesignSchema = z.object({ styleId: z.string(), code: z.string(), pictureWords: z.object({ it: z.string(), en: z.string() }).nullable().optional() })

/** Session 2 PR 2 (New… in the lines grid): the factory's own kinds a new design may be, by name (its words per language). */
const designKindSchema = z.object({ id: z.string(), code: z.string(), name: z.string(), nameI18n: z.object({ it: z.string().optional(), en: z.string().optional() }).nullable(), productType: z.string() })
export type DesignKind = z.infer<typeof designKindSchema>
export const fetchDesignKinds = (api: ApiClient): Promise<DesignKind[]> => api.get('/portal/catalogue/design-kinds', { schema: z.object({ kinds: z.array(designKindSchema) }) }).then((answer) => answer.kinds)

const facet = z.array(z.object({ value: z.string(), count: z.number() }))
export type Facet = z.infer<typeof facet>

export const catalogueSchema = z.object({
  styles: z.array(styleCardSchema),
  count: z.number(),
  total: z.number(),
  facets: z.object({ categories: facet, seasons: facet, ppe: facet, ownLabel: z.number(), openRange: z.number() }),
  currency: z.string(),
  asOf: z.string(),
  seesPrices: z.boolean(),
})
export type CatalogueRead = z.infer<typeof catalogueSchema>

export interface CatalogueQuery {
  q?: string | null
  category?: string | null
  season?: string | null
  ppe?: string | null
  range?: RangeFilter | null
}

const text = (value: string | null | undefined): string | undefined => (value && value.trim() !== '' ? value.trim() : undefined)

export const fetchCatalogue = (api: ApiClient, query: CatalogueQuery, signal?: AbortSignal): Promise<CatalogueRead> =>
  api.get('/portal/catalogue', {
    query: { q: text(query.q), category: text(query.category), season: text(query.season), ppe: text(query.ppe), range: query.range && query.range !== 'ALL' ? query.range : undefined },
    schema: catalogueSchema,
    signal,
  })

export const styleDetailSchema = z.object({
  style: styleCardSchema.extend({
    description: z.string().nullable(),
    baseSize: z.string().nullable(),
    revision: z.number().nullable(),
    colourways: z.array(colour.extend({ sizes: z.array(z.object({ size: z.string(), offered: z.boolean() })), price: z.string().nullable().optional() })),
    /** owb-pd-lm18 (lm18s; look match A9): the design pictures for the sheet page with their addresses (presigned, short-lived). */
    pictures: z.array(z.object({ fileId: z.string(), side: z.enum(['FRONT', 'BACK']).nullable(), url: z.string(), smallUrl: z.string().nullable().optional(), expiresAt: z.string() })).optional(),
  }),
  currency: z.string(),
  asOf: z.string(),
  seesPrices: z.boolean(),
})
export type StyleDetail = z.infer<typeof styleDetailSchema>
export type StyleColourway = StyleDetail['style']['colourways'][number]

export const fetchStyle = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<StyleDetail> =>
  api.get(`/portal/catalogue/${encodeURIComponent(styleId)}`, { schema: styleDetailSchema, signal })

// ---- owb-pd-lm18 (lm18s): the pictures of the catalogue — ONE route for the cards and the sheet page ---------------------------
const pictureRow = z.object({ styleId: z.string(), fileId: z.string(), url: z.string(), smallUrl: z.string().nullable().optional(), expiresAt: z.string() })
export type CataloguePicture = z.infer<typeof pictureRow>
const picturesAnswer = z.object({ pictures: z.array(pictureRow), asOf: z.string().optional() })

/** At most this many styles per pictures read (the API's limit). */
export const PICTURES_MAX = 60

/**
 * GET /portal/catalogue/pictures?styleIds=… (lm18s) — the cards' main pictures, presigned for a short time: a style outside this
 * customer's catalogue, or with no picture to show, is absent (the brand wall is the API's). Asked in batches of 60.
 */
export async function fetchCataloguePictures(api: ApiClient, styleIds: readonly string[], signal?: AbortSignal): Promise<CataloguePicture[]> {
  const ids = [...new Set(styleIds)]
  const out: CataloguePicture[] = []
  for (let at = 0; at < ids.length; at += PICTURES_MAX) {
    const answer = await api.get('/portal/catalogue/pictures', { query: { styleIds: ids.slice(at, at + PICTURES_MAX).join(',') }, schema: picturesAnswer, signal })
    out.push(...answer.pictures)
  }
  return out
}
