/** The tabs Next 24 hours and Map as they are drawn from what the server says. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AdsRoom, AdsRoomHelper, AdsRoomNext } from '@nexus/shared/ads-room'
import type { Line } from '../../../campaigns/_manager/changes'

const state = vi.hoisted(() => ({ next: null as unknown, camps: null as unknown, error: null as string | null }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/rules-automation/control-room', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('../../dayparting/_data/api', async (original) => ({ ...(await original<typeof import('../../dayparting/_data/api')>()), useRead: () => ({ data: state.next, error: state.error, loading: false, at: 1, again: async () => {} }) }))
vi.mock('../../../_where/WhereProvider', async (original) => ({ ...(await original<typeof import('../../../_where/WhereProvider')>()), useWhere: () => ({ ready: true, query: {}, choice: {}, list: { state: 'read' }, places: [], has: () => true }) }))
vi.mock('../_camps/useRoomCamps', () => ({ useRoomCamps: () => ({ camps: state.camps, error: state.error, cut: 0, own: { error: null }, rules: { rules: [], others: [], error: null, of: () => [], again: () => {} }, again: () => {}, fresh: async () => [] }) }))
const { Next } = await import('./Next'), { AdsMap } = await import('../_camps/Map'), { campsOf } = await import('../_camps/camps')

const no = () => undefined, dial = { step: 'AUTO' as const, stopped: false, why: null, by: null, since: null, bySelf: false }
const helper = { id: 'rule:a', job: 'bids', kind: 'rule', channel: 'amazon', name: 'Down when dear', key: null, step: 'AUTO', steps: [], switchedAt: 'rule', closed: null, atMost: null, onlyTells: false, canAsk: true, reach: null, market: null, perDay: null, lastAt: null, week: 0, waits: 0, trouble: null, ready: false, madeBy: 'person', order: 100, href: '/x', rule: null } as AdsRoomHelper
const room: AdsRoom = { at: '', amazon: { ...dial, test: false, serverStop: false }, ebay: dial, campaigns: 2, helpers: [helper], jobs: [], noWords: false, unread: [] }
const at = (h: number) => new Date(Date.UTC(2026, 4, 13, 12 + h)).toISOString()
const next: AdsRoomNext = { at: at(0), timezone: 'Europe/Rome', hours: Array.from({ length: 24 }, (_, i) => ({ at: at(i), n: i === 4 ? 5 : 0 })), lines: [{ id: 'l', at: at(4), kind: 'plan', job: 'hours', name: 'Evenings', to: 'Own top', change: null, n: 5, low: false, until: null, back: false, noCap: true, href: '/marketing/ads/x' }], looks: [{ id: 'rule:a', every: 'Daily · 06:00 · Rome', fires: 1, next: at(16) }], unread: [] }

describe('Next 24 hours', () => {
  it('says how much, when, what to watch, and who looks', () => { state.next = next; state.error = null; const html = renderToStaticMarkup(createElement(Next, { room, list: [helper], amazon: true, ebay: true, onOpen: no })); for (const t of ['About 5 changes in the next 24 hours', '18:00', 'Evenings: Own top begins', 'No highest click price', 'Down when dear', 'Can change ads now 1', 'Tomorrow 06:00']) expect(html, t).toContain(t) })
  it('while a shop asks or is stopped, nothing below is said to happen', () => { const html = renderToStaticMarkup(createElement(Next, { room: { ...room, amazon: { ...room.amazon!, stopped: true } }, list: [helper], amazon: true, ebay: true, onOpen: no })); expect(html).toContain('Amazon is stopped'); expect(html).toContain('Can change ads now 0') })
  it('with only eBay chosen no plan of Amazon stands there, and the state of Amazon is not told', () => { state.next = next; state.error = null; const html = renderToStaticMarkup(createElement(Next, { room: { ...room, amazon: { ...room.amazon!, stopped: true } }, list: [], amazon: false, ebay: true, onOpen: no })); expect(html).toContain('No plan by the hour on eBay'); for (const t of ['Evenings', 'Amazon is stopped']) expect(html).not.toContain(t) })
  it('what could not be read is no empty day', () => { state.next = null; state.error = 'no answer'; expect(renderToStaticMarkup(createElement(Next, { room, list: [helper], amazon: true, ebay: true, onOpen: no }))).toContain('could not be read'); state.error = null })
})
describe('Map', () => {
  const who = { kind: 'nobody', name: null, id: null, also: [] }, line = (id: string, spendCents: number, o: object = {}) => ({ key: `amazon|${id}`, id, channel: 'AMAZON', market: 'IT', currency: 'EUR', name: `Lamp ${id}`, status: 'on', kind: 'sp_manual', access: { mayWrite: 'yes', why: null }, setBy: who, low: null, portfolio: { id: 'p1', name: 'Lamps' }, products: { count: 0, first: [] }, settings: { budgetCents: 1000 }, numbers: { spendCents, salesCents: spendCents * 5, orders: 2, clicks: 20, views: 400 }, delivery: { shop: 'shows' }, auto: { rules: [{ id: 'a', name: 'Down when dear' }], locks: [], budgetSetBy: who, ebay: null }, ...o }) as unknown as Line
  const draw = (q: string) => renderToStaticMarkup(createElement(AdsMap, { q: new URLSearchParams(q), put: no, held: null, room }))
  it('markets with their portfolios, by who helps or by ACoS', () => { state.camps = campsOf([line('a', 9000), line('b', 1000)], null, null); state.next = null; const html = draw(''); expect(html).toContain('Amazon Italy'); expect(html).toMatch(/€100 · 2 campaigns/); expect(html).toMatch(/data-t="AUTO"[^>]*>[^]*?Lamps/); expect(draw('colour=acos')).toMatch(/data-t="good"[^>]*>[^]*?ACoS 20%/) })
  it('inside a portfolio: its campaigns, the biggest first, and the facts of all of them', () => { const html = draw('box=amazon-IT|p1'); expect(html.indexOf('Lamp a')).toBeLessThan(html.indexOf('Lamp b')); expect(html).toContain('2 campaigns, 2 are on'); expect(html).toContain('€100.00'); expect(html).toContain('20.0%') })
  it('a portfolio that is not at the chosen places says so', () => expect(draw('box=amazon-IT|gone')).toContain('It has no campaign at the chosen places'))
})
