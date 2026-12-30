/** An eBay market at its month limit, as the window of the Budget Manager and the eBay rules draw it. No browser; every number is made up. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AdsMonthAnswer, AdsMonthPlan, AdsMonthRow } from '@nexus/shared/ads-month'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/budget-manager', useSearchParams: () => new URLSearchParams(), useParams: () => ({}), useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/design-system/patterns', async (original) => ({ ...(await original<object>()), DetailModal: (p: { title?: unknown; meta?: unknown; children?: unknown }) => createElement('section', null, p.title as never, p.meta as never, p.children as never) }))
const { MonthWindow } = await import('./MonthWindow'), { PostureBand } = await import('../../ebay/automation/PostureBand')

const { lineOf, notFitting } = await import('../_model/month')

const plan: AdsMonthPlan = { id: 'c', budgetCents: 100_000, pace: null, stop: true, calendar: [] }, no = () => undefined
const row = (heldSince: string | null, more: Partial<AdsMonthRow> = {}): AdsMonthRow => ({ id: 'ebay-IT', place: 'ebay-IT', channel: 'EBAY', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: true, plan, next: plan, last: { spendCents: 90_000, budgetCents: null }, settingsLimitCents: null, spendCents: 104_000, dailySpendCents: Array(26).fill(4_000), campaigns: 4, withBudget: 4, withLimit: 0, closed: 0, noWrite: null, stopped: null, goesOn: null, heldSince, ...more })
const month = (r: AdsMonthRow): AdsMonthAnswer => ({ month: '2031-12', kind: 'now', days: 31, done: 26, firstMonth: '2031-10', test: false, engine: { state: 'on', why: null, lastLookAt: null, nextLookAt: null }, rows: [r] })
const window_ = (since: string | null, more?: Partial<AdsMonthRow>) => { const r = row(since, more); return renderToStaticMarkup(createElement(MonthWindow, { m: month(r), row: r, ids: [r.id], tab: null, held: null, onGo: no, onClose: no, onSaved: no, onTab: no, onPaused: no })) }

it('🔴 the window of the market says since when it stands still, that the ads go on, and offers the higher limit', () => {
  const html = window_('2031-12-27T10:00:00.000Z'); expect(html).toMatch(/eBay Italy is stopped by its month limit since 27 December/); expect(html).toContain('The ads go on, and a market under its limit goes on too.'); expect(html).toMatch(/<button[^>]*>Raise to €1,250 for every month<\/button>/)
  expect(html).toContain('Nexus stops in this market only: it changes nothing more there until the next 1st'); expect(html).not.toContain('nothing more on eBay')
  expect(window_(null)).not.toContain('is stopped by its month limit')
})
it('🔴 a person has stopped all of eBay too: the window says that nothing starts there before that stop ends', () => {
  const html = window_('2031-12-27T10:00:00.000Z', { shopStopped: true }); expect(html).toMatch(/eBay is stopped by a person too: after you start it again, this market still waits until 1 \w+, or until you raise the limit/); expect(html).not.toMatch(/goes on too|starts again by itself/)
})
it('🔴 the eBay rules name each stopped market beside its money, and say what 100% means now', () => {
  const ceilings = [{ marketplace: 'EBAY_IT', mtdCents: 104_000, capCents: 100_000, pct: 104, halted: true, since: '2031-12-27T10:00:00.000Z' }, { marketplace: 'EBAY_DE', mtdCents: 50_000, capCents: 100_000, pct: 50, halted: false, since: null }]
  const html = renderToStaticMarkup(createElement(PostureBand, { state: { state: { globalMode: 'AUTO', halted: false, haltReason: null }, ceilings }, busy: false, act: async () => {} })).replace(/<!-- -->/g, '')
  expect(html).toContain('Italy stopped: €1,040.00 of €1,000.00'); expect(html).toContain('Germany: €500.00 of €1,000.00, 50%'); expect(html).toContain('At 100% Nexus stops in that market, until the 1st or a higher limit. The other markets and all ads go on.')
  expect(html).toMatch(/<button[^>]*>\s*Stop all eBay rules/)
})
it('without the money right the eBay rules say who is stopped and how full the month is, with no empty places', () => {
  const ceilings = [{ marketplace: 'EBAY_IT', pct: 104, halted: true, since: '2031-12-27T10:00:00.000Z' }, { marketplace: 'EBAY_DE', pct: 58, halted: false, since: null }]
  const html = renderToStaticMarkup(createElement(PostureBand, { state: { state: { globalMode: 'AUTO', halted: false, haltReason: null }, ceilings }, busy: false, act: async () => {} })).replace(/<!-- -->/g, '')
  expect(html).toMatch(/>Italy stopped</); expect(html).toMatch(/>Germany: 58%</); expect(html).not.toContain('— of')
})
it('🔴 the Budget Manager does not say "does not fit" about a market that is stopped already', () => {
  const lines = [row(null), row('2031-12-27T10:00:00.000Z', { id: 'ebay-DE' })].map((r) => lineOf(r, {}, month(r))); expect(lines.map((l) => l.fits)).toEqual([false, false]); expect(notFitting(lines).map((l) => l.id)).toEqual(['ebay-IT'])
})
it('🔴 the window of a market that is stopped already says what stopped it, not "does not fit"', () => {
  const since = '2031-12-27T10:00:00.000Z', amazon = { id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', standing: false, plan: { ...plan, pace: false } } as const
  expect(window_(null)).toContain('Does not fit')
  for (const [html, word] of [[window_(since), 'Nexus stopped, the ads go on'], [window_(null, { ...amazon, stopped: { since, campaigns: 3 } }), 'Stopped: very low bids'], [window_(null, { ...amazon, brands: { on: true, campaigns: 0, paused: { since, backOn: '2032-01-01', campaigns: [{ id: 'a', name: 'Lamp', since, arrived: true, coming: false, late: false }] } } }), 'Stopped: paused']] as const) { expect(html).toContain(word); expect(html).not.toContain('Does not fit') }
})
it('🔴 on eBay one limit stands for every month: each button that raises it says so, and the words stand beside it; on Amazon it is the budget of this month', () => {
  const since = '2031-12-27T10:00:00.000Z', amazon = { id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', standing: false, plan: { ...plan, pace: false } } as const, text = (html: string) => html.replace(/<!-- -->/g, '')
  const ebay = text(window_(since)); expect(ebay).toContain('One limit stands for every month, so a higher one counts in the next months too.'); expect(ebay).toMatch(/<button[^>]*>Give €250 more in every month<\/button>/); expect(text(window_(null))).toMatch(/>Give €250 more in every month</)
  const shop = text(window_(null, { ...amazon, stopped: { since, campaigns: 3 } })); expect(shop).toMatch(/<button[^>]*>Raise to €1,250<\/button>/); expect(shop).toMatch(/<button[^>]*>Give €250 more<\/button>/); expect(shop).not.toMatch(/every month(,| too|<\/button>)/)
})
it('🔴 the window of a market names what somebody keeps off, and opens the list with it', () => {
  const amazon: Partial<AdsMonthRow> = { id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', standing: false, plan: { ...plan, pace: false }, brands: { on: true, campaigns: 0, paused: null, keptOff: [{ id: 'a', name: 'Lamp', since: '2031-12-27T10:00:00.000Z' }] } }
  for (const stopped of [null, { since: '2031-12-27T10:00:00.000Z', campaigns: 3 }]) { const html = window_(null, { ...amazon, stopped }).replace(/<!-- -->/g, ''); expect(html).toContain('“Lamp” stays off: somebody chose that. To switch it on again, go to Amazon.'); expect(html).toMatch(/<button[^>]*>See it…<\/button>/); expect(html).not.toContain('Nothing is paused') }
})
it('🔴 “Raise to” is always more than the limit of now, on eBay and on Amazon: at the end of a month the speed of today can end under it', () => {
  const since = '2031-12-27T10:00:00.000Z', amazon = { id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', standing: false, heldSince: null, stopped: { since, campaigns: 3 } } as const
  // 30 days of €22.50: the month ends at about €697.50, so the round number above it is €700.
  const at = (budgetCents: number, more: Partial<AdsMonthRow> = {}) => { const r = row(since, { plan: { ...plan, budgetCents }, spendCents: 67_500, dailySpendCents: Array(30).fill(2_250), ...more }); return renderToStaticMarkup(createElement(MonthWindow, { m: { ...month(r), done: 30 }, row: r, ids: [r.id], tab: null, held: null, onGo: no, onClose: no, onSaved: no, onTab: no })).replace(/<!-- -->/g, '') }
  expect(at(65_000)).toContain('>Raise to €700 for every month<'); expect(at(65_000, amazon)).toContain('>Raise to €700<')
  for (const limit of [70_000, 71_000]) for (const html of [at(limit), at(limit, amazon)]) { expect(html).toMatch(/is stopped by its month limit|Nexus stopped it/); expect(html).not.toContain('Raise to €') }
})
