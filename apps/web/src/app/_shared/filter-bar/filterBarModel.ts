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

export type BarFilter<G extends string = string> = BarDimension & { group: G }

export interface FilterGroup<G extends string = string> {
  id: G
  /** The group's heading, read out with it: "Where it sells". */
  label: string
}

export interface FilterWords {
  name: string
  on: boolean
  /** What stands beside the name: "All", "eBay", "eBay +2", "€50 to €150". */
  value: string
  /** The whole pick, for the accessible name and on hover: "eBay, Amazon, Shopify". */
  full: string
}

export const filterName = (filter: BarFilter): string => chipName(filter)
export const clearFilter = (filter: BarFilter): void => clearDimension(filter)

/** A pick that is not in the list (yet, or no longer) says its own value: a filter that is on is never without words. */
const optionWords = (filter: Extract<BarDimension, { kind: 'multiselect' | 'select' | 'listbox' }>, value: string) =>
  filter.options.find((option) => option.value === value)?.label ?? value

function picked(filter: BarDimension): { value: string; full: string } | null {
  const same = (words: string) => (words ? { value: words, full: words } : null)
  switch (filter.kind) {
    case 'multiselect': {
      const names = filter.value.map((value) => optionWords(filter, value))
      if (names.length === 0) return null
      return { value: names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', '), full: names.join(', ') }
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
  return { name: filterName(filter), on: pick !== null, value: pick?.value ?? rest, full: pick?.full ?? rest }
}

/** The filters in their groups, in the groups' order; a group without a filter is not drawn. */
export function inGroups(groups: readonly FilterGroup[], filters: readonly BarFilter[]): Array<FilterGroup & { filters: BarFilter[] }> {
  return groups.map((group) => ({ ...group, filters: filters.filter((filter) => filter.group === group.id) })).filter((group) => group.filters.length > 0)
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
 * has the focus (or only the page itself).
 */
export function isFilterKey(event: ShortcutKeyEvent, host: ShortcutContainer, { onPage, modalOpen }: { onPage: boolean; modalOpen: boolean }): boolean {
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
