import { namedFor, type ReaderLocale } from '../../../platform/portal/product-name'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { agreedOrListPrice } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price' // owr-s4-1: the ONE price function
import { mayOffer, offeredSizes, type LineFacts } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CatalogueEntry } from '@nexus/factory-domain/sales/portal-ordering/upload'
import type { ReorderFacts } from '@nexus/factory-domain/sales/portal-ordering/reorder'
import type { CommandTx } from '../../../core/command'
import { everHadList, forEveryCustomer, ownWithoutList } from './no-list'
import { ownDesignsOf } from './own-designs'
import type { PriceChain } from '../pricelists/store'
// owr-s4-1 (step 1.3, S2's yes 2026-11-30): the customer's chain and its own agreed prices come from the one price function's module.
import { ownAgreedOf, portalChainOf } from '../../pricing/portal'

/**
 * The customer's catalogue (B-W2b-190, SAL-071; design portal.customer.catalogue "Only the styles this customer may buy,
 * with their prices"): read in the tenant's scope as the portal person (styles, colourways, variants and price lists are
 * the office's tables; the partner role reads none of them), for ONE customer of ONE company on one day.
 *
 *   prices     the customer's price list chain (sales/pricelists priceChainOf, as quotes and orders read it): the list
 *              its assignment in force names (PartyPriceListAssignment, B-W2b-03; else Party.priceListId), the lists
 *              it falls back to, else the company's BASE list; a colourway's own price, else the style's
 *   styles     a style the chain prices, ACTIVE, of the company (or every company), the open range or the customer's
 *              own label (factory-domain sales/portal-ordering mayOffer)
 *   colourways a colourway is available when ACTIVE, priced, and it offers at least one size (an ACTIVE variant); a
 *              style is in the catalogue when one of its colourways is available
 *   owr-s4-1   (step 1.3, S2's yes) the chain is built by the one price function's module (A/modules/pricing portalChainOf, the
 *              same chain as before) and a colourway's price is read through the one price function (agreedOrListPrice: a
 *              colourway has no leather, so its price IS the list's, as before); a style also carries the customer's OWN agreed
 *              price range (`agreed`, ownAgreedOf; agreed prices are per leather, so never a colourway's price); a style the
 *              customer has an agreed price for is offered even without a list entry (mayOffer still holds), its colourways
 *              available without a list price
 *   no list   a company that never had a price list sells a customer what is its own, with the price to follow (price null): what was made for it
 *              and what it ordered before (./no-list.ts). Once any list was in force, the lists say what is sold and to whom: a style they
 *              leave out stays out, and a customer without a list buys nothing by itself
 *
 * `facts` answers any style and colourway (a draft's line, an old order's line): in the catalogue or not, with its code.
 */

export interface CatalogueColourway {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly available: boolean
  readonly offered: readonly string[]
  /** The customer's net price (list rounding); null: no list prices it. */
  readonly price: string | null
}

export interface CatalogueStyle {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly nameI18n: { readonly it?: string; readonly en?: string } | null
  readonly description: string | null
  readonly productType: string
  readonly season: string | null
  readonly ownLabel: boolean
  readonly range: readonly string[]
  readonly baseSize: string | null
  readonly ppeCategory: string
  readonly protectionSaid: boolean
  readonly ppeStandard: string | null
  readonly ppeClass: string | null
  readonly revisionNow: number | null
  readonly colourways: readonly CatalogueColourway[]
  /** owr-s4-1: the customer's own agreed prices of the style (lowest, highest; decimal strings); null: none. The price grain. */
  readonly agreed: { readonly low: string; readonly high: string } | null
}

/** A design of the customer's own that its catalogue does not offer: what a row that names it is checked against. */
export interface OwnStyle {
  readonly id: string
  readonly code: string
  readonly range: readonly string[]
  readonly colourways: readonly { readonly id: string; readonly code: string; readonly name: string; readonly available: boolean }[]
}

/** The style a described or made-to-measure row names: one of the catalogue, else a design of the customer's own (undefined: neither). */
export const namedStyleOf = (catalogue: Pick<CustomerCatalogue, 'styles' | 'own'>, styleId: string): CatalogueStyle | OwnStyle | undefined => catalogue.styles.get(styleId) ?? catalogue.own.get(styleId)

export interface CustomerCatalogue {
  readonly currency: string
  readonly chain: PriceChain
  /** Styles in the catalogue (at least one colourway available), by id. */
  readonly styles: ReadonlyMap<string, CatalogueStyle>
  /** Every style asked for, sold or not: id → code (for words about a style no longer sold). */
  readonly codes: ReadonlyMap<string, { readonly code: string; readonly name: string }>
  /**
   * Session 2 PR 2 (N5): the customer's OWN designs among the styles asked for that it is not offered (a draft — New… makes one — or not
   * priced yet; ./own-designs, the portal's "Your designs"). A described or made-to-measure row may name one; it is never sold from here: no
   * offered size, no price, never a CATALOGUE line. Empty when no styles were asked for.
   */
  readonly own: ReadonlyMap<string, OwnStyle>
  /**
   * PR-25 (the Owner's R3: a business check is a warning with "Do it anyway", never a stop): the factory's OPEN range among the styles
   * asked for that the catalogue does not offer (no price for this customer yet, or not ACTIVE) — no brand, not archived, of this
   * company or every company; their colours as the catalogue's (everyone's, or made for this customer). Only the OFFICE may name one on
   * a row (./people checkCustomLine, door 'office'): the line keeps STYLE_NOT_SOLD, said as a warning, and the office's Confirm asks to
   * go on anyway (factory-domain office confirmSendChecks). Never another customer's own design (the brand wall). Absent: none read.
   */
  readonly factoryRange?: ReadonlyMap<string, OwnStyle>
  /** Of the styles asked for: those with a price for this customer today, or offered with the price to follow. In use or not. */
  readonly priced: ReadonlySet<string>
  /** Colourways of every style asked for: id → its style, code, name. */
  readonly colourways: ReadonlyMap<string, { readonly styleId: string; readonly code: string; readonly name: string }>
}

const STYLE_SELECT = {
  id: true,
  code: true,
  name: true,
  nameI18n: true,
  description: true,
  productType: true,
  season: true,
  status: true,
  companyId: true,
  brandPartyId: true,
  sizes: true,
  baseSize: true,
  ppeCategory: true, protectionSaid: true,
  ppeStandard: true,
  ppeClass: true,
  colourways: { select: { id: true, code: true, name: true, status: true, brandPartyId: true }, orderBy: { code: 'asc' } },
} as const satisfies Prisma.StyleSelect

/**
 * The catalogue of a customer of a company on a day. `styleIds`: only these styles (a draft's, an order's); undefined:
 * every style the chain prices.
 */
export async function readCatalogue(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds?: readonly string[]; /** the customer reads the answer: `codes` name each product in its language */ readonly locale?: ReaderLocale | null }): Promise<CustomerCatalogue> {
  const company = await db.company.findUnique({ where: { id: input.companyId }, select: { currency: true } })
  const currency = company?.currency ?? 'EUR'
  // owr-s4-1: the chain (as before) and the customer's own agreed prices, from the one price function's module.
  const chain = await portalChainOf(db, { companyId: input.companyId, partyId: input.partyId, currency, day: input.day, styleIds: input.styleIds })
  const agreed = await ownAgreedOf(db, { companyId: input.companyId, partyId: input.partyId, day: input.day, styleIds: input.styleIds })
  const priced = new Set(chain.levels.flatMap((level) => (level.versionId === null ? [] : level.entries.map((entry) => entry.styleId))))
  // Offered with the price to follow: its own before there was a list, and what the factory ticked for every customer.
  const toFollow = new Set([...(priced.size === 0 ? await ownWithoutList(db, input) : []), ...(await forEveryCustomer(db, input))])
  const sold = (styleId: string): boolean => priced.has(styleId) || agreed.has(styleId) || toFollow.has(styleId)
  const wanted = input.styleIds ? [...new Set(input.styleIds)] : [...new Set([...priced, ...agreed.keys(), ...toFollow])]
  const rows = wanted.length === 0 ? [] : await db.style.findMany({ where: { id: { in: wanted } }, select: STYLE_SELECT, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
  // s2-lines-tabs (D7, the brand wall): a colour a Confirm added to our range for one customer is in no other customer's catalogue.
  for (const row of rows) row.colourways = row.colourways.filter((colourway) => colourway.brandPartyId === null || colourway.brandPartyId === input.partyId)
  const offered = rows.filter((row) => sold(row.id) && mayOffer({ status: row.status, companyId: row.companyId, brandPartyId: row.brandPartyId }, input.partyId, input.companyId))
  const ids = offered.map((row) => row.id)
  const variants = ids.length === 0 ? [] : await db.variant.findMany({ where: { styleId: { in: ids }, status: 'ACTIVE' }, select: { styleId: true, colourwayId: true, size: true } })
  const revisions = ids.length === 0 ? [] : await db.styleRevision.findMany({ where: { styleId: { in: ids }, status: 'RELEASED' }, select: { styleId: true, revision: true }, orderBy: { revision: 'desc' } })
  const styles = new Map<string, CatalogueStyle>()
  for (const row of offered) {
    const colourways = row.colourways.map((colourway) => {
      const sizes = offeredSizes(row.sizes, variants.filter((variant) => variant.styleId === row.id && variant.colourwayId === colourway.id).map((variant) => variant.size))
      // owr-s4-1: the one price function; a colourway has no leather, so this is the list's price (as before).
      const price = agreedOrListPrice({ partyId: input.partyId, styleId: row.id, colourwayId: colourway.id, materialValueId: null, orderQuantity: 0, day: input.day }, { listChain: chain.levels, agreed: [] })?.unitPrice ?? null
      return { id: colourway.id, code: colourway.code, name: colourway.name, available: colourway.status === 'ACTIVE' && (price !== null || agreed.has(row.id) || toFollow.has(row.id)) && sizes.length > 0, offered: sizes, price }
    })
    if (!colourways.some((colourway) => colourway.available)) continue
    styles.set(row.id, {
      id: row.id,
      code: row.code,
      name: row.name,
      nameI18n: (row.nameI18n ?? null) as CatalogueStyle['nameI18n'],
      description: row.description,
      productType: row.productType,
      season: row.season,
      ownLabel: row.brandPartyId === input.partyId,
      range: row.sizes,
      baseSize: row.baseSize,
      ppeCategory: row.ppeCategory,
      protectionSaid: row.protectionSaid,
      ppeStandard: row.ppeStandard,
      ppeClass: row.ppeClass,
      revisionNow: revisions.find((revision) => revision.styleId === row.id)?.revision ?? null,
      colourways,
      agreed: agreed.get(row.id) ?? null, // owr-s4-1
    })
  }
  const named = await namedFor(db, rows, input.locale)
  const unsold = [...new Set(input.styleIds ?? [])].filter((id) => !styles.has(id))
  const own = unsold.length === 0 ? [] : await ownDesignsOf(db, { companyId: input.companyId, partyId: input.partyId, offered: [], styleIds: unsold })
  // PR-25: the factory's open range asked for and not offered (read above already: no other read; the colours were walled above).
  const range = rows.filter((row) => unsold.includes(row.id) && row.brandPartyId === null && row.status !== 'ARCHIVED' && (row.companyId === null || row.companyId === input.companyId))
  return {
    currency,
    chain,
    styles,
    own: new Map(own.map((row) => [row.id, { id: row.id, code: row.code, range: row.sizes, colourways: row.colourways.map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name, available: colourway.status === 'ACTIVE' })) }])),
    factoryRange: new Map(range.map((row) => [row.id, { id: row.id, code: row.code, range: row.sizes, colourways: row.colourways.map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name, available: colourway.status === 'ACTIVE' })) }])), // PR-25
    priced: new Set(wanted.filter(sold)),
    codes: new Map(named.map((row) => [row.id, { code: row.code, name: row.name }])),
    colourways: new Map(rows.flatMap((row) => row.colourways.map((colourway) => [colourway.id, { styleId: row.id, code: colourway.code, name: colourway.name }] as const))),
  }
}

/**
 * The products a customer may NAME at its own door (ask a price for, take a leather of): what it is offered today, and its own label's, also
 * while they are drawn, and what it has already: a product with a price agreed with it, of any year, or on an order of its own that was not
 * cancelled. Any other product without a label may be another customer's: neither read nor asked.
 */
export async function namedByCustomer(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate }): Promise<ReadonlySet<string>> {
  const { styles } = await readCatalogue(db, input)
  const own = await db.style.findMany({ where: { brandPartyId: input.partyId, status: { not: 'ARCHIVED' }, OR: [{ companyId: null }, { companyId: input.companyId }] }, select: { id: true } })
  const agreed = await db.agreedPrice.findMany({ where: { companyId: input.companyId, partyId: input.partyId }, select: { styleId: true }, distinct: ['styleId'] })
  const ordered = await db.salesOrderLine.findMany({ where: { partyId: input.partyId, takenOut: false, order: { companyId: input.companyId, status: { not: 'CANCELLED' } } }, select: { styleId: true }, distinct: ['styleId'] })
  return new Set([...styles.keys(), ...own.map((style) => style.id), ...[...agreed, ...ordered].flatMap((row) => (row.styleId ? [row.styleId] : []))])
}

/**
 * What a customer finds on its product page: LISTED (a price list or a price agreed with it), OWN (there was never a list: its own products
 * alone), NOTHING; EVERYONE: no list and no agreed price, but the factory ticked products for every customer.
 */
export const CUSTOMER_OFFERS = ['LISTED', 'OWN', 'EVERYONE', 'NOTHING'] as const
export type CustomerOffer = (typeof CUSTOMER_OFFERS)[number]
export async function customerOfferOf(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate }): Promise<CustomerOffer> {
  const ever = await everHadList(db, input.companyId, input.day)
  if (ever) {
    const company = await db.company.findUnique({ where: { id: input.companyId }, select: { currency: true } })
    const chain = await portalChainOf(db, { ...input, currency: company?.currency ?? 'EUR', styleIds: undefined })
    if (chain.levels.some((level) => level.versionId !== null) || (await ownAgreedOf(db, input)).size > 0) return 'LISTED'
  }
  if ((await forEveryCustomer(db, input)).size > 0) return 'EVERYONE'
  return ever ? 'NOTHING' : 'OWN'
}

/**
 * owr-s4-1 (step 1.3): a line's facts with ITS price from the one price function (A/modules/pricing requestLinePricesOf: the line's
 * leather and the pieces of its key over the request); `price` undefined: the catalogue's own (the list's, as before). The price
 * holds only while the colour is available, as factsOf's.
 */
export function factsOfLine(catalogue: CustomerCatalogue, styleId: string, colourwayId: string, price: string | null | undefined): ReorderFacts | null {
  const facts = factsOf(catalogue, styleId, colourwayId)
  return facts && facts.sold && price !== undefined ? { ...facts, priceNow: facts.colourwayActive ? price : null } : facts
}

/** A line's facts as the catalogue holds them today (null: the style is unknown). */
export function factsOf(catalogue: CustomerCatalogue, styleId: string, colourwayId: string): ReorderFacts | null {
  const style = catalogue.styles.get(styleId)
  const code = catalogue.codes.get(styleId)
  if (!style) {
    if (!code) return null
    const colourway = catalogue.colourways.get(colourwayId)
    return { styleCode: code.code, sold: false, colourwayName: colourway?.name ?? '', colourwayActive: false, offered: [], priceNow: null, revisionNow: null }
  }
  const colourway = style.colourways.find((entry) => entry.id === colourwayId)
  const facts: LineFacts = {
    styleCode: style.code,
    sold: true,
    colourwayName: colourway?.name ?? catalogue.colourways.get(colourwayId)?.name ?? '',
    colourwayActive: colourway?.available ?? false,
    offered: colourway?.offered ?? [],
    priceNow: colourway?.available ? colourway.price : null,
  }
  return { ...facts, revisionNow: style.revisionNow }
}

/** The catalogue as the upload's check reads it: by style code (upper case), available colourways only. */
export function uploadIndexOf(catalogue: CustomerCatalogue): Map<string, CatalogueEntry> {
  return new Map(
    [...catalogue.styles.values()].map((style) => [
      style.code.toUpperCase(),
      { styleId: style.id, styleCode: style.code, colourways: style.colourways.filter((colourway) => colourway.available).map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name, offered: colourway.offered })) },
    ]),
  )
}
