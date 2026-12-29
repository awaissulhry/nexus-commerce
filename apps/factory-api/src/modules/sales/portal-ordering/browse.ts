import { everyNameOf } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { ownAgreedOf } from '../../pricing/portal'
import { PPE_CATEGORIES, type PpeCategory } from '@nexus/factory-domain/product/styles/rules'
import { PPE_WORDS, priceShown, rangeLabel, type RangeFilter } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { appClock } from '../../../platform/portal/tasks/clock'
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { isDraftKeeper, portalReader, type PortalReader } from '../portal-orders/access'
import { lastOrdersOf, type LastOrder } from './last-order'
import { readCatalogue, type CatalogueStyle } from './catalogue'
import { styleLeatherNamesOf } from './choice-leather'
import { ownDesignsOf, type OwnDesign } from './own-designs' // owr-s4-f8: the customer's own designs its catalogue does not offer
// owb-pd-lm18s: the cards' pictures, colours' hex and own orders; the Design sheet's pictures.
import { ordersWith, cardExtrasOf, cardFieldsOf, designPicturesOf, pictureAddresses, type CardExtras } from './catalogue-pictures'
import { systemCallerOf } from '../../../platform/files/files'
// B-W2b-227: a style's names and descriptions per language (StyleText) on the cards and in the search.
import { catalogueTextsOf, type CatalogueTexts } from '../../product/style-texts/texts'
import { companyDay } from '../../../core/zones'
import { portalDay } from '../../../platform/portal/clock'

/**
 * The customer's catalogue in the portal (B-W2b-190, SAL-071; design portal.customer.catalogue "Styles you can buy",
 * filters and the style detail). Partner sessions with portal.catalogue.view; read in the tenant's scope as the person
 * (./catalogue). Prices only with the price grain (the contract marks them).
 *
 *   GET /portal/catalogue?q=&category=&season=&ppe=&range=   the styles you can buy: code, name, colours with their sizes,
 *                                                            the size range, the certificate class, your price ("from"),
 *                                                            own label or open range; the filters' values with counts
 *   GET /portal/catalogue/:styleId                           one style: colours, sizes per colour, price per colour, the
 *                                                            PPE category, standard and class, the revision it is made to
 *
 * owb-pd-lm18s (additive): each card's `picture`, `colours[].hex` and `orders`, and the style's `pictures` (the Design sheet):
 * ./catalogue-pictures.ts.
 */

/**
 * B-W2b-278 (FU4:04): the PPE words are looked up by the style's own codes (Style.ppeCategory: NOT_PPE, CATEGORY_I …, the
 * product rules' PPE_CATEGORIES), never through a cast to the table's keys: a table keyed by other codes (B-W2b-190's NONE /
 * CAT_I, which B-W2b-F17 put right in the table) no longer compiles, so the catalogue's words come from the API, not the code.
 */
const isPpeCategory = (code: string): code is PpeCategory => (PPE_CATEGORIES as readonly string[]).includes(code)
const ppeWordsOf = (code: string) => (isPpeCategory(code) ? PPE_WORDS[code] : { it: code, en: code })

/** What the customer reads about its protection; null while nobody of ours said it yet. */
const ppeOf = (style: Pick<CatalogueStyle, 'ppeCategory' | 'protectionSaid' | 'ppeStandard' | 'ppeClass'>) => (style.protectionSaid ? { category: style.ppeCategory, standard: style.ppeStandard, class: style.ppeClass, words: ppeWordsOf(style.ppeCategory) } : null)

/** What a card says beside the catalogue's own read: the leathers the product is offered in, and the customer's last order with it. */
interface CardFacts {
  readonly leathers: ReadonlyMap<string, readonly string[]>
  readonly last: ReadonlyMap<string, LastOrder>
}
const cardFactsOf = async (reader: PortalReader, styleIds: readonly string[]): Promise<CardFacts> => ({
  leathers: await reader.inTenant((db) => styleLeatherNamesOf(db, styleIds)),
  last: await lastOf(reader, styleIds),
})
/** The last orders, only for who reads the customer's orders. */
const lastOf = (reader: PortalReader, styleIds: readonly string[]): Promise<Map<string, LastOrder>> => {
  const scope = { companyId: reader.session.company.id, partyId: reader.session.partyId }
  return can(reader.actor, PORTAL_SALES_ORDERS_VIEW, scope) ? reader.inTenant((db) => lastOrdersOf(db, { ...scope, styleIds })) : Promise.resolve(new Map())
}

function cardOf(style: CatalogueStyle, extras: CardExtras, facts: CardFacts) {
  const available = style.colourways.filter((colourway) => colourway.available)
  const sizes = style.range.filter((size) => available.some((colourway) => colourway.offered.includes(size)))
  // owb-pd-lm18s: the card's picture, its colours' hex and the customer's own orders with it (./catalogue-pictures).
  const added = cardFieldsOf(style, extras)
  return {
    id: style.id,
    code: style.code,
    name: style.name,
    nameI18n: style.nameI18n,
    productType: style.productType,
    season: style.season,
    ownLabel: style.ownLabel,
    colours: available.map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name, hex: added.hexOf(colourway.id) })),
    sizes,
    leathers: [...(facts.leathers.get(style.id) ?? [])],
    range: rangeLabel(sizes),
    ppe: ppeOf(style),
    agreed: asMoney('price', style.agreed), // owr-s4-1: the customer's own agreed prices (the one price function)
    picture: added.picture,
    last: facts.last.get(style.id) ?? null,
    orders: added.orders,
  }
}

/** B-W2b-227: the card's Italian and English names from the style's texts (W1's nameI18n where no text gives one). */
function withTexts<Card extends { nameI18n: CatalogueStyle['nameI18n'] }>(card: Card, texts: CatalogueTexts | undefined): Card {
  if (!texts || Object.keys(texts.nameI18n).length === 0) return card
  return { ...card, nameI18n: { ...(card.nameI18n ?? {}), ...texts.nameI18n } }
}

/** What a card of an own design says beside the design: its last order, how many orders, and the prices agreed for it. */
interface OwnFacts {
  readonly last: ReadonlyMap<string, LastOrder>
  readonly orders: ReadonlyMap<string, number>
  readonly agreed: ReadonlyMap<string, { readonly low: string; readonly high: string }>
}
const ownFactsOf = async (reader: PortalReader, styleIds: readonly string[], day: BusinessDate): Promise<OwnFacts> => {
  const scope = { companyId: reader.session.company.id, partyId: reader.session.partyId, styleIds }
  return {
    last: await lastOf(reader, styleIds),
    orders: await reader.inTenant((db) => ordersWith(db, { ...scope, drafts: isDraftKeeper(reader) })),
    agreed: await reader.inTenant((db) => ownAgreedOf(db, { ...scope, day })),
  }
}

function ownDesignCardOf(style: OwnDesign, facts: OwnFacts) {
  // Not released: the factory works on it. Released with no price agreed: its price. Else nothing (made to measure, it has no size to pick).
  const waitsFor = style.status === 'DRAFT' ? ('DESIGN' as const) : facts.agreed.has(style.id) ? null : ('PRICE' as const)
  return {
    id: style.id,
    code: style.code,
    name: style.name,
    nameI18n: (style.nameI18n ?? null) as CatalogueStyle['nameI18n'],
    productType: style.productType,
    season: style.season,
    ownLabel: true,
    colours: [],
    sizes: [],
    leathers: [],
    range: '',
    ppe: ppeOf(style),
    agreed: asMoney('price', facts.agreed.get(style.id) ?? null),
    picture: null,
    last: facts.last.get(style.id) ?? null,
    ...(waitsFor ? { waitsFor } : {}),
    orders: facts.orders.get(style.id) ?? 0,
    worksOnIt: true,
  }
}

/** Session 2 PR 4: in the list it says its own size range too, so the lines grid offers it ("offered" stays the catalogue's word: no colour, no Order). */
export const ownDesignInListOf = (style: OwnDesign, facts: OwnFacts) => ({ ...ownDesignCardOf(style, facts), sizes: [...style.sizes] })

export interface CatalogueQuery {
  readonly q?: string | undefined
  readonly category?: string | undefined
  readonly season?: string | undefined
  readonly ppe?: string | undefined
  readonly range: RangeFilter
}

const count = (values: readonly (string | null)[]) => {
  const counts = new Map<string, number>()
  for (const value of values) if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([value, n]) => ({ value, count: n }))
}

export async function browseCatalogue(app: FastifyInstance, request: FastifyRequest, query: CatalogueQuery) {
  const reader = portalReader(app, request)
  const now = appClock(app).now()
  const catalogue = await reader.inTenant(async (db) => readCatalogue(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day: await companyDay(db, reader.session.company.id, now) }))
  const all = [...catalogue.styles.values()]
  // B-W2b-227: the private-label filter stays readCatalogue's (mayOffer: another brand's own style is never offered); the
  // cards and the search read the style's names in every language.
  const texts = await reader.inTenant((db) => catalogueTextsOf(db, all.map((style) => style.id), reader.session.person.locale))
  // owr-s2-fl3: a draft keeper's counts hold its customer's drafts too (ordersWith; the list's drafts option is the same rule).
  const extras = await reader.inTenant((db) => cardExtrasOf(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, styles: all, drafts: isDraftKeeper(reader) }))
  const facts = await cardFactsOf(reader, all.map((style) => style.id))
  const q = query.q?.trim().toLowerCase()
  const matches = all.filter((style) => {
    if (q && !`${style.code} ${style.name} ${style.nameI18n?.it ?? ''} ${style.nameI18n?.en ?? ''} ${(texts.get(style.id)?.names ?? []).join(' ')}`.toLowerCase().includes(q)) return false
    if (query.category && style.productType !== query.category) return false
    if (query.season && style.season !== query.season) return false
    if (query.ppe && ppeOf(style)?.category !== query.ppe) return false
    if (query.range === 'OWN_LABEL' && !style.ownLabel) return false
    if (query.range === 'OPEN_RANGE' && style.ownLabel) return false
    return true
  })
  // owr-s4-f8: the customer's own designs not offered yet, after its offered ones (the same filters: words, kind, "Your designs").
  const designs = await reader.inTenant((db) => ownDesignsOf(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, offered: all.map((style) => style.id) }))
  const designNames = q ? await reader.inTenant((db) => everyNameOf(db, designs.map((style) => style.id))) : null
  const own = designs.filter((style) => {
    if (q && !`${style.code} ${style.name} ${(designNames?.get(style.id) ?? []).join(' ')}`.toLowerCase().includes(q)) return false
    if (query.category && style.productType !== query.category) return false
    return query.range !== 'OPEN_RANGE'
  })
  const ownFacts = await ownFactsOf(reader, own.map((style) => style.id), await portalDay(request, now))
  return {
    styles: [...matches.map((style) => withTexts(cardOf(style, extras, facts), texts.get(style.id))), ...own.map((style) => ownDesignInListOf(style, ownFacts))],
    count: matches.length + own.length,
    total: all.length,
    facets: {
      categories: count(all.map((style) => style.productType)),
      seasons: count(all.map((style) => style.season)),
      ppe: count(all.flatMap((style) => (style.protectionSaid ? [style.ppeCategory] : []))),
      ownLabel: all.filter((style) => style.ownLabel).length,
      openRange: all.filter((style) => !style.ownLabel).length,
    },
    currency: catalogue.currency,
    asOf: toUtcIso(now),
    seesPrices: reader.seesPrices,
  }
}

export async function catalogueStyle(app: FastifyInstance, request: FastifyRequest, styleId: string) {
  const reader = portalReader(app, request)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const now = appClock(app).now()
  const catalogue = await reader.inTenant(async (db) => readCatalogue(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day: await companyDay(db, reader.session.company.id, now), styleIds: [styleId] }))
  const style = catalogue.styles.get(styleId)
  if (!style) {
    // owr-s4-f8: the customer's OWN design not offered yet opens ("The factory works on it"); any other style that is not in the
    // customer's catalogue: the same answer as a style that does not exist.
    const [own] = await reader.inTenant((db) => ownDesignsOf(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, offered: [], styleId }))
    if (!own) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
    return {
      style: { ...ownDesignCardOf(own, await ownFactsOf(reader, [styleId], await portalDay(request, now))), description: own.description, baseSize: own.baseSize, revision: null, colourways: [], pictures: [] },
      currency: catalogue.currency,
      asOf: toUtcIso(now),
      seesPrices: reader.seesPrices,
    }
  }
  const text = (await reader.inTenant((db) => catalogueTextsOf(db, [styleId], reader.session.person.locale))).get(styleId)
  // owb-pd-lm18s: the card's added fields, and the Design sheet's pictures with their addresses (presigned after the reads, as
  // the tenant's system: the partner role holds no store account).
  const extras = await reader.inTenant((db) => cardExtrasOf(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, styles: [style], drafts: isDraftKeeper(reader) }))
  const design = designPicturesOf(extras.pictures.get(styleId) ?? [])
  const addresses = design.length > 0 ? await pictureAddresses(systemCallerOf(request)(reader.session.tenantId), design) : new Map<string, { url: string; smallUrl: string; expiresAt: string }>()
  return {
    style: {
      ...withTexts(cardOf(style, extras, await cardFactsOf(reader, [styleId])), text),
      pictures: design.flatMap((picture) => {
        const address = addresses.get(picture.id)
        return address ? [{ fileId: picture.id, side: picture.side, ...address }] : []
      }),
      description: text?.own.longDescription ?? text?.own.shortDescription ?? style.description,
      baseSize: style.baseSize,
      revision: style.revisionNow,
      colourways: style.colourways
        .filter((colourway) => colourway.available)
        .map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name, sizes: style.range.map((size) => ({ size, offered: colourway.offered.includes(size) })), price: asMoney('price', colourway.price === null ? null : priceShown(colourway.price)) })),
    },
    currency: catalogue.currency,
    asOf: toUtcIso(now),
    seesPrices: reader.seesPrices,
  }
}
