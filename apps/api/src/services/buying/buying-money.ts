/**
 * Buying — the names under which money stands in the answers of routes/buying.routes.ts, and the right that shows each. The
 * route plugin takes them out for everybody without that right, as Claude's tools do (`restrictedFields`). `unitCostCents`,
 * `costCents` and `paymentTerms` are in the shared list already (lib/auth/financial-fields.ts).
 *
 * Rule for this folder: no sentence of the server names an amount. The sentence says "It is over the limit."; the amount
 * stands beside it, under a name of this list. The one exception is the text of the mail to the supplier: `fullText` has the
 * total, `text` is the same without it.
 *
 * The older routes of orders and suppliers in fulfillment.routes.ts pass the same list (OLDER_MONEY_PATHS): "match" gave each
 * unit cost to everybody under another name. One sum has its own name on purpose, `approveCents`: a person who gives the
 * second yes sees the total of that one order, with or without the money right.
 */
import { FIELDS } from '@nexus/shared/permissions'

const names = (right: string, keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, right]))
export const BUYING_MONEY: Readonly<Record<string, string>> = Object.freeze({
  // What we pay a supplier: totals, their minimum, the limit, invoices, the tax on an order.
  ...names(FIELDS.financialsSuppliersView, [
    'totalCents', 'invoiceCents', 'euroCents', 'cents', 'amountCents', 'limitCents', 'minOrderCents', 'expectedCents', 'differenceCents', 'fromCents', 'toCents', 'totalNetCents', 'ivaCents', 'totalGrossCents', 'fullText', 'fullEnglish', 'costPerCbmCents', 'costPerKgCents', 'fixedCostCents',
    // The older routes of an order and a supplier (fulfillment.routes.ts): sums of orders and what is open.
    'orderedCents', 'receivedCents', 'varianceCents', 'orderedSubtotalCents', 'receivedSubtotalCents', 'openValueCents', 'inTransitValueCents', 'thisMonthCommitCents', 'valueCents', 'eurCents',
    // The supplier's link: who holds it reads every price, and answers in the supplier's name.
    'link', 'ackUrl',
  ]),
  // What a piece costs us.
  ...names(FIELDS.financialsCostsView, ['elsewhereCents', 'theirsCents', 'lastCostCents', 'costFromCents', 'costToCents', 'piece', 'pieceCosts', 'extrasEuroCents', 'nowCents', 'newCents', 'realCostCents', 'onTopCents', 'orderedAtCents', 'supplierPriceCents', 'lastOrders', 'orderedUnitCostCents', 'ppvCents', 'landedUnitCentsPoCcy', 'landedUnitCentsEur', 'landedSubtotalCentsEur', 'landed', 'avgUnitCostCents', 'lastUnitCostCents', 'minUnitCostCents', 'maxUnitCostCents']),
  // What we earn.
  ...names(FIELDS.financialsMarginsView, ['profitNowCents', 'profitNewCents', 'profitCents', 'beforeCostCents']),
})

/** The older routes whose answers carry this money. */
export const OLDER_MONEY_PATHS = /^\/api\/fulfillment\/(purchase-orders|suppliers|po-templates|po-schedules|development)(\/|\?|$)/
