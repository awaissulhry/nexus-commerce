/**
 * Outbound › FNSKU labels — the markup (board O26): the source banner, the SKU list with its quantity controls, the
 * catalogue offers and the label face. Server markup only (Node, no clicks): the real clicks are
 * `smoke/outbound/fnsku-labels.spec.ts`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba/labels', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { LabelFace, Offers, SkuList, SourceBanner } = await import('./FnskuLabelsClient')
const { previewWords } = await import('./fnskuLabelsModel')

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el)
const noop = () => {}

const GALE = {
  sku: 'GALE-JKT-BLK-L', fnsku: 'X00GALE01L', asin: null, quantity: 3, productName: 'GALE Touring Jacket', listingTitle: 'GALE Touring Jacket, Black, L',
  variationAttributes: { Color: 'Black', Size: 'L' }, imageUrl: null,
}
const BARE = { ...GALE, sku: 'XAVIA-HLM-WHT-L', fnsku: '', productName: 'XAVIA Carbon Helmet', variationAttributes: {} }

describe('the source banner', () => {
  it('a plan: title, units and "Back to the plan" as a link', () => {
    const out = html(createElement(SourceBanner, {
      source: { kind: 'ready', market: 'DE', words: { title: 'From the FBA plan “DE restock GALE 12-09” · FBA19X7K2M', description: '2 SKUs and their 7 units.', back: { label: 'Back to the plan', href: '/fulfillment/outbound/fba?plan=pl1' } } },
      onRetry: noop,
    }))
    expect(out).toContain('From the FBA plan “DE restock GALE 12-09” · FBA19X7K2M')
    expect(out).toContain('href="/fulfillment/outbound/fba?plan=pl1"')
    expect(out).toContain('Back to the plan')
  })

  it('a failed read says nothing changed and offers Try again; no source, no banner', () => {
    const out = html(createElement(SourceBanner, { source: { kind: 'failed', what: 'plan', error: 'Nexus answered 500.' }, onRetry: noop }))
    expect(out).toContain('The FBA plan could not be read')
    expect(out).toContain('Nothing was changed.')
    expect(out).toContain('Try again')
    expect(html(createElement(SourceBanner, { source: { kind: 'none' }, onRetry: noop }))).toBe('')
  })
})

describe('the SKU list', () => {
  const out = html(createElement(SkuList, { lines: [GALE, BARE], sel: GALE.sku, onPick: noop, onQty: noop }))

  it('names the list, marks the selected SKU pressed, shows name · variant and SKU · FNSKU', () => {
    expect(out).toContain('aria-label="SKUs on the labels"')
    expect(out).toContain('GALE Touring Jacket · Black · L')
    expect(out).toContain('X00GALE01L')
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1)
  })

  it('one fewer / labels for / one more, named by the SKU', () => {
    expect(out).toContain('aria-label="One fewer GALE-JKT-BLK-L"')
    expect(out).toContain('aria-label="Labels for GALE-JKT-BLK-L"')
    expect(out).toContain('aria-label="One more GALE-JKT-BLK-L"')
  })

  it('a SKU without an FNSKU says so', () => {
    expect(out).toContain('No FNSKU: Amazon has none for this SKU yet')
  })
})

describe('the catalogue offers', () => {
  const hit = { sku: 'NEW-1', fnsku: null, productName: 'New thing', variationAttributes: {}, imageUrl: null }
  it('each variant with its own Add; none found says so', () => {
    const out = html(createElement(Offers, { hits: [hit], failed: null, searching: false, onAdd: noop }))
    expect(out).toContain('Add from the catalogue')
    expect(out).toContain('aria-label="Add NEW-1"')
    expect(html(createElement(Offers, { hits: [], failed: null, searching: false, onAdd: noop }))).toContain('No variant in the catalogue matches.')
  })

  it('a failed search says so (never "no variant matches"); a search on its way says so', () => {
    const failed = html(createElement(Offers, { hits: null, failed: 'The catalogue could not be searched (Nexus answered 500).', searching: false, onAdd: noop }))
    expect(failed).toContain('Nexus answered 500')
    expect(failed).not.toContain('No variant in the catalogue matches.')
    expect(html(createElement(Offers, { hits: null, failed: null, searching: true, onAdd: noop }))).toContain('Searching the catalogue…')
  })
})

describe('a plan line Amazon labels', () => {
  it('shows its tag and starts at 0', () => {
    const out = html(createElement(SkuList, { lines: [{ ...BARE, quantity: 0, labelOwner: 'AMAZON' as const }], sel: null, onPick: noop, onQty: noop }))
    expect(out).toContain('Amazon labels these')
    expect(out).toMatch(/aria-label="Labels for XAVIA-HLM-WHT-L"[^>]*value="0"|value="0"[^>]*aria-label="Labels for XAVIA-HLM-WHT-L"/)
  })
})

describe('the label face', () => {
  it('the template\'s proportions (aspect ratio, never wider than its room), its rows, the size box, a Code 128 named by the FNSKU', () => {
    const out = html(createElement(LabelFace, { words: previewWords(GALE, null, 'DE') }))
    expect(out).toContain('aspect-ratio:101.6 / 76.2')
    expect(out).toContain('width:min(100%, 580px)')
    expect(out).toContain('aria-label="Label preview for GALE-JKT-BLK-L, FNSKU X00GALE01L"')
    expect(out).toContain('MODEL')
    expect(out).toContain('GALE TOURING JACKET')
    expect(out).toContain('>LOGO<')
    // The barcode image's name is the FNSKU itself, and so is the printed line under it.
    const code = out.match(/class="nds-code128[^"]*"[^>]*role="img"[^>]*aria-label="([^"]+)"/)
    expect(code?.[1]).toBe('X00GALE01L')
    expect(out).toContain('>X00GALE01L<')
    expect(out).toContain('Close to how it prints')
  })

  it('a 50 × 25 template keeps its own ratio', () => {
    const out = html(createElement(LabelFace, { words: previewWords(GALE, { labelSize: { widthMm: 50, heightMm: 25 } }, 'DE') }))
    expect(out).toContain('aspect-ratio:50 / 25')
    expect(out).toContain('width:min(100%, 300px)')
  })

  it('no FNSKU: no barcode drawn, no title or condition', () => {
    const out = html(createElement(LabelFace, { words: previewWords(BARE, null, 'DE') }))
    expect(out).not.toContain('nds-code128')
    expect(out).toContain('No FNSKU')
    expect(out).not.toContain('>New<')
  })
})
