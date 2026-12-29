/**
 * The filter bar's rules, without React (tested in Node): what a filter says, which filters are on, how they stand in their
 * groups, what "Find a filter" finds, and when the F key may open the bar.
 *
 * A filter IS the design system's `FilterDimension` plus the group it stands in: a new filter is one entry, never a new design.
 * Days (`date`, `dateRange`) are left out until a page with this bar filters by one: their calendar opens a window of its own.
 */
import type { FilterDimension } from '@/design-system/patterns'
import { chipName, clearDimension } from '@/design-system/patterns/filterChipsModel'
import { matchGridShortcut, type ShortcutContainer, type ShortcutKeyEvent } from '@/design-system/grid/hooks/gridShortcuts'

type BarDimension = Exclude<FilterDimension, { kind: 'date' | 'dateRange' }>

export type BarFilter<G extends string = string> = BarDimension & {
  group: G
  /** One sentence on what the filter means, where its name does not say it: it stands over its list. */
  hint?: string
}

export interface FilterGroup<G extends string = string> {
  id: G
  /** The group's heading, read out with it: "Where it sells". */
  label: string
}

export interface FilterWords {
  name: string
  on: boolean
  /** What stands beside the name: "All", "eBay", "eBay, Amazon", "eBay +2", "€50 to €150". */
  value: string
  /** The same in a field of the open bar, which is narrow: two long names say "In stock +1", never "In stock, L…". */
  short: string
  /** The whole pick, for the accessible name and on hover: "eBay, Amazon, Shopify". */
  full: string
}

export const filterName = (filter: BarFilter): string => chipName(filter)
export const clearFilter = (filter: BarFilter): void => clearDimension(filter)

/** A pick that is not in the list (yet, or no longer) says its own value: a filter that is on is never without words. */
const optionWords = (filter: Extract<BarDimension, { kind: 'multiselect' | 'select' | 'listbox' }>, value: string) =>
  filter.options.find((option) => option.value === value)?.label ?? value

/** Two names stand side by side in a field up to this many letters. */
const TWO_NAMES_MAX = 13

function picked(filter: BarDimension): Pick<FilterWords, 'value' | 'short' | 'full'> | null {
  const same = (words: string) => (words ? { value: words, short: words, full: words } : null)
  switch (filter.kind) {
    case 'multiselect': {
      const names = filter.value.map((value) => optionWords(filter, value))
      if (names.length === 0) return null
      const full = names.join(', '), first = names.length > 1 ? `${names[0]} +${names.length - 1}` : full
      return { full, value: names.length > 2 ? first : full, short: names.length > 2 || full.length > TWO_NAMES_MAX ? first : full }
    }
    case 'select':
    case 'listbox':
      return filter.value ? same(optionWords(filter, filter.value)) : null
    case 'range': {
      const bound = (text: string) => {
        if (filter.format) return filter.format(text)
        const number = /^\d{4,}$/.test(text) ? Number(text).toLocaleString('en-GB') : text
        return filter.unit === '€' ? `€${number}` : `${number}${filter.unit ?? ''}`
      }
      if (filter.min && filter.max) return same(`${bound(filter.min)} to ${bound(filter.max)}`)
      return filter.min ? same(`from ${bound(filter.min)}`) : filter.max ? same(`up to ${bound(filter.max)}`) : null
    }
    case 'toggle':
      return filter.value ? same('On') : null
  }
}

/** The words for "nothing picked": the filter's own, or "All". */
function restWords(filter: BarDimension): string {
  if (filter.kind === 'toggle') return 'Off'
  return ('placeholder' in filter && filter.placeholder) || 'All'
}

export function filterWords(filter: BarFilter): FilterWords {
  const pick = picked(filter)
  const rest = restWords(filter)
  return { name: filterName(filter), on: pick !== null, value: pick?.value ?? rest, short: pick?.short ?? rest, full: pick?.full ?? rest }
}

/** "In stock +1" in two parts: in a narrow field the name gives way, never the number. */
export function wordsAndMore(short: string): [words: string, more: string] {
  const cut = /^(.*\S)( \+\d+)$/.exec(short)
  return cut ? [cut[1], cut[2]] : [short, '']
}

/** The filters in their groups, in the groups' order; a group without a filter is not drawn. */
export function inGroups(groups: readonly FilterGroup[], filters: readonly BarFilter[]): Array<FilterGroup & { filters: BarFilter[] }> {
  return groups.map((group) => ({ ...group, filters: filters.filter((filter) => filter.group === group.id) })).filter((group) => group.filters.length > 0)
}

/** The room of the open bar in pixels: the narrowest field, between two fields, between two groups. */
export const FIELD_MIN = 180
export const FIELD_GAP = 8
export const GROUP_GAP = 24
/** The narrowest field while the groups stand under each other (`.fields` in the stylesheet). */
const FIELD_MIN_WRAPPED = 168

/** The rows that fields of one or two cells fill, side by side in `columns`. */
function rowsOf(cells: readonly number[], columns: number): number {
  let rows = 1, at = 0
  for (const cell of cells) {
    const wide = Math.min(cell, columns)
    if (at + wide > columns) { rows += 1; at = 0 }
    at += wide
  }
  return rows
}

/**
 * How many columns each group takes, so that all end at about the same height and the bar is as low as the room allows: the
 * fewest rows for which the groups still fit side by side. `cells`: for each group the width of its fields (1, or 2 for a
 * `wide` one). `null`: they do not fit side by side, or stand lower under each other (a heading is about one row); they wrap.
 */
export function groupColumns(cells: ReadonlyArray<readonly number[]>, room: number): number[] | null {
  const across = Math.max(1, Math.floor((room + FIELD_GAP) / (FIELD_MIN_WRAPPED + FIELD_GAP)))
  const most = Math.min(Math.max(0, ...cells.map((group) => rowsOf(group, 1))), cells.reduce((sum, group) => sum + rowsOf(group, across) + 1, -1))
  for (let rows = 1; rows <= most; rows += 1) {
    const columns = cells.map((group) => { let n = 1; while (rowsOf(group, n) > rows) n += 1; return n })
    const all = columns.reduce((sum, n) => sum + n, 0)
    if (all * FIELD_MIN + (all - columns.length) * FIELD_GAP + (columns.length - 1) * GROUP_GAP <= room) return columns
  }
  return null
}

/** The filters that are on, in the order in which the open bar shows them. */
export const filtersThatAreOn = (groups: readonly FilterGroup[], filters: readonly BarFilter[]): BarFilter[] =>
  inGroups(groups, filters).flatMap((group) => group.filters).filter((filter) => filterWords(filter).on)

/** Small letters without accents: "qualita" finds "Qualità". */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * "Find a filter": every word typed must stand in the filter's name. When no name has it, the filters that OFFER it are
 * found ("fba" finds Fulfilment), so a person who knows only the value gets there too.
 */
export function findFilters(filters: readonly BarFilter[], query: string): BarFilter[] {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...filters]
  const has = (text: string) => { const own = plain(text); return words.every((word) => own.includes(word)) }
  const byName = filters.filter((filter) => has(filterName(filter)))
  if (byName.length > 0) return byName
  return filters.filter((filter) => 'options' in filter && filter.options.some((option) => has(option.searchText ?? option.label)))
}

/** A row of the grid: its cells own every letter (a letter begins an edit). */
const GRID_ROW = '.ag-row, [role="gridcell"]'

/**
 * Whether this key press opens or closes the bar: F, while no field, no cell and no window has the focus. `onPage`: nothing
 * has the focus (or only the page itself). `afterG`: the key before was G, and the two together go to another page.
 */
export function isFilterKey(event: ShortcutKeyEvent, host: ShortcutContainer, { onPage, modalOpen, afterG = false }: { onPage: boolean; modalOpen: boolean; afterG?: boolean }): boolean {
  if (afterG) return false
  const target = onPage ? host : event.target
  if ((target as { closest?: (selector: string) => unknown } | null)?.closest?.(GRID_ROW)) return false
  const press: ShortcutKeyEvent = {
    key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, repeat: event.repeat,
    isComposing: event.isComposing, defaultPrevented: event.defaultPrevented, target,
  }
  return matchGridShortcut(press, host, [{ key: 'f' }], { modalOpen }) !== null
}

/**
 * What Escape does, one step at a time: the open list first, then the bar. `null`: it is not the bar's (the bar is closed,
 * or the person stands in the grid, where Escape is the grid's own).
 */
export function escapeStep({ list, open, inGrid }: { list: boolean; open: boolean; inGrid: boolean }): 'list' | 'bar' | null {
  if (list) return 'list'
  return open && !inGrid ? 'bar' : null
}
