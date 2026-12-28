/** The Monday letter as it is drawn from what the server says. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { plusDays } from './says'

const state = vi.hoisted(() => ({ query: '', answers: {} as Record<string, unknown>, bad: [] as string[], shops: ['amazon', 'ebay'] }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/letter', useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/lib/auth/AuthProvider', async (original) => ({ ...(await original<object>()), usePermission: () => true }))
vi.mock('../../_frame', async (original) => ({ ...(await original<typeof import('../../_frame')>()), AdsPage: ({ children }: { children?: unknown }) => createElement('main', {}, children as never), useWhere: () => ({ ready: true, query: {}, split: 'channel', words: 'Amazon and eBay, all markets', choice: {}, has: (c: string) => state.shops.includes(c.toLowerCase()), set: () => {} }) }))
vi.mock('../../rules-automation/dayparting/_data/api', async (original) => ({ ...(await original<typeof import('../../rules-automation/dayparting/_data/api')>()), useRead: (path: string | null) => { const k = path?.split('?')[0] ?? ''; return { data: path && !state.bad.includes(k) ? state.answers[k] ?? null : null, error: state.bad.includes(k) ? 'no answer' : null, loading: false, at: 1, again: async () => {} } } }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.subtitle as never, p.children as never, p.footer as never) }))
const { SendWindow } = await import('../../changelog/windows'), { Letter } = await import('./Letter'), { topThree, withFresh, withRead } = await import('./Decisions')

const MON = '2026-05-04', day = (d: string, cents: number) => ({ date: d, sums: [{ currency: 'EUR', profitCents: cents, spendCents: 1 }] }), week = Array.from({ length: 7 }, (_, i) => i), draw = (q = '') => { state.query = q; return renderToStaticMarkup(createElement(Letter)) }
const ask = (id: string, cents: number | null, o: object = {}) => ({ id, from: 'rule', ref: id, kind: 'bid', does: 'bid', channel: 'amazon', market: 'IT', currency: 'EUR', name: `lamp ${id}`, match: null, lane: null, campaign: null, group: null, product: null, portfolio: null, by: { kind: 'rule', id: 'r', name: 'Down when dear' }, why: null, checks: null, over: null, now: { unit: 'money', v: 40 }, next: { unit: 'money', v: 50 }, money: cents === null ? null : { cents, way: 'less', pure: true }, numbers: null, goal: null, lands: [], askedAt: '2026-05-10T00:00:00Z', ...o }) as unknown as AdsTodayAsk
state.answers = {
  'today/weeks': { weeks: [{ monday: MON, sunday: '2026-05-10', amazon: 'counted', ebay: null, readAt: null }, { monday: '2026-04-27', sunday: '2026-05-03', amazon: 'counted', ebay: null, readAt: null }] },
  'places/summary': { total: { numbers: { cost: [{ currency: 'EUR', spendCents: 5000 }] }, compare: { cost: [{ currency: 'EUR', spendChangePct: 12 }] } }, parts: [{ key: 'AMAZON', label: 'Amazon', numbers: { cost: [{ currency: 'EUR', spendCents: 5000 }], orders: 9 }, compare: null }], channels: [], shop: { sums: [{ currency: 'EUR', grossRevenueCents: 90000, spendCents: 5000, tacos: 5.6 }], compare: { sums: [{ currency: 'EUR', revenueChangePct: -4, previousTacos: 6.1 }] } } },
  'overview/profit': { places: ['amazon-IT'], knownPct: 97, days: [...week.map((i) => day(plusDays('2026-04-27', i), 1000)), ...week.map((i) => day(plusDays(MON, i), 2000))] },
  'today/week': { monday: MON, digest: { gates: { state: 'live', recipientCount: 2 }, totals: { acted: 3, proposed: 1 }, effect: { bidMoves: 40, budgetMoves: 2, placementMoves: 0 } }, moves: { up: [{ id: 'l', name: 'Lamp', sales: 9000, before: 4500, currency: 'EUR' }], down: [{ id: 'c', name: 'Chair', sales: 100, before: 1000, currency: 'EUR' }] }, judge: { better: 5, same: 2, worse: 1, few: 0 } },
  'products/board': { products: [{ id: 'c', steps: [{ kind: 'sold_out', n: 1, what: null }], stock: { units: 0, days: 0, next: null } }] }, 'today/questions': { items: [ask('a', 100), ask('b', 900), ask('c', 500), ask('d', null)] }, 'manager/lines': { lines: [] },
}
it('what stayed, what changed with its reason, what Nexus did, and three decisions', () => { const html = draw(); for (const t of ['A good week: €140 stayed with you.', 'That is €70 more than the week before. Lamp brought most of what came on top. Now 1 product is sold out.', '5.6%', 'Lamp sold more', 'It is sold out now.', 'Why did Chair change?', '42 small changes', '<b>5 helped</b>', 'goes out every Monday to 2 addresses', '3 decisions for you', 'Send now…']) expect(html).toContain(t) })
it('an older week says nothing about today', () => { const html = draw('week=2026-04-27'); expect(html).not.toContain('What comes'); expect(html).not.toContain('sold out now'); expect(html).not.toContain('Send now…') })
it('the three with the most money, and none that a yes cannot answer here', () => expect(topThree([ask('a', 100), ask('b', 900), ask('c', 500), ask('d', 700, { noYes: 'no_money' }), ask('e', null)]).map((a) => a.id)).toEqual(['b', 'c', 'a']))
it('a part that could not be read is said, and the rest stays', () => { state.bad = ['today/week', 'overview/profit']; const html = draw(); expect(html).toContain('What changed could not be read'); expect(html).toContain('The ads cost €50.'); expect(html).toContain('Not known'); expect(html).not.toContain('Nothing big'); state.bad = [] })
it('sending is asked first and says to how many; without an address it cannot be pressed; it goes nowhere while mails are off', () => {
  const ask = (n: number, live = true) => renderToStaticMarkup(createElement(SendWindow, { gates: { state: live ? 'live' : 'off', recipientCount: n } as never, week: '4 to 10 May', onClose: () => {}, onSent: () => {} })), shut = /<button[^>]*(?:disabled=""|aria-disabled="true")[^>]*>(?:(?!<\/button>)[^])*Send it/
  expect(ask(3)).toContain('It goes to 3 addresses at once, and cannot be called back.'); expect(ask(3)).not.toMatch(shut); expect(ask(1)).toContain('1 address at once'); expect(ask(0)).toContain('Nobody would get it.'); expect(ask(0)).toMatch(shut); expect(ask(3, false)).toContain('Mails from Nexus are off on this server')
})
it('🔴 a yes that found another number draws the new ones, and the others stay', () => {
  const [a, b] = [ask('a', 100), ask('b', 900)] as AdsTodayAsk[], fresh = { ...a!, now: { unit: 'money' as const, v: 150 }, next: { unit: 'money' as const, v: 180 } }
  expect(withFresh([a!, b!], 'a', { ok: false, words: 'Changed', fresh })).toEqual([fresh, b]); expect(withFresh([a!, b!], 'a', { ok: true, words: 'On its way' })).toEqual([a, b])
  expect(withRead([a!, b!], [fresh, { ...b!, name: 'new' }], new Set(['a']))).toEqual([fresh, b]); expect(withRead([a!], [], new Set(['a']))).toEqual([a])
})
it('🔴 a decision about eBay says before the yes that nothing can stop it', () => {
  const before = state.answers['today/questions'], html = (channel: string) => { state.answers['today/questions'] = { items: [ask('e', 900, { channel, from: channel === 'ebay' ? 'ebay' : 'rule' })] }; return draw() }
  expect(html('ebay')).toContain('A yes goes to eBay at once, and nothing can stop it.'); expect(html('amazon')).not.toContain('nothing can stop it'); state.answers['today/questions'] = before
})
it('with only eBay chosen the letter tells nothing that only Amazon knows, and pounds stand beside euros', () => {
  const before = state.answers['places/summary'] as { shop: { sums: object[] } }; state.shops = ['ebay']; state.answers['places/summary'] = { ...before, shop: { ...before.shop, sums: [...before.shop.sums, { currency: 'GBP', grossRevenueCents: 12000, spendCents: 100, tacos: 1 }] } }
  const html = draw(); state.shops = ['amazon', 'ebay']; state.answers['places/summary'] = before
  for (const t of ['from the ads of Amazon only', 'the week of eBay', '€900 + £120', 'in EUR', 'Show the changes of this week']) expect(html, t).toContain(t)
  for (const t of ['Lamp sold more', 'Lamp brought most', '42 small changes', 'by rules on Amazon', '5 helped']) expect(html, t).not.toContain(t)
})
