/** The page What works as it is drawn from what the server says. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AdsWorks } from '@nexus/shared/ads-works'

const state = vi.hoisted(() => ({ works: null as unknown, room: null as unknown, error: null as string | null, amazon: true, query: '' }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/what-works', useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/lib/auth/AuthProvider', async (original) => ({ ...(await original<object>()), usePermission: () => true }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: ({ title, subtitle, footer, children }: Record<string, never>) => createElement('section', {}, title, subtitle, children, footer) }))
vi.mock('../../_frame', async (original) => ({ ...(await original<typeof import('../../_frame')>()), AdsPage: ({ children }: { children?: unknown }) => createElement('main', {}, children as never), useWhere: () => ({ ready: true, query: {}, choice: { channels: null, markets: null, places: null }, has: () => state.amazon, set: () => {} }) }))
vi.mock('../../rules-automation/dayparting/_data/api', async (original) => ({ ...(await original<typeof import('../../rules-automation/dayparting/_data/api')>()), useRead: (path: string | null) => ({ data: path?.startsWith('works') ? state.works : path === 'room/helpers' ? state.room : path ? { channels: [{ channel: 'AMAZON', numbers: { orders: 50 } }] } : null, error: path?.startsWith('works') ? state.error : null, loading: false, at: 1, again: async () => {} }) }))
const { WhatWorks } = await import('./WhatWorks')

const draw = (query = '') => { state.query = query; return renderToStaticMarkup(createElement(WhatWorks)) }, count = { better: 0, same: 0, worse: 0, few: 0 }
const lesson = { id: 'a', lever: 'bid' as const, up: true, maker: { kind: 'rule' as const, id: 'r1', name: 'Up when it sells' }, better: 9, same: 1, worse: 2, few: 0, n: 12, verdict: 'helps' as const, markets: ['IT'] }
const works: AdsWorks = { days: 30, at: '', counts: { better: 9, same: 1, worse: 5, few: 2 }, lessons: [lesson], early: [{ ...lesson, id: 'b', lever: 'budget', n: 3 }], worse: [{ id: 'w', name: 'desk lamp', campaign: { id: 'c', name: 'Lamp words' }, market: 'IT', currency: 'EUR', lever: 'bid', from: 40, to: 60, at: '2026-05-08T00:00:00Z', maker: 'Goal keeper', acosWas: 20, acosIs: 50 }] }
const helper = (id: string, step: string, steps: string[]) => ({ id, step, steps, name: 'x', key: null, closed: null, switchedAt: 'engine' })
it('the counts, a lesson with its helper, what is too early, and the tests as planned', () => {
  state.works = works; state.room = { helpers: [helper('engine:auto-undo', 'WATCH', ['OFF', 'WATCH', 'ASK']), helper('rule:r1', 'AUTO', ['OFF', 'WATCH', 'ASK', 'AUTO'])] }; const html = draw()
  for (const t of ['60 of 100 helped', 'Higher bids', '<b>12 times.</b> 9 better, 1 the same, 2 worse', 'open=rule%3Ar1&amp;tab=limits', 'Too early to say, under 10 cases', 'more budget by Up when it sells (3)', '<b>1 change</b> made it worse and still stands', 'Look at it…', 'Nexus cannot run one yet', 'needs 60 orders in 4 weeks, you have 50', 'It writes down what it would do']) expect(html).toContain(t)
})
it('the window of the worse ones, a choice that has none, and nothing judged yet', () => {
  const back = draw('win=back'); expect(back).toContain('1 change made it worse'); expect(back).toContain('8 May: €0.40 → €0.60'); expect(back).toContain('ACoS 50%'); expect(draw('only=worse')).toContain('No lesson of this kind')
  state.works = { ...works, counts: { ...count, few: 4 }, lessons: [], early: [], worse: [] }; const none = draw(); expect(none).toContain('4 changes had too few numbers'); expect(none).toContain('No change that made it worse still stands')
})
it('not read is not "nothing", and eBay says why it is not judged', () => { state.works = null; state.error = 'no answer'; expect(draw()).toContain('The results could not be read'); state.error = null; state.amazon = false; expect(draw()).toContain('eBay is not judged yet'); state.amazon = true })
