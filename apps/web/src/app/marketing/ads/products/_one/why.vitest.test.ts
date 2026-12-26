import { expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AdsCause, AdsProductWhy } from '@nexus/shared/ads-products'
import { causeWords, changeWords, repairOf } from './why'

vi.mock('next/dynamic', () => ({ default: () => () => createElement('i', { 'data-graph': true }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/products/lamp', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
const { Why } = await import('./WhyWindow')
const c = (kind: AdsCause['kind'], role: AdsCause['role'], o: Partial<AdsCause> = {}): AdsCause => ({ kind, role, n: null, from: null, to: null, what: null, since: null, currency: null, ...o })
const why = (o: Partial<AdsProductWhy> = {}): AdsProductWhy => ({ id: 'lamp', name: 'Lamp', now: { from: '2026-05-07', to: '2026-05-13', perDay: 1 }, before: { from: '2026-04-23', to: '2026-05-06', perDay: 2 }, changePct: -50, few: false, days: [{ date: '2026-05-13', units: 1 }], causes: [], ...o })

it('each cause in words, as the cause and as "looked at"', () => {
  expect(causeWords(c('stock', 'main', { n: 34, what: 'LAMP-M', since: '2026-05-08T00:00:00Z' }))).toEqual({ name: 'Gone: LAMP-M', says: 'In a normal year they make 34 of 100 sales. Gone since 8 May' }); expect(causeWords(c('bids', 'main', { n: 1, to: 4, what: 'low' }))).toEqual({ name: '1 campaign has very low bids', says: 'Of 4 campaigns that are on' })
  expect(causeWords(c('price', 'also', { from: 129, to: 119, currency: 'EUR', since: '2026-05-08T00:00:00Z' }))).toEqual({ name: 'Price €129.00 → €119.00', says: 'Changed on 8 May' }); expect(causeWords(c('price', 'no')).says).toBe('The same on all days'); expect(causeWords(c('visits', 'also', { n: -40 })).name).toBe('The ads were seen 40% less'); expect(causeWords(c('buybox', 'blind')).says).toBe('Amazon sent no numbers for these days')
})
it('a repair is a way to the place, and only when it sells less', () => { expect(repairOf(why({ causes: [c('bids', 'main', { what: 'low' })] }))!.label).toBe('Give the bids back'); expect(repairOf(why({ changePct: 40, causes: [c('stock', 'main', { what: 'back' })] }))).toBeNull(); expect(repairOf(why({ causes: [c('season', 'main')] }))).toBeNull() })
it('"we do not know", too few and no change are three sentences, never a cause', () => { const say = (o: Partial<AdsProductWhy>) => renderToStaticMarkup(createElement(Why, { w: why(o) })); expect(say({ causes: [c('price', 'no'), c('buybox', 'blind')] })).toMatch(/We do not know.*Looked at, not the cause.*Could not look/s); expect(say({ few: true })).toContain('Too few sales'); expect(say({ changePct: 4 })).toContain('sells about as before'); expect(changeWords(why({ changePct: null }))).toBe('Nothing sold before'); expect(changeWords(why())).toBe('−50%') })
