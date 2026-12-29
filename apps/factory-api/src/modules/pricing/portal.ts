import type { FactoryClient } from '@nexus/factory-db'
import { countingPrice } from '@nexus/factory-domain/pricing/standing'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { listPriceText, type ChainLevel } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { countingFactsOf, yearOfDay, type AgreedPriceFact, type RequestPriceSource } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../core/command'
import { priceChainOf, type PriceChain } from '../sales/pricelists/store'
import { agreedOrListPrices } from './agreed-or-list'

/**
 * The one price function for the portal's readers (owr-s4-1 step 1.3, S2's yes 2026-11-30 02:22; readers 1–3 of the S4 server brief):
 * the customer's catalogue (sales/portal-ordering catalogue.ts), its draft's order hint (requests.ts) and the office's view and accept
 * of its request (office.ts) ask here, so the portal shows the price the office confirms.
 *
 *   portalChainOf        the customer's list chain: the list of its terms with this company (PartyCompanyTerms), else the list its
 *                        assignment in force on the day names (PartyPriceListAssignment), else Party.priceListId, then the lists it
 *                        falls back to, else the company's BASE list (sales/pricelists priceChainOf). Moved here from catalogue.ts so
 *                        only the one function builds the chain (the wall one-source.vitest).
 *   ownAgreedOf          the customer's OWN agreed and offered prices with the company on a day, per product: the lowest and highest
 *                        (the catalogue's "agreed" range; the caller marks it money.price) — the day's year, else the latest earlier
 *                        year per product + leather. A product with one is offered even without a list entry.
 *   requestLinePricesOf  the ONE price of each catalogue line of one request: its leather (PortalOrderRequestLine.materialValueId) and
 *                        the pieces of ALL its lines of that product + leather (R19 a) — drafts and SENT requests read it live (R16 a).
 *                        owb-of-wf4: OUR price typed by hand on the line (`handUnitPrice`, the office's Prices sheet) comes first:
 *                        the line's price is then that one, not the live one (the design's priceBy 'hand', core.js repriceLine).
 *   requestLineUnitPricesOf  the same, with WHERE each price comes from (HAND · AGREED · OFFER · LIST; s2-lines-tabs).
 *
 * Reads only, in the caller's scope (the tenant's office scope as the portal person, as the catalogue reads it). Only the asking
 * customer's agreed rows are read: customer B's never price customer A.
 */

type Reader = FactoryClient | CommandTx

const dayValue = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

/**
 * The list the customer is priced from on the day: the one of its terms with THIS company (as an order and a quote read it, parties/company-terms
 * priceListFor), else its assignment in force, else the party's list (as catalogue.ts read it).
 */
async function partyListOf(db: Reader, companyId: string, partyId: string, day: BusinessDate): Promise<string | null> {
  const terms = await db.partyCompanyTerms.findFirst({ where: { partyId, companyId, endedAt: null, priceListId: { not: null } }, select: { priceListId: true } })
  if (terms) return terms.priceListId
  const at = dayValue(day)
  const assigned = await db.partyPriceListAssignment.findFirst({ where: { partyId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gte: at } }] }, orderBy: { validFrom: 'desc' }, select: { priceListId: true } })
  if (assigned) return assigned.priceListId
  return (await db.party.findUnique({ where: { id: partyId }, select: { priceListId: true } }))?.priceListId ?? null
}

/** The portal's list chain of a customer of a company on a day (see the module comment). */
export async function portalChainOf(db: Reader, input: { readonly companyId: string; readonly partyId: string; readonly currency: string; readonly day: BusinessDate; readonly styleIds?: readonly string[] | undefined }): Promise<PriceChain> {
  return priceChainOf(db, { companyId: input.companyId, currency: input.currency, partyListId: await partyListOf(db, input.companyId, input.partyId, input.day), pinnedVersionId: null, day: input.day, styleIds: input.styleIds })
}

/** The customer's own agreed (and offered) prices per product: the lowest and highest, decimal strings (see the module comment). */
export async function ownAgreedOf(db: Reader, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds?: readonly string[] | undefined }): Promise<Map<string, { readonly low: string; readonly high: string }>> {
  const out = new Map<string, { low: string; high: string }>()
  if (!isUuid(input.companyId) || !isUuid(input.partyId)) return out
  const styleIds = input.styleIds?.filter((styleId) => isUuid(styleId))
  if (styleIds !== undefined && styleIds.length === 0) return out
  const rows = await db.agreedPrice.findMany({
    where: { companyId: input.companyId, partyId: input.partyId, year: { lte: yearOfDay(input.day) }, ...(styleIds ? { styleId: { in: [...new Set(styleIds)] } } : {}) },
    select: { styleId: true, materialValueId: true, year: true, unitPrice: true, state: true, standingPrice: true, step: { select: { fromQty: true } } },
  })
  const keyOf = (row: { readonly styleId: string; readonly materialValueId: string }): string => `${row.styleId}|${row.materialValueId}`
  const byKey = new Map<string, AgreedPriceFact[]>()
  for (const row of rows) byKey.set(keyOf(row), [...(byKey.get(keyOf(row)) ?? []), { styleId: row.styleId, materialValueId: row.materialValueId, year: row.year, fromQuantity: row.step.fromQty, ...countingPrice({ unitPrice: row.unitPrice.toString(), state: row.state, standingPrice: row.standingPrice?.toString() ?? null }) }])
  const prices = new Map<string, Decimal[]>()
  for (const facts of byKey.values()) for (const fact of countingFactsOf(facts, input.day)) prices.set(fact.styleId, [...(prices.get(fact.styleId) ?? []), new Dec(fact.unitPrice)])
  for (const [styleId, list] of prices) {
    const sorted = [...list].sort((a, b) => a.comparedTo(b))
    out.set(styleId, { low: listPriceText(sorted[0]!.toString()), high: listPriceText(sorted.at(-1)!.toString()) })
  }
  return out
}

/** A Draft / Sent line's unit price and where it comes from (s2-lines-tabs). */
export interface LinePrice {
  /** Decimal text. */
  readonly unitPrice: string
  readonly source: RequestPriceSource
  /** The price list it stands in (a LIST price); absent: none. */
  readonly listId?: string | undefined
}

/** A request's line as it is priced: its product, colour, leather, pieces, and our price typed by hand on it (a line of any kind). */
export interface RequestLineAsk {
  readonly id: string
  readonly styleId: string
  readonly colourwayId: string
  readonly materialValueId: string | null
  readonly sizes: readonly { readonly quantity: number }[]
  readonly handUnitPrice?: { toString(): string } | null | undefined
}

/** The ONE price of each line of one request that names a product and its colour, with where it comes from, by line id (null: none). */
export async function requestLineUnitPricesOf(
  db: Reader,
  request: { readonly companyId: string; readonly partyId: string },
  day: BusinessDate,
  chain: readonly ChainLevel[],
  lines: readonly RequestLineAsk[],
): Promise<Map<string, LinePrice | null>> {
  const prices = await agreedOrListPrices(db, {
    companyId: request.companyId,
    partyId: request.partyId,
    day,
    chain,
    lines: lines.map((line) => ({ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: line.materialValueId, pieces: line.sizes.reduce((total, size) => total + size.quantity, 0) })),
  })
  // owb-of-wf4: a price of ours typed by hand on the line is the line's price (the live one stays behind it, for "Back").
  const hand = new Map(lines.flatMap((line) => (line.handUnitPrice === null || line.handUnitPrice === undefined ? [] : [[line.id, line.handUnitPrice.toString()] as const])))
  return new Map(
    [...prices.entries()].map(([id, price]): [string, LinePrice | null] => {
      const typed = hand.get(id)
      if (typed !== undefined) return [id, { unitPrice: typed, source: 'HAND' }]
      return [id, price === null ? null : { unitPrice: price.unitPrice, source: price.source, ...(price.list ? { listId: price.list.listId } : {}) }]
    }),
  )
}

/** The ONE price of each catalogue line of one request (its leather, the pieces of its key over the request), by line id. */
export async function requestLinePricesOf(
  db: Reader,
  request: { readonly companyId: string; readonly partyId: string },
  day: BusinessDate,
  chain: readonly ChainLevel[],
  lines: readonly RequestLineAsk[],
): Promise<Map<string, string | null>> {
  const prices = await requestLineUnitPricesOf(db, request, day, chain, lines)
  return new Map([...prices.entries()].map(([id, price]) => [id, price?.unitPrice ?? null]))
}
