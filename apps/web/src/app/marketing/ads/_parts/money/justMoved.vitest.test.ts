/**
 * A budget or a place that somebody changed in the last 3 days: the numbers of the page are of before that, so the same step is not ticked
 * by itself a second time. It stands at the end, says who and when, and a person may still tick it. Made-up names and numbers.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
vi.mock('./Fit', async (all) => ({ ...(await all<object>()), Name: ({ full }: { full: string }) => full }))
const { RunsOut, driesOf } = await import('../../rules-automation/budget/_parts/RunsOut'), { LessBody, useLess } = await import('../../rules-automation/placement/_parts/Send'), { weakOf } = await import('../../rules-automation/placement/_data/places'), { justMovedWords } = await import('./justMoved')

const NOW = new Date(2026, 2, 10, 12, 0), at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString()
/** Every tick of a drawing by what it names. */
const ticks = (html: string) => Object.fromEntries([...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([i]) => [/aria-label="([^"]*)"/.exec(i)?.[1] ?? '', /\bchecked\b/.test(i)]))
const said = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('🔴 campaigns that run out of money', () => {
  const camp = (id: string) => ({ id, name: id, currency: 'EUR', budgetCents: 1300, spendCents: 1000, salesCents: 10_000, limitAcosPct: 30, orders: 9, noWrite: null, locked: false }) as never
  const row = (campaignId: string, days: number, moved?: object) => ({ campaignId, days, of: 14, topPct: 110, guessed: false, minute: 700, exact: true, emptySince: null, nextCents: 1600, ...(moved ? { moved } : {}) })
  const runs = { days: 14, from: null, to: null, usable: 14, rows: [row('raised', 9, { at: at(1), way: 'up', kind: 'you', name: 'Kim', fromCents: 1000, toCents: 1300 }), row('ruled', 8, { at: at(2), way: 'down', kind: 'rule', name: 'Evenings', fromCents: 2000, toCents: 1300 }), row('hidden', 7, { at: at(0), way: 'up', kind: 'you', name: null }), row('free', 2)] }
  const dries = driesOf(runs as never, new Map(['raised', 'ruled', 'hidden', 'free'].map((id) => [id, camp(id)])))
  const html = renderToStaticMarkup(createElement(RunsOut, { read: { data: runs, error: null, again() {} } as never, dries, board: { now: NOW.toISOString(), campaigns: [camp('free')] } as never, hourly: null, where: 'Italy', held: null, onStart() {}, onChanged() {} }))
  it('only the others are ticked and counted, and the changed ones stand at the end', () => {
    expect(ticks(html)).toEqual({ 'Raise free': true, 'Raise raised': false, 'Raise ruled': false, 'Raise hidden': false }); expect(dries[0]!.c.id).toBe('free'); expect(said(html)).toContain('1 campaign picked')
  })
  it('each says who, when and what; the amounts only for who may see them', () => {
    const w = said(html); for (const x of ['Raised yesterday by Kim, €10 → €13: the numbers do not show it yet', 'Lowered 8 Mar by the rule “Evenings”, €20 → €13: the numbers do not show it yet', 'Raised today by a person: the numbers do not show it yet']) expect(w).toContain(x)
    expect(w).toContain('3 of them were changed in the last 3 days: they stand at the end, without a tick')
  })
})

describe('🔴 pay less in the weak places', () => {
  const n = (pct: number, spend: number, sales: number, clicks: number, moved?: object) => ({ pct, spendCents: spend * 100, salesCents: sales * 100, clicks, orders: sales ? 1 : 0, views: 100, read: true, ...(moved ? { moved } : {}) })
  const camp = (id: string, lost: number, moved?: object, more: object = {}) => ({ ...more, id, name: id, marketplace: 'IT', currency: 'EUR', portfolioId: null, status: 'ENABLED', targeting: 'MANUAL', middleBidCents: 50, limitAcosPct: 30, noWrite: null, brain: null, lock: null, plan: null, last: null, seenPct: null, places: { top: n(38, 20, 200, 40, moved), rest: n(0, lost, 10, 60), page: n(20, 1, 0, 3) } }) as never
  const weak = weakOf([camp('done', 90, { at: at(1), way: 'up', kind: 'you', name: 'Kim', fromPct: 10, toPct: 38 }), camp('half', 95, undefined, { paidLess: { at: at(1), way: 'down', kind: 'you', name: 'Kim', bids: 4 } }), camp('free', 30)]), Body = () => createElement(LessBody, { s: useLess(weak, NOW) } as never)
  const html = renderToStaticMarkup(createElement(Body))
  it('🔴 in the seconds after a press the place is on its way', () => expect(justMovedWords({ at: at(0), way: 'down', kind: 'you', name: 'Kim', bids: 5, coming: true }, 'EUR', NOW)).toBe('5 bids went down today by Kim, the place is on its way: the numbers do not show it yet'))
  it('the one that was just done has no tick, stands last and says why', () => {
    expect(weak.map((w) => w.c.id)).toEqual(['free', 'half', 'done']); expect(ticks(html)).toEqual({ 'Pick free': true, 'Pick half': false, 'Pick done': false })
    expect(said(html)).toContain('Raised yesterday by Kim, +10% → +38%: the numbers do not show it yet')
    // The bids went down and the place did not go up: a second press would lower them once more.
    expect(said(html)).toContain('4 bids went down yesterday by Kim, the place stayed: the numbers do not show it yet')
  })
  it('🔴 where a limit holds a bid: no tick, and a yes of its own that says what it costs', () => {
    const stay = { low: { bids: 1, atCents: 10 }, high: { bids: 0, atCents: null }, moreCents: 2 }, One = (p: { yes: boolean }) => { const s = useLess(weakOf([camp('free', 30)]), NOW); return createElement(LessBody, { s: { ...s, list: s.list.map((l) => ({ ...l, stay })), said: () => p.yes } } as never) }
    const no = renderToStaticMarkup(createElement(One, { yes: false })), yes = renderToStaticMarkup(createElement(One, { yes: true }))
    expect(said(no)).toContain('Do it all the same: 1 bid stays at €0.10 (your lowest). In the good place it may cost up to €0.02 more.'); expect([ticks(no), ticks(yes)]).toEqual([{ 'Pick free': false, '': false }, { 'Pick free': true, '': true }])
  })
})
