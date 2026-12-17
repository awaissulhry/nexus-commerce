import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The phone sheet and a picker's list portal into <body>: inline the portal, so Node renders what a browser shows.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))

import { OptionList } from '../components/OptionList'
import { FilterBar, filterSummary, type FilterBarProps, type FilterDimension } from './FilterBar'
import { FILTER_BAR_LABELS, type FilterBarLabels } from './FilterBarLabels'

/** 2026-12-17 (Factory N33) — the bar speaks the words it is given (made-up Italian) and keeps its English without them. */

const noop = () => {}
const two = [{ value: 'a', label: 'Uno' }, { value: 'b', label: 'Due' }]
const dims = (over: Record<string, unknown> = {}): FilterDimension[] => [
  { key: 'c', label: 'Cliente', kind: 'multiselect', options: two, value: ['a', 'b'], onChange: noop },
  { key: 's', label: 'Stato', kind: 'multiselect', options: two, value: [], onChange: noop },
  { key: 'l', label: 'Tipo', kind: 'listbox', options: two, value: '', onChange: noop },
  { key: 'x', label: 'Marca', kind: 'select', options: two, value: '', onChange: noop },
  { key: 'd', label: 'Consegna', kind: 'dateRange', from: '2026-12-01', to: '2026-12-09', onChange: noop },
  { key: 'g', label: 'Giorno', kind: 'date', value: '2026-12-01', onChange: noop },
  { key: 'p', label: 'Prezzo', kind: 'range', min: '10', max: '', onChange: noop, ...over } as FilterDimension,
]
const IT: FilterBarLabels = {
  filters: 'Filtri', filtersButton: (n) => `Filtri (${n})`, on: (n) => `${n} attivi`, clear: 'Cancella', nothingToClear: 'Nessun filtro attivo',
  done: 'Fatto', close: 'Chiudi', all: 'Tutti', selected: (n) => `${n} scelti`, show: 'Mostra', hide: 'Nascondi',
  toggleName: (open) => (open ? 'Nascondi i filtri' : 'Mostra i filtri'),
  picker: { search: 'Cerca…', searchOptions: 'Cerca tra le opzioni', selectAll: 'Seleziona tutti', noMatches: 'Nessun risultato' },
  day: () => '1 dic 2026', window: () => '1–9 dic', from: (field) => `${field}, dal`, to: (field) => `${field}, al`,
  min: 'Min.', max: 'Mass.', minimum: (field) => `${field}, minimo`, maximum: (field) => `${field}, massimo`,
}
const render = (props: Partial<FilterBarProps> = {}) =>
  renderToStaticMarkup(h(FilterBar, { dimensions: dims(), activeCount: 4, onClear: noop, ...props }))
const ENGLISH = />(Filters|Show|Hide|Clear|Done|All|\d+ (selected|on))<|"(From|To|Minimum|Maximum|Min|Max|Show filters|Hide filters|No filter is on)"|Filters \(/

describe('FilterBar words', () => {
  it('without labels every word is the English one it had before', () => {
    for (const layout of ['panel', 'inline'] as const) {
      for (const open of [true, false]) {
        expect(render({ layout, open, labels: {} })).toBe(render({ layout, open }))
        expect(render({ layout, open, labels: FILTER_BAR_LABELS })).toBe(render({ layout, open }))
      }
    }
    const open = render({ open: true })
    for (const word of ['<h3>Filters</h3>', '>Hide<', 'aria-label="Hide filters"', '>Clear</button>', '>2 selected<', '>All<', 'aria-label="From"', 'aria-label="To"',
      'placeholder="Min"', 'placeholder="Max"', 'aria-label="Minimum"', 'aria-label="Maximum"']) expect(open).toContain(word)
    expect(open).not.toMatch(/<input class="" inputmode|class="undefined"/i)
    const closed = render({ open: false })
    expect(closed).toContain('Cliente: Uno +1 · Consegna: 1–9 Dec · Giorno: 1 Dec 2026 · Prezzo: ≥ 10')
    expect(closed).toContain('>4 on<')
    expect(render({ layout: 'inline', activeCount: 0 })).toContain('aria-description="No filter is on"')
    expect(render({ layout: 'inline' })).toContain('>Filters (4)<')
  })

  it('a title of its own still names the panel and its toggle', () => {
    expect(render({ title: 'Campaign filters', open: false })).toContain('aria-label="Show campaign filters"')
  })

  it('with labels no English word is left, open or closed, on a computer and on a phone', () => {
    for (const layout of ['panel', 'inline'] as const) {
      for (const open of [true, false]) {
        for (const activeCount of [0, 4]) expect(render({ layout, open, activeCount, labels: IT })).not.toMatch(ENGLISH)
      }
    }
    const open = render({ open: true, labels: IT })
    for (const word of ['<h3>Filtri</h3>', '>Nascondi<', 'aria-label="Nascondi i filtri"', '>Cancella</button>', '>2 scelti<', '>Tutti<',
      'aria-label="Consegna, dal"', 'aria-label="Consegna, al"', 'aria-label="Prezzo, minimo"', 'aria-label="Prezzo, massimo"']) expect(open).toContain(word)
    expect(filterSummary(dims(), IT)).toBe('Cliente: Uno +1 · Consegna: 1–9 dic · Giorno: 1 dic 2026 · Prezzo: ≥ 10')
  })

  it('a range says its bounds in the page’s words and takes a class on both boxes', () => {
    const money = { format: (bound: string) => `€${bound}.00`, inputClassName: 'money' }
    expect(filterSummary(dims({ ...money, max: '20' }))).toContain('Prezzo: €10.00–€20.00')
    expect(filterSummary(dims(money))).toContain('Prezzo: ≥ €10.00')
    expect(render({ dimensions: dims(money) }).match(/<input class="money" inputMode="decimal"/g)).toHaveLength(2)
  })

  it('a list the page searches offers no "Select all" (it would tick only the options read so far)', () => {
    const list = (props: object) => renderToStaticMarkup(h(OptionList, { options: two, value: [], onChange: noop, ...props }))
    expect(list({})).toContain('Select all')
    expect(list({ selectAll: false, searchable: true, onSearch: noop })).not.toContain('Select all')
  })
})
