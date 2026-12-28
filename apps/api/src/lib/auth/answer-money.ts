/**
 * Money that no list of clear names can find (15-4, 25 December 2026). Read by the one filter of all answers (field-filter.ts).
 *
 *   MONEY_BY_ADDRESS  the same word is our cost at one address and a price that everybody knows at another (`totalCents` of an order
 *                     to a supplier, `totalCents` of an order of a buyer). So the address says it.
 *   valueIsMoney      the history of a product names its field in a VALUE: { field: "costPrice", value: 71.37 }.
 *   withoutCosts      a sentence of ours that names a cost ("+€1.20/unit vs …").
 *
 * A clear name goes into RESTRICTED_FIELDS (financial-fields.ts), never here. What is missing in both is found by
 * no-cost-leaks-postgres.vitest.test.ts: it asks every reading address and looks for the number itself.
 */
import { FIELDS } from '@nexus/shared/permissions'
import { BUYING_MONEY, OLDER_MONEY_PATHS } from '../../services/buying/buying-money.js'
import type { MoneyKeys } from './field-filter.js'
import { RESTRICTED_FIELDS } from './financial-fields.js'

type Names = Readonly<Record<string, string>>
const under = (right: string, names: readonly string[]): Names => Object.fromEntries(names.map((name) => [name, right]))
const COSTS = FIELDS.financialsCostsView

const MONEY_BY_ADDRESS: ReadonlyArray<{ address: RegExp; names: Names }> = [
  { address: OLDER_MONEY_PATHS, names: BUYING_MONEY },
  { address: /^\/api\/fulfillment\/supply(\/|$)/, names: under(COSTS, ['amountCents']) },
  // Stock: the value of the goods is pieces times cost.
  { address: /^\/api\/stock\//, names: under(COSTS, ['valueEurCents', 'originalValueCents', 'onTopEurCents', 'layersValueCents', 'beforeValueCents', 'afterValueCents', 'averageCents', 'valueCents']) },
  // Deliveries and what to buy: sums of supplier orders, their payments, the goods at cost.
  { address: /^\/api\/fulfillment\/(inbound|replenishment|auto-po)(\/|$)/, names: under(COSTS, ['totalCents', 'goodsCents', 'shippingCents', 'invoiceCents', 'eurCents', 'cents', 'amountCents', 'valueCents', 'outflowCents', 'netCents', 'startingBalanceCents', 'endingBalanceCents', 'minOrderCents', 'atStake', 'spend30dCents', 'spend90dCents', 'spend365dCents']) },
  { address: /^\/api\/fba\/inbound(\/|$)/, names: under(COSTS, ['totalCostPrice', 'totalCostEur', /* a claim asks for the pieces at cost */ 'expectedCents', 'reimbursedCents']) },
  { address: /^\/api\/dashboard\//, names: under(FIELDS.financialsMarginsView, ['margin', 'marginPct']) },
  // What a price is made of: the same three names Claude's price-explain keeps back.
  { address: /^\/api\/pricing(\/|$)/, names: { ...under(COSTS, ['landedCost', 'effectiveCostBasis']), ...under(FIELDS.financialsFeesView, ['referralFee']), ...under(FIELDS.financialsMarginsView, ['marginPct', 'netProfit']) } },
  // What a buyer spent in all is `totalSpentCents` everywhere else.
  { address: /^\/api\/(dashboard|customers)\//, names: under(FIELDS.financialsRevenueView, ['spentCents', 'ltvPercentiles']) },
]

const known = new Map<string, Names | undefined>()
/** The general names that are money at this address; undefined = none. `address` is the pattern of the route ("/api/stock/:id"). */
export function moneyAt(address: string): Names | undefined {
  const path = address.split('?')[0]
  if (known.has(path)) return known.get(path)
  const lists = MONEY_BY_ADDRESS.filter((one) => one.address.test(path)).map((one) => one.names)
  const names = lists.length ? Object.freeze(Object.assign({}, ...lists)) as Names : undefined
  // Patterns are few. An address with ids in it (no route found) must not fill the memory.
  if (known.size < 5_000) known.set(path, names)
  return names
}

const own = (list: object, name: string) => Object.prototype.hasOwnProperty.call(list, name)
/** Where a value stands beside the name of its field. */
const NAMED_BY = ['field', 'fieldName', 'column'] as const
const WANTED_AND_CAME = new Set(['expectedValue', 'actualValue', 'expected', 'actual'])
const VALUES = new Set(['value', 'oldValue', 'newValue', 'previousValue', 'previous', 'current', 'from', 'to', 'old', 'new', 'before', 'after'])
/** The right that shows the value of this object, and the keys that hold it; null = the object names no money. */
export function valueIsMoney(object: Record<string, unknown>, names: MoneyKeys | undefined): { right: MoneyKeys[string]; holds: (key: string) => boolean } | null {
  for (const key of NAMED_BY) {
    const named = object[key]
    if (typeof named !== 'string') continue
    const right = own(RESTRICTED_FIELDS, named) ? RESTRICTED_FIELDS[named] : names && own(names, named) ? names[named] : null
    if (right) return { right, holds: (one) => VALUES.has(one) }
  }
  // A problem of a delivery: what was wanted and what came are pieces, but here they are costs.
  if (object.reasonCode === 'COST_VARIANCE' || object.reason === 'COST_VARIANCE') return { right: COSTS, holds: (one) => WANTED_AND_CAME.has(one) }
  return null
}

/**
 * Our own sentences that name a cost, and what a person reads who may not see it. One list for every answer, so that a new door to the same
 * sentence (a page, Claude, a history) cannot forget it. New sentences name no amount: it stands beside them, under a name of the lists.
 */
const COST_SENTENCES: ReadonlyArray<readonly [RegExp, string]> = [
  // The notes of a run of automatic orders (auto-po.service.ts): "costEur=71377c, costSupplier=71377c", "71377c EUR / 71377c supplier".
  [/\bcost(Eur|Supplier)=-?\d+c\b/g, 'cost$1=hidden'],
  [/-?\b\d+c EUR \/ -?\d+c supplier\b/g, 'cost hidden'],
  // Two suppliers side by side (supplier-comparison.service.ts): "+€1.20/unit vs Test supplier".
  [/[+−-]€[\d.,]+\/unit vs /g, 'another price than '],
  // The watch over prices (agents/autonomous/pricing-watchdog.ts): "below cost: €10.00 < cost €12.40".
  [/ < cost €[\d.,]+/g, ' < cost (hidden)'],
  // The price of a listing (pricing-engine.service.ts): "Landed cost 12.40 > entered cost 11.00".
  [/\bLanded cost [\d.,]+ > entered cost [\d.,]+/g, 'The landed cost is above the entered cost'],
  // A price under the floor worked out from the cost (the same engine; the words of each night are kept in PricingSnapshot). A floor that
  // a person typed has other words behind it and stays. The second one: before 27 December 2026 nobody said which floor it was.
  [/ below the floor [\d.,]+ [A-Z]{3} \(cost \+[^)]*\)/g, ' below the floor worked out from the cost'],
  [/ below the floor [\d.,]+ [A-Z]{3} \(the product's floor, MAP, or cost \+[^)]*\)/g, ' below the floor of this product'],
  // A label that was paid but not recorded (fulfillment/shipment.service.ts): the hold reason and the answer to the press. All else stays,
  // above all that it may be paid: that stops a second one. A list can cut the reason short in the middle of the price.
  [/(\b[Bb]ought at the carrier (?:but not recorded: |\()[^€\n]*?), (?:about )?(?:€|[A-Z]{3} )\d+(?:\.\d{0,2})?(?: \(estimate\))?/g, '$1'],
]
/** A text for a person who may not see what things cost us. Every other text stays as it is. */
export const withoutCosts = (text: string): string => (/cost|€|c EUR|at the carrier/.test(text) ? COST_SENTENCES.reduce((words, [found, say]) => words.replace(found, say), text) : text)
