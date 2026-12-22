import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { countingPrice } from '@nexus/factory-domain/pricing/standing'
import { NO_ROWS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { countingFactsOf, yearOfDay, type AgreedPriceFact } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../core/command'

/**
 * The agreed prices as the office's product readers see them (owr-s4-1 step 1.2; reader 4 "agreedRange + card" and reader 5
 * "Price against cost" of the S4 server brief): the same rows and the same year rule as the one price function
 * (./agreed-or-list.ts, factory-domain sales/pricing/agreed-or-list-price), across the customers the person reaches.
 *
 *   agreedCellsOf   every agreed and offered price (an OFFER prices drafts, so it counts here too: one price on every screen) of
 *                   these products, of the customers and companies the person reaches under pricelists.view (company AND customer:
 *                   a person limited to some customers never reads another's agreed price, the brand wall), per customer, company,
 *                   product and leather of the day's year — else of the latest earlier year that key has (lead 68 answer 6).
 *   agreedRangeOf   per product, every price the Products list's range and margin read: the agreed cells (EUR, R58 a) and
 *                   nothing else. owr-s4-12 ("agreed" means one thing; design § 5q column "agreed price"): a customer's price
 *                   LIST is not an agreed price, so a product with no agreed or offered price has no range ("No agreed price")
 *                   and no margin, also while a customer's list prices it (an order line still falls back to the list for
 *                   its price: the one price function, unchanged).
 *
 * Reads only; the caller marks the money (asMoney('price', …)) and reads it only for a price (or margin) holder.
 */

type Reader = FactoryClient | CommandTx

export interface AgreedCell {
  readonly companyId: string
  readonly partyId: string
  readonly styleId: string
  readonly materialValueId: string
  /** The leather's name (OptionValue.name). */
  readonly material: string
  readonly year: number
  /** The step's first quantity (AgreedPriceStep.fromQty). */
  readonly fromQty: number
  readonly unitPrice: Decimal
  readonly state: 'OFFER' | 'AGREED'
  readonly currency: string
}

/** The agreed prices' wall: the company AND the customer of each row, under pricelists.view. */
const AGREED_SCOPE = { company: 'companyId', party: 'partyId' } as const
/** EUR only (R58 a): a price in another currency is left out, never converted. */
const RANGE_CURRENCY = 'EUR' as const

const keyOf = (row: { readonly companyId: string; readonly partyId: string; readonly styleId: string; readonly materialValueId: string }): string => `${row.companyId}|${row.partyId}|${row.styleId}|${row.materialValueId}`

/** Every agreed and offered price of these products the person reaches, of the year that holds on `day` (see the module comment). */
export async function agreedCellsOf(db: Reader, actor: Actor, input: { readonly styleIds: readonly string[]; readonly partyIds?: readonly string[] | undefined; readonly day: BusinessDate }): Promise<AgreedCell[]> {
  if (input.styleIds.length === 0 || (input.partyIds !== undefined && input.partyIds.length === 0)) return []
  const reach = scopeWhere(actor, PRICE_LISTS_VIEW, AGREED_SCOPE)
  if (reach === NO_ROWS) return []
  const rows = await db.agreedPrice.findMany({
    where: { AND: [reach as Prisma.AgreedPriceWhereInput, { styleId: { in: [...new Set(input.styleIds)] }, year: { lte: yearOfDay(input.day) }, ...(input.partyIds ? { partyId: { in: [...new Set(input.partyIds)] } } : {}) }] },
    select: { companyId: true, partyId: true, styleId: true, materialValueId: true, year: true, unitPrice: true, state: true, standingPrice: true, currency: true, step: { select: { fromQty: true } }, materialValue: { select: { name: true } } },
  })
  const facts = rows.map((row) => ({
    row,
    fact: { styleId: row.styleId, materialValueId: row.materialValueId, year: row.year, fromQuantity: row.step.fromQty, ...countingPrice({ unitPrice: row.unitPrice.toString(), state: row.state, standingPrice: row.standingPrice?.toString() ?? null }) } satisfies AgreedPriceFact,
  }))
  const byKey = new Map<string, AgreedPriceFact[]>()
  for (const { row, fact } of facts) byKey.set(keyOf(row), [...(byKey.get(keyOf(row)) ?? []), fact])
  const counting = new Map([...byKey].flatMap(([key, ofKey]) => countingFactsOf(ofKey, input.day).map((fact) => [`${key}|${fact.year}|${fact.fromQuantity}`, fact] as const)))
  return facts.flatMap(({ row, fact }) => {
    const counts = counting.get(`${keyOf(row)}|${fact.year}|${fact.fromQuantity}`)
    return counts
      ? [{ companyId: row.companyId, partyId: row.partyId, styleId: row.styleId, materialValueId: row.materialValueId, material: row.materialValue.name, year: row.year, fromQty: row.step.fromQty, unitPrice: new Dec(counts.unitPrice), state: counts.state, currency: row.currency }]
      : []
  })
}

/**
 * Per product: every agreed and offered price of the range (the agreed cells in EUR), never a price list entry (owr-s4-12). A product
 * with no agreed or offered price has no entry: the Products list says "No agreed price" and draws no margin.
 */
export async function agreedRangeOf(db: Reader, actor: Actor, input: { readonly styleIds: readonly string[]; readonly partyIds?: readonly string[] | undefined; readonly day: BusinessDate }): Promise<Map<string, Decimal[]>> {
  const out = new Map<string, Decimal[]>()
  if (input.styleIds.length === 0) return out
  for (const cell of await agreedCellsOf(db, actor, input)) {
    if (cell.currency !== RANGE_CURRENCY) continue
    out.set(cell.styleId, [...(out.get(cell.styleId) ?? []), cell.unitPrice])
  }
  return out
}
