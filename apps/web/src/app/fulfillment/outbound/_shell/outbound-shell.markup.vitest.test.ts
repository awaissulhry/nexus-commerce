/**
 * The Outbound frame's markup (plan U1): heading mode (the default, Owner D1) draws the page's DS PageHeader with the
 * area's crumbs inside the subheader band; `navMode="pinned"` is the one switch to the Reviews column. Server markup only
 * (Node): the page's own header arrives through a layout effect, which the server does not run.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const address = vi.hoisted(() => ({ pathname: '/fulfillment/outbound', query: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => address.pathname,
  useSearchParams: () => new URLSearchParams(address.query),
}))
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ status: 'authed', has: (p: string) => p !== 'inbound.manage' }) }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { OutboundShell } = await import('./OutboundShell')

function render(at: string, query = '', navMode?: 'pinned' | 'heading') {
  address.pathname = at
  address.query = query
  return renderToStaticMarkup(createElement(OutboundShell, { navMode }, createElement('p', null, 'PAGE BODY')))
}

describe('Outbound frame — markup', () => {
  it('heading mode by default: the band holds the crumbs and the row title, then the page', () => {
    const html = render('/fulfillment/outbound/analytics')
    expect(html).toContain('data-outbound-nav="heading"')
    expect(html).toContain('nds-pagehdr')
    expect(html).toContain('Fulfillment')
    expect(html).toMatch(/<h1>Analytics<\/h1>/)
    expect(html).toContain('PAGE BODY')
    expect(html.indexOf('nds-pagehdr')).toBeLessThan(html.indexOf('PAGE BODY'))
    // No "Outbound" drawer button in the header: the subheader's own toggle opens the panel.
    expect(html).not.toContain('aria-label="Outbound menu"')
  })

  it('the Shipments page is titled Shipments; the root page, with any tab, is the Ship queue', () => {
    expect(render('/fulfillment/outbound/shipments')).toMatch(/<h1>Shipments<\/h1>/)
    expect(render('/fulfillment/outbound')).toMatch(/<h1>Ship queue<\/h1>/)
    expect(render('/fulfillment/outbound', 'tab=snoozed')).toMatch(/<h1>Ship queue<\/h1>/)
  })

  it('pinned mode: the header sits in the page column with the drawer button for narrow screens', () => {
    const html = render('/fulfillment/outbound/fba', '', 'pinned')
    expect(html).toContain('data-outbound-nav="pinned"')
    expect(html).toContain('aria-label="Outbound menu"')
    expect(html).toMatch(/<h1>FBA shipments<\/h1>/)
    expect(html.indexOf('nds-pagehdr')).toBeLessThan(html.indexOf('PAGE BODY'))
  })
})
