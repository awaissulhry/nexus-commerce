import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NO_ROWS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { yearOfDay } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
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
 *   agreedRangeOf   per product, every price the Products list's range and margin read: the agreed cells (EUR, R58 a) and, for a
 *                   customer with no agreed row for that product, its price list entries as today (a CUSTOMER list in force on
 *                   the day, ACTIVE list and version, the entry's own days, EUR, the lists pricelists.view reaches). A list whose
 *                   every active customer has agreed rows for the product prices nothing there any more; a list no active
 *                   customer holds keeps its entries (as before).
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
/** The price lists' own wall (a list of every company has no company). */
const LIST_SCOPE = { company: { field: 'companyId', nullable: true } } as const
/** EUR only (R58 a): a price in another currency is left out, never converted. */
const RANGE_CURRENCY = 'EUR' as const

const dayValue = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)
const inForceOn = (day: Date) => ({ AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: day } }] }, { OR: [{ validTo: null }, { validTo: { gte: day } }] }] })
const keyOf = (row: { readonly companyId: string; readonly partyId: string; readonly styleId: string; readonly materialValueId: string }): string => `${row.companyId}|${row.partyId}|${row.styleId}|${row.materialValueId}`

/** Every agreed and offered price of these products the person reaches, of the year that holds on `day` (see the module comment). */
export async function agreedCellsOf(db: Reader, actor: Actor, input: { readonly styleIds: readonly string[]; readonly partyIds?: readonly string[] | undefined; readonly day: BusinessDate }): Promise<AgreedCell[]> {
  if (input.styleIds.length === 0 || (input.partyIds !== undefined && input.partyIds.length === 0)) return []
  const reach = scopeWhere(actor, PRICE_LISTS_VIEW, AGREED_SCOPE)
  if (reach === NO_ROWS) return []
  const rows = await db.agreedPrice.findMany({
    where: { AND: [reach as Prisma.AgreedPriceWhereInput, { styleId: { in: [...new Set(input.styleIds)] }, year: { lte: yearOfDay(input.day) }, ...(input.partyIds ? { partyId: { in: [...new Set(input.partyIds)] } } : {}) }] },
    select: { companyId: true, partyId: true, styleId: true, materialValueId: true, year: true, unitPrice: true, state: true, currency: true, step: { select: { fromQty: true } }, materialValue: { select: { name: true } } },
  })
  const latest = new Map<string, number>()
  for (const row of rows) latest.set(keyOf(row), Math.max(latest.get(keyOf(row)) ?? row.year, row.year))
  return rows
    .filter((row) => row.year === latest.get(keyOf(row)))
    .map((row) => ({ companyId: row.companyId, partyId: row.partyId, styleId: row.styleId, materialValueId: row.materialValueId, material: row.materialValue.name, year: row.year, fromQty: row.step.fromQty, unitPrice: new Dec(row.unitPrice.toString()), state: row.state, currency: row.currency }))
}

/** Per product: the agreed cells, else (per customer) its list entries as today — every price of the range (see the module comment). */
export async function agreedRangeOf(db: Reader, actor: Actor, input: { readonly styleIds: readonly string[]; readonly partyIds?: readonly string[] | undefined; readonly day: BusinessDate }): Promise<Map<string, Decimal[]>> {
  const out = new Map<string, Decimal[]>()
  if (input.styleIds.length === 0) return out
  const add = (styleId: string, price: Decimal) => out.set(styleId, [...(out.get(styleId) ?? []), price])
  const cells = (await agreedCellsOf(db, actor, input)).filter((cell) => cell.currency === RANGE_CURRENCY)
  const covered = new Map<string, Set<string>>()
  for (const cell of cells) {
    add(cell.styleId, cell.unitPrice)
    covered.set(cell.styleId, (covered.get(cell.styleId) ?? new Set<string>()).add(cell.partyId))
  }
  // The list fallback, as the Products list read it before agreed prices (owb-pd1 1.2).
  const lists = scopeWhere(actor, PRICE_LISTS_VIEW, LIST_SCOPE)
  if (lists === NO_ROWS) return out
  const day = dayValue(input.day)
  const entries = await db.priceListEntry.findMany({
    where: {
      styleId: { in: [...new Set(input.styleIds)] },
      ...inForceOn(day),
      listVersion: {
        is: {
          status: 'ACTIVE',
          validFrom: { lte: day },
          OR: [{ validTo: null }, { validTo: { gte: day } }],
          list: { is: { AND: [lists as Prisma.PriceListWhereInput, { kind: 'CUSTOMER', status: 'ACTIVE', currency: RANGE_CURRENCY }] } },
        },
      },
    },
    select: { styleId: true, unitPrice: true, listVersion: { select: { listId: true } } },
  })
  if (entries.length === 0) return out
  const listIds = [...new Set(entries.map((entry) => entry.listVersion.listId))]
  const holders = await db.party.findMany({ where: { priceListId: { in: listIds }, status: 'ACTIVE' }, select: { id: true, priceListId: true } })
  for (const entry of entries) {
    const holding = holders.filter((party) => party.priceListId === entry.listVersion.listId && (input.partyIds === undefined || input.partyIds.includes(party.id)))
    // Customers asked by name: only their lists.
    if (input.partyIds !== undefined && holding.length === 0) continue
    // Every active customer of the list has agreed rows for the product: their agreed prices stand for the list's.
    const ofStyle = covered.get(entry.styleId)
    if (holding.length > 0 && holding.every((party) => ofStyle?.has(party.id))) continue
    add(entry.styleId, new Dec(entry.unitPrice.toString()))
  }
  return out
}
