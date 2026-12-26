/**
 * Money that no list of clear names can find (15-4, 25 December 2026). Read by the one filter of all answers (field-filter.ts).
 *
 *   MONEY_BY_ADDRESS  the same word is our cost at one address and a price that everybody knows at another (`totalCents` of an order
 *                     to a supplier, `totalCents` of an order of a buyer). So the address says it.
 *   valueIsMoney      the history of a product names its field in a VALUE: { field: "costPrice", value: 71.37 }.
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
  { address: /^\/api\/fba\/inbound(\/|$)/, names: under(COSTS, ['totalCostPrice', 'totalCostEur']) },
  { address: /^\/api\/dashboard\//, names: under(FIELDS.financialsMarginsView, ['margin', 'marginPct']) },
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
  if (object.reasonCode === 'COST_VARIANCE') return { right: COSTS, holds: (one) => one === 'expectedValue' || one === 'actualValue' }
  return null
}
