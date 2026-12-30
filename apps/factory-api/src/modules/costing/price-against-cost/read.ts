import type { FactoryClient } from '@nexus/factory-db'
import { saidAlways, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import type { PriceAgainstCostQuery, PriceAgainstCostView } from '@nexus/factory-domain/costing/keep/contracts'
import { earnedOf, flagOf, floorPriceOf, marginPctOf, PRICE_AGAINST_COST_CURRENCY } from '@nexus/factory-domain/costing/keep/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { contextOf, findRevision } from '../../product/bom/store'
import { companyFor, readStyleFor, type CostingStyleRow, type RevisionRow } from '../store'
// owr-s4-1 (step 1.2): the agreed prices of the one price function.
import { agreedCellsOf } from '../../pricing/agreed-cells'
import { costNowOf, standardOf, targetOf, type CostNow } from './store'
import { isNoColourway } from '../sheet-components/refusals'
import { ownDay } from '../../../core/today'

/**
 * owb-pd3 step 3.1 (S4; design plan § 5zh "Price against cost"; brief owb-pd-server.md § Shape "pd3") — GET
 * /costing/styles/:styleId/price-against-cost?revisionId=: one row for each agreed price of the product — owr-s4-1: each agreed or
 * offered price of the one price function (customer · leather · quantity step); owr-s4-12: nothing else (a customer's price list
 * is not an agreed price: a product with no agreed price has no row, "No customer has an agreed price for this product yet.") —
 * against ONE cost: the kept standard cost (the frozen StandardCost in force of the product's base-size SKUs, else the dearest), else the cost now
 * (the revision's live components, base size). What it earns, the margin (a share of the PRICE), the flag against the company's
 * target (SalesSettings.marginFloorPct), and the lowest price that keeps the target. EUR only (R58 a): an agreed price in another
 * currency keeps its row without a cost. Who: costing.view over the style's company (the brand wall: another customer's private-label
 * product is not found), and the price, cost and margin grains (403 in words otherwise); the agreed prices through pricelists.view
 * (company AND customer).
 * owr-s4-5 step 2: + `standard` — the standard the orders count with (store standardOf: KEPT → ROUGH, the rough standard of its kind
 * → null) and its kind; the rows' cost is unchanged (kept, else the cost now).
 * owr-s4-15c (look round 3 SP-16): a product with no active colourway has no cost now (`costNow` null) — its agreed prices are still
 * read and answered (against the kept standard, else with no cost), never a 404 for the whole card: the agreed prices did not fail.
 */

type Reader = FactoryClient | CommandTx
const text = (value: { toString(): string }): string => decimalText(value.toString())

/** The grains this read needs, all three: a price, a cost and what one earns over the other. */
export const PRICE_AGAINST_COST_GRAINS = ['money.price', 'money.cost', 'money.margin'] as const
export const NO_GRAINS_WORDS = saidAlways('Prices against costs need the price, the cost and the margin right.', 'Per vedere i prezzi accanto ai costi ti servono i permessi su prezzi, costi e margini.')

interface AgreedRow {
  readonly customer: { readonly id: string; readonly code: string; readonly name: string }
  /** The leather's name (an agreed price is per leather). */
  readonly material: string
  readonly minQty: number
  readonly price: string
  readonly currency: string
  /** owr-s4-f2 (PRODUCTS row 10; P cost.js:71): the price is offered, not yet agreed (the cell's state OFFER). */
  readonly offer: boolean
}

/**
 * Each agreed price of the style on a day (see the module comment). owr-s4-1 step 1.2: the one price function's agreed and offered
 * prices (A/modules/pricing agreedCellsOf: the customers and companies pricelists.view reaches, the day's year else the latest
 * earlier one): one row per customer, leather (`material` = the leather's name) and quantity step (`minQty` = the step's first
 * quantity). owr-s4-12: ONLY those — a customer with no agreed row for the style has no row (its price list is not an agreed price);
 * none at all: no row. The contract is unchanged.
 */
export async function agreedPricesOf(db: Reader, actor: Actor, styleId: string, day: BusinessDate): Promise<AgreedRow[]> {
  const nameOf = (party: { readonly tradeName: string | null; readonly legalName: string }): string => party.tradeName?.trim() || party.legalName
  const cells = await agreedCellsOf(db, actor, { styleIds: [styleId], day })
  const agreedIds = [...new Set(cells.map((cell) => cell.partyId))]
  const agreedCustomers = agreedIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: agreedIds }, status: 'ACTIVE' }, select: { id: true, code: true, legalName: true, tradeName: true } })
  const customerOf = new Map(agreedCustomers.map((party) => [party.id, party]))
  const rows: AgreedRow[] = []
  for (const cell of cells) {
    const customer = customerOf.get(cell.partyId)
    if (customer) rows.push({ customer: { id: customer.id, code: customer.code, name: nameOf(customer) }, material: cell.material, minQty: cell.fromQty, price: text(cell.unitPrice), currency: cell.currency, offer: cell.state === 'OFFER' })
  }
  return rows.sort((a, b) => (a.customer.code < b.customer.code ? -1 : a.customer.code > b.customer.code ? 1 : a.material < b.material ? -1 : a.material > b.material ? 1 : a.minQty - b.minQty))
}

/** owr-s4-15c (SP-16): the cost now, or null when the style has no active colourway to cost (sheet-components/refusals); any other refusal passes. */
async function costNowOrNone(db: Reader, style: CostingStyleRow, revision: RevisionRow, company: { readonly id: string; readonly currency: string }, on: BusinessDate): Promise<CostNow | null> {
  try {
    return await costNowOf(db, style, revision, company, on)
  } catch (error) {
    if (isNoColourway(error)) return null
    throw error
  }
}

export async function priceAgainstCost(caller: CommandCaller, styleId: string, query: PriceAgainstCostQuery): Promise<PriceAgainstCostView> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const style = await readStyleFor(caller, styleId)
  if (!PRICE_AGAINST_COST_GRAINS.every((grain) => holds(actor, grain))) throw new ForbiddenError(NO_GRAINS_WORDS)
  // A tenant-wide product is costed for the company the page works in.
  const asked = style.companyId === null && context.audience === 'office' ? context.companyId : undefined
  const company = await companyFor(caller, style, asked, 'querystring/companyId')
  return caller.withClient(async (db) => {
    const day = await ownDay(db, company.id, serverClock.now())
    const revision = await findRevision(db, styleId, query.revisionId)
    const euro = company.id !== null && company.currency === PRICE_AGAINST_COST_CURRENCY
    const now = euro ? await costNowOrNone(db, style, revision, { id: company.id!, currency: company.currency }, day) : null
    // owr-s4-5 step 2: the standard (kept → rough → none); the kept one is the same keptOf as before.
    const standard = company.id !== null ? await standardOf(db, styleId, { id: company.id, currency: company.currency }, day, style.baseSize ?? style.sizes[0] ?? null) : null
    const kept = euro ? (standard?.kept ?? null) : null
    const targetPct = company.id !== null ? await targetOf(db, company.id) : '0'
    const costNow = now?.total ?? null
    const basis = kept?.amount ?? costNow
    const agreed = await agreedPricesOf(db, actor, styleId, day)
    return {
      currency: PRICE_AGAINST_COST_CURRENCY,
      targetPct,
      costNow: asMoney('cost', costNow),
      kept: kept ? { amount: asMoney('cost', kept.amount), version: kept.version, keptAt: kept.keptAt } : null,
      rows: agreed.map((row) => {
        const cost = row.currency === PRICE_AGAINST_COST_CURRENCY ? basis : null
        const marginPct = marginPctOf(row.price, cost)
        return {
          customer: row.customer,
          material: row.material,
          minQty: row.minQty,
          price: asMoney('price', row.price),
          offer: row.offer, // owr-s4-f2 (row 10): an offered price carries the "offer" tag
          cost: asMoney('cost', cost),
          earned: asMoney('margin', earnedOf(row.price, cost)),
          marginPct: asMoney('margin', marginPct),
          flag: flagOf(marginPct, targetPct),
        }
      }),
      lowestPriceForTarget: asMoney('cost', floorPriceOf(basis, targetPct)),
      // EUR only (R58 a): another currency's company has the kind, no figure.
      standard: {
        from: euro ? (standard?.from ?? null) : null,
        amount: asMoney('cost', euro ? (standard?.amount ?? null) : null),
        kind: standard?.kind ?? '',
        fromTypeId: euro ? (standard?.fromTypeId ?? null) : null,
      },
    }
  })
}
