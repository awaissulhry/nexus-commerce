import { decimalText } from '../../product/units/units'
import { Dec } from '../../tax/decimal'
import { stepsProblem, type WaterfallStep } from './rules'

/**
 * A quote line's prices put on another price basis, pure. A quote made before the customer had tax details is priced
 * without VAT. When the details say the customer is a consumer, its quote is priced VAT included (Codice del Consumo
 * art. 49): every price of the line takes its VAT, so the customer pays the price quoted plus VAT, never the same figure
 * with the VAT inside it. The price steps go with the prices, so "why this price?" still adds up.
 */
export interface LinePrices {
  readonly unitPrice: string
  readonly listUnitPrice: string | null
  readonly sizes: readonly { readonly size: string; readonly unitPrice: string | null }[]
  /** The waterfall as stored; null: priced without one. */
  readonly steps: readonly WaterfallStep[] | null
}

/** `convert` puts one figure on the new basis (pricelists `listPriceOnBasis`, or configurator `netOfBasis` back to net). */
export function linePricesOnBasis(line: LinePrices, convert: (price: string) => string): LinePrices {
  const unitPrice = convert(line.unitPrice)
  const listUnitPrice = line.listUnitPrice === null ? null : convert(line.listUnitPrice)
  const steps = line.steps === null ? null : stepsOnBasis(line.steps, convert)
  return {
    unitPrice,
    listUnitPrice,
    sizes: line.sizes.map((size) => ({ size: size.size, unitPrice: size.unitPrice === null ? null : convert(size.unitPrice) })),
    // Steps that no longer add up (none is known) are left out: the price stands without its story, never with a false one.
    steps: steps !== null && stepsProblem(steps, unitPrice, listUnitPrice) === null ? steps : null,
  }
}

function stepsOnBasis(steps: readonly WaterfallStep[], convert: (price: string) => string): WaterfallStep[] {
  const out: WaterfallStep[] = []
  // The running price before (as stored) and after (on the new basis).
  let stored = new Dec(0)
  let running = new Dec(0)
  const added = (change: string): string => decimalText(new Dec(convert(decimalText(stored.plus(new Dec(change))))).minus(running))
  for (const step of steps) {
    if (step.kind === 'SIZE_SURCHARGE' && step.delta === undefined) {
      const sizes = Object.entries(step.sizes ?? {}).map(([size, change]) => [size, added(change)] as const).filter(([, change]) => !new Dec(change).isZero())
      if (sizes.length > 0) out.push({ ...step, sizes: Object.fromEntries(sizes) })
      continue
    }
    if (step.unitPrice === undefined) continue
    const before = running
    stored = new Dec(step.unitPrice)
    running = new Dec(convert(step.unitPrice))
    if (step.delta === undefined) {
      out.push({ ...step, unitPrice: decimalText(running) })
      continue
    }
    const delta = running.minus(before)
    // A piece's own size surcharge says its figure twice: as the change, and by the size it is of.
    const own = step.kind === 'SIZE_SURCHARGE' ? { sizes: Object.fromEntries(Object.keys(step.sizes ?? {}).map((size) => [size, decimalText(delta)])) } : {}
    if (!delta.isZero()) out.push({ ...step, ...own, delta: decimalText(delta), unitPrice: decimalText(running) })
  }
  return out
}
