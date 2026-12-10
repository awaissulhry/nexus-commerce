/** Outbound v2 — BulkResultModal as the boards draw it: O02d (failed list, Close + Retry) and O19b (all rows, tags, extra). */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('../components/useHydrated', () => ({ useHydrated: () => true }))

import { BulkResultModal } from './BulkResultModal'
import type { BulkResultRow } from './bulkResult'

const saved: Record<string, unknown> = {}
beforeAll(() => {
  for (const k of ['document', 'getComputedStyle']) saved[k] = (globalThis as Record<string, unknown>)[k]
  ;(globalThis as Record<string, unknown>).document = { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [] }
  ;(globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => '' })
})
afterAll(() => { for (const [k, v] of Object.entries(saved)) (globalThis as Record<string, unknown>)[k] = v })

const noop = () => {}
const rows: BulkResultRow[] = [
  { id: 'a', label: '402-1', ok: true, detail: 'DHL Paket · €6.20' },
  { id: 'b', label: '402-2', ok: false, reason: 'Shipment already exists' },
  { id: 'c', label: '402-3', ok: false, reason: 'Order not found' },
]
const render = (props: Record<string, unknown>) => renderToStaticMarkup(h(BulkResultModal, { open: true, onClose: noop, title: 'T', rows, ...props } as never))

describe('BulkResultModal — failed list (O02d)', () => {
  const html = () => render({ title: '2 orders got no shipment', subtitle: '1 of 3 shipments were created.', note: 'The created shipments moved to Shipments.', retry: { label: 'Retry 2 failed', onRetry: noop } })
  it('lists only the failed rows with the API reason', () => {
    expect(html()).toContain('<li><b>402-2</b> — Shipment already exists</li>')
    expect(html()).toContain('<li><b>402-3</b> — Order not found</li>')
    expect(html()).not.toContain('402-1')
  })
  it('has the aside, Close then the primary Retry, at the md size', () => {
    expect(html()).toContain('<div class="nds-grid-confirm-aside">The created shipments moved to Shipments.</div>')
    expect(html()).toMatch(/<button type="button" class="nds-btn ?">Close<\/button><button type="button" class="nds-btn primary ?">Retry 2 failed<\/button>/)
    expect(html()).toContain('nds-modal md')
  })
})

describe('BulkResultModal — every row (O19b)', () => {
  const html = () => render({
    list: 'all', title: '1 of 3 labels bought · €6.20', labels: { done: 'Bought' }, note: 'Labels bought here are in Label printed.',
    retry: { label: 'Retry failed (2) · €12.40', onRetry: noop }, extra: h('button', { type: 'button', className: 'nds-btn primary' }, 'Open 1 label'),
  })
  it('tags every row Done or Failed with its line', () => {
    expect(html()).toContain('<span class="nds-tag success">Bought</span> 402-1 · DHL Paket · €6.20')
    expect(html()).toContain('<span class="nds-tag danger">Failed</span> 402-2 · Shipment already exists')
  })
  it('Retry is secondary with its icon, the page\'s primary last, no Close, lg size, spaced aside', () => {
    expect(html()).not.toContain('>Close<')
    expect(html()).toMatch(/Retry failed \(2\) · €12.40<\/button><button type="button" class="nds-btn primary">Open 1 label<\/button>/)
    expect(html()).toContain('nds-modal lg')
    expect(html()).toContain('nds-grid-confirm-aside spaced')
  })
  it('Retry held with a reason stays focusable, and goes when nothing failed', () => {
    expect(render({ retry: { label: 'Retry', onRetry: noop, heldReason: 'Carrier is down' } })).toContain('aria-disabled="true"')
    expect(render({ rows: [rows[0]], retry: { label: 'Retry 0 failed', onRetry: noop } })).not.toContain('Retry 0 failed')
  })
})
