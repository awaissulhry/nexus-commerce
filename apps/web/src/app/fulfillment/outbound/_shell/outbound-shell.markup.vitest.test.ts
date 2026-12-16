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
    expect(html).toContain('data-area-frame="fulfillment"')
    expect(html).toContain('nds-pagehdr')
    expect(html).toContain('Fulfillment')
    expect(html).toMatch(/<h1 title="Analytics">Analytics<\/h1>/)
    // Fix batch V (F9): on a phone the pinned header is the title and one actions row (DS PageHeader phoneCompact).
    expect(html).toContain('class="nds-pagehdr phone-compact"')
    expect(html).toContain('PAGE BODY')
    expect(html.indexOf('nds-pagehdr')).toBeLessThan(html.indexOf('PAGE BODY'))
    // No pinned column and no "Outbound" drawer button: the subheader's own toggle opens the menu.
    expect(html).not.toContain('data-outbound-nav')
    expect(html).not.toContain('aria-label="Outbound menu"')
  })

  it('the frame kind comes from the route table: a page has the 16 px inset (R-V6), a sheet page runs full width under a pinned band', () => {
    expect(render('/fulfillment/outbound/analytics')).toContain('class="nds-area-frame-content tight"')
    const queue = render('/fulfillment/outbound')
    expect(queue).toContain('class="nds-area-frame-band"')
    expect(queue).toContain('class="nds-area-frame-sheet"')
    expect(render('/fulfillment/outbound/pick-list')).toContain('class="nds-area-frame-sheet"')
    expect(render('/fulfillment/outbound/carriers')).toContain('class="nds-area-frame-content tight"')
    // Round 2 (L1): the settings grids dock too (Shipping rules, Warehouse routing and its log).
    expect(render('/fulfillment/outbound/rules')).toContain('class="nds-area-frame-sheet"')
    expect(render('/fulfillment/outbound/routing')).toContain('class="nds-area-frame-sheet"')
  })

  it('the frame asks for the phone touch sizes once, for every Outbound page (round 2, L3)', () => {
    expect(render('/fulfillment/outbound/analytics')).toContain('class="nds-area-frame nds-phone-touch"')
    expect(render('/fulfillment/outbound')).toContain('class="nds-area-frame nds-phone-touch"')
  })

  it('the Shipments page is titled Shipments; the root page, with any tab, is the Ship queue', () => {
    expect(render('/fulfillment/outbound/shipments')).toMatch(/<h1 title="Shipments">Shipments<\/h1>/)
    expect(render('/fulfillment/outbound')).toMatch(/<h1 title="Ship queue">Ship queue<\/h1>/)
    expect(render('/fulfillment/outbound', 'tab=snoozed')).toMatch(/<h1 title="Ship queue">Ship queue<\/h1>/)
  })

  it('the crumbs follow the boards, in order', () => {
    // The crumb trail is the first <nav> of the page header; its links and its last (current) item, in order.
    const crumbs = (html: string) => {
      const nav = html.slice(html.indexOf('nds-pagehdr'))
      const trail = nav.slice(0, nav.indexOf("<h1"))
      return [...trail.matchAll(/>([^<>]+)</g)].map(m => m[1].trim()).filter(w => w && w !== '›' && w !== '/')
    }
    expect(crumbs(render('/fulfillment/outbound'))).toEqual(['Fulfillment', 'Outbound'])
    expect(crumbs(render('/fulfillment/outbound/fba'))).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA'])
    expect(crumbs(render('/fulfillment/outbound/rules'))).toEqual(['Fulfillment', 'Outbound', 'Settings', 'Shipping rules'])
  })

  it('the pipeline strip (V01) sits in the band under the header on every page but FBA and the pack station', () => {
    const queue = render('/fulfillment/outbound')
    expect(queue).toContain('aria-label="Outbound flow"')
    expect(queue.indexOf('nds-pagehdr')).toBeLessThan(queue.indexOf('aria-label="Outbound flow"'))
    expect(queue.indexOf('aria-label="Outbound flow"')).toBeLessThan(queue.indexOf('PAGE BODY'))
    // Before the first reading every count is "…", never a guessed 0.
    expect(queue).toContain('aria-busy="true"')
    expect(render('/fulfillment/outbound/analytics')).toContain('aria-label="Outbound flow"')
    expect(render('/fulfillment/outbound/fba')).not.toContain('aria-label="Outbound flow"')
    expect(render('/fulfillment/outbound/pack/shp_1')).not.toContain('aria-label="Outbound flow"')
  })
})
