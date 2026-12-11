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

vi.mock('ag-grid-react', () => ({ AgGridReact: (p: { localeText?: Record<string, string> }) => createElement(CellProbe, p) }))

const { NexusGrid } = await import('./NexusGrid')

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
  it('the page around the grid keeps its own density', () => {
    const Outside = () => createElement('b', null, useGridDensity())
    const html = renderToStaticMarkup(page('cozy', createElement('div', null, grid('compact'), createElement(Outside))))
    expect(html).toContain('<b>cozy</b>')
  })
})

describe('the selection ticks are named in the DS\'s words', () => {
  it('header tick "Select all rows", row tick "Select row" — the DataGrid\'s words (datagrid/cells.tsx)', () => {
    expect(GRID_LOCALE_TEXT.ariaHeaderSelection).toBe('Select all rows')
    expect(GRID_LOCALE_TEXT.ariaRowToggleSelection).toBe('Select row')
    expect(GRID_LOCALE_TEXT.ariaRowSelectionDisabled).toBe('Selection unavailable')
  })
  it('AG still reads those keys (an engine upgrade that renames one fails here, not silently in a screen reader)', () => {
    const ag = readFileSync(createRequire(import.meta.url).resolve('ag-grid-community'), 'utf8')
    for (const key of ['ariaHeaderSelection', 'ariaRowToggleSelection', 'ariaRowSelectionDisabled']) {
      expect(ag, key).toMatch(new RegExp(`["']${key}["']`))
    }
  })
})
