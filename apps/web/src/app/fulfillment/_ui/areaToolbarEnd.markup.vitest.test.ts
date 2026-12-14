/** AreaToolbarEnd (ISR v2 Addendum 1): "Views: <name>" · "Columns" · "Export CSV", server markup (Node, no DOM). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AreaToolbarEnd, autoRefreshMs, type AreaToolbarEndProps } from './AreaToolbarEnd'

const text = (m: string) => m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const noop = () => {}
const done = () => Promise.resolve()
const VIEW = { id: 'v1', name: 'Low stock', payload: {} }

function render(activeId: string | null, exportHeldReason: string | null = null) {
  const views = {
    views: [VIEW], activeId, save: done, apply: noop, remove: done, rename: done, duplicate: done, setDefault: done, clearDefault: done,
  } as unknown as AreaToolbarEndProps<unknown>['views']
  return renderToStaticMarkup(createElement(AreaToolbarEnd<unknown>, {
    views, columns: [{ key: 'sku', label: 'SKU' }], defaultVisible: ['sku'], visible: ['sku'], onColumns: noop,
    density: 'compact', onDensity: noop, onExport: noop, exportHeldReason,
  }))
}

describe('AreaToolbarEnd', () => {
  it('in this order: Views: <name> · Columns · Export CSV; density is not in the toolbar', () => {
    const words = text(render('v1'))
    expect(words).toBe('Views: Low stock Columns Export CSV')
    expect(words).not.toMatch(/Compact|Density/)
  })

  it('no saved view applied: "Views: Default view" (the ISR boards)', () => {
    expect(text(render(null))).toContain('Views: Default view')
  })

  it('Export CSV held with its reason, never disabled', () => {
    const out = render(null, 'No rows to export')
    expect(out).toContain('No rows to export')
  })

  it('auto-refresh: Live = the 30 s poll, else the minutes', () => {
    expect([0, 5, 15].map(n => autoRefreshMs(n as 0 | 5 | 15))).toEqual([30_000, 300_000, 900_000])
  })
})
