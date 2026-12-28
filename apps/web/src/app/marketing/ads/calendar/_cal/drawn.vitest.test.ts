/** The Calendar as it is drawn from what the server says. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AdsCalDate, AdsCalendar } from '@nexus/shared/ads-calendar'
import { iso, monday, plus } from './model'

const state = vi.hoisted(() => ({ query: '', data: null as unknown, error: null as string | null }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/calendar', useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/lib/auth/AuthProvider', async (original) => ({ ...(await original<object>()), usePermission: () => true }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: ({ title, subtitle, footer, children }: Record<string, never>) => createElement('section', {}, title, subtitle, children, footer) }))
vi.mock('@/design-system/patterns', async (original) => ({ ...(await original<typeof import('@/design-system/patterns')>()), ReviewChangesModal: ({ changes, leadHeld, ackLabel }: Record<string, never>) => createElement('pre', {}, JSON.stringify({ changes, leadHeld, ackLabel })), DetailModal: ({ title, subtitle, meta, footer, children }: Record<string, never>) => createElement('section', {}, title, subtitle, meta, children, footer) }))
vi.mock('../../_frame', async (original) => ({ ...(await original<typeof import('../../_frame')>()), AdsPage: ({ children, actions }: { children?: unknown; actions?: unknown }) => createElement('main', {}, actions as never, children as never), useWhere: () => ({ ready: true, list: { state: 'read' }, query: {}, choice: {}, has: (_c: string, m?: string) => m !== 'FR', set: () => {} }) }))
vi.mock('../../rules-automation/dayparting/_data/api', async (original) => ({ ...(await original<typeof import('../../rules-automation/dayparting/_data/api')>()), useRead: () => ({ data: state.data, error: state.error, loading: false, at: 1, again: async () => {} }) }))
const { Calendar } = await import('./Calendar'), { LaterWindow } = await import('./windows')

const today = iso(Date.now()), day = (n: number) => plus(today, n), draw = (q = '') => { state.query = q; return renderToStaticMarkup(createElement(Calendar)) }, lamp = { id: 'p', name: 'Lamp' }
const d = (id: string, kind: AdsCalDate['kind'], name: string, from: number, to: number, o: Partial<AdsCalDate> = {}): AdsCalDate => ({ id, kind, name, from: day(from), to: day(to), markets: null, products: [], n: null, up: false, off: false, soft: false, lift: null, note: null, ...o })
const data: AdsCalendar = {
  from: `${today.slice(0, 7)}-01`, to: plus(today, 340), today, unread: ['deliveries'], holidays: [{ day: day(2), name: 'Republic Day', markets: ['IT'] }], demand: [{ week: monday(today), units: 40 }, { week: plus(monday(today), 7), units: 90 }],
  dates: [d('event:e', 'sale', 'Spring sale', 9, 12, { lift: 1.5 }), d('budget:s', 'plan', 'Sale week money', 8, 14, { n: 2, up: true, products: [lamp] }), d('gap:p', 'trouble', 'Lamp', 5, 10, { products: [lamp], note: day(11) }), d('known:fr', 'sale', 'Sales in France', 3, 20, { markets: ['FR'] })],
  clashes: [{ id: 'budget:s|p', date: 'budget:s', name: 'Sale week money', product: lamp, gap: { from: day(5), to: day(10) }, free: day(11), schedule: 's' }], ready: [{ id: 'event:e', checks: [{ id: 'stock', ok: false, n: 3, of: 4 }, { id: 'budget', ok: true, n: 1, of: null }] }],
}
it('six weeks, the year, a clash with its way out, and what is missing', () => { state.data = data; const html = draw(); for (const t of ['Spring sale', 'data-clash="true"', 'Two dates clash: ads for Lamp, and nothing to sell', 'Start it on', '<b>1 of 2</b> ready. Missing: Stock', 'Republic Day (IT)', 'Deliveries could not be read', 'Pieces a week, a year ago', 'New date']) expect(html).toContain(t); expect(html).not.toContain('Sales in France') })
it('the list, one product, and a kind that is hidden', () => { const list = draw('view=list&product=p'); expect(list).toContain('Sold out until new goods land on'); expect(list).toContain('Clash'); expect(list).not.toContain('aria-label="Open Spring sale"'); expect(draw('view=list&hide=plan')).not.toContain('Open Sale week money') })
it('one date: its check list and what else is on these days', () => { const html = draw('win=event:e'); for (const t of ['1 of 2 ready', '3 of 4 products have pieces on these days', 'Commerce orders for 1.5× the normal week', 'Sale week money', 'Change it in Commerce', 'one yes for both']) expect(html).toContain(t) })
it('not read is not "nothing planned"', () => { state.data = null; state.error = 'no answer'; const html = draw(); expect(html).toContain('The calendar could not be read'); expect(html).not.toContain('Nothing in these'); state.error = null })
it('start it later: held when the plan ends before the goods are here; other products in the same plan need the tick', () => {
  const x = data.clashes[0]!, plan = data.dates[1]!, open = (p: AdsCalDate) => JSON.parse(renderToStaticMarkup(createElement(LaterWindow, { x, d: p, onClose: () => {}, onChanged: () => {} })).replace(/<\/?pre>/g, '').replace(/&quot;/g, '"'))
  expect(open(plan)).toMatchObject({ leadHeld: null }); expect(open(plan).changes[0].raise).toBeUndefined(); expect(open({ ...plan, to: day(10) }).leadHeld).toContain('before the goods are here'); expect(open({ ...plan, products: [lamp, { id: 'q', name: 'Chair' }] })).toMatchObject({ changes: [{ raise: true }], ackLabel: expect.stringContaining('Chair') })
})
