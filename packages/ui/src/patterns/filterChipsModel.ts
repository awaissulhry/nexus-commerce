/**
 * FilterBar `layout="chips"` — what each chip says (Outbound visual pass, P1 N3, board V02FilterChips). PURE, tested in
 * Node. No React at run time: the dimension types are read as types only.
 *
 * - A chip at rest shows only its field ("Channel"); with something picked it is pressed and shows it: one or two values
 *   by name ("Channel: Amazon, eBay"), more than two as a count ("Market: 3"), a date window as one chip ("Created: 1–9 Dec").
 * - Its accessible name says the whole pick and how to drop it ("Market: IT, DE, FR. Backspace clears it"), or "Market, any".
 * - Sort is a chip of its own at the end: "Sort: Ship by ↑", named "Sort: Ship by, soonest first". Never pressed, never cleared.
 */
import type { ReactNode } from 'react'
import type { FilterBarOption, FilterDimension } from './FilterBar'

/** A field's label as words, when it is plain text. */
const labelWords = (label: ReactNode): string | null => (typeof label === 'string' || typeof label === 'number' ? String(label) : null)

/** A chip's field name in words: its label, else its key. */
export const chipName = (d: { key: string; label: ReactNode }): string => labelWords(d.label) ?? d.key

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** An ISO day in a chip's short words: "2026-12-01" → "1 Dec"; anything else as it is. */
export function chipDay(iso: string): string {
  const m = ISO_DAY.exec(iso)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : iso
}

/** A from–to window in a chip's words: "1–9 Dec", "28 Nov – 9 Dec", "from 1 Dec", "to 9 Dec"; '' when both are empty. */
export function chipWindow(from: string, to: string): string {
  if (from && to) {
    const a = ISO_DAY.exec(from)
    const b = ISO_DAY.exec(to)
    if (a && b && a[1] === b[1] && a[2] === b[2]) return `${Number(a[3])}–${chipDay(to)}`
    return `${chipDay(from)} – ${chipDay(to)}`
  }
  if (from) return `from ${chipDay(from)}`
  if (to) return `to ${chipDay(to)}`
  return ''
}

const optionWords = (options: readonly FilterBarOption[], v: string) => options.find((o) => o.value === v)?.label ?? v

export interface ChipWords {
  /** Something is picked: the chip is pressed, shows `value` and Backspace clears it. */
  pressed: boolean
  /** What the chip shows after its name ("Amazon, eBay", "3", "1–9 Dec"); null at rest (and for a toggle). */
  value: string | null
  /** The chip's accessible name. */
  aria: string
}

/** What a filter chip shows and is named. */
export function chipWords(d: FilterDimension): ChipWords {
  const name = chipName(d)
  const at = (value: string | null, full: string): ChipWords => ({ pressed: true, value, aria: `${name}: ${full}. Backspace clears it` })
  const rest: ChipWords = { pressed: false, value: null, aria: `${name}, any` }
  switch (d.kind) {
    case 'multiselect': {
      if (!d.value.length) return rest
      const names = d.value.map((v) => optionWords(d.options, v))
      return at(names.length > 2 ? String(names.length) : names.join(', '), names.join(', '))
    }
    case 'select':
    case 'listbox': {
      if (!d.value) return rest
      const said = optionWords(d.options, d.value)
      return at(said, said)
    }
    case 'range': {
      if (!d.min && !d.max) return rest
      const said = d.min && d.max ? `${d.min}–${d.max}` : d.min ? `≥ ${d.min}` : `≤ ${d.max}`
      return at(said, said)
    }
    case 'date':
      return d.value ? at(chipDay(d.value), chipDay(d.value)) : rest
    case 'dateRange': {
      const said = chipWindow(d.from, d.to)
      return said ? at(said, said) : rest
    }
    case 'toggle':
      return d.value ? { pressed: true, value: null, aria: `${name}: on. Backspace clears it` } : { pressed: false, value: null, aria: `${name}, off` }
  }
}

/** Drops a chip's pick (Backspace / Delete on a pressed chip). */
export function clearDimension(d: FilterDimension): void {
  switch (d.kind) {
    case 'multiselect': return d.onChange([])
    case 'select':
    case 'listbox': return d.onChange('')
    case 'range': return d.onChange('', '')
    case 'date': return d.onChange('')
    case 'dateRange': return d.onChange('', '')
    case 'toggle': return d.onChange(false)
  }
}

/** The chip's popover kind: a list of options, a small form (dates, a range), or none (a toggle presses itself). */
export function chipPopup(d: FilterDimension): 'listbox' | 'dialog' | null {
  if (d.kind === 'toggle') return null
  return d.kind === 'multiselect' || d.kind === 'select' || d.kind === 'listbox' ? 'listbox' : 'dialog'
}

/** The keys a chip answers: ArrowDown opens its popover; Backspace / Delete clear a pressed chip. */
export function chipKey(key: string, pressed: boolean): 'open' | 'clear' | null {
  if (key === 'ArrowDown') return 'open'
  if (pressed && (key === 'Backspace' || key === 'Delete')) return 'clear'
  return null
}

/** The sort chip (`FilterBar sort`): one pick from the sort orders, never a filter. */
export interface FilterBarSort {
  /** The chip's name. Default "Sort". */
  label?: string
  /** Each order: `label` says it whole ("Ship by, soonest first"), `short` is what the chip shows ("Ship by ↑"). */
  options: FilterBarOption[]
  value: string
  onChange: (next: string) => void
}

/** The sort chip's words: shows "Sort: Ship by ↑", named "Sort: Ship by, soonest first". */
export function sortChipWords(sort: FilterBarSort): { value: string; aria: string } {
  const name = sort.label ?? 'Sort'
  const o = sort.options.find((x) => x.value === sort.value)
  const value = o ? o.short ?? o.label : sort.value
  return { value, aria: `${name}: ${o?.label ?? sort.value}` }
}

/** The next option the arrows move to in a popover list (↑ ↓, Home, End); null when the key is not the list's. */
export function moveOption(index: number, key: string, length: number): number | null {
  if (length === 0) return null
  switch (key) {
    case 'ArrowDown': return Math.min(length - 1, index + 1)
    case 'ArrowUp': return Math.max(0, index - 1)
    case 'Home': return 0
    case 'End': return length - 1
    default: return null
  }
}

/**
 * The "More filters" fold (ISR v2, Inbound boards I01–I04, density rule): the less used filters behind ONE chip. At rest it
 * says only its name; with fields set it is pressed and shows how many ("More filters: 2"), and Backspace clears them all.
 */
export function moreChipWords(dimensions: readonly FilterDimension[], label = 'More filters'): ChipWords {
  const on = dimensions.filter((d) => chipWords(d).pressed).length
  if (on === 0) return { pressed: false, value: null, aria: `${label}, none set` }
  return { pressed: true, value: String(on), aria: `${label}: ${on} set. Backspace clears them` }
}
