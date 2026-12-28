/** "See what was not done" after a yes to many: what may be tried again from there, and which numbers it draws. Made-up names and numbers. No browser. */
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'

vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.subtitle as never, p.children as never, createElement('footer', null, p.footer as never)) }))
const { NotDone } = await import('./NotDone'), { mayTryAgain, ownKept, readPress, requestsOf } = await import('./send'), { ownOf } = await import('./ask'), { BigYes } = await import('./YesBar')
type Told = import('./send').Told

const ask = (ref: string, p: Partial<AdsTodayAsk> = {}): AdsTodayAsk => ({
  id: `rule:${ref}`, from: 'rule', ref, kind: 'bid', does: 'bid', channel: 'amazon', market: 'IT', currency: 'EUR', name: `lamp ${ref}`, match: 'EXACT', lane: null, campaign: { id: 'c1', name: 'Lamp exact' }, group: null, product: null, portfolio: null, by: { kind: 'rule', id: 'u1', name: 'Too dear' }, why: null, checks: null, over: null,
  now: { unit: 'money', v: 35 }, next: { unit: 'money', v: 42 }, money: null, numbers: null, goal: null, volume: null, askedAt: '2026-03-10T06:00:00Z', seenAt: null, strong: null, atOnce: false, set: null, noYes: null, own: true, lands: [], ...p,
})
const a = ask('a'), b = ask('b'), CHANGE = { unit: 'bid', now: 150, next: 180, stamp: 'm.x' }
/** Two in one press: "a" moved to 1.50 → 1.80 (the server says what the rule asks now, also to a number of the person's own: yes-taken.vitest.test.ts), "b" was refused because the shop is busy. */
const answer = readPress([a, b], { answers: [{ status: 200, body: { results: [{ id: 'a', ok: false, error: 'changed', changed: CHANGE }, { id: 'b', ok: false, error: '429 Too Many Requests' }] } }] }).said
const told = (id: string) => answer.get(id)!, draw = (own: number | null = null, more: Array<{ ask: AdsTodayAsk; told: Told; own: number | null }> = [], again: ((x: AdsTodayAsk[]) => void) | null = () => {}) => renderToStaticMarkup(createElement(NotDone, { lines: [{ ask: told('rule:a').fresh!, told: told('rule:a'), own }, ...more], went: 1, onAgain: again, onLook: () => {} })).replace(/<svg[^]*?<\/svg>/g, '→').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const LOST: Told = { ok: false, words: 'No answer from Nexus. Look at the list again before you say it once more' }

describe('what may be tried again', () => {
  it('🔴 never what changed since the look, never another question, never one without an answer; a busy shop, yes', () => {
    expect([mayTryAgain(told('rule:a')), mayTryAgain({ ok: false, words: 'It asks for something else', read: true }), mayTryAgain(LOST), mayTryAgain({ ok: true, words: 'On its way' }), mayTryAgain(undefined), mayTryAgain(told('rule:b'))]).toEqual([false, false, false, false, false, true])
  })
  it('🔴 only one that changed: there is no "Try", only the way back to the list', () => { const t = draw(); expect(t).toContain('Look again'); expect(t).not.toMatch(/Try (it|the)/) })
  it('one that changed and one that was refused: only the second may be tried', () => { const t = draw(null, [{ ask: b, told: told('rule:b'), own: null }]); expect(t).toContain('Try it again'); expect(t).toContain('Look again') })
  it('a "no" has nothing to try here', () => expect(draw(null, [{ ask: b, told: { ok: false, words: 'Nexus said no' }, own: null }], null)).not.toMatch(/Try (it|the)/))
})
it('🔴 the page tries again only what this window gives it, and eBay opens its own window first', () => {
  const page = readFileSync(new URL('./Suggestions.tsx', import.meta.url), 'utf8')
  expect(page).not.toContain('BulkResultModal'); expect(page).toMatch(/onAgain=\{.*asks\.some\(goesAtOnce\).*setSure\(asks\); else void yes\(asks, true\)/)
})
describe('the numbers', () => {
  it('🔴 what changed says its new numbers and the ones of the look', () => { const t = draw(); expect(t).toContain('€1.50 → €1.80'); expect(t).toContain('You saw €0.35 → €0.42') })
  it('🔴 a number of their own is not lost, and the window says where it is', () => expect(draw(30)).toContain('Your €0.30 still stands in its field'))
  it('🔴 one that may be tried again says what would be sent, also their own number', () => { const line = (own: number | null) => draw(null, [{ ask: b, told: told('rule:b'), own }]); expect(line(null)).toContain('€0.35 → €0.42'); expect(line(30)).toContain('€0.35 → €0.30'); expect(line(30)).toContain('Your number') })
  it('🔴 after the answer it is still their own number, so the next yes sends it, and a third look does not take it away', () => {
    const fresh = told('rule:a').fresh!, { own } = ownOf(fresh, '0.30')
    expect(own).toBe(30); expect(requestsOf([fresh], () => own)[0]!.body.ops).toEqual([{ id: 'a', kind: 'apply', shown: { now: 150, next: 180, stamp: 'm.x' }, resultBidCents: 30 }])
    expect(ownKept({ 'rule:a': '0.30' }, [fresh], (x) => ownOf(x, '0.30').own)).toEqual({ 'rule:a': '0.30' })
  })
  it('🔴 a text that is no number of their own goes with the old value; their own stays', () => {
    const own = (x: AdsTodayAsk) => (x.id === 'rule:a' ? 30 : null)
    expect(ownKept({ 'rule:a': '0.30', 'rule:b': '0.42', 'rule:c': '9' }, [a, b], own)).toEqual({ 'rule:a': '0.30', 'rule:c': '9' })
  })
  it('🔴 before a yes to eBay the window says from what to what', () => {
    const e = ask('e', { id: 'ebay:e', from: 'ebay', does: 'rate', channel: 'ebay', now: { unit: 'percent', v: 12 }, next: { unit: 'percent', v: 8 }, own: false }), html = renderToStaticMarkup(createElement(BigYes, { asks: [e], onClose: () => {}, onYes: () => {} })).replace(/<svg[^]*?<\/svg>/g, '→').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(html).toContain('nothing can stop it'); expect(html).toMatch(/12% → 8%/)
  })
})
