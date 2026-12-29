/**
 * A yes says what stood on the page, and the page draws what the answer says. The last part reads the source: a page that sends a yes
 * without it turns red here, because the server then judges the yes as one of an old page (services/advertising/yes-shown.ts).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { changedSaid, mustRead, shownOf, withChanged } from './shown'
import { askWith, ebayAsk, ruleAsk } from '../campaigns/_one/waiting'
import { ebayLine, lineWith, type AskLine } from '../rules-automation/_rules/asks'
import { budgetBox, opsOf, placeBox } from '../rules-automation/_money/asks'

const bid = { proposedAction: { type: 'bid_apply', wouldChange: '35¢ → 42¢' }, stamp: 'm.a', current: { bidCents: 35 }, suggested: { bidCents: 42 } }
describe('what a page sends, and what it draws after the answer', () => {
  it('cents for a bid and a budget, percent for a place, only the stamp for the rest', () => {
    expect(shownOf(bid)).toEqual({ now: 35, next: 42, stamp: 'm.a' })
    expect(shownOf({ proposedAction: { type: 'budget_apply' }, stamp: 's', current: { dailyBudgetEur: 20 }, suggested: { budgetEur: 24.5 } })).toEqual({ now: 2000, next: 2450, stamp: 's' })
    expect(shownOf({ proposedAction: { type: 'placement_apply' }, current: { placementPct: 0 }, suggested: { placementPct: 20 } })).toEqual({ now: 0, next: 20, stamp: null })
    expect(shownOf({ proposedAction: { type: 'harvest_and_negate' }, stamp: 's', suggested: { bidCents: 50 } })).toEqual({ stamp: 's' })
  })
  it('🔴 the same row gets the new numbers, and the next yes sends those', () => {
    const now = withChanged(bid, { unit: 'bid', now: 150, next: 180, stamp: 'm.b' })
    expect([shownOf(now), now.proposedAction.wouldChange]).toEqual([{ now: 150, next: 180, stamp: 'm.b' }, '150¢ → 180¢'])
  })
  it('🔴 another card, or a hidden number: the row stays as it was, so the next yes is refused too, until it is read again', () => {
    expect(withChanged(bid, { unit: null, now: null, next: null, stamp: 'm.b' })).toBe(bid); expect(withChanged(bid, { unit: 'bid', now: null, next: null, stamp: 'n.b' })).toBe(bid)
  })
  it('another card, or hidden numbers: the list is read again', () => expect([mustRead({ unit: null, now: null, next: null, stamp: 's' }), mustRead({ unit: 'bid', now: null, next: null, stamp: 's' }), mustRead({ unit: 'bid', now: 1, next: 2, stamp: 's' }), mustRead(undefined)]).toEqual([true, true, false, false]))
  it('counts them in words', () => expect([changedSaid(3, 40), changedSaid(1, 1)]).toEqual(['3 of 40 changed since you looked', 'It changed since you looked']))
  it('a line of Bids, of Budgets and Placements, and of a campaign', () => {
    const line = { id: 'q', currency: 'EUR', now: '€0.35', next: '€0.42', nowCents: 35, nextCents: 42 } as AskLine, c = { unit: 'bid' as const, now: 150, next: 180, stamp: 'm.b' }
    expect(lineWith(line, c)).toMatchObject({ now: '€1.50', next: '€1.80', nowCents: 150, nextCents: 180, shown: { now: 150, next: 180, stamp: 'm.b' } })
    const ends = { low: null, high: null }, own = () => null, money = { ...line, id: 'b', now: '€20.00', next: '€24.00', nowCents: 2000, nextCents: 2400, box: budgetBox('EUR', ends, true), shown: { now: 2000, next: 2400, stamp: 'm.a' } } as AskLine, moved = lineWith(money, { unit: 'budget', now: 9000, next: 10800, stamp: 'm.b' })!
    expect(opsOf('budget', [moved], true, own)).toEqual([{ id: 'b', kind: 'apply', shown: { now: 9000, next: 10800, stamp: 'm.b' } }]); expect(opsOf('budget', [money], false, own)).toEqual([{ id: 'b', kind: 'dismiss' }])
    // A place is said in percent, also after it moved: never as money.
    expect(lineWith({ ...money, now: '30%', next: '21%', box: placeBox(ends) } as AskLine, { unit: 'place', now: 45, next: 32, stamp: 'm.c' })).toMatchObject({ now: '45%', next: '32%', nowCents: 45, nextCents: 32 })
    const ask = ruleAsk({ ...bid, id: 'q', family: 'bids', entityName: 'red lamp' } as never, 'EUR')
    expect([ask.shown, askWith(ask, c)]).toMatchObject([{ now: 35, next: 42, stamp: 'm.a' }, { now: '€1.50', next: '€1.80', shown: { now: 150, next: 180 } }])
  })
  it('eBay: its value of now in its own words, and what the question is about', () => {
    const p = { id: 'p', kind: 'enroll_catch_all', stamp: 'x', entityRef: { campaignId: 'c' }, proposedAction: { from: '2 unpromoted listing(s)', to: 'enroll' }, reasoning: null } as never, a = ebayAsk(p, new Map())
    expect([a.seen, a.shown, askWith(a, { now: '9 unpromoted listing(s)', next: 'enroll', stamp: 'y' })]).toMatchObject([{ now: '2 unpromoted listing(s)', next: 'enroll', stamp: 'x' }, undefined, { now: '9 unpromoted listing(s)', seen: { now: '9 unpromoted listing(s)', next: 'enroll', stamp: 'y' } }])
  })
  it('🔴 a question of eBay stands with its numbers, as its rule writes them, and says that a yes goes at once', () => {
    const base = { id: 'p', status: 'PENDING', createdAt: '2026-12-20T08:00:00.000Z', entityRef: { keywordText: 'boots' } }
    expect(ebayLine({ ...base, kind: 'bid_down_keyword', proposedAction: { from: '€0.50', to: '€0.40' } }, 'ebay:r')).toMatchObject({ now: '€0.50', next: '€0.40', nowCents: 50, nextCents: 40, seen: { now: '€0.50', next: '€0.40', stamp: null }, age: expect.stringMatching(/A yes goes to eBay at once$/) })
    expect(ebayLine({ ...base, kind: 'adjust_ad_rate', proposedAction: { from: '6%', to: '8.5%' } }, 'ebay:r')).toMatchObject({ now: '6%', next: '8.5%', nowCents: null })
    // 🔴 The answer names another new value too: the line shows it, or the next yes would send what nobody saw.
    const rate = ebayLine({ ...base, kind: 'adjust_ad_rate', proposedAction: { from: '6%', to: '8%' } }, 'ebay:r'), low = ebayLine({ ...base, kind: 'bid_down_keyword', proposedAction: { from: '€0.50', to: '€0.40' } }, 'ebay:r')
    expect([lineWith(rate, { now: '6%', next: '10%', stamp: 'y' }), lineWith(low, { now: '€0.50', next: '€0.20', stamp: 'z' })]).toMatchObject([{ now: '6%', next: '10%', seen: { next: '10%', stamp: 'y' } }, { next: '€0.20', nextCents: 20, seen: { now: '€0.50', next: '€0.20', stamp: 'z' } }])
  })
})

// ── the source ──
const ads = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.(vitest\.)?test\./.test(e.name) ? [join(dir, e.name)] : []))
/** Not mounted anywhere (the last test holds that). */
const PARKED = 'rules-automation/automations/QueueView.tsx'
/** Places that name a yes and send none, each with its reason. */
const OWN: ReadonlyArray<[file: string, words: string]> = [
  // The code of the authenticator app for a request that got its yes a moment ago; a rule's card never asks for one.
  ['rules-automation/negative-targeting/waste/useWasteTasks.tsx', "decide: 'approve', code"], ['rules-automation/keyword-harvest/searches/useSearchTasks.tsx', "decide: 'approve', code"],
]
const YES = /\b(?:kind|decide|decision): (?:[^,}|]*\? *)?'(?:apply|approve)'(?! *\|)/
describe('🔴 every yes in the source of the advertising pages carries what the page showed', () => {
  const all = files(ads).map((f) => [relative(ads, f), readFileSync(f, 'utf8')] as const)
  it('each place that builds a yes names `shown` with it', () => {
    let seen = 0
    const without = all.flatMap(([f, text]) => (f === PARKED ? [] : text.split('\n').flatMap((l, i, lines) => {
      if (!YES.test(l) || /^\s*(\*|\/\/)/.test(l) || OWN.some(([file, words]) => file === f && l.includes(words))) return []
      seen++
      return /\bshown/i.test(lines.slice(Math.max(0, i - 3), i + 4).join('\n')) ? [] : [`${f}:${i + 1} ${l.trim().slice(0, 160)}`]
    })))
    expect(without).toEqual([]); expect(seen).toBeGreaterThan(6)
  })
  it('each file that sends to a door of a yes knows it', () => {
    const DOOR = /suggestions\/bulk|suggestions\/\$\{[^}]+\}\/(?:apply|\$)|proposals\/decide|ai-decisions\/(?:bulk|\$\{[^}]+\}\/approve)|waiting\/decide|ai-decisions\/\$\{id\}\/`/
    const doors = all.filter(([f, text]) => f !== PARKED && text.split('\n').some((l) => DOOR.test(l) && !/^\s*(\*|\/\/|\/\*)/.test(l)))
    // All of them, by name: a new one stands here, and so knows that it has to send what the page showed.
    expect(doors.map(([f]) => f).sort()).toEqual(['campaigns/_one/Waiting.tsx', 'rules-automation/_rules/ruleApi.ts', 'rules-automation/keyword-harvest/_shared/harvestApi.ts', 'rules-automation/negative-targeting/waste/wasteApi.ts', 'suggestions/send.ts'])
    expect(doors.filter(([, text]) => !/\bshown/.test(text)).map(([f]) => f)).toEqual([])
  })
  it('🔴 a window with a table of questions draws and sends the lines of `useAsks`, not those it read: they have the numbers of the answer', () => {
    const asks = all.filter(([f, text]) => f !== 'rules-automation/_rules/AskTable.tsx' && /\buseAsks\(/.test(text)), n = (text: string, r: RegExp) => (text.match(r) ?? []).length
    expect(asks.length).toBeGreaterThan(4)
    expect(asks.filter(([, text]) => n(text, /\ba\.lines\b/g) < n(text, /= useAsks\(/g)).map(([f]) => f)).toEqual([])
  })
  it('the old queue that sends none is mounted nowhere', () => expect(all.filter(([f, text]) => f !== PARKED && /import[^\n]*QueueView/.test(text)).map(([f]) => f)).toEqual([]))
})
