import { typedPrices, type TypedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import type { QuoteDetail } from './api'
import type { CheckAnswer, LineConfigurator } from './record/configurator/api'
import type { GoalAnswer } from './record/goalseek/api'
import type { PriceStep, PricingLine } from './record/price-depth/api'

/**
 * An offer as the office reads and types it: every price of a piece without VAT. A private customer's offer holds them with theirs (its paper and its
 * order say those), so its page reads through `…WithoutVat` and writes through `offerPrices(…).onOrder`. A business's offer passes as it is.
 */
export const offerPrices = (quote: Pick<QuoteDetail, 'current' | 'lines'>): TypedPrices =>
  typedPrices({ withVat: quote.current.priceBasis === 'GROSS', rate: quote.lines.find((line) => line.vatRatePct !== null)?.vatRatePct ?? quote.current.vatOnTop ?? null })

/** The same of a price that may be missing (none known: null; no price right: undefined). */
const shownIn =
  (prices: TypedPrices) =>
  <T extends string | null | undefined>(price: T): T =>
    typeof price === 'string' ? (prices.shown(price) as T) : price

export function quoteWithoutVat(quote: QuoteDetail): QuoteDetail {
  const prices = offerPrices(quote)
  if (prices.vatOnTop === null) return quote
  const shown = shownIn(prices)
  return {
    ...quote,
    lines: quote.lines.map((line) => ({ ...line, unitPrice: shown(line.unitPrice), listUnitPrice: shown(line.listUnitPrice), sizes: line.sizes.map((size) => ({ ...size, unitPrice: shown(size.unitPrice) })) })),
  }
}

export function pricingWithoutVat<Line extends PricingLine>(line: Line, prices: TypedPrices): Line {
  if (prices.vatOnTop === null) return line
  const shown = shownIn(prices)
  const steps = <T extends readonly PriceStep[] | null | undefined>(of: T): T =>
    (of ? of.map((step) => ({ ...step, ...(step.unitPrice !== undefined ? { unitPrice: shown(step.unitPrice) } : {}), ...(step.delta !== undefined ? { delta: shown(step.delta) } : {}), ...(step.sizes ? { sizes: Object.fromEntries(Object.entries(step.sizes).map(([size, amount]) => [size, shown(amount)])) } : {}) })) : of) as T
  return {
    ...line,
    unitPrice: shown(line.unitPrice),
    listUnitPrice: shown(line.listUnitPrice),
    steps: steps(line.steps),
    fromList: steps(line.fromList),
    suggested: line.suggested ? { ...line.suggested, unitPrice: shown(line.suggested.unitPrice) } : null,
  }
}

export function goalWithoutVat(answer: GoalAnswer, prices: TypedPrices): GoalAnswer {
  if (prices.vatOnTop === null) return answer
  const shown = shownIn(prices)
  return {
    ...answer,
    lines: answer.lines.map((line) => ({ ...line, start: { ...line.start, unitPrice: shown(line.start.unitPrice) }, from: { ...line.from, unitPrice: shown(line.from.unitPrice) }, to: { ...line.to, unitPrice: shown(line.to.unitPrice) } })),
  }
}

/** The options' window: the line as it stands, and what the picks would make of it. */
export function configuratorWithoutVat(view: LineConfigurator, prices: TypedPrices): LineConfigurator {
  if (prices.vatOnTop === null) return view
  const shown = shownIn(prices)
  return { ...view, line: { ...view.line, unitPrice: shown(view.line.unitPrice), listUnitPrice: shown(view.line.listUnitPrice), optionsTotal: shown(view.line.optionsTotal) } }
}
export function checkWithoutVat(answer: CheckAnswer, prices: TypedPrices): CheckAnswer {
  if (prices.vatOnTop === null) return answer
  const shown = shownIn(prices)
  const { pricing } = answer
  return {
    ...answer,
    pricing: {
      ...pricing,
      unitPrice: shown(pricing.unitPrice),
      before: shown(pricing.before),
      optionsTotal: shown(pricing.optionsTotal),
      change: shown(pricing.change),
      leatherPrice: pricing.leatherPrice ? { ...pricing.leatherPrice, unitPrice: shown(pricing.leatherPrice.unitPrice) } : pricing.leatherPrice,
      leatherGap: shown(pricing.leatherGap),
    },
  }
}
