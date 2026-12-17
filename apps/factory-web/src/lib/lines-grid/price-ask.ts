import type { RowAct } from './model'

/** What a price is asked for: a row's product in its leather. */
export interface PriceAskLine {
  readonly product: { readonly id: string | null; readonly name: string } | null
  readonly material: string | null
}

/** `asked`: the factory has the ask · `before`: it was asked already · else why not, in words (null: the connection). */
export type PriceAskAnswer = 'asked' | 'before' | { readonly words: string | null }

/** "Ask for a price" at the customer's door: for a person with the price right who may ask. The office types its price and has none. */
export interface PriceAsk {
  /** The row's product and leather are of the customer's list: their price can be asked. */
  readonly offers: (line: PriceAskLine) => boolean
  readonly ask: (line: PriceAskLine) => Promise<PriceAskAnswer>
}

/** The entry in a row's ⋯ and its answer in words; a row whose price cannot be asked has no entry. */
export function askPriceActs(line: PriceAskLine | null, ask: PriceAsk | null | undefined, t: (key: string, params?: Record<string, string>) => string, say: (words: string) => void): RowAct[] {
  if (!ask || !line?.product || !line.material || !ask.offers(line)) return []
  const names = { product: line.product.name, material: line.material }
  const onSelect = () => void ask.ask(line).then((answer) => say(typeof answer === 'string' ? t(`row.priceAsk.${answer}`, names) : (answer.words ?? t('save.failed'))))
  return [{ id: 'price', label: t('row.askPrice'), onSelect }]
}
