'use client'

import { Fragment, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { searchOptions } from '../lib/option-search'
import { mergeLabels } from '../lib/labels'
import { OPTION_LIST_LABELS, type OptionListLabels } from './MultiSelectLabels'

/**
 * OptionList — the checkbox option list, declared ONCE.
 *
 * WHY THIS EXISTS
 * `MultiSelect` (the accordion's picker) and `GridSetFilter` (the same filter inside AG's column
 * menu) rendered this list TWICE: the same `nds-combo-search` box, the same `nds-ms-opt` rows, the
 * same `nds-combo-empty`, the same `searchOptions()` ranking — duplicated JSX, kept in step by
 * hand. `grid/theme/grid.css` states the promise the duplication was meant to keep: *"the list
 * reuses the MultiSelect option rows … so a filter in the header menu reads exactly like the same
 * filter in the accordion."* It reused the CSS CLASSES, not the component.
 *
 * The drift was already real when this was extracted (2026-08-31): `MultiSelect` had a Select-all
 * row and `GridSetFilter` did not, so the Brand filter in the accordion and the Brand filter in the
 * column menu — which that comment promises are the same control — behaved differently. A shared
 * class name keeps two files LOOKING the same while they diverge in behaviour, and no CSS-level
 * guard can see it.
 *
 * WHAT EACH SIDE KEEPS
 * This component owns the search box, the Select-all row, the option rows and the empty state.
 * The SHELL stays with the caller, because the two shells genuinely differ: `MultiSelect` scrolls
 * the whole popover (`.nds-ms-pop`), while the grid filter keeps its search box fixed above a
 * scrolling list (`.nds-ag-filter-list`) and adds a Clear footer. `listClassName` is that seam —
 * the caller names the scroll container, and everything inside it is identical by construction.
 *
 * THE SEARCH QUERY IS INTERNAL. Both callers unmount this component when their popup closes, so
 * the query resets on close without either of them tracking it. `MultiSelect` previously cleared
 * it on Escape only, which meant a click-away left the next open pre-filtered.
 *
 * GROUPS (2026-12-24). An option may name its `group` ("Europe"): the list then draws a heading per group, in the order the
 * groups first appear, with a tri-state tick for the whole group and how many options it holds. Options without a group
 * stay plain rows. A search shows one flat list, best match first: a heading over one hit says nothing. The tick is named by
 * the heading's own words, so there is no new word to translate. No `group` on any option = the list exactly as before.
 */
export interface OptionListItem {
  value: string
  label: ReactNode
  /**
   * The words the search box matches (2026-10-12). Default: the label when it is plain text, else the value. A label
   * drawn with more than text (a FilterBar option with its count) passes its words here, or the search would match its id.
   */
  searchText?: string
  /** The heading the option stands under ("Europe"), with one tick for all of the group. Absent: a plain row. */
  group?: string
}

export interface OptionListProps {
  options: OptionListItem[]
  value: string[]
  onChange: (next: string[]) => void
  /** Force the search box; it otherwise appears past `SEARCH_THRESHOLD` options. */
  searchable?: boolean
  searchPlaceholder?: string
  /** Class for the scroll container the rows live in — the caller owns the shell. */
  listClassName?: string
  /** The Select-all row. On by default: both callers want it, and that is the point. */
  selectAll?: boolean
  emptyLabel?: string
  /**
   * The fewest options that may stay selected (Step 4.3 #2 — a content-language picker can never
   * drop to none). Default 0 = today's behaviour for every caller. An option that would break the
   * minimum stays checked, focusable and announced (`aria-disabled` + its title) and ignores the
   * toggle; the Select-all row is not offered, because its "clear all" half would break it.
   */
  minSelected?: number
  /** Text the search field starts with — the key that opened a grid cell by typing (AG's `eventKey`). */
  initialQuery?: string
  /** Called with what the person types, for a host that reads the matching options itself (it passes them in `options`). */
  onSearch?: (query: string) => void
  /** B-W2b-F41: the list's words in the person's language; a word left out stays English. */
  labels?: Partial<OptionListLabels>
}

/** The next selection after toggling `v`, never dropping below `minSelected`. PURE. */
export function nextSelection(value: readonly string[], v: string, minSelected = 0): string[] {
  if (!value.includes(v)) return [...value, v]
  return value.length <= minSelected ? [...value] : value.filter((x) => x !== v)
}

/** The next selection after a group's tick: every option of it, or none when all of them were picked. The rest stays. PURE. */
export function nextGroupSelection(value: readonly string[], group: readonly string[]): string[] {
  if (group.every((v) => value.includes(v))) return value.filter((v) => !group.includes(v))
  return [...value, ...group.filter((v) => !value.includes(v))]
}

/** The options in sections: a group once, where it first appears; options without a group side by side in one section. PURE. */
export function optionSections<T extends Pick<OptionListItem, 'group'>>(options: readonly T[]): Array<{ group: string | null; options: T[] }> {
  const out: Array<{ group: string | null; options: T[] }> = []
  for (const o of options) {
    const group = o.group ?? null
    const at = group === null ? (out.at(-1)?.group === null ? out.at(-1) : undefined) : out.find((s) => s.group === group)
    if (at) at.options.push(o)
    else out.push({ group, options: [o] })
  }
  return out
}

/** Past this many options a picker gets a search box without being asked. */
export const SEARCH_THRESHOLD = 7

export function OptionList({
  options,
  value,
  onChange,
  searchable,
  searchPlaceholder,
  listClassName,
  selectAll = true,
  emptyLabel,
  minSelected = 0,
  initialQuery = '',
  onSearch,
  labels,
}: OptionListProps) {
  const words = mergeLabels(OPTION_LIST_LABELS, labels)
  const [q, setQ] = useState(initialQuery)

  const allChecked = value.length === options.length && options.length > 0
  const locked = (v: string) => minSelected > 0 && value.includes(v) && value.length <= minSelected
  const toggle = (v: string) => { if (!locked(v)) onChange(nextSelection(value, v, minSelected)) }
  // Select all deliberately applies to ALL options, not the filtered subset — a control labelled
  // "Select all" that silently selected a search result would be a lie.
  const toggleAll = () => onChange(allChecked ? [] : options.map((o) => o.value))

  const showSearch = searchable || !!initialQuery || options.length > SEARCH_THRESHOLD
  const matches = showSearch
    ? searchOptions(q, options, (o) => o.searchText ?? (typeof o.label === 'string' ? o.label : o.value))
    : options
  const grouped = !q.trim() && matches.some((o) => o.group !== undefined)

  const row = (o: OptionListItem) => (
    <label key={o.value} className={['nds-ms-opt', value.includes(o.value) ? 'sel' : ''].filter(Boolean).join(' ')}
      title={locked(o.value) ? words.atLeast(minSelected) : undefined}>
      <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)}
        aria-disabled={locked(o.value) || undefined} />
      <span>{o.label}</span>
    </label>
  )
  // With a minimum the heading is words only: its "take all away" half could break it, as the Select-all row's could.
  const heading = (group: string, ids: string[]) => {
    const name = <span>{group}<span className="nds-ms-count">{ids.length}</span></span>
    if (minSelected > 0) return <div className="nds-ms-opt group">{name}</div>
    const all = ids.every((v) => value.includes(v))
    return (
      <label className="nds-ms-opt group">
        <input type="checkbox" checked={all}
          ref={(el) => { if (el) el.indeterminate = !all && ids.some((v) => value.includes(v)) }}
          onChange={() => onChange(nextGroupSelection(value, ids))} />
        {name}
      </label>
    )
  }

  return (
    <>
      {showSearch && (
        <div className="nds-combo-search">
          <Search size={13} aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => { setQ(e.target.value); onSearch?.(e.target.value) }}
            placeholder={searchPlaceholder === undefined ? words.search : searchPlaceholder}
            aria-label={words.searchOptions}
          />
        </div>
      )}
      <div className={listClassName}>
        {selectAll && minSelected === 0 && (
          <label className="nds-ms-opt all">
            <input
              type="checkbox"
              checked={allChecked}
              ref={(el) => {
                if (el) el.indeterminate = value.length > 0 && !allChecked
              }}
              onChange={toggleAll}
            />
            <span>{words.selectAll}</span>
          </label>
        )}
        {matches.length === 0 && <div className="nds-combo-empty">{emptyLabel === undefined ? words.noMatches : emptyLabel}</div>}
        {grouped
          ? optionSections(matches).map((section, i) => (section.group === null
            ? <Fragment key={`plain-${i}`}>{section.options.map(row)}</Fragment>
            : (
              <div key={section.group} role="group" aria-label={section.group} className="nds-ms-group">
                {heading(section.group, section.options.map((o) => o.value))}
                {section.options.map(row)}
              </div>
            )))
          : matches.map(row)}
      </div>
    </>
  )
}
