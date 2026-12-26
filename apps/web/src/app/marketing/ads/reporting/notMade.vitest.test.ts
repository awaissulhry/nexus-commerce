/** The address of a report that Nexus does not make (an old link, a mail): the page says so in the words of the list, reads nothing and offers no "Try again". No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/reporting/x', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('../_frame', async (original) => ({ ...(await original<typeof import('../_frame')>()), AdsPage: (p: { title?: unknown; subtitle?: unknown; actions?: unknown; children?: unknown }) => createElement('main', null, p.title as never, p.subtitle as never, p.actions as never, p.children as never), useWhere: () => ({ ready: false, has: () => true, query: {}, places: [], list: { state: 'reading' }, choice: { channels: null, markets: null, places: null } }) }))
const { ReportOne } = await import('./ReportOne'), { NOT_MADE } = await import('./reportWords')
const draw = (reportId: string) => renderToStaticMarkup(createElement(ReportOne, { reportId }))

it('🔴 a report of the list that Nexus does not make: the words of the list, its own name, the way back, and nothing to try again', () => {
  for (const [id, name] of [['ad-group', 'Ad groups'], ['ebay-economics', 'eBay money by listing']] as const) {
    const html = draw(id)
    expect(html, id).toContain(name); expect(html, id).toContain(NOT_MADE); expect(html, id).toContain('All reports')
    expect(html, id).not.toContain('could not be read'); expect(html, id).not.toMatch(/Try again|Excel|Send by mail/)
  }
})
it('🔴 one that stands on another page leads there', () => { const html = draw('coverage'); expect(html).toContain('Opens in Analytics'); expect(html).toMatch(/href="[^"]*\/marketing\/ads\/analytics"/) })
it('🔴 an address that is no report says that', () => { const html = draw('no-such'); expect(html).toContain('There is no such report'); expect(html).not.toContain(NOT_MADE) })
it('one that Nexus makes is drawn as before', () => { const html = draw('campaign'); expect(html).toContain('Campaigns'); expect(html).not.toContain(NOT_MADE) })
