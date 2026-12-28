/**
 * Outbound v2 ui-kit — server markup of OrderTags, StatusTags, SmallPhotoCell and OrderLine (Node, no DOM). Closed popovers and tips
 * draw no portal, so nothing here needs `document`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { OrderTags, PRIME_TIP, BUSINESS_TIP, GIFT_TIP } = await import('./OrderTags')
const { ShipByTag, StockTag, ShipmentStatusTag } = await import('./StatusTags')
const { OrderLine } = await import('./OrderLine')
const { SmallPhotoCell } = await import('./SmallPhotoCell')

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('OrderTags', () => {
  it('Amazon: channel + market, fulfilment Tag, Prime with a tip, Business', () => {
    const out = html(createElement(OrderTags, { channel: 'AMAZON', market: 'IT', fulfilment: 'FBM', prime: true, business: true }))
    expect(text(out)).toBe('Amazon IT FBM Prime Business')
    expect(out).toContain('nds-tag info')
    expect(out).toContain('h10-tipwrap')
  })

  it('Prime, Business and Gift: a focusable host named with its explanation (keyboard + screen reader), no title= alone', () => {
    const out = html(createElement(OrderTags, { channel: 'AMAZON', market: 'IT', prime: true, business: true }))
    expect(out).toContain(`<span class="nds-tag-tip" tabindex="0" role="note" aria-label="Prime: ${PRIME_TIP}">`)
    expect(out).toContain(`<span class="nds-tag-tip" tabindex="0" role="note" aria-label="Business: ${BUSINESS_TIP}">`)
    const etsy = html(createElement(OrderTags, { channel: 'ETSY', gift: true }))
    expect(etsy).toContain(`aria-label="Gift: ${GIFT_TIP}"`)
    expect(out + etsy).not.toContain(`title="${BUSINESS_TIP}"`)
    expect(etsy).not.toContain(`title="${GIFT_TIP}"`)
  })

  it('eBay shows no market and no FBM (FBM is Amazon only); a Shopify order we ship is Own warehouse', () => {
    expect(text(html(createElement(OrderTags, { channel: 'EBAY', market: 'EBAY-GLOBAL', fulfilment: 'FBM' })))).toBe('eBay Own warehouse')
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

describe('SmallPhotoCell', () => {
  it('the name and the variant are two parts, so a narrow column shortens the name and never the size', () => {
    const out = html(createElement(SmallPhotoCell, { image: null, sku: 'RAIN-TRS-GRY-32', title: 'AIREON Rain Trousers', variant: 'Grey · 32' }))
    expect(out).toMatch(/<span class="[^"]*name[^"]*">AIREON Rain Trousers<\/span><span class="[^"]*variant[^"]*"> · Grey · 32<\/span>/)
    expect(out).toContain('title="AIREON Rain Trousers · Grey · 32"')
    expect(text(html(createElement(SmallPhotoCell, { image: null, sku: 'A', title: ' ', variant: null })))).toBe('A')
  })
})

describe('StatusTags', () => {
  it('ShipByTag: the bucket, toned; its title says when', () => {
    const now = new Date('2026-12-09T12:00:00.000Z').getTime()
    const out = html(createElement(ShipByTag, { urgency: 'OVERDUE', at: '2026-12-09T07:00:00.000Z', now }))
    expect(out).toContain('nds-tag danger')
    expect(text(out)).toBe('Overdue')
    expect(out).toMatch(/title="Late 5 h · [^"]+"/)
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
    expect(out).toContain('nds-tag info')
    expect(text(out)).toBe('Label printed')
  })
})

describe('OrderLine', () => {
  const gale = { sku: 'GALE-M', title: 'GALE jacket', variant: 'Black / M', qty: 2, image: 'https://img.example/gale.jpg' }
  const boots = { sku: 'BOOT-42', title: 'Boots', qty: 1 }

  it('list form (default, O18/O33): one line → title, sub "SKU · variant · × qty", no "+n more"', () => {
    const out = html(createElement(OrderLine, { lines: [gale] }))
    expect(out).toContain('nds-cell-identity')
    expect(out).toContain('<span class="nds-cell-value-text" title="GALE jacket">GALE jacket</span>')
    expect(out).toMatch(/<span class="nds-cell-sku [^"]*" title="GALE-M">GALE-M<\/span>/)
    expect(text(out)).toContain('GALE-M · Black / M · × 2')
    expect(out).not.toContain('more')
  })

  it('list form: "+n more" ends the sub-line, not the title (a real button that opens a dialog panel)', () => {
    const out = html(createElement(OrderLine, { lines: [gale, boots] }))
    const titleRow = out.slice(out.indexOf('nds-cell-title-row'), out.indexOf('nds-cell-sub'))
    const subLine = out.slice(out.indexOf('nds-cell-sub'))
    expect(titleRow).not.toContain('more')
    expect(subLine).toMatch(/variant[^"]*" title="Black \/ M"> · Black \/ M<\/span><span class="[^"]*whole[^"]*"> · × 2<\/span>/)
    expect(text(subLine)).toContain('× 2 · +1 more')
    expect(out).toContain('aria-haspopup="dialog"')
    expect(out).toContain('aria-label="Show all 2 lines of this order"')
    expect(out).toContain('aria-expanded="false"')
  })

  it('queue form (O02): "+n more" follows the title; sub "SKU × qty · variant"', () => {
    const out = html(createElement(OrderLine, { lines: [gale, boots], form: 'queue' }))
    const titleRow = out.slice(out.indexOf('nds-cell-title-row'), out.indexOf('nds-cell-sub'))
    const subLine = out.slice(out.indexOf('nds-cell-sub'))
    expect(text(titleRow)).toContain('GALE jacket +1 more')
    expect(subLine).toMatch(/<span class="nds-cell-sku [^"]*" title="GALE-M">GALE-M<\/span><span class="[^"]*whole[^"]*"> × 2<\/span>/)
    expect(text(subLine)).toContain('GALE-M × 2 · Black / M')
    expect(subLine).not.toContain('more')
  })

  it('a long first title ellipsises in its own span, so "+n more" stays in the cell', () => {
    const long = { ...gale, title: 'GALE all-season touring motorcycle jacket with removable thermal liner and CE level 2 armour' }
    for (const form of ['list', 'queue'] as const) {
      const out = html(createElement(OrderLine, { lines: [long, boots], form }))
      expect(out).toContain(`<span class="nds-cell-value-text" title="${long.title}">${long.title}</span>`)
      expect(out).toContain('+1 more')
    }
  })

  it('card size: the 48 px thumbnail leads; no lines → a dash', () => {
    const card = html(createElement(OrderLine, { lines: [gale], size: 'card' }))
    expect(card).toContain('48')
    expect(text(html(createElement(OrderLine, { lines: [] })))).toBe('—')
  })
})
