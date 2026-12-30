/**
 * A line of a price or a sale for somebody who may not see costs and margins: it says that a price is too low, never what it leaves or how low
 * it may go. One rule for the pages (`routes/pricing-page.routes.ts`) and for Claude's tools (`agents/tools/price-sale.tools.ts`).
 */
import type { PriceCheck } from './prices/price-change.js'
import type { SalePlanLine } from './sales/sale-plan.js'

export const UNDER = 'This price does not cover all costs and 15 %.'
/** Who may not see costs reads that a price is too low, never what it leaves. */
export const plainLine = <T extends Partial<PriceCheck> | SalePlanLine>(l: T): T => ({
  ...l, ...('keepNow' in l ? { keepNow: null, keepNext: null, marginNow: null, marginNext: null } : { keepCents: null, margin: null }), ...(!l.ask || l.noRate ? {} : l.limitsAsk ? { ask: l.plain ?? l.ask } : { ask: UNDER, useCents: undefined }),
  ...(l.no === 'FLOOR' ? { words: ('plain' in l && l.plain) || 'It is under the lowest price of this product.', useCents: undefined } : l.no === 'NOT_LOWER' ? { words: l.words?.split('. Lower goes under')[0] } : {}),
})
