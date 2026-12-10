/**
 * Outbound v2 (P1 §1a) — the words of "Select all N matching", framework-free so the tests read them in Node.
 *
 * Ticking the header box ticks the page. When more rows match than the page shows, the count offers the rest:
 * "Selected 50 of 50 on this page · Select all 64 matching". Taken, it says "All 64 matching orders are selected".
 * A bulk endpoint takes at most 200 ids per call: `chunkIds` splits the ids the page sends.
 */

export interface SelectionNoun {
  one: string
  other: string
}

export interface SelectAllState {
  /** Rows ticked on this page. */
  ticked: number
  /** Rows the page shows. */
  onPage: number
  /** Every row that matches the filters. */
  total: number
  /** "All matching" was taken. */
  all: boolean
  noun: SelectionNoun
}

const nounFor = (n: number, noun: SelectionNoun) => (n === 1 ? noun.one : noun.other)

/** The words, in the person's language; a word left out stays English. */
export interface SelectAllMatchingLabels {
  /** "Selected 3 of 50 on this page". */
  selected: (ticked: number, onPage: number) => string
  /** "All 64 matching orders are selected"; `noun` already follows the total. */
  allSelected: (total: number, noun: string) => string
  /** "Select all 64 matching". */
  selectAll: (total: number) => string
}

export const SELECT_ALL_MATCHING_LABELS: SelectAllMatchingLabels = {
  selected: (ticked, onPage) => `Selected ${ticked} of ${onPage} on this page`,
  allSelected: (total, noun) => `All ${total} matching ${noun} ${total === 1 ? 'is' : 'are'} selected`,
  selectAll: total => `Select all ${total} matching`,
}

/** The count line while rows are ticked. */
export function selectionWords(s: SelectAllState, labels?: Partial<SelectAllMatchingLabels>): string {
  const l = { ...SELECT_ALL_MATCHING_LABELS, ...labels }
  return s.all ? l.allSelected(s.total, nounFor(s.total, s.noun)) : l.selected(s.ticked, s.onPage)
}

/** The whole page is ticked and more rows match: offer them. */
export function offerAll(s: SelectAllState): boolean {
  return !s.all && s.onPage > 0 && s.ticked === s.onPage && s.total > s.onPage
}

/** The offer's words. */
export function selectAllWords(total: number, labels?: Partial<SelectAllMatchingLabels>): string {
  return { ...SELECT_ALL_MATCHING_LABELS, ...labels }.selectAll(total)
}

/** The bulk endpoints' limit per call. */
export const BULK_IDS_PER_CALL = 200

/** `ids` in calls of at most `size` (default 200), in order. */
export function chunkIds<T>(ids: readonly T[], size: number = BULK_IDS_PER_CALL): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error(`chunk size must be a positive whole number, got ${size}`)
  const out: T[][] = []
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size))
  return out
}
