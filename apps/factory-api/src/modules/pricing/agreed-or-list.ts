import { LEATHER_NAME, type ReaderLocale, leatherNameIn } from '../../platform/portal/product-name'
import type { FactoryClient } from '@nexus/factory-db'
import { countingPrice } from '@nexus/factory-domain/pricing/standing'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { ChainLevel } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { agreedBefore, agreedOrListPrice, piecesByKey, priceKeyOf, yearOfDay, type AgreedPriceFact, type AgreedStepFact, type UnitPrice } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import type { CommandTx } from '../../core/command'

/**
 * THE ONE PRICE FUNCTION's reads (owr-s4-1 step 1.1; plan.md § 1 group 1, R16 a, R19 a; the pure rule is factory-domain
 * sales/pricing/agreed-or-list-price `agreedOrListPrice`). Every reader of a unit price for a customer asks here — the portal's
 * order hint and catalogue, the office's Confirm / accept (orders/pricing newLineDraft), the office's order line search, the
 * Products list range, Price against cost and the Prices reads — so one customer, product, leather and number of pieces gives
 * ONE price on every screen. Never a second price source (the wall A/modules/pricing/one-source.vitest.test.ts).
 *
 *   agreedSourcesOf    the customer's agreed and offered prices of one selling company for these products, of every year up to
 *                      the day's (the pure rule takes the day's year, else the latest earlier one per product + leather), and the
 *                      customer's quantity steps of those years. ONLY the asking customer's rows: customer B's agreed price never
 *                      prices customer A (the brand wall), whatever the reader's reach.
 *   agreedOrListPrices the answer for every line of ONE order or request: the pieces of all its lines of one product + leather are
 *                      summed (R19 a) before the step is picked; the fallback is the chain the caller builds TODAY (S4 lead answer
 *                      8, no behaviour change): the portal's (portal-ordering catalogue partyListOf: the customer's list by the
 *                      assignment of the day) or the orders' (quotes list-price chainForQuote: the list of the customer's terms
 *                      with the company); both end in sales/pricelists priceChainOf.
 *   leathersOfPicks    the leather of a typed line: its picked value of a MATERIAL option group (OptionGroup.takes).
 *   orderLineLeathers  the leather of an order line: its SalesOrderLineOption of a MATERIAL group (SalesOrderLine has no column).
 *   orderLineLeatherNames  the same leather with its option value's name (owr-b-83, F16: every place that SHOWS a confirmed line's
 *                      leather reads it here — the office order page and sheet, the portal's sheet and order page).
 *   agreedStylesOf     the products the customer has an agreed or offered price for (any leather), on a day.
 *
 * Reads only, with the caller's client (a request's or a command's): never writes, never marks money — the caller shows a price
 * only with the price grain (asMoney('price', …)). A confirmed line and an invoice are never repriced: only drafts, sent requests
 * and lines being made ask (R16 a, the readers' rule).
 */

type Reader = FactoryClient | CommandTx

/** One line to price. `id` is the caller's key of the line (a line id, or its place). */
export interface PriceLine {
  readonly id: string
  readonly styleId: string
  readonly colourwayId: string
  /** The leather chosen (an OptionValue of the style's MATERIAL group); null: none. */
  readonly materialValueId: string | null
  /** The line's own pieces (all sizes); the step is picked by the pieces of ALL lines of its key. */
  readonly pieces: number
}

export interface PriceLinesAsk {
  /** The selling company (AgreedPrice.companyId). */
  readonly companyId: string
  /** The customer: only its own agreed prices are read. */
  readonly partyId: string
  /** The day the price holds on (its year picks the year of an agreed price). */
  readonly day: BusinessDate
  /** Today's list chain of this reader (the fallback), unchanged. */
  readonly chain: readonly ChainLevel[]
  /** Every line of the ONE order or request (also lines that are not priced: their pieces count for their key). */
  readonly lines: readonly PriceLine[]
}

/** The customer's agreed and offered prices for these products (every year up to the day's) and its steps of those years. */
export async function agreedSourcesOf(db: Reader, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds: readonly string[] }): Promise<{ agreed: AgreedPriceFact[]; steps: AgreedStepFact[] }> {
  // Only ids (a typed or imported line not checked yet asks nothing).
  const styleIds = [...new Set(input.styleIds.filter((styleId) => isUuid(styleId)))]
  if (styleIds.length === 0 || !isUuid(input.companyId) || !isUuid(input.partyId)) return { agreed: [], steps: [] }
  const rows = await db.agreedPrice.findMany({
    where: { companyId: input.companyId, partyId: input.partyId, year: { lte: yearOfDay(input.day) }, styleId: { in: styleIds } },
    select: { styleId: true, materialValueId: true, year: true, unitPrice: true, state: true, standingPrice: true, step: { select: { fromQty: true } } },
  })
  if (rows.length === 0) return { agreed: [], steps: [] }
  const years = [...new Set(rows.map((row) => row.year))]
  const steps = await db.agreedPriceStep.findMany({ where: { partyId: input.partyId, year: { in: years } }, select: { year: true, fromQty: true } })
  return {
    agreed: rows.map((row) => ({ styleId: row.styleId, materialValueId: row.materialValueId, year: row.year, fromQuantity: row.step.fromQty, ...countingPrice({ unitPrice: row.unitPrice.toString(), state: row.state, standingPrice: row.standingPrice?.toString() ?? null }) })),
    steps: steps.map((step) => ({ year: step.year, fromQuantity: step.fromQty })),
  }
}

/** A price that waits for the customer's yes and has none agreed before in its own year. */
export interface OfferRow {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly styleId: string
  readonly materialValueId: string
  readonly year: number
  readonly fromQuantity: number
}

/** The price of an earlier year that counts on while each of these offers waits (by the offer's id; the pure rule: agreedBefore). */
export async function agreedBeforeOffers(db: Reader, offers: readonly OfferRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const scope of new Set(offers.map((offer) => `${offer.companyId}|${offer.partyId}`))) {
    const [companyId, partyId] = scope.split('|') as [string, string]
    const own = offers.filter((offer) => offer.companyId === companyId && offer.partyId === partyId)
    const day = `${Math.max(...own.map((offer) => offer.year)) - 1}-12-31`
    const { agreed, steps } = await agreedSourcesOf(db, { companyId, partyId, day, styleIds: own.map((offer) => offer.styleId) })
    for (const offer of own) {
      const before = agreedBefore(offer, offer.year, offer.fromQuantity, agreed, steps)
      if (before) out.set(offer.id, before.unitPrice)
    }
  }
  return out
}

/** The ONE price of every line of one order or request, by its `id` (null: nothing prices it). */
export async function agreedOrListPrices(db: Reader, ask: PriceLinesAsk): Promise<Map<string, UnitPrice | null>> {
  const withLeather = ask.lines.filter((line) => line.materialValueId !== null)
  const sources = withLeather.length === 0 ? { agreed: [], steps: [] } : await agreedSourcesOf(db, { companyId: ask.companyId, partyId: ask.partyId, day: ask.day, styleIds: withLeather.map((line) => line.styleId) })
  const pieces = piecesByKey(ask.lines)
  return new Map(
    ask.lines.map((line) => [
      line.id,
      agreedOrListPrice(
        { partyId: ask.partyId, styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: line.materialValueId, orderQuantity: pieces.get(priceKeyOf(line.styleId, line.materialValueId)) ?? 0, day: ask.day },
        { listChain: ask.chain, agreed: sources.agreed, steps: sources.steps },
      ),
    ]),
  )
}

/** The ONE price of one line, with the other lines of its order or request (their pieces count for its key, R19 a). */
export async function agreedOrListPriceOf(db: Reader, ask: Omit<PriceLinesAsk, 'lines'> & { readonly line: PriceLine; readonly others?: readonly PriceLine[] }): Promise<UnitPrice | null> {
  const prices = await agreedOrListPrices(db, { companyId: ask.companyId, partyId: ask.partyId, day: ask.day, chain: ask.chain, lines: [ask.line, ...(ask.others ?? []).filter((other) => other.id !== ask.line.id)] })
  return prices.get(ask.line.id) ?? null
}

/** A chosen option of a MATERIAL group, with the product of its line. */
interface MaterialPick {
  readonly styleId: string
  readonly groupId: string
  readonly valueId: string
}

/**
 * A product may want two materials (the leather, and the hide of its panels): THE leather of a line is the one of the material group that stands first on
 * its product, for the price, the office and the customer alike. The other stays an option of the line, under the name of its own group.
 */
async function leatherOfMany(db: Reader, lines: readonly (readonly MaterialPick[])[]): Promise<(string | null)[]> {
  const several = lines.filter((picks) => picks.length > 1).flat()
  const offers =
    several.length === 0
      ? []
      : await db.styleOptionGroup.findMany({
          where: { styleId: { in: [...new Set(several.map((pick) => pick.styleId))] }, groupId: { in: [...new Set(several.map((pick) => pick.groupId))] } },
          select: { styleId: true, groupId: true },
          orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        })
  const placeOf = (pick: MaterialPick): number => {
    const place = offers.findIndex((offer) => offer.styleId === pick.styleId && offer.groupId === pick.groupId)
    return place < 0 ? offers.length : place
  }
  return lines.map((picks) => [...picks].sort((a, b) => placeOf(a) - placeOf(b) || a.valueId.localeCompare(b.valueId))[0]?.valueId ?? null)
}

/** The leather of each typed line's picks, in order; null: none picked. */
export async function leathersOfPicks(db: Reader, lines: readonly { readonly styleId: string; readonly picks: readonly { readonly valueId: string }[] | undefined | null }[]): Promise<(string | null)[]> {
  const valueIds = [...new Set(lines.flatMap((line) => (line.picks ?? []).map((pick) => pick.valueId)).filter((valueId) => isUuid(valueId)))]
  if (valueIds.length === 0) return lines.map(() => null)
  const groupOf = new Map((await db.optionValue.findMany({ where: { id: { in: valueIds }, group: { is: { takes: 'MATERIAL' } } }, select: { id: true, groupId: true } })).map((row) => [row.id, row.groupId]))
  return leatherOfMany(db, lines.map((line) => (line.picks ?? []).flatMap((pick) => (groupOf.has(pick.valueId) ? [{ styleId: line.styleId, groupId: groupOf.get(pick.valueId)!, valueId: pick.valueId }] : []))))
}

/** The leather of each order line: its chosen option of a MATERIAL group; of two, the product's first. */
export async function orderLineLeathers(db: Reader, lineIds: readonly string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>(lineIds.map((lineId) => [lineId, null]))
  const ids = [...new Set(lineIds.filter((lineId) => isUuid(lineId)))]
  if (ids.length === 0) return out
  const rows = await db.salesOrderLineOption.findMany({ where: { lineId: { in: ids }, group: { is: { takes: 'MATERIAL' } } }, select: { lineId: true, groupId: true, valueId: true, line: { select: { styleId: true } } } })
  const byLine = new Map<string, MaterialPick[]>()
  for (const { lineId, groupId, valueId, line } of rows) byLine.set(lineId, [...(byLine.get(lineId) ?? []), { styleId: line.styleId, groupId, valueId }])
  const leathers = await leatherOfMany(db, [...byLine.values()])
  for (const [place, lineId] of [...byLine.keys()].entries()) out.set(lineId, leathers[place] ?? null)
  return out
}

/**
 * owr-b-83 (F16, S1; moved here from orders/views.ts lineMaterialsOf, owr-s2-2): each order line's leather — `orderLineLeathers`, the ONE
 * reader the price reads too — with its option value's name; absent: not decided yet. A name, never a price (the name read selects id and
 * name only). The names are OptionValue rows (the office's and the floor's): a portal caller reads them with its tenant-level reader, for
 * the party's own line ids only (the ones its partner read found).
 */
export async function orderLineLeatherNames(db: Reader, lineIds: readonly string[], /** a customer reads them: in their language */ locale?: ReaderLocale): Promise<Map<string, { valueId: string; name: string }>> {
  const out = new Map<string, { valueId: string; name: string }>()
  if (lineIds.length === 0) return out
  const leathers = await orderLineLeathers(db, lineIds)
  const valueIds = [...new Set([...leathers.values()].filter((id): id is string => id !== null))]
  if (valueIds.length === 0) return out
  const names = new Map((await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME })).map((value) => [value.id, leatherNameIn(value, locale)]))
  for (const [lineId, valueId] of leathers) if (valueId !== null && names.has(valueId)) out.set(lineId, { valueId, name: names.get(valueId)! })
  return out
}

/** The products (of `styleIds`) the customer has an agreed or offered price for with this company on a day (any leather). */
export async function agreedStylesOf(db: Reader, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds: readonly string[] }): Promise<Set<string>> {
  // Every row read is of the day's year or an earlier one: each prices its product + leather (the latest year of the key wins).
  const { agreed } = await agreedSourcesOf(db, input)
  return new Set(agreed.map((fact) => fact.styleId))
}
