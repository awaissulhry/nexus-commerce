import type { LineHold } from '../../../../lib/order-draft/model'
import type { MissingProduct } from '../../../../lib/order-draft/schema'

/** The page that puts it right; null: the price, typed in its small window over this page. */
export function missingDoorOf(entry: Pick<MissingProduct, 'style' | 'what'>, prefix: string): string | null {
  if (entry.what === 'NO_PRICE') return null
  return `${prefix}/products/styles/${encodeURIComponent(entry.style.id)}${entry.what === 'NO_SIZES' ? '?tab=sizes' : ''}`
}

/** The red cell says what is missing instead of "not in this customer's catalogue", where the server knows it. */
export const saidMissing = (holds: readonly LineHold[], missing: readonly MissingProduct[], words: (entry: MissingProduct) => string, goOn: string): LineHold[] =>
  holds.map((hold) => {
    const why = missing.filter((entry) => entry.lineIds.includes(hold.lineId))
    return why.length === 0 ? hold : { ...hold, words: [...why.map(words), goOn].join(' ') }
  })
