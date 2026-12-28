/**
 * Outbound › FNSKU labels — the markup (board O26): the source banner with Detach, the SKU list with its quantity
 * controls, the catalogue offers, the label face and the Template card. Server markup only (Node, no clicks): the real clicks are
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

const { LabelFace, Offers, SourceBanner, TemplateCard } = await import('./FnskuLabelsClient')
const { SkuList, PasteSkus, ScanSku, FnskuField } = await import('./SkuList')
const { previewWords, withSize, withSwitch } = await import('./fnskuLabelsModel')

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
    expect(out).not.toContain('>Detach<')
  })

  it('Detach sits beside the way back when the page can detach', () => {
    const out = html(createElement(SourceBanner, {
      source: { kind: 'ready', market: 'DE', words: { title: 'From the FBA plan “DE restock GALE 12-09”', description: '2 SKUs.', back: { label: 'Back to the plan', href: '/fulfillment/outbound/fba?plan=pl1' } } },
      onRetry: noop, onDetach: noop,
    }))
    expect(out.indexOf('Back to the plan')).toBeLessThan(out.indexOf('>Detach<'))
    const shipment = html(createElement(SourceBanner, {
      source: { kind: 'ready', market: null, words: { title: 'From the inbound shipment “INB-1”', description: '1 SKU.', back: null } }, onRetry: noop, onDetach: noop,
    }))
    expect(shipment).toContain('>Detach<')
    // A browser that cannot keep the list: Detach is held with the reason, never a silent no-op.
    const held = html(createElement(SourceBanner, {
      source: { kind: 'ready', market: null, words: { title: 'From the inbound shipment “INB-1”', description: '1 SKU.', back: null } }, onRetry: noop, onDetach: noop,
      detachHeld: 'This browser does not let the page keep the list',
    }))
    expect(held).toContain('This browser does not let the page keep the list')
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

  it('each row\'s photo slot is the compact 32 px one (board .kit-thumb, as MCF rows), never the 56 px one', () => {
    expect(out).toContain('width:32px;height:32px')
    expect(out).not.toContain('width:56px')
    const offers = html(createElement(Offers, { hits: [{ sku: 'NEW-1', fnsku: null, productName: 'New thing', variationAttributes: {}, imageUrl: null }], failed: null, searching: false, onAdd: noop }))
    expect(offers).toContain('width:32px;height:32px')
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
    // The bars are drawn to scale (whole device pixels per module, pure black) and the readout says how they print.
    expect(out).toContain('is-to-scale')
    expect(out).toContain('fill="black"')
    expect(out).not.toContain('preserveAspectRatio')
    expect(out).toContain('Bars shown to scale; the printer draws them at')
    expect(out).toMatch(/Bars 0\.\d+ mm \(\d dots? @203\)/)
  })

  it('stacked (plan D1): the barcode across the full width, the FNSKU, title and condition under it', () => {
    const out = html(createElement(LabelFace, { words: previewWords(GALE, withSize({}, '50x25'), 'DE') }))
    expect(out).toContain('data-layout="stacked"')
    expect(out).toContain('>X00GALE01L<')
    expect(out).toContain('GALE Touring Jacket, Black, L')
    expect(out).toContain('>New<')
    expect(out).toContain('(2 dots @203)')
    expect(out).not.toContain('These bars may not scan')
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

describe('the SKU tools (PR 7)', () => {
  it('each line has its check; the list reorders by grip; the selected line shows its FNSKU field with the hint', () => {
    const out = html(createElement(SkuList, { lines: [GALE, { ...BARE, fnsku: 'B07XYZ1234', manuallyEdited: true }], sel: BARE.sku, onPick: noop, onQty: noop, checked: new Set([GALE.sku]), onCheck: noop, onOrder: noop, onFnsku: noop }))
    expect(out).toContain(`aria-label="Select ${GALE.sku}"`)
    expect(out).toMatch(new RegExp(`checked=""[^>]*aria-label="Select ${GALE.sku}"|aria-label="Select ${GALE.sku}"[^>]*checked=""`))
    expect(out).toContain('aria-label="SKUs on the labels"')
    expect(out).toContain('nds-ordered-list-grip')
    expect(out).toContain(`FNSKU · ${BARE.sku}`)
    expect(out).toContain('Looks like an ASIN: an FNSKU starts with X.')
    expect(out).toContain('Typed: no look-up replaces it. Clear it to read it again.')
  })
  it('Paste and Scan fields', () => {
    expect(html(createElement(PasteSkus, { onAdd: noop, said: 'Added 2, skipped 1 already on the list.' }))).toContain('Added 2, skipped 1 already on the list.')
    expect(html(createElement(PasteSkus, { onAdd: noop, said: null }))).toContain('Paste or type at least one SKU.')
    expect(html(createElement(ScanSku, { onScan: noop, said: null }))).toContain('Scan a SKU or an FNSKU')
    void FnskuField
  })
})

describe('the Template card', () => {
  const card = (over: Record<string, unknown> = {}) => html(createElement(TemplateCard, {
    templates: [{ id: 't1', name: 'Moto apparel 50 × 25', isDefault: true, config: withSize(null, '50x25') }, { id: 't2', name: 'Helmets 70 × 30', isDefault: false, config: withSize(null, '70x30') }],
    active: { id: 't1', name: 'Moto apparel 50 × 25', isDefault: true, config: withSize(null, '50x25') },
    look: withSwitch(withSize(null, '50x25'), 'showSizeBox', false), market: 'DE', name: '', held: undefined,
    readout: null, onPick: noop, onLook: noop, onMarket: noop, onName: noop, onSave: noop,
    ...over,
  }))

  it('the board\'s fields, each named by its label: saved template, label size, marketplace with its hint', () => {
    const out = card()
    for (const label of ['Saved template', 'Label size', 'Marketplace', 'Template name']) expect(out).toMatch(new RegExp(`<label[^>]*for="[^"]+"[^>]*>${label}`))
    expect(out).toContain('Which listing title goes on the label')
    expect(out).toMatch(/<option value="t1" selected="">★ Moto apparel 50 × 25<\/option>/)
    expect(out).toContain('<option value="">Nexus default (not saved)</option>')
    expect(out).toMatch(/<option value="50x25" selected="">50 × 25 mm<\/option>/)
    expect(out).toMatch(/<option value="DE" selected="">Amazon DE<\/option>/)
  })

  it('the switches, named by their words, showing the look; a title or condition switched off says Amazon asks for it', () => {
    const state = (out: string, label: string) => {
      const id = out.match(new RegExp(`<span id="([^"]+)">${label.replace(/[()]/g, '\\$&')}</span>`))?.[1]
      return out.match(new RegExp(`role="switch" aria-checked="(true|false)"[^>]*aria-labelledby="${id}"`))?.[1]
    }
    const out = card()
    expect([state(out, 'Listing title'), state(out, 'Size box'), state(out, 'Condition')]).toEqual(['true', 'false', 'true'])
    expect(out).not.toContain('Amazon asks for it on the label.')
    const off = card({ look: withSwitch(withSize(null, '50x25'), 'showListingTitle', false) })
    expect(state(off, 'Listing title')).toBe('false')
    expect(off).toContain('Amazon asks for it on the label.')
  })

  it('every old option, in DS Disclosure sections (Size & layout open, the rest closed)', () => {
    const out = card()
    const sections = [...out.matchAll(/<details class="nds-disclosure"( open="")?[^>]*><summary[^>]*>.*?<span>([^<]+)<\/span><\/summary>/g)].map((m) => `${m[2]}${m[1] ? ' (open)' : ''}`)
    expect(sections).toEqual(['Size &amp; layout (open)', 'Text &amp; fonts', 'Rows', 'Barcode', 'Logo', 'A4 sheets'])
    for (const label of ['Layout', 'Padding', 'Corner radius', 'Printer', 'Font', 'Badge size', 'Value size', 'FNSKU text size', 'Long titles',
      'Lines', 'Title size', 'Condition word', 'Condition size', 'Bar height', 'Bar width', 'Image URL', 'Logo height']) {
      expect(out, label).toMatch(new RegExp(`<label[^>]*>${label}`))
    }
    // Stacked (a 50 × 25 template): no column split or divider; the printer at 203 dpi; Custom… in the size select.
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*>.*?Stacked/s)
    expect(out).not.toContain('>Right column<')
    expect(out).toMatch(/<option value="203" selected="">203 dpi/)
    expect(out).toContain('<option value="custom">Custom…</option>')
    // Ten Amazon condition words and Custom…
    expect(out).toContain('<option value="Collectible - Acceptable">')
    // Two columns: the split and divider show.
    expect(card({ look: withSize(null, '101.6x76.2') })).toContain('Right column')
    // A custom size shows the W / H steppers.
    expect(card({ look: { labelSize: { widthMm: 57, heightMm: 32 } } })).toMatch(/<option value="custom" selected="">Custom…/)
  })

  it('Rows: the old rows in an ordered list, each with its fields; A4 sheets: labels per sheet, columns capped, Fill N sheets', () => {
    const out = card({ onFill: noop })
    expect(out).toContain('aria-label="Rows on the label, top to bottom"')
    expect(out.match(/data-row="/g)).toHaveLength(3)
    for (const label of ['Badge', 'Shows', 'Case']) expect(out).toMatch(new RegExp(`<label[^>]*>${label}`))
    expect(out).toContain('aria-label="Remove MODEL · Product name"')
    expect(out).toContain(' Add row</button>')
    expect(out).toContain('30 labels per sheet')
    expect(out).toMatch(/<option value="" selected="">Auto<\/option>/)
    expect(out).toContain('>Fill 1 sheet<')
    expect(card({ onFill: noop, fillHeld: 'No SKU with an FNSKU to fill the sheets with.' })).toContain('No SKU with an FNSKU to fill the sheets with.')
  })

  it('Manage templates: Save as new, Duplicate, Set as default, Rename, Delete, each held with why; a failure in a Banner', () => {
    const why = (v: string) => (v === 'default' ? 'This template is the default already.' : undefined)
    const out = card({ onManage: noop, manageWhy: why })
    expect(out).toContain('<span>Manage templates</span>')
    for (const b of ['Save as new', 'Duplicate', '★ Set as default', 'Rename', 'Delete']) expect(out).toContain(`>${b}</button>`)
    expect(out).toContain('This template is the default already.')
    const failed = card({ onManage: noop, manageWhy: why, manageFailed: { title: 'The template could not be deleted', reason: 'No answer from Nexus. Nothing was changed.' } })
    expect(failed).toMatch(/<details class="nds-disclosure" open="">(?:(?!<details).)*Manage templates/s)
    expect(failed).toContain('The template could not be deleted')
  })

  it('the barcode readout and its warning in the Barcode section', () => {
    const out = card({ readout: { text: 'Bars 0.13 mm (1 dot @203) · 21 mm wide', caption: '', warn: 'Bars of 0.13 mm are too thin to scan reliably.' } })
    expect(out).toContain('Bars 0.13 mm (1 dot @203) · 21 mm wide')
    expect(out).toContain('These bars may not scan')
  })

  it('Save as template: live, held with its reason while a save runs; the name field shows the name it would use', () => {
    expect(card()).toMatch(/<button[^>]*>Save as template<\/button>/)
    expect(card()).not.toMatch(/aria-disabled="true"[^>]*>Save as template/)
    expect(card()).toContain('placeholder="Moto apparel 50 × 25"')
    expect(card({ held: 'Saving the template: wait for it.' })).toContain('Saving the template: wait for it.')
    expect(card({ held: 'Reading the saved templates…' })).toMatch(/aria-disabled="true"[^>]*aria-description="Reading the saved templates…"|aria-description="Reading the saved templates…"[^>]*aria-disabled="true"/)
  })

  it('a market outside the list is still shown as the one in use', () => {
    expect(card({ market: 'JP' })).toMatch(/<option value="JP" selected="">Amazon JP<\/option>/)
  })
})
