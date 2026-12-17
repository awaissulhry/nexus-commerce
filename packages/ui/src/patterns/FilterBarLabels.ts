/**
 * The words of `FilterPanel`'s head and of `FilterBar` (`layout="panel"` and `layout="inline"`), Factory wish N33. English by
 * default, byte for byte what both said before `labels` existed; a word left out stays English. `layout="chips"` keeps its
 * own sentences (`filterChipsModel.ts`).
 */
import { MULTI_SELECT_LABELS, type MultiSelectLabels } from '../components/MultiSelectLabels'
import { chipWindow } from './filterChipsModel'

/** `FilterPanel`'s head. */
export interface FilterPanelLabels {
  /** The toggle's words while the panel is closed / open: "Show" / "Hide". */
  show: string
  hide: string
  /** The toggle's full name: "Show filters". `name` is the panel's title in small letters. */
  toggleName: (open: boolean, name: string) => string
}

export const FILTER_PANEL_LABELS: FilterPanelLabels = {
  show: 'Show',
  hide: 'Hide',
  toggleName: (open, name) => `${open ? 'Hide' : 'Show'} ${name}`,
}

/** An ISO day as a person reads it in the summary: "2026-12-01" → "1 Dec 2026"; anything else as it is. PURE. */
export function dateWords(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export interface FilterBarLabels extends FilterPanelLabels {
  /** The phone sheet's title (and the panel's, when no `title` is passed): "Filters". */
  filters: string
  /** The phone button: "Filters (2)". */
  filtersButton: (on: number) => string
  /** The closed head on a phone: "2 on". */
  on: (count: number) => string
  clear: string
  /** Why Clear is held at 0 on. */
  nothingToClear: string
  done: string
  /** The phone sheet's close button. */
  close: string
  /** A field with nothing picked (a field's own `placeholder` wins): "All". */
  all: string
  /** A list with something picked: "3 selected". */
  selected: (count: number) => string
  /** The pickers' lists: their search box, the row that ticks all, the empty list. */
  picker: Partial<MultiSelectLabels>
  /** One day in the summary: "1 Dec 2026". */
  day: (iso: string) => string
  /** A from–to window in the summary: "1–9 Dec", "from 1 Dec". */
  window: (from: string, to: string) => string
  /** The names of a from–to window's two boxes. `field` is the field's label, so two windows can be told apart. */
  from: (field: string) => string
  to: (field: string) => string
  /** The empty boxes of a range: "Min" / "Max". */
  min: string
  max: string
  /** The names of a range's two boxes. */
  minimum: (field: string) => string
  maximum: (field: string) => string
}

export const FILTER_BAR_LABELS: FilterBarLabels = {
  ...FILTER_PANEL_LABELS,
  filters: 'Filters',
  filtersButton: (on) => `Filters (${on})`,
  on: (count) => `${count} on`,
  clear: 'Clear',
  nothingToClear: 'No filter is on',
  done: 'Done',
  close: 'Close',
  all: 'All',
  selected: MULTI_SELECT_LABELS.selected,
  picker: {},
  day: dateWords,
  window: chipWindow,
  from: () => 'From',
  to: () => 'To',
  min: 'Min',
  max: 'Max',
  minimum: () => 'Minimum',
  maximum: () => 'Maximum',
}
