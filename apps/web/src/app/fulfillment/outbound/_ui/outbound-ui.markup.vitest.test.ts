/**
 * Outbound v2 ui-kit — server markup of OrderTags, StatusTags and OrderLine (Node, no DOM). Closed popovers and tips
 * draw no portal, so nothing here needs `document`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { OrderTags } = await import('./OrderTags')
const { ShipByTag, StockTag, ShipmentStatusTag } = await import('./StatusTags')
const { OrderLine } = await import('./OrderLine')

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('OrderTags', () => {
  it('Amazon: channel + market, fulfilment Tag, Prime with a tip, Business', () => {
    const out = html(createElement(OrderTags, { channel: 'AMAZON', market: 'IT', fulfilment: 'FBM', prime: true, business: true }))
    expect(text(out)).toBe('Amazon IT FBM Prime Business')
    expect(out).toContain('nds-tag info')
    expect(out).toContain('h10-tipwrap')
  })

  it('eBay shows no market; a Shopify order we ship is Own warehouse', () => {
    expect(text(html(createElement(OrderTags, { channel: 'EBAY', market: 'EBAY-GLOBAL', fulfilment: 'FBM' })))).toBe('eBay FBM')
    expect(text(html(createElement(OrderTags, { channel: 'SHOPIFY', fulfilment: 'Shopify' })))).toBe('Shopify Own warehouse')
    expect(text(html(createElement(OrderTags, { channel: 'SHOPIFY', fulfilment: 'OWN' })))).toBe('Shopify Own warehouse')
  })

  it('Gift only on Etsy', () => {
    expect(text(html(createElement(OrderTags, { channel: 'ETSY', fulfilment: 'OWN', gift: true })))).toBe('Etsy Own warehouse Gift')
    expect(text(html(createElement(OrderTags, { channel: 'AMAZON', market: 'DE', gift: true })))).toBe('Amazon DE')
  })

  it('hideChannel leaves the words out; children come last', () => {
    const out = html(createElement(OrderTags, { channel: 'ETSY', fulfilment: 'OWN', hideChannel: true }, createElement('b', null, 'extra')))
    expect(text(out)).toBe('Own warehouse extra')
  })
})

describe('StatusTags', () => {
  it('ShipByTag: the bucket, toned; its title says when', () => {
    const now = new Date('2026-12-09T12:00:00.000Z').getTime()
    const out = html(createElement(ShipByTag, { urgency: 'OVERDUE', at: '2026-12-09T07:00:00.000Z', now }))
    expect(out).toContain('nds-tag danger')
    expect(text(out)).toBe('Overdue')
    expect(out).toMatch(/title="5h late · [^"]+"/)
    expect(html(createElement(ShipByTag, { urgency: 'UNKNOWN', at: null }))).not.toContain('title=')
  })

  it('StockTag: Ready / Short n with the lines in its title', () => {
    expect(html(createElement(StockTag, { state: 'READY', shortLines: [] }))).toContain('nds-tag success')
    const short = html(createElement(StockTag, { state: 'SHORT', shortLines: [{ sku: 'A', need: 2, have: 0, reason: 'SHORT' }] }))
    expect(text(short)).toBe('Short 2')
    expect(short).toContain('title="A: need 2, have 0"')
  })

  it('ShipmentStatusTag: words and tone', () => {
    const out = html(createElement(ShipmentStatusTag, { status: 'LABEL_PRINTED' }))
    expect(out).toContain('nds-tag warning')
    expect(text(out)).toBe('Label printed')
  })
})

describe('OrderLine', () => {
  const gale = { sku: 'GALE-M', title: 'GALE jacket', variant: 'Black / M', qty: 2, image: 'https://img.example/gale.jpg' }
  const boots = { sku: 'BOOT-42', title: 'Boots', qty: 1 }

  it('one line: thumbnail · title · SKU × qty · variant, no "+n more"', () => {
    const out = html(createElement(OrderLine, { lines: [gale] }))
    expect(out).toContain('nds-cell-identity')
    expect(out).toContain('GALE jacket')
    expect(out).toContain('<span class="nds-cell-sku" title="GALE-M">GALE-M</span><span>× 2 · Black / M</span>')
    expect(out).not.toContain('more')
  })

  it('more lines: a "+n more" trigger (a real button that opens a dialog panel)', () => {
    const out = html(createElement(OrderLine, { lines: [gale, boots] }))
    expect(out).toContain('+1 more')
    expect(out).toContain('aria-haspopup="dialog"')
    expect(out).toContain('aria-label="Show all 2 lines of this order"')
    expect(out).toContain('aria-expanded="false"')
  })

  it('card size: the 48 px thumbnail leads; no lines → a dash', () => {
    const card = html(createElement(OrderLine, { lines: [gale], size: 'card' }))
    expect(card).toContain('48')
    expect(text(html(createElement(OrderLine, { lines: [] })))).toBe('—')
  })
})
