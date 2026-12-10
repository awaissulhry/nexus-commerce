/**
 * The Outbound frame's markup (Outbound v2 P1 §2a): the DS AreaFrame with the subheader band holding the page's DS
 * PageHeader and the area's crumbs; the frame kind comes from the route table, so the server draws it right. Server
 * markup only (Node): the page's own header arrives through a layout effect, which the server does not run.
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
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

// The order popup is its own unit (OrderModalHost, orderParam tests); the frame's markup is what this file reads.
vi.mock('../_ui/OrderModalHost', () => ({ OrderModalHost: () => null }))

const { OutboundShell } = await import('./OutboundShell')

function render(at: string, query = '') {
  address.pathname = at
  address.query = query
  return renderToStaticMarkup(createElement(OutboundShell, null, createElement('p', null, 'PAGE BODY')))
}

describe('Outbound frame — markup', () => {
  it('the DS AreaFrame: the band holds the crumbs and the row title, then the page', () => {
    const html = render('/fulfillment/outbound/analytics')
    expect(html).toContain('data-area-frame=""')
    expect(html).toContain('nds-pagehdr')
    expect(html).toContain('Fulfillment')
    expect(html).toMatch(/<h1>Analytics<\/h1>/)
    expect(html).toContain('PAGE BODY')
    expect(html.indexOf('nds-pagehdr')).toBeLessThan(html.indexOf('PAGE BODY'))
    // No pinned column and no "Outbound" drawer button: the subheader's own toggle opens the menu.
    expect(html).not.toContain('data-outbound-nav')
    expect(html).not.toContain('aria-label="Outbound menu"')
  })

  it('the frame kind comes from the route table: a page has room, a sheet page runs full width under a pinned band', () => {
    expect(render('/fulfillment/outbound/analytics')).toContain('class="nds-area-frame-content"')
    const queue = render('/fulfillment/outbound')
    expect(queue).toContain('class="nds-area-frame-band"')
    expect(queue).toContain('class="nds-area-frame-sheet"')
    expect(render('/fulfillment/outbound/pick-list')).toContain('class="nds-area-frame-sheet"')
    expect(render('/fulfillment/outbound/rules')).toContain('class="nds-area-frame-content"')
  })

  it('the Shipments page is titled Shipments; the root page, with any tab, is the Ship queue', () => {
    expect(render('/fulfillment/outbound/shipments')).toMatch(/<h1>Shipments<\/h1>/)
    expect(render('/fulfillment/outbound')).toMatch(/<h1>Ship queue<\/h1>/)
    expect(render('/fulfillment/outbound', 'tab=snoozed')).toMatch(/<h1>Ship queue<\/h1>/)
  })

  it('the crumbs follow the boards', () => {
    const crumbs = (html: string) => [...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map(m => m[1]).filter(w => ['Fulfillment', 'Outbound', 'Amazon ships', 'Settings', 'FBA shipments', 'Shipping rules'].includes(w))
    expect(crumbs(render('/fulfillment/outbound/fba'))).toEqual(expect.arrayContaining(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA shipments']))
    expect(crumbs(render('/fulfillment/outbound/rules'))).toEqual(expect.arrayContaining(['Settings', 'Shipping rules']))
  })
})
