/**
 * A link that opens the page with filters: `/products?filter=bar-code:none,market:AMAZON:IT|EBAY:DE,differs:yes`. Terms stand
 * between commas, the words of one filter between bars, as `variation-mapping` always did (that one is read in its own file).
 *
 * The page's filters hold what is on; the address only follows the terms it came with. So a filter that is changed or taken
 * off stays so after a reload, and choosing one by hand writes nothing into the address.
 */
import type { ProductGridContextFilters } from './productsServerContract'

type LinkedFilter = Exclude<keyof ProductGridContextFilters, 'variationMapping'>

/** Each filter's word in a link. A new filter of the page is one more line. */
const WORD: Record<LinkedFilter, string> = {
  stock: 'stock', fulfillment: 'fulfilment', families: 'family', workflowStages: 'stage', missingChannels: 'missing-on',
  markets: 'market', barCode: 'bar-code', channelDiffers: 'differs',
}
const FILTER_OF = new Map(Object.entries(WORD).map(([filter, word]) => [word, filter as LinkedFilter]))

/** "market:AMAZON:IT|EBAY:DE" → the filter and its words; null for a term of somebody else, or without a word. */
function readTerm(term: string): { filter: LinkedFilter; values: string[] } | null {
  const at = term.indexOf(':')
  const filter = at > 0 ? FILTER_OF.get(term.slice(0, at).trim()) : undefined
  const values = filter ? [...new Set(term.slice(at + 1).split('|').map((word) => word.trim()).filter(Boolean))] : []
  return filter && values.length > 0 ? { filter, values } : null
}

export function readFilterLink(raw: string | null | undefined): Partial<Record<LinkedFilter, string[]>> {
  return Object.fromEntries((raw ?? '').split(',').flatMap((term) => { const read = readTerm(term); return read ? [[read.filter, read.values]] : [] }))
}

/** The `filter` of the address after a change: '' when nothing is left of it. */
export function writeFilterLink(raw: string, filters: ProductGridContextFilters): string {
  return raw.split(',').flatMap((term) => {
    const read = readTerm(term)
    if (!read) return term.trim() ? [term] : []
    const now = filters[read.filter]
    return now.length > 0 ? [`${WORD[read.filter]}:${now.join('|')}`] : []
  }).join(',')
}

/** What the server names in `unsupported` that it did not ignore: a word it does not know finds nothing (`size-facts.ts`). */
const FINDS_NOTHING = ['market', 'bar-code', 'differs']
export function unknownWords(unsupported: readonly string[]): { nothing: Array<{ filter: string; word: string }>; ignored: string[] } {
  const parts = unsupported.map((one) => ({ one, filter: one.slice(0, one.indexOf(':')), word: one.slice(one.indexOf(':') + 1) }))
  return {
    nothing: parts.filter((part) => FINDS_NOTHING.includes(part.filter)).map(({ filter, word }) => ({ filter: filter.replace('-', ' '), word })),
    ignored: parts.filter((part) => !FINDS_NOTHING.includes(part.filter)).map((part) => part.one),
  }
}
