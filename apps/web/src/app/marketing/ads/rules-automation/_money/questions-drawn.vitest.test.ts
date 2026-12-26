/** The questions of a money page as the shared table draws them: which line has a box, what a person hears of it, and what the foot says. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Asks, Decided } from '../_rules/AskTable'
import { countAsks, type AskLine } from '../_rules/asks'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/rules-automation/placement' }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
const { AskTable, DecidedSaid } = await import('../_rules/AskTable')
const { placeBox } = await import('./asks')

const line = (id: string, o: Partial<AskLine> = {}): AskLine => ({ id, target: 'c1', group: 'p1', ebay: false, name: `Lumen ${id}`, href: '/marketing/ads/campaigns/c1', sub: 'Top of search', match: null, box: placeBox({ low: null, high: null }), campaign: null, adGroup: null, why: '3 orders, ACoS 16% in 30 days', age: 'Asked 2 h ago', now: '100%', next: '115%', nowCents: 100, nextCents: 115, currency: 'EUR', own: true, brain: false, held: null, ...o })
const lines = [line('a'), line('b', { own: false, held: 'New % not known. The next check of the rule asks again', next: '–', nextCents: null })]
const asks = (text: Record<string, string>, decided: Decided | null = null): Asks => { const yes = new Set(['a', 'b']), no = () => undefined; return { lines, yes, flip: no, text, write: no, count: (shown) => countAsks(shown, yes, text), decided, busy: null, decide: async () => undefined, back: null, stop: async () => undefined, noun: 'Campaign', no: 'A no keeps the %.', clear: no } }
const draw = (a: Asks) => renderToStaticMarkup(createElement(AskTable, { label: 'Waiting', lines, a }))

describe('the table', () => {
  it('has a box for a number that can be sent, and none for a line that gets no yes', () => {
    const html = draw(asks({}))
    expect(html.match(/<input[^>]*inputMode="decimal"[^>]*>/gi)).toHaveLength(1)
    expect(html).toContain('aria-label="New % of Lumen a, you may change it"'); expect(html).toMatch(/value="115"/); expect(html).toContain('>%<')
    expect(html).toContain('A click there may cost 8% more'); expect(html).toContain('Pick Lumen b for a no: New % not known'); expect(html).toContain('Nothing happens')
    expect(html).toContain('/marketing/ads/campaigns/c1"'); expect(html).toContain('Top of search')
  })
  it('keeps the number of Nexus beside one of the person’s own, and says what is wrong with it', () => {
    expect(draw(asks({ a: '60' }))).toContain('Nexus: 115%'); expect(draw(asks({ a: '950' }))).toContain('Amazon takes 900% at most')
  })
  it('after a yes it says the number that was sent', () => {
    const html = draw(asks({ a: '60' }, { yes: true, lines, results: { a: { ok: true, words: 'On its way' } } }))
    expect(html).toContain('<b>60%</b>'); expect(html).toContain('On its way'); expect(html).toContain('Still waits'); expect(html).not.toMatch(/inputMode="decimal"/i)
  })
})
describe('the foot after a yes', () => {
  const now = Date.parse('2026-05-10T12:00:00Z'), said = (left: number) => renderToStaticMarkup(createElement(DecidedSaid, { now, back: false, later: 'To take one back, open the History of its rule.', d: { yes: true, lines, results: { a: { ok: true, words: 'On its way', queue: [{ queueId: 'q1', stopAt: now + left * 1000 }] } } } }))
  it('says how long it can be stopped, and after that where it goes back', () => {
    expect(said(12)).toContain('You can stop it for 12 seconds.'); expect(said(12)).not.toContain('History'); expect(said(-1)).toContain('To take one back, open the History of its rule.')
  })
})
