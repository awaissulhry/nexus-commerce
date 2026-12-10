/** Outbound v2 OpensInNexus (P1 §1b, §2f): a real workspace link with the board's words. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => h('a', { href, ...rest }, children as never),
}))

const { OpensInNexus } = await import('./OpensInNexus')
const { CROSS_LINKS, crossLinkHref } = await import('../_lib/outboundLinks')

describe('OpensInNexus markup', () => {
  it('links to the cross link with its board words, drawn as the DS link button', () => {
    const html = renderToStaticMarkup(h(OpensInNexus, { to: 'product', arg: 'p 1' }))
    expect(html).toBe('<a href="/products/p%201" class="nds-btn link">Opens Product in Nexus</a>')
  })
  it('every cross link draws its own address and words', () => {
    for (const to of Object.keys(CROSS_LINKS) as (keyof typeof CROSS_LINKS)[]) {
      const html = renderToStaticMarkup(h(OpensInNexus, { to, arg: 'SKU-1' }))
      expect(html).toContain(`href="${crossLinkHref(to, 'SKU-1').replace(/&/g, '&amp;')}"`)
      expect(html).toContain(`>${CROSS_LINKS[to].words}</a>`)
    }
  })
  it('a link without an argument (Holds)', () => {
    expect(renderToStaticMarkup(h(OpensInNexus, { to: 'stockHolds' }))).toBe('<a href="/fulfillment/stock/reservations" class="nds-btn link">Holds</a>')
  })
})
