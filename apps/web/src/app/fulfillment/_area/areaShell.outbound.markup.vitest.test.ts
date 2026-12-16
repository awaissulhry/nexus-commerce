/**
 * ISR v2 W0 gate — the Outbound frame's markup is the same before and after the shared fulfillment frame (`_area`).
 * The file snapshot was written from the Outbound v2 shell BEFORE the lift (W0-2) and must never be rewritten by a W0
 * PR: band, menu, crumbs, title, frame kind and pipeline strip of every Outbound page, byte for byte.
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
// The order popup is its own unit; it renders nothing on the server.
vi.mock('../outbound/_ui/OrderModalHost', () => ({ OrderModalHost: () => null }))

const { OutboundShell } = await import('../outbound/_shell/OutboundShell')

const O = '/fulfillment/outbound'
const ADDRESSES: [string, string][] = [
  [O, ''], [O, 'tab=snoozed'], [`${O}/pick-list`, 'batch=B-0912'], [`${O}/pack`, ''], [`${O}/pack/shp_1`, ''],
  [`${O}/shipments`, 'tab=label_to_buy'], [`${O}/end-of-day`, ''], [`${O}/tracking`, ''], [`${O}/fba`, 'view=runs'],
  [`${O}/fba/labels`, ''], [`${O}/mcf`, ''], [`${O}/removals`, ''], [`${O}/analytics`, 'days=30'], [`${O}/rules`, ''],
  [`${O}/carriers`, ''], [`${O}/routing`, 'tab=log'], [`${O}/unknown`, ''],
  ['/w/business_a/fulfillment/outbound/shipments', ''],
]

describe('Outbound frame — markup unchanged by the shared area frame', () => {
  it('every Outbound address draws the same band, menu, crumbs, strip and frame', async () => {
    const html = ADDRESSES.map(([path, query]) => {
      address.pathname = path
      address.query = query
      const out = renderToStaticMarkup(createElement(OutboundShell, null, createElement('p', null, 'PAGE BODY')))
      return `=== ${path}${query ? `?${query}` : ''}\n${out}\n`
    }).join('')
    await expect(html).toMatchFileSnapshot('./__snapshots__/outbound-frame.html')
  })
})
