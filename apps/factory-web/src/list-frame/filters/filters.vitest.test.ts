import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { LOCALES } from '../../lib/i18n/locales'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { DAY_WORDS, listFilters } from '@nexus/factory-domain/views/filters/spec'
import { ListFilterBar, NoRowsWithFilters } from './ListFilterBar'
import { ListFilterContext, type ListFilterHost } from './host'
import { addressBar, boundText, dayInWords, fieldsFor, listFilter, olderWindow, rangeTyped, readFilter, rowChoices, stillTyped, unusable, windowTyped, withDays, withOlder, withoutDays } from './model'

/**
 * N33 — the one filter bar: closed it says what is filtered with Clear; a field without its right is not drawn, and a link that uses
 * it is said, never dropped in silence; typed dates and amounts; every word in both languages.
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const SPEC = listFilters({
  list: 'test.orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['OPEN', 'DONE'] },
    { key: 'due', kind: 'day', words: ['late', 'this-week', 'none'] },
    { key: 'total', kind: 'amount', needs: ['money.price'] },
  ],
})
const host = (rights: readonly Permission[] = [], open = false): ListFilterHost => ({ can: (permission) => rights.includes(permission), choices: async () => ({ choices: [], more: false }), readOpen: () => open, writeOpen: () => undefined })
const filter = (term: string) => listFilter(SPEC, { term, onTerm: () => undefined, words: { status: (value) => ({ OPEN: 'Open', DONE: 'Done' })[value] ?? value }, labels: { total: 'Value' } })
const draw = (term: string, of: ListFilterHost | null, locale: 'it' | 'en' = 'en') => render(createElement(ListFilterContext.Provider, { value: of }, createElement(ListFilterBar, { filter: filter(term) })), locale)

describe('N33 — the bar', () => {
  it('closed the first time; says what is filtered, with Clear; nothing on: no Clear', () => {
    const on = draw('status:OPEN;due:late', host())
    expect(on).toContain('aria-expanded="false"')
    expect(textOf(on)).toContain('Status: Open')
    expect(textOf(on)).toContain('Late')
    expect(textOf(on)).toContain('Clear')
    expect(textOf(draw('', host()))).not.toContain('Clear')
    expect(textOf(draw('status:OPEN', host(), 'it'))).toMatch(/Filtri.*Azzera/)
  })

  it('a page whose state changes the grid (the shipments’ day board, the remnants) draws the bar itself, once: a pick never closes its menu', () => {
    const frame = readFileSync(new URL('../ListFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('barOf && !barOf.drawn ? <ListFilterBar filter={barOf} /> : null')
    for (const page of ['../../areas/warehouse/shipments/list/view/ShipmentsListView.tsx', '../../areas/warehouse/hides/list/view/HidesListView.tsx']) {
      const view = readFileSync(new URL(page, import.meta.url), 'utf8')
      expect(view, page).toContain('drawn: true,')
      expect(view.match(/<ListFilterBar /g), page).toHaveLength(1)
    }
  })

  it('a list read whole says its own choices: each once, by name; a pick that no row has any more can still be taken out', () => {
    const rows = [{ id: 'b', name: 'Zeta' }, { id: 'a', name: 'Alfa' }, { id: 'b', name: 'Zeta' }, { id: null, name: '' }]
    expect(rowChoices(rows, (row) => (row.id ? { value: row.id, label: row.name } : null))).toEqual([{ value: 'a', label: 'Alfa' }, { value: 'b', label: 'Zeta' }])
    expect(rowChoices(null, () => null)).toBeNull()
    const id = '0190f0e2-6666-7000-8000-00000000000a'
    const customer = { ...filter(`customer:${id}`), own: { customer: [] } }
    expect(render(createElement(ListFilterContext.Provider, { value: host() }, createElement(ListFilterBar, { filter: customer })))).toContain('Not in this list now')
  })

  it('a day is said with its month as a word: the boxes write it in the order of the browser; the days stand beside their name, and a box keeps its own', () => {
    const term = 'due>=2026-12-05;due<=2026-12-09'
    expect(textOf(draw(term, host(), 'it')).match(/5 dic 2026 – 9 dic 2026/g)).toHaveLength(1)
    expect(textOf(draw('due>=2026-12-05', host()))).toContain('from 5 Dec 2026')
    // One digit too many in the year: no day yet, and the page stands.
    expect(dayInWords('20266-12-05', 'en')).toBe('20266-12-05')
    const label = withDays('Due from – to', '5 Dec 2026 – 9 Dec 2026')
    expect(label).toBe('Due from – to: 5 Dec 2026 – 9 Dec 2026')
    expect([withoutDays(label), withoutDays(withDays('Due from – to', null))]).toEqual(['Due from – to', 'Due from – to'])
  })

  it('without a host (the floor, a test) there is no bar', () => {
    expect(draw('status:OPEN', null)).toBe('')
  })

  it('the price wall: without the right the field is not drawn and a link that uses it is said, with Clear; no amount is shown', () => {
    expect(fieldsFor(SPEC, host().can).map((field) => field.key)).toEqual(['customer', 'status', 'due'])
    const html = draw('total<=250000', host())
    expect(textOf(html)).toContain('1 filter of this link is not available to you')
    expect(textOf(html)).toContain('Clear filters')
    expect(html).not.toContain('2,500')
    expect(html).not.toContain('250000')
    expect(unusable(readFilter(filter('total<=250000'), host().can))).toBe(1)
    const held = draw('total<=250000', host(['money.price']))
    expect(textOf(held)).toContain('Value')
    expect(textOf(held)).not.toContain('not available')
  })

  it('no row: the words and the way out, in both languages', () => {
    expect(textOf(render(createElement(NoRowsWithFilters, { filter: filter('status:OPEN') })))).toContain('No rows with these filters')
    expect(textOf(render(createElement(NoRowsWithFilters, { filter: filter('status:OPEN') }), 'it'))).toContain('Nessuna riga con questi filtri')
  })

  it('a word for every day word the domain knows, in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['list-filters'])['list-filters']!)
      for (const word of DAY_WORDS) expect(t(`day.${word}`), `${locale} ${word}`).not.toBe(`day.${word}`)
    }
  })
})

describe('N33 — what is typed', () => {
  it('a date box half typed filters nothing yet', () => {
    expect(windowTyped('0202-12-01', '')).toBeNull()
    expect(windowTyped('2026-12-01', '')).toEqual({ from: '2026-12-01', to: null })
    expect(windowTyped('', '')).toEqual({ from: null, to: null })
  })

  it('a field that filters now gives its text up; what is half typed in another field stays; Clear takes all', () => {
    const typed = { due: ['2026-12-01', ''], total: ['12', ''] } as const
    expect(stillTyped(typed, '', 'total>=1200')).toEqual({ due: ['2026-12-01', ''] })
    expect(stillTyped(typed, '', 'status:OPEN')).toBe(typed)
    expect(stillTyped(typed, 'due:late;total>=1200', '')).toEqual({})
  })

  it('each typed field waits by itself, and a pick of the same field stops its wait', () => {
    const bar = readFileSync(new URL('./ListFilterBar.tsx', import.meta.url), 'utf8')
    expect(bar).toContain('clearTimeout(timers.current.get(key))')
    expect(bar).toContain('latest.current = changed')
  })

  it('Show more: a page asked under the old filter never comes under the new one', () => {
    const pages = ['production/bundles/BundlesPage', 'production/calls/CallsPage', 'production/work-orders/WorkOrdersPage', 'sales/mtm/MtmPage', 'sales/service/list/ServicePage', 'warehouse/counts/list/CountsPage', 'warehouse/hides/list/HidesPage', 'warehouse/lots/list/LotsPage', 'warehouse/moves/MovesPage', 'warehouse/picking/list/PickingPage', 'warehouse/shipments/list/ShipmentsPage']
    for (const page of pages) {
      const source = readFileSync(new URL(`../../areas/${page}.tsx`, import.meta.url), 'utf8')
      const more = source.slice(source.search(/const more = useCallback|onMore: \(\) => \{/)).split('\n').slice(0, 26).join('\n')
      expect(more, page).toContain('const id = readId.current')
      expect(more, page).toContain('if (id !== readId.current) return')
    }
  })

  it('amounts as people type them, English and Italian; a word is no amount', () => {
    for (const text of ['1250.50', '1250,50', '1.250,50', '1,250.50', '1 250,5']) expect(rangeTyped(text, '', 'amount'), text).toEqual({ min: 125050, max: null })
    expect(rangeTyped('1.250', '', 'amount')).toEqual({ min: 125000, max: null })
    expect(rangeTyped('', '2500', 'amount')).toEqual({ min: null, max: 250000 })
    expect(rangeTyped('12', '', 'number')).toEqual({ min: 12, max: null })
    // A number holds three decimals (the minutes of an operation): one sign is never a thousands sign, and what the box shows reads back.
    for (const text of ['1,125', '1.125', boundText(1.125, 'number', true), boundText(1.125, 'number', false)]) expect(rangeTyped(text, '', 'number'), text).toEqual({ min: 1.125, max: null })
    for (const text of ['1.250.000', '1,250,000']) expect(rangeTyped(text, '', 'number'), text).toEqual({ min: 1_250_000, max: null })
    expect(rangeTyped('1,250.5', '', 'number')).toEqual({ min: 1250.5, max: null })
    for (const text of ['abc', '-3', '1e99']) expect(rangeTyped(text, '', 'amount'), text).toBeNull()
    expect(boundText(125050, 'amount', true)).toBe('1250,5')
    expect(boundText(null, 'amount', false)).toBe('')
  })

  it('an older link is read into the bar, and the bar wins when it asks the same field', () => {
    expect(withOlder(SPEC, '', { customer: ID, due: 'overdue', nothing: 'x' })).toBe(`customer:${ID};due:late`)
    expect(withOlder(SPEC, 'status:DONE', { status: 'OPEN' })).toBe('status:DONE')
    // An older pair of days (`?from=&to=`) is one window of the day field.
    expect(withOlder(SPEC, '', { due: olderWindow('2026-12-01', '2026-12-31') })).toBe('due>=2026-12-01;due<=2026-12-31')
    expect(withOlder(SPEC, '', { due: olderWindow(null, '2026-12-31') })).toBe('due<=2026-12-31')
    expect(withOlder(SPEC, '', { due: olderWindow(null, '') })).toBe('')
  })
})

describe('N33 — a view beside the bar', () => {
  interface Address {
    f: string
    view: string
  }
  const bar = addressBar<typeof SPEC, Address>(SPEC, { views: { key: 'view', field: 'status', states: { open: 'OPEN' }, all: 'all', base: 'mine', excludes: { late: ['DONE'] } } })

  it('a state it can never show looks in every row; any other state filters beside it', () => {
    expect(bar.change({ f: '', view: 'late' }, 'status:DONE').view).toBe('all')
    expect(bar.change({ f: '', view: 'late' }, 'status:OPEN,DONE')).toMatchObject({ view: 'all', f: 'status:OPEN,DONE' })
    expect(bar.change({ f: '', view: 'late' }, 'status:OPEN').view).toBeUndefined()
    expect(bar.change({ f: '', view: 'late' }, 'due:today').view).toBeUndefined()
  })
})

describe('the heading of the filters follows the title of the page', () => {
  it('the design system draws it as level 3; the bar says level 2, so no level is left out', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../../../../../packages/ui/src/patterns/FilterPanel.tsx')).toMatch(/nds-fpanel-head">\s*<h3>/)
    expect(read('./ListFilterBar.tsx')).toContain("querySelector('.nds-fpanel-head > h3')?.setAttribute('aria-level', '2')")
  })
})
