import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FilterBar, filterSummary, filtersOn, sheetUsesChips, type FilterDimension } from './FilterBar'
import { chipDay, chipKey, chipPopup, chipWindow, chipWords, clearDimension, moreChipWords, moveOption, sortChipWords } from './filterChipsModel'

/** Outbound visual pass (P1 N3, board V02FilterChips) — FilterBar `layout="chips"`. */
const channel = (value: string[]): FilterDimension => ({
  key: 'channel', label: 'Channel', kind: 'multiselect', value, onChange: () => {},
  options: [{ value: 'amazon', label: 'Amazon', count: 5 }, { value: 'ebay', label: 'eBay', count: 3 }, { value: 'shopify', label: 'Shopify', count: 3 }],
})

describe('chipWords', () => {
  it('at rest: the field only, named "…, any"', () => {
    expect(chipWords(channel([]))).toEqual({ pressed: false, value: null, aria: 'Channel, any' })
  })
  it('one or two values by name, more than two as a count; the name says them all', () => {
    expect(chipWords(channel(['amazon', 'ebay']))).toEqual({ pressed: true, value: 'Amazon, eBay', aria: 'Channel: Amazon, eBay. Backspace clears it' })
    expect(chipWords(channel(['amazon', 'ebay', 'shopify']))).toMatchObject({ value: '3', aria: 'Channel: Amazon, eBay, Shopify. Backspace clears it' })
  })
  it('a pick, a date, a window and a toggle', () => {
    expect(chipWords({ key: 'due', label: 'Due', kind: 'listbox', value: 'overdue', onChange: () => {}, options: [{ value: 'overdue', label: 'Overdue' }] }).value).toBe('Overdue')
    expect(chipWords({ key: 'd', label: 'Day', kind: 'date', value: '2026-12-01', onChange: () => {} }).value).toBe('1 Dec')
    expect(chipWords({ key: 'c', label: 'Created', kind: 'dateRange', from: '2026-12-01', to: '2026-12-09', onChange: () => {} }))
      .toEqual({ pressed: true, value: '1–9 Dec', aria: 'Created: 1–9 Dec. Backspace clears it' })
    expect(chipWords({ key: 't', label: 'Prime only', kind: 'toggle', value: true, onChange: () => {} })).toMatchObject({ pressed: true, value: null })
  })
  it('a window across months, or with one end open', () => {
    expect(chipWindow('2026-11-28', '2026-12-09')).toBe('28 Nov – 9 Dec')
    expect(chipWindow('2026-12-01', '')).toBe('from 1 Dec')
    expect(chipWindow('', '2026-12-09')).toBe('to 9 Dec')
    expect(chipWindow('', '')).toBe('')
    expect(chipDay('not a day')).toBe('not a day')
  })
})

describe('chip keys, clear and popover', () => {
  it('↓ opens; Backspace / Delete clear only a pressed chip', () => {
    expect(chipKey('ArrowDown', false)).toBe('open')
    expect(chipKey('Backspace', true)).toBe('clear')
    expect(chipKey('Delete', true)).toBe('clear')
    expect(chipKey('Backspace', false)).toBeNull()
    expect(chipKey('a', true)).toBeNull()
  })
  it('clears each kind to empty', () => {
    const ms = vi.fn(), r = vi.fn(), t = vi.fn()
    clearDimension({ ...channel(['ebay']), onChange: ms } as FilterDimension)
    clearDimension({ key: 'c', label: 'Created', kind: 'dateRange', from: 'a', to: 'b', onChange: r })
    clearDimension({ key: 't', label: 'T', kind: 'toggle', value: true, onChange: t })
    expect([ms.mock.calls[0], r.mock.calls[0], t.mock.calls[0]]).toEqual([[[]], ['', ''], [false]])
  })
  it('lists open a listbox, dates and ranges a dialog, a toggle nothing', () => {
    expect(chipPopup(channel([]))).toBe('listbox')
    expect(chipPopup({ key: 'c', label: 'C', kind: 'dateRange', from: '', to: '', onChange: () => {} })).toBe('dialog')
    expect(chipPopup({ key: 't', label: 'T', kind: 'toggle', value: false, onChange: () => {} })).toBeNull()
    expect([moveOption(0, 'ArrowDown', 3), moveOption(2, 'ArrowDown', 3), moveOption(1, 'Home', 3), moveOption(0, 'x', 3)]).toEqual([1, 2, 0, null])
  })
  it('sort chip: short words on the chip, the whole order in its name', () => {
    const sort = { options: [{ value: 'shipBy', label: 'Ship by, soonest first', short: 'Ship by ↑' }], value: 'shipBy', onChange: () => {} }
    expect(sortChipWords(sort)).toEqual({ value: 'Ship by ↑', aria: 'Sort: Ship by, soonest first' })
  })
  it('a window counts as one filter and reads in the summary', () => {
    const dims: FilterDimension[] = [channel([]), { key: 'c', label: 'Created', kind: 'dateRange', from: '2026-12-01', to: '2026-12-09', onChange: () => {} }]
    expect(filtersOn(dims)).toBe(1)
    expect(filterSummary(dims)).toBe('Created: 1–9 Dec')
  })
})

describe('FilterBar layout="chips" markup', () => {
  const sort = { options: [{ value: 'shipBy', label: 'Ship by, soonest first', short: 'Ship by ↑' }], value: 'shipBy', onChange: () => {} }
  it('draws the board: a group of chips, the Sort chip, Clear, and the phone button', () => {
    const html = render(h(FilterBar, { layout: 'chips', dimensions: [channel(['amazon', 'ebay'])], sort, onClear: () => {}, activeCount: 1 }))
    expect(html).toContain('<span class="nds-fbar-chips" role="group" aria-label="Filters"><span class="nds-fbar-chip"><button type="button" class="nds-fchip" aria-pressed="true" aria-haspopup="listbox" aria-expanded="false" aria-label="Channel: Amazon, eBay. Backspace clears it"><span class="t">Channel: <span class="v">Amazon, eBay</span></span><svg')
    expect(html).toContain('aria-label="Sort: Ship by, soonest first"><span class="t">Sort: <span class="v">Ship by ↑</span></span>')
    expect(html).toContain('class="nds-btn link sm nds-fbar-clear"')
    expect(html).toContain('<span class="nds-fbar-chips-phone"><button type="button" class="nds-btn sm touch" aria-haspopup="dialog" aria-expanded="false">')
    expect(html).toContain('Filters (1)')
  })
  it('at rest: the chip shows its name only and Clear is held with its reason', () => {
    const html = render(h(FilterBar, { layout: 'chips', dimensions: [channel([])], onClear: () => {}, activeCount: 0 }))
    expect(html).toContain('aria-pressed="false" aria-haspopup="listbox" aria-expanded="false" aria-label="Channel, any"><span class="t">Channel</span>')
    expect(html).toMatch(/class="nds-btn link sm nds-fbar-clear" aria-disabled="true" aria-description="No filter is set"/)
  })
  it('the stylesheet hides the chips and shows the button at ≤ 760 px', () => {
    const css = readFileSync(new URL('../styles/patterns.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*\.nds-fbar-chips \{\s*display: none;\s*\}\s*\.nds-fbar-chips-phone \{\s*display: inline-flex;/)
  })
})

describe('the phone sheet draws short picks as chips (board V02 phone)', () => {
  it('a short multiselect or listbox: chips; a long list, a select or a date: its picker', () => {
    expect(sheetUsesChips(channel([]))).toBe(true)
    expect(sheetUsesChips({ key: 's', label: 'Sort', kind: 'listbox', value: 'a', onChange: () => {}, options: [{ value: 'a', label: 'A' }] })).toBe(true)
    const many = Array.from({ length: 13 }, (_, i) => ({ value: String(i), label: String(i) }))
    const multi = (options: { value: string; label: string }[]): FilterDimension => ({ key: 'c', label: 'Channel', kind: 'multiselect', value: [], onChange: () => {}, options })
    expect(sheetUsesChips(multi(many))).toBe(false)
    expect(sheetUsesChips(multi([]))).toBe(false)
    expect(sheetUsesChips({ key: 'd', label: 'Day', kind: 'date', value: '', onChange: () => {} })).toBe(false)
  })
})

/** ISR v2 (Inbound boards I01–I04): the "More filters" fold. */
describe('FilterBar more (the "More filters" fold)', () => {
  const warehouse = (value: string[]): FilterDimension => ({
    key: 'wh', label: 'Warehouse', kind: 'multiselect', value, onChange: () => {}, options: [{ value: 'it', label: 'Riccione' }],
  })
  const eta = (from: string): FilterDimension => ({ key: 'eta', label: 'ETA', kind: 'dateRange', from, to: '', onChange: () => {} })

  it('words: at rest its name; with fields set pressed with a count', () => {
    expect(moreChipWords([warehouse([]), eta('')])).toEqual({ pressed: false, value: null, aria: 'More filters, none set' })
    expect(moreChipWords([warehouse(['it']), eta('2026-12-01')])).toEqual({ pressed: true, value: '2', aria: 'More filters: 2 set. Backspace clears them' })
    expect(moreChipWords([warehouse(['it'])], 'Other').aria).toBe('Other: 1 set. Backspace clears them')
  })
  it('draws one chip after the field chips and before Sort; it opens a dialog', () => {
    const html = render(h(FilterBar, {
      layout: 'chips', dimensions: [channel([])], more: { dimensions: [warehouse(['it'])] },
      sort: { options: [{ value: 'eta', label: 'ETA, soonest' }], value: 'eta', onChange: () => {} },
    }))
    const chips = [...html.matchAll(/<span class="t">(.*?)<\/span><svg/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))
    expect(chips).toEqual(['Channel', 'More filters: 1', 'Sort: ETA, soonest'])
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-label="More filters: 1 set. Backspace clears them"')
  })
  it('held: a lock, says why, opens nothing; the phone count leaves it out', () => {
    const why = 'Coming later: the list cannot filter by this yet'
    const html = render(h(FilterBar, { layout: 'chips', dimensions: [channel(['amazon'])], more: { dimensions: [warehouse(['it'])], heldReason: why } }))
    expect(html).toContain(`aria-description="${why}"`)
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('lucide-lock')
    expect(html).toContain('Filters (1)')
  })
  it('the phone count adds the folded fields', () => {
    const html = render(h(FilterBar, { layout: 'chips', dimensions: [channel(['amazon'])], more: { dimensions: [warehouse(['it']), eta('2026-12-01')] } }))
    expect(html).toContain('Filters (3)')
  })
})
