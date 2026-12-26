import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bidTiles, type ClashAnswer } from '../tiles'
import type { BidRuleRow, BidRulesTotals } from './bidRulesModel'
import { fetchBrainDiff, fetchRules } from '../../_rules/ruleApi'

/** The numbers above the lists, and that the Brain's clashes follow the filters (made-up numbers). */

const TOTALS: BidRulesTotals = { rules: 3, on: 2, waiting: 0, bidsChanged7d: 4, clashes: 2, archived: 0, otherMarkets: 0 }
const rule = (id: string, set: string, waiting = 0) => ({ id, waiting, mode: { set } }) as unknown as BidRuleRow
const CLASH = { rows: [], days: 7, total: 2, week: { up: 3, down: 4, byDay: [0, 1, 0, 2, 0, 0, 4] } } as unknown as ClashAnswer
const acts = { waiting: () => {}, alone: () => {}, changed: () => {}, order: () => {} }
const tiles = (p: Partial<Parameters<typeof bidTiles>[0]>) => Object.fromEntries(bidTiles({ rules: [], clash: CLASH, clashError: null, onlyEbay: false, aloneOn: false, changedOn: false, acts, ...p }).map((t) => [t.label, t]))

describe('the four numbers above the lists', () => {
  it('two want the same bid: the count read for the choice on screen', () => {
    expect(tiles({})['Two want the same bid']!.value).toBe(2)
  })
  it('a dash while the count of a new choice is read, never the one of the choice before and never 0', () => {
    const t = tiles({ clash: null })
    expect([t['Two want the same bid']!.value, t['Bid changes, 7 days']!.value]).toEqual(['–', '–'])
    expect(t['Two want the same bid']!.hint).toBe('Not read yet')
    expect(tiles({ clash: null, clashError: 'HTTP 500' })['Two want the same bid']!.hint).toBe('Could not be read')
  })
  it('the page forgets the answer of the choice before as soon as it asks for another', () => {
    expect(readFileSync(join(__dirname, '../Bids.tsx'), 'utf8')).toMatch(/useRead<ClashAnswer>\([^\n]*\{ keep: false \}\)/)
  })
  it('what waits and what works alone: counted over the rules on the page; not read is a dash', () => {
    const t = tiles({ rules: [rule('a', 'AUTO'), rule('b', 'ASK', 4), rule('c', 'OFF')] })
    expect([t['Waiting for you']!.value, t['Rules that work alone']!.value]).toEqual([4, '1 of 3'])
    expect(tiles({ rules: null })['Waiting for you']).toMatchObject({ value: '–', hint: 'Not read yet' })
    expect(tiles({ rules: [] })['Waiting for you']!.onClick).toBeUndefined()
  })
  it('rules that could not be read are no "0, nothing waits"', () => {
    const t = tiles({ rules: null, rulesError: 'Access denied' })
    for (const w of ['Waiting for you', 'Rules that work alone']) expect(t[w]).toMatchObject({ value: '–', hint: 'Could not be read' })
  })
  it('the changes of the week: up and down, and a line by day', () => {
    expect(tiles({})['Bid changes, 7 days']).toMatchObject({ value: 7, hint: '4 down, 3 up', trend: { values: [0, 1, 0, 2, 0, 0, 4] } })
  })
  it('eBay alone: the two that nobody counts there are not drawn', () => {
    expect(Object.keys(tiles({ onlyEbay: true, clash: null }))).toEqual(['Waiting for you', 'Rules that work alone'])
  })
})

describe('the reads send the filter bar\'s lists', () => {
  const urls: string[] = []
  afterEach(() => { urls.length = 0; vi.unstubAllGlobals() })
  const stub = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return new Response(JSON.stringify(body), { status: 200 }) }))

  it('the rules read: the market and only the lists with a pick', async () => {
    stub({ market: 'IT', rules: [], totals: TOTALS })
    await fetchRules('IT', { portfolioIds: 'p1', campaignIds: 'c1,c2' })
    await fetchRules('all', null)
    const [filtered, plain] = urls.map((u) => new URL(u, 'http://x').searchParams)
    expect(Object.fromEntries(filtered)).toEqual({ market: 'IT', portfolioIds: 'p1', campaignIds: 'c1,c2' })
    expect([...plain.keys()]).toEqual([])
  })

  it('the Brain\'s Clashes tab: seven days, the market and the lists', async () => {
    stub({ mode: 'shadow', owned: [], days: [] })
    await fetchBrainDiff('IT', { adGroupIds: 'g1' })
    expect(Object.fromEntries(new URL(urls[0], 'http://x').searchParams)).toEqual({ days: '7', market: 'IT', adGroupIds: 'g1' })
  })
})
