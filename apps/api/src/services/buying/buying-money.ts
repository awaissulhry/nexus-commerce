/**
 * Buying — the names under which money stands in the answers of routes/buying.routes.ts, and the right that shows each. The
 * route plugin takes them out for everybody without that right, as Claude's tools do (`restrictedFields`). `unitCostCents`,
 * `costCents` and `paymentTerms` are in the shared list already (lib/auth/financial-fields.ts).
 *
 * Rule for this folder: no sentence of the server names an amount. The sentence says "It is over the limit."; the amount
 * stands beside it, under a name of this list. The one exception is the text of the mail to the supplier: `fullText` has the
 * total, `text` is the same without it.
 */
import { FIELDS } from '@nexus/shared/permissions'

const names = (right: string, keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, right]))
export const BUYING_MONEY: Readonly<Record<string, string>> = Object.freeze({
  // What we pay a supplier: totals, their minimum, the limit, invoices, the tax on an order.
  ...names(FIELDS.financialsSuppliersView, [
    'totalCents', 'euroCents', 'cents', 'amountCents', 'limitCents', 'minOrderCents', 'expectedCents', 'differenceCents', 'fromCents', 'toCents', 'totalNetCents', 'ivaCents', 'totalGrossCents', 'fullText', 'fullEnglish', 'costPerCbmCents', 'costPerKgCents', 'fixedCostCents',
  ]),
  // What a piece costs us.
  ...names(FIELDS.financialsCostsView, ['lastCostCents', 'costFromCents', 'costToCents', 'piece', 'pieceCosts', 'extrasEuroCents', 'nowCents', 'newCents', 'realCostCents', 'onTopCents', 'orderedAtCents', 'supplierPriceCents', 'lastOrders']),
  // What we earn.
  ...names(FIELDS.financialsMarginsView, ['profitNowCents', 'profitNewCents', 'profitCents', 'beforeCostCents']),
})
