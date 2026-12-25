/** Sales and offers — the words of a row, and what its one button does. Pure: `saleRows.vitest.test.ts`. */
import type { SaleRow, SaleVerb, SaleWhen } from '../_lib/answers'
import { longDay, many, minus, money, placeLines, shortDay } from '../_lib/words'

export const WHENS: ReadonlyArray<{ id: SaleWhen; title: string; note: string }> = [
  { id: 'RUNNING', title: 'Running', note: 'buyers see these prices now' },
  { id: 'PLANNED', title: 'Planned', note: 'nothing is sent yet, you can still change it' },
  { id: 'ENDED', title: 'Ended', note: 'what each one sold' },
]
export function kindWords(r: Pick<SaleRow, 'kind' | 'where'>): string {
  if (r.kind === 'SALE') return r.where.length > 0 && r.where.every((k) => k.startsWith('EBAY:')) ? 'Markdown' : 'Sale'
  return { TYPED: 'Typed on the product', EVENT: 'Event', BUY_MORE: 'Buy more', PRICE_CHANGE: 'Price change' }[r.kind]
}
export function howWords({ how }: Pick<SaleRow, 'how'>): string {
  const cash = (big: number | null, currency: string | null) => (big === null ? 'Not known' : money(Math.round(big * 100), currency ?? 'EUR'))
  switch (how.type) {
    case 'PERCENT': return how.value === null ? 'Not known' : minus(`${how.value} %`)
    case 'AMOUNT': return minus(cash(how.value, how.currency))
    case 'PRICE': return cash(how.value, how.currency)
    case 'TIERS': return how.tiers?.length ? how.tiers.map((t) => `${minus(`${t.percentOff} %`)} for ${t.minQty}+`).join(', ') : 'Not known'
    case 'FROM_TO': {
      const say = (c?: number | null, most?: number) => (c === null || c === undefined ? 'Not known' : `${money(c, how.currency ?? 'EUR')}${most === undefined ? '' : `–${money(most, how.currency ?? 'EUR')}`}`)
      return `${say(how.fromCents, how.fromMost)} → ${say(how.toCents, how.toMost)}`
    }
  }
}
/** The words break only between two steps, or before the arrow: never inside "−5 % for 2+" or "€54.90". */
export const keepTogether = (words: string) => words.replace(/(?<!,) (?!→)/g, '\u00a0')
/** Two lines: the days, and where we stand in them. */
export function dayLines(r: Pick<SaleRow, 'kind' | 'when' | 'firstDay' | 'lastDay' | 'day' | 'days'>): { days: string; at: string; part: number | null } {
  const { firstDay: first, lastDay: last, day } = r
  const days = r.kind === 'PRICE_CHANGE' && first ? `${r.when === 'ENDED' ? 'since' : 'from'} ${longDay(first)}` : first && last ? `${shortDay(first)} – ${shortDay(last)}` : first ? `since ${shortDay(first)}` : last ? `until ${shortDay(last)}` : 'No days'
  const at = r.when === 'RUNNING' ? (last === null ? 'no last day' : day !== null && r.days ? `day ${day} of ${r.days}` : `until ${shortDay(last)}`)
    : day === null ? '' : r.when === 'PLANNED' ? (day <= 0 ? 'today' : day === 1 ? 'tomorrow' : `in ${day} days`) : day <= 0 ? 'today' : day === 1 ? 'yesterday' : `${day} days ago`
  return { days, at, part: r.when === 'RUNNING' && day !== null && r.days ? Math.min(1, day / r.days) : null }
}
/** "Amazon IT" · "eBay IT · Shopify". */
export function whereLines(r: Pick<SaleRow, 'whereNames'> & { kind?: SaleRow['kind'] }): [string, string] {
  const [one, ...rest] = placeLines(r.whereNames)
  return [one ?? (r.kind === 'PRICE_CHANGE' ? 'No market follows it' : 'Nowhere'), rest.join(' · ')]
}
export const productsWords = (r: Pick<SaleRow, 'products' | 'productCount'>) => (r.productCount === 1 && r.products[0] ? r.products[0].name : many(r.productCount, 'product'))

export const TONE: Record<SaleRow['state']['code'], 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = { LIVE: 'success', PLANNED: 'info', ENDED: 'neutral', DRAFT: 'neutral', STOCK_SHORT: 'warning', BY_HAND: 'warning', UNDER_FLOOR: 'danger', NOT_BACK: 'danger', NOT_SENT: 'danger' }
const TITLE: Record<SaleRow['state']['code'], string> = { LIVE: 'Live', PLANNED: 'Planned', ENDED: 'Ended', DRAFT: 'Not sent yet', STOCK_SHORT: 'Stock is short', BY_HAND: 'By hand', UNDER_FLOOR: 'Under the floor', NOT_BACK: 'Price not back', NOT_SENT: 'Not sent' }
/** The pill, and the line under it. "Live on 3" and "1 price not back" are the server's own short words. */
export function stateLines(r: SaleRow): { pill: string; note: string } {
  const { code, words } = r.state
  if (code === 'LIVE') { const [head, ...more] = words.split('. '); return { pill: head, note: more.join('. ') || (r.overlaps[0] ? `Also in “${r.overlaps[0]}”` : r.kind === 'BUY_MORE' ? 'eBay counts the pieces by itself' : r.problems[0]?.words ?? (r.lastDay ? `Ends on ${shortDay(r.lastDay)}` : '')) } }
  if (code === 'NOT_BACK') return { pill: words, note: r.problems[0] ? `${r.problems[0].where}: ${r.problems[0].words}` : 'Buyers still get the sale price' }
  return { pill: TITLE[code], note: words }
}

export const VERB: Record<SaleVerb, string> = { END: 'End now', CHANGE: 'Change', AGAIN: 'Do again', PUT_BACK: 'Put it back', BY_HAND: 'How to do it' }
export function verbWords(verb: SaleVerb, r: Pick<SaleRow, 'when' | 'where' | 'kind'>): string {
  if (verb === 'BY_HAND' && r.where.some((k) => k.startsWith('ETSY:'))) return 'Open Etsy'
  if (verb === 'END' && r.when === 'PLANNED') return 'Take it back'
  return VERB[verb]
}
/** The one button of the row: what needs a person first, then the usual next step. */
export function mainVerb(r: Pick<SaleRow, 'actions' | 'when'>): SaleVerb | null {
  const order: SaleVerb[] = r.when === 'RUNNING' ? ['PUT_BACK', 'BY_HAND', 'END', 'CHANGE'] : r.when === 'PLANNED' ? ['BY_HAND', 'CHANGE', 'END'] : ['PUT_BACK', 'AGAIN']
  return order.find((v) => r.actions.includes(v)) ?? null
}
/** What "End now" does, in one sentence before the yes. */
export function endWords(r: SaleRow): string {
  const where = placeLines(r.whereNames).join(', ')
  if (r.kind === 'PRICE_CHANGE') return 'The new price does not come. The price of now stays.'
  if (r.when === 'PLANNED') return `Nothing was sent yet. ${many(r.sizes, 'size')} on ${where} keep their price.`
  if (r.kind === 'BUY_MORE') return `The offer ends on ${where} for good: eBay cannot start an ended offer again. You can make a new one.`
  return `${many(r.sizes, 'size')} go back to the price before the sale on ${where}. The sale ends on the channel too. We look there and tell you when every price is back.`
}

/** Twelve sizes with the same trouble are one line with twelve names. */
export function sameWords(problems: SaleRow['problems']): Array<{ where: string; words: string; skus: string[] }> {
  const groups = new Map<string, { where: string; words: string; skus: string[] }>()
  for (const p of problems) { const key = `${p.where}|${p.words}`, g = groups.get(key); if (g) g.skus.push(p.sku); else groups.set(key, { where: p.where, words: p.words, skus: [p.sku] }) }
  return [...groups.values()].sort((a, b) => b.skus.length - a.skus.length)
}
