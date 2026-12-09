/**
 * Bulk operations BULK-1 — the studio's bulk Edit window is the SAME component the bulk page opens, and the page's
 * additions ("Then round to", the text entry, the Status / Brand fields) only show for a source that lists them. This
 * pins the window's markup for a Matrix-shaped source (no rounding on any mode) on several fields and modes: the snapshot
 * was written from origin/main's window BEFORE the additions and must stay byte-identical after them.
 *
 * `Modal` is drawn inline (it portals in a browser); everything else is the real window, rendered in Node.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/components', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    Modal: ({ title, subtitle, children, footer }: { title?: ReactNode; subtitle?: ReactNode; children?: ReactNode; footer?: ReactNode }) =>
      createElement('div', { 'data-modal': '' }, createElement('h2', null, title), createElement('p', null, subtitle), children, createElement('footer', null, footer)),
  }
})

import { BulkEditDialog } from './BulkEditDialog'
import { bulkModes } from './fields'
import type { BulkEditSource, BulkFieldId, BulkFieldSpec, BulkInitial } from './types'

const field = (id: BulkFieldId, label: string, group: BulkFieldSpec['group'], perMarket: boolean): BulkFieldSpec =>
  ({ id, label, description: `${label} description`, group, perMarket, modes: bulkModes(id), held: null })

const source: BulkEditSource = {
  title: 'Edit 2 variants',
  subtitle: 'JACKET-01 · 2 of 4 variants',
  fields: [
    field('basePrice', 'Base price', 'Prices', false),
    field('price', 'Market price', 'Prices', true),
    field('salePrice', 'Sale', 'Prices', true),
    field('quantity', 'Quantity', 'Stock', true),
  ],
  marketsFor: (f) => (f === 'basePrice' ? [] : [{ key: 'AMAZON:IT', label: 'Amazon · IT', held: null }, { key: 'EBAY:IT', label: 'eBay · IT', held: 'None of these rows is on this market' }]),
  marketsNote: () => null,
  defaultMarkets: (f) => (f === 'basePrice' ? [] : ['AMAZON:IT']),
  defaultMode: () => null,
  current: (f) => ['a', 'b'].map((r) => ({ id: `${f}|${r}`, rowId: r, sku: `JACKET-01-${r.toUpperCase()}`, name: `Black · ${r}`, where: f === 'basePrice' ? 'Shared' : 'Amazon · IT', now: '€105.00', next: null, note: null, skipped: null })),
  choicesFor: () => [],
  currencyFor: () => 'EUR',
  locations: [],
  preview: () => new Promise(() => undefined),
  apply: () => new Promise(() => undefined),
}

const render = (initial: BulkInitial) => renderToStaticMarkup(createElement(BulkEditDialog, { open: true, source, initial, onClose: () => undefined }))
  // React's generated ids differ between runs of one file; they are not markup the person sees.
  .replace(/_R_[A-Za-z0-9_]+_|:r[0-9a-z]+:/g, 'ID')

describe('the studio\'s bulk Edit window is byte-identical (Matrix source: no rounding, no text, no Product group)', () => {
  it.each([
    ['base price, raise', { field: 'basePrice', mode: 'raise', input: { percent: 5 } }],
    ['base price, set to', { field: 'basePrice', mode: 'set', input: { amount: 99 } }],
    ['market price, lower by an amount', { field: 'price', mode: 'lower', input: { delta: 2 } }],
    ['sale', { field: 'salePrice', mode: 'sale-remove' }],
    ['quantity, fixed number', { field: 'quantity', mode: 'pin', input: { amount: 5 } }],
  ] as Array<[string, BulkInitial]>)('%s', (_name, initial) => {
    expect(render(initial)).toMatchSnapshot()
  })
})
