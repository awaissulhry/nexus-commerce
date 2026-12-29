/** The page never says by itself if the helpers change real budgets: every word of it comes from the state the server tells. */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { AdsMonthEngineState, AdsNextLook, AdsNextLookMarket } from '@nexus/shared/ads-month'
import { countLook, lookParts, daysWords, ENGINE, marketSays, nothingToDo } from './engine'

const line = (does: AdsNextLookMarket['lines'][number]['does'], id: string = does) => ({ id, name: id, spendCents: 1, budgetCents: 1_000, nextCents: 900, does, why: null })
const market = (x: Partial<AdsNextLookMarket> = {}): AdsNextLookMarket => ({ place: 'amazon-IT', name: 'Italy', currency: 'EUR', acts: true, paceOn: true, todayCents: 4_000, leftCents: 20_000, daysLeft: 5, stops: 0, givesBack: 0, noWrite: null, lines: [], ...x } as AdsNextLookMarket)

describe('what the helpers may do now', () => {
  it('only "on" says that they work for real; every other state says what does not happen', () => {
    expect(ENGINE.on[0]).toBe('Works for real'); expect(ENGINE.on[1]).toMatch(/at Amazon/)
    for (const s of ['ask', 'test', 'watch', 'stopped', 'off', 'unknown'] as AdsMonthEngineState[]) { expect(ENGINE[s][0]).not.toMatch(/for real/); expect(ENGINE[s][2]).not.toBe('positive') }
    expect(ENGINE.test[1]).toMatch(/Nothing goes to Amazon/)
  })
  it('the parts of the page take these words from the state, and write none of their own', () => {
    const here = fileURLToPath(new URL('../_month/', import.meta.url)), src = readdirSync(here).map((f) => readFileSync(here + f, 'utf8')).join('\n')
    expect(src).toMatch(/ENGINE\[m\.engine\.state\]/); expect(src).not.toMatch(/dry.?run/i); expect(src).not.toContain('Works for real')
  })
  it('says how many full days it counts', () => {
    expect(daysWords({ done: 23, days: 31 }, '14:00')).toBe('Day 24 of 31. 23 full days are counted, a day is a UTC day. Last look 14:00.')
    expect(daysWords({ done: 0, days: 31 }, null)).toBe('Day 1 of 31. No day is over yet, a day is a UTC day.'); expect(daysWords({ done: 1, days: 31 }, null)).toContain('1 full day is counted')
  })
})

describe('the next look', () => {
  it('counts only the markets that are looked at', () => {
    const look: AdsNextLook = { markets: [market({ lines: [line('down'), line('down', 'b'), line('up'), line('refused')] as never }), market({ place: 'amazon-DE', stops: 3, lines: [line('down')] as never })] }
    expect(countLook(look, new Set(['amazon-IT']))).toEqual({ down: 2, up: 1, refused: 1, stops: 0, back: 0, pauses: 0 }); expect(countLook(look, new Set(['amazon-IT', 'amazon-DE'])).stops).toBe(1); expect(nothingToDo(countLook(look, new Set()))).toBe(true)
  })
  it('campaigns that are paused at the limit are counted, and are something to do', () => {
    const c = countLook({ markets: [market({ pauses: 2, lines: [] }), market({ place: 'amazon-DE', pauses: 1, lines: [] })] }, new Set(['amazon-IT', 'amazon-DE'])); expect([c.pauses, nothingToDo(c)]).toEqual([3, false])
  })
  it('the line says only what there is', () => {
    const c = { down: 0, up: 0, refused: 0, stops: 0, back: 0, pauses: 0 }; expect(lookParts(c)).toEqual([])
    expect(lookParts({ ...c, down: 3, up: 1, stops: 1, pauses: 2 })).toEqual([[3, 'budgets go down'], [1, 'goes up'], [1, 'market stops'], [2, 'campaigns will be paused']]); expect(lookParts({ ...c, up: 2, pauses: 1, back: 1 })).toEqual([[2, 'budgets go up'], [1, 'campaign will be paused'], [1, 'market gets its bids back']])
  })
  it('one sentence for a market', () => {
    expect(marketSays(market(), 'Italy', 'AMAZON', 24_000)).toBe('Amazon Italy would go €240 over. €200 are left for 5 days: €40 a day for all campaigns.')
    expect(marketSays(market({ acts: false }), 'Italy', 'AMAZON', -5)).toMatch(/^Amazon Italy fits/); expect(marketSays(market({ paceOn: false }), 'Italy', 'AMAZON', 1)).toMatch(/is Off for Amazon Italy/); expect(marketSays(null, 'Germany', 'EBAY', null)).toMatch(/not on eBay/); expect(marketSays(market({ noWrite: 'only read' }), 'Spain', 'AMAZON', 1)).toMatch(/may only read/)
  })
})
