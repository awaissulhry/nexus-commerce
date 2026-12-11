/**
 * NexusGrid hands its density to its own cells, and names its selection ticks in the DS's words (2026-12-11).
 *
 * Gap 1: `<NexusGrid density="compact">` sized the ROW only; a Thumbnail in a cell read the context (Spacious with no
 * provider) and stood 56 px tall in a compact row. The engine is stubbed so the test renders in Node: the stub draws
 * what a cell would read from `useGridDensity()`, and the header-tick name the grid hands AG.
 *
 * Gap 2: AG names the header tick "Column with Header Selection" unless `localeText.ariaHeaderSelection` says
 * otherwise; the second block pins that AG still reads the keys the DS fills.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { GridDensityProvider, useGridDensity } from './hooks/useGridDensity'
import { GRID_LOCALE_TEXT } from './locale'

/** What a cell renderer reads: the density in force inside the grid, and the header tick's name. */
function CellProbe({ localeText }: { localeText?: Record<string, string> }) {
  return createElement('i', null, `${useGridDensity()}|${localeText?.ariaHeaderSelection ?? ''}`)
}

/** The engine stub: one probe cell, plus a nested grid when the page puts one in `context.nested` (a detail grid). */
interface StubProps { localeText?: Record<string, string>; context?: { nested?: ReactNode } }
vi.mock('ag-grid-react', () => ({
  AgGridReact: (p: StubProps) =>
    createElement('div', null, createElement(CellProbe, p), createElement('pre', null, JSON.stringify(p.localeText)), p.context?.nested ?? null),
}))

const { NexusGrid } = await import('./NexusGrid')
const { gridSelection } = await import('./columns/presets')

const cell = (node: ReactNode) => /<i>([^<]*)<\/i>/.exec(renderToStaticMarkup(node))?.[1]
const grid = (density?: 'compact' | 'cozy' | 'spacious') => createElement(NexusGrid<object>, { rowData: [], columnDefs: [], density })
const page = (value: 'compact' | 'cozy' | 'spacious', child: ReactNode) => createElement(GridDensityProvider, { value, children: child })

describe('NexusGrid — the density reaches its cells (prop > outer provider > Spacious)', () => {
  it('no prop, no provider: Spacious, as before', () => {
    expect(cell(grid())).toBe('spacious|Select all rows')
  })
  it('the prop alone reaches a cell: a compact grid draws compact parts with no provider around it', () => {
    expect(cell(grid('compact'))).toBe('compact|Select all rows')
  })
  it('no prop: the outer provider still wins (a modal follows its page)', () => {
    expect(cell(page('cozy', grid()))).toBe('cozy|Select all rows')
  })
  it('the prop beats the outer provider', () => {
    expect(cell(page('cozy', grid('compact')))).toBe('compact|Select all rows')
  })
  it('a nested grid without the prop follows the outer grid (it sits in its rows); with the prop it breaks away', () => {
    const outer = (inner: ReactNode) => createElement(NexusGrid<object>, { rowData: [], columnDefs: [], density: 'compact', context: { nested: inner } })
    const cells = (node: ReactNode) => [...renderToStaticMarkup(node).matchAll(/<i>([^|<]*)\|/g)].map((m) => m[1])
    expect(cells(outer(grid()))).toEqual(['compact', 'compact'])
    expect(cells(page('spacious', outer(grid('cozy'))))).toEqual(['compact', 'cozy'])
  })
  it('the page around the grid keeps its own density', () => {
    const Outside = () => createElement('b', null, useGridDensity())
    const html = renderToStaticMarkup(page('cozy', createElement('div', null, grid('compact'), createElement(Outside))))
    expect(html).toContain('<b>cozy</b>')
  })
})

describe('the header tick says what it selects, and a page\'s localeText keeps the DS words', () => {
  const words = (props: Record<string, unknown>): Record<string, string> => {
    const html = renderToStaticMarkup(createElement(NexusGrid<object>, { rowData: [], columnDefs: [], ...props }))
    return JSON.parse(/<pre>(.*?)<\/pre>/s.exec(html)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x27;/g, "'"))
  }
  it.each([
    ['currentPage', 'Select all rows on this page', 'Space selects or clears all rows on this page'],
    ['filtered', 'Select all shown rows', 'Space selects or clears all shown rows'],
    ['all', 'Select all rows', 'Space selects or clears all rows'],
  ] as const)('selectAll %s → "%s"', (selectAll, name, hint) => {
    const w = words({ rowSelection: { mode: 'multiRow', selectAll } })
    expect(w.ariaHeaderSelection).toBe(name)
    expect(w.ariaRowSelectAll).toBe(hint)
  })
  it('gridSelection() (default currentPage) names it for the page', () => {
    expect(words({ rowSelection: gridSelection() }).ariaHeaderSelection).toBe('Select all rows on this page')
  })
  it('no selectAll or a legacy string: AG\'s own reach, all rows', () => {
    expect(words({ rowSelection: { mode: 'multiRow' } }).ariaHeaderSelection).toBe('Select all rows')
    expect(words({ rowSelection: 'multiple' }).ariaHeaderSelection).toBe('Select all rows')
    expect(words({}).ariaHeaderSelection).toBe('Select all rows')
  })
  it('a page\'s localeText overrides only its own keys', () => {
    const w = words({ localeText: { valueAggregation: 'Total on group rows', pinColumn: 'Pin it' }, rowSelection: gridSelection() })
    expect(w.valueAggregation).toBe('Total on group rows')
    expect(w.pinColumn).toBe('Pin it')
    expect(w.resetColumns).toBe('Reset columns')
    expect(w.ariaHeaderSelection).toBe('Select all rows on this page')
    expect(w.ariaRowSelect).toBe('Space selects this row')
  })
})

describe('the selection ticks are named in the DS\'s words', () => {
  it('header tick "Select all rows", row tick "Select row" — the DataGrid\'s words (datagrid/cells.tsx)', () => {
    expect(GRID_LOCALE_TEXT.ariaHeaderSelection).toBe('Select all rows')
    expect(GRID_LOCALE_TEXT.ariaRowToggleSelection).toBe('Select row')
    expect(GRID_LOCALE_TEXT.ariaRowSelectionDisabled).toBe('Selection unavailable')
    expect(GRID_LOCALE_TEXT.ariaRowSelect).toBe('Space selects this row')
    expect(GRID_LOCALE_TEXT.ariaRowDeselect).toBe('Space clears this row')
  })
  it('AG still reads those keys (an engine upgrade that renames one fails here, not silently in a screen reader)', () => {
    const ag = readFileSync(createRequire(import.meta.url).resolve('ag-grid-community'), 'utf8')
    for (const key of ['ariaHeaderSelection', 'ariaRowToggleSelection', 'ariaRowSelectionDisabled', 'ariaRowSelectAll', 'ariaRowSelect', 'ariaRowDeselect']) {
      expect(ag, key).toMatch(new RegExp(`["']${key}["']`))
    }
  })
})
