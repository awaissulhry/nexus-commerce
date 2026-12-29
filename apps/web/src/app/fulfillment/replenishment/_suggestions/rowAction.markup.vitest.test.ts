/**
 * The row's one button, drawn by the real component (phone card; the grid's column uses the same step and words): an old
 * draft never hides the need. Server markup only (Node, no clicks).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { RowVerbs } from './suggestionColumns'
import type { SuggestionRow } from './suggestionsModel'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, scroll: _scroll, ...rest }: { href: string; scroll?: boolean; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { RowAction } = await import('./suggestionColumns')

const verbs = { busy: new Set<string>(), heldReason: null, windowHref: (sku: string, tab?: string) => `?sku=${sku}&tab=${tab}` } as unknown as RowVerbs
const draw = (over: Partial<SuggestionRow>) => {
  const r = { productId: 'p1', sku: 'BAG', reorderQuantity: 22, needsReorder: true, isManufactured: false, preferredSupplierId: 's1', ...over } as SuggestionRow
  const html = renderToStaticMarkup(createElement(RowAction, { r, v: verbs }))
  return { html, words: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }
}
const po = { purchaseOrderId: 'po1', poNumber: 'PO-1', status: 'DRAFT', expectedAt: null, remainingUnits: 1, supplierId: 's1' }
const gap = { need: 22, held: 1, covered: false, ask: 22, noSupplier: false, arrivalsCover: false, draft: { poId: 'po1', poNumber: 'PO-1' }, raise: { poId: 'po1', poNumber: 'PO-1', from: 1, to: 22 } }
const NOTHING_HELD = { ...gap, held: 0, draft: null, raise: null }

describe('the row button', () => {
  it('the live case: need 22, a draft of 1 with no supplier → Order · 22, no link to the old draft', () => {
    const b = draw({ openPurchaseOrders: [{ ...po, supplierId: null }], orderGap: NOTHING_HELD })
    expect(b.words).toBe('Order · 22')
    expect(b.html).not.toContain('purchase-orders')
  })
  it('the same, and the SKU has no supplier either → Set supplier, on the Supplier tab', () => {
    const b = draw({ preferredSupplierId: null, openPurchaseOrders: [{ ...po, supplierId: null }], orderGap: { ...NOTHING_HELD, noSupplier: true } })
    expect(b.words).toBe('Set supplier')
    expect(b.html).toContain('tab=supplier')
  })
  it('a draft of 1 → Raise PO-1 1 → 22, a button that names the SKU', () => {
    const b = draw({ openPurchaseOrders: [po], orderGap: gap })
    expect(b.words).toBe('Raise PO-1 1 → 22')
    expect(b.html).toMatch(/^<button[^>]*aria-label="Raise PO-1 1 → 22 for BAG"/)
  })
  it('only a draft that covers the need is just opened', () => {
    const b = draw({ openPurchaseOrders: [{ ...po, remainingUnits: 22 }], orderGap: { ...gap, held: 22, covered: true, ask: 0, raise: null } })
    expect(b.words).toBe('Open PO-1')
    expect(b.html).toContain('/fulfillment/replenishment/purchase-orders?view=all&amp;po=po1')
  })
})
