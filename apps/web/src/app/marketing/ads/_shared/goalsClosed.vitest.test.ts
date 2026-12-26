/** The new AI goal and "One goal for all my ads", drawn: which goals they offer, from which number, and what stands there when they offer none. Products has the same in products/_one/drawn.vitest.test.ts. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { goalStart, type GoalForm } from '../ai-advertising/new-goal/goal'
import { together, type Earns } from '../create/_makers/useEarns'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: ({ title, footer, children }: Record<string, never>) => createElement('section', {}, title, children, footer) }))
const { Wanted } = await import('../ai-advertising/new-goal/GoalMaker'), { GoalWindow } = await import('../_overview/_windows/GoalWindow')

const PAIR = { withTax: 52.3, withoutTax: 41.8, held: 'off' as const }, radios = (html: string) => [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => [m[0].includes('disabled'), m[0].includes('checked')])
const known = (withoutTax: number | null, losing: Earns['losing'] = []): Earns => { const limits = together({ all: { earns: 0.523, soldCents: 1, ...(withoutTax === null ? {} : { earnsTax: { withTax: 0.523, withoutTax, held: 'off' } }) } }); return { of: {}, losing, limits, goal: limits!.safe === null ? null : limits!.safe / 100, state: 'ready', hidden: false } }
describe('a new AI goal', () => {
  const LOSS = [{ id: 'p', soldCents: 100_000, costsCents: 120_000, taxCents: 18_033 }], draw = (withoutTax: number | null, o: Partial<GoalForm> = {}, was?: string, losing: Earns['losing'] = []) => renderToStaticMarkup(createElement(Wanted, { f: { ...goalStart(), market: 'IT', products: [{ id: 'p', name: 'Lamp' }] as never, ...o }, set: () => {}, currency: 'EUR', earns: known(withoutTax, losing), was }))
  it('🔴 offers 20, 29 and 41 of a sale that leaves 41.8 without the tax, and its words count in the same number', () => {
    const html = draw(0.418); for (const t of ['<b>20%</b>', '<b>29%</b>', '<b>41%</b>', 'Of every €100 you sell without the tax, €58 go to cost, fees and shipping', 'A sale leaves 52% for ads. Without the tax: 42%. The goals are counted from 42%, the lower one.']) expect(html).toContain(t); expect(html).not.toContain('<b>52%</b>'); expect(html).not.toContain('Your own number</')
  })
  it('🔴 an own number over what is left without the tax says that it loses money: 45 is under 52, and over 42', () => { expect(draw(0.418, { acos: '45' })).toContain('This goal costs more than it earns'); expect(draw(0.418, { acos: '45' })).toContain('you lose about €3'); expect(draw(0.418, { acos: '40' })).not.toContain('This goal costs more') })
  it('🔴 the tax is not known: every goal is closed, 52 is offered nowhere, and an own number needs the tick', () => {
    const html = draw(null); expect(radios(html)).toEqual(Array.from({ length: 6 }, () => [true, false])); expect(html).toContain('The tax of this market is not known, so Nexus cannot say what an ad may cost'); expect(html).not.toMatch(/highest ACoS|52%|30%/); expect(html).not.toContain('I understand'); expect(draw(null, { acos: '33' })).toContain('I understand: each sale from an ad may lose money.')
  })
  it('🔴 a goal that runs on "Sell out" can go down to an aim that works at the number itself, also while the tax is not known', () => {
    // Earn, Balance and Grow, then Be seen (1.6 times), Sell out (2.5 times) and Own the top.
    expect(radios(draw(null, { aim: 'sellout', acos: '30' }, '30'))).toEqual([[false, false], [false, false], [false, false], [true, false], [true, true], [false, false]]); expect(radios(draw(0.418, { aim: 'sellout', acos: '30' }, '30')).every(([shut]) => !shut)).toBe(true)
  })
  it('a goal that runs keeps its aim and its number there, without a tick', () => { const html = draw(null, { aim: 'earn', acos: '33' }, '33'); expect(radios(html).filter(([, on]) => on)).toHaveLength(1); expect(html).toContain('value="33"'); expect(html).not.toContain('I understand') })
  it('nothing is left without the tax: closed too, and it says that', () => { const html = draw(0); expect(html).toContain('A sale leaves nothing for ads here'); expect(radios(html).every(([shut]) => shut)).toBe(true) })
  it('🔴 it names the product that loses money, closed and open', () => { for (const left of [0, 0.418]) expect(draw(left, {}, undefined, LOSS)).toContain('Lamp loses money: €1,200 of costs and €180 of tax, on sales of €1,000.') })
})
describe('one goal for all my ads', () => {
  const draw = (o: object, places = ['amazon-IT']) => renderToStaticMarkup(createElement(GoalWindow, { summary: { total: { numbers: { cost: [{ currency: 'EUR', spendCents: 1 }] } }, channels: [], shop: { sums: [{ currency: 'EUR' }], profit: { places, sums: [{ currency: 'EUR', spendCents: 1, costKnownPct: 100, leavesPct: 52.3, ...o }] } } } as unknown as AdsPlacesSummary, held: null, onClose: () => {} }))
  it('🔴 offers the same three numbers', () => { const html = draw({ leavesTax: PAIR }); for (const t of ['ACoS up to 20%', 'ACoS up to 29%', 'ACoS up to 41%']) expect(html).toContain(t); expect(html).not.toContain('Your own number') })
  it('🔴 one market without a tax on record: closed, with the reason, and only an own number is looked at', () => { const html = draw({}, ['amazon-IT', 'amazon-DE']); expect(radios(html)).toEqual([[true, false], [true, false], [true, false]]); expect(html).not.toContain('ACoS up to'); expect(html).toContain('The tax of one of these markets is not known'); expect(html).toContain('Type a number of your own') })
  it('🔴 one market loses so much that nothing is left: closed, and it is named', () => {
    const html = draw({ leavesPct: 10, leavesTax: { withTax: 10, withoutTax: 0, held: 'off' }, losing: [{ id: 'amazon-IT', soldCents: 100_000, costsCents: 120_000, taxCents: 18_033 }] }, ['amazon-IT', 'amazon-DE']); expect(radios(html).every(([shut]) => shut)).toBe(true); expect(html).not.toContain('ACoS up to'); expect(html).toContain('A sale leaves nothing for ads here, so there is no goal to pick.</b> Italy loses money: €1,200 of costs and €180 of tax, on sales of €1,000.')
  })
  it('🔴 without the right to see the sales: no goal, the right words, and a market that loses money by its name only', () => {
    const html = draw({ leavesPct: undefined, losing: [{ id: 'amazon-IT' }] }); expect(html).toContain('You need the permissions to see margins and the sales of the shop'); expect(html).toContain('Italy loses money.'); expect(html).not.toContain('ACoS up to'); expect(html).not.toContain('€')
  })
  it('too few costs are known: as before, not closed for the tax', () => { const html = draw({ leavesPct: null }); expect(html).toContain('enter their costs first'); expect(html).not.toContain('The tax of') })
})
