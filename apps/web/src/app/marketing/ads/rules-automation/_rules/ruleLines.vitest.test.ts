import { describe, expect, it } from 'vitest'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import { changesCell, helpedCell, inMarkets, modeNote, modesSaid, placesOf, prioritiesFor, wayToAuto } from './ruleLines'
import { ebayModeBody, ebayRow, ebaySays, setsABid, type EbayRule } from './ebayRules'

const row = (id: string, over: Partial<BidRuleRow> = {}): BidRuleRow => ({
  id, kind: 'rule', name: id, sentence: '', market: null, priority: 100, madeAt: '2026-01-01T00:00:00Z',
  mode: { set: 'ASK', acts: 'ASK', heldBy: null, also: [], autoLocked: null },
  scope: { portfolios: [], campaigns: [], adGroups: [], all: false, product: null, counts: { portfolios: 0, campaigns: 21, adGroups: 0 } },
  changed7d: { portfolios: [], campaigns: [], adGroups: [], bids: 0, keywords: 0 }, last7d: { runs: 0, asks: 0, applied: 0, written: 0, brainInputs: 0, refused: 0 },
  waiting: 0, lastRunAt: null, nextRunAt: null, effect: null, archived: false, ...over,
})

describe('the order of the rules', () => {
  const rows = [row('new', { madeAt: '2026-03-01' }), row('first', { priority: 10 }), row('old', { madeAt: '2026-02-01' }), row('gone', { archived: true }), row('brain', { kind: 'brain' })]
  it('is the engine\'s: the lower number, then the older rule; the Brain and archived rules have no place', () => {
    expect([...placesOf(rows)]).toEqual([['first', 1], ['old', 2], ['new', 3]])
  })
  it('a new order changes as few numbers as it can', () => {
    expect([...prioritiesFor(['first', 'old', 'new'], rows)]).toEqual([])
    expect([...prioritiesFor(['first', 'new', 'old'], rows)]).toEqual([['old', 101]])
    expect([...prioritiesFor(['new', 'first', 'old'], rows)]).toEqual([['first', 101], ['old', 102]])
  })
  it('no room under 999: every rule gets a new number, still in order', () => {
    const top = [row('a', { priority: 999, madeAt: '2026-01-01' }), row('b', { priority: 999, madeAt: '2026-01-02' })]
    expect([...prioritiesFor(['b', 'a'], top)]).toEqual([['b', 10], ['a', 20]])
  })
})

describe('the small line under the mode', () => {
  it('less than what is set, with why', () => {
    const r = row('r', { mode: { set: 'AUTO', acts: 'ASK', heldBy: { kind: 'dial', label: 'Account: Ask me', reason: 'Every change waits for you.' }, also: [], autoLocked: null } })
    expect(modeNote(r)).toEqual({ text: 'Now only Ask me', why: 'Every change waits for you.', less: true })
    // A rule that was made to ask does so on Watch too: more than what is set, so never "only".
    expect(modeNote({ ...r, mode: { ...r.mode, set: 'WATCH', acts: 'ASK' } })?.text).toBe('It asks you too')
    expect(modeNote({ ...r, mode: { ...r.mode, acts: 'OFF' } })?.text).toBe('Now it does nothing')
  })
  it('a part that is held; nothing when nothing holds it', () => {
    expect(modeNote(row('r', { mode: { set: 'ASK', acts: 'ASK', heldBy: null, also: [{ kind: 'brain', label: '5 brain campaigns', reason: 'The brain sets them.' }], autoLocked: null } }))).toMatchObject({ text: 'Brain in 5 of 21', less: false })
    expect(modeNote(row('r'))).toBeNull()
  })
})

describe('the numbers', () => {
  it('changes: refused before asked', () => {
    expect(changesCell(row('r', { changed7d: { portfolios: [], campaigns: [], adGroups: [], bids: 22, keywords: 20 }, last7d: { runs: 7, asks: 4, applied: 0, written: 22, brainInputs: 0, refused: 2 } }))).toMatchObject({ n: 22, under: '2 refused', bad: true })
    expect(changesCell(row('r', { last7d: { runs: 7, asks: 4, applied: 0, written: 0, brainInputs: 0, refused: 0 } }))).toMatchObject({ n: 0, under: '4 asked', bad: false })
  })
  it('did it help: ACoS, else orders, else not known', () => {
    const side = (acosPct: number | null, orders: number) => ({ clicks: 1, orders, acosPct })
    const effect = (a: ReturnType<typeof side>, b: ReturnType<typeof side>) => ({ window: { settledThrough: '2026-01-01' }, keywords: 3, tooEarly: 0, days: 9, currency: 'EUR', before: a, after: b })
    expect(helpedCell(row('r', { effect: effect(side(37.6, 3), side(28.9, 3)) }))).toEqual({ what: 'acos', from: 38, to: 29, by: -9, good: true })
    expect(helpedCell(row('r', { effect: effect(side(null, 0), side(20, 2)) }))).toMatchObject({ what: 'orders', from: 0, to: 2, good: true })
    expect(helpedCell(row('r'))).toBeNull()
  })
  it('the tile and the way to Auto', () => {
    const at = (m: BidRuleRow['mode']['set']) => row(m, { mode: { set: m, acts: m, heldBy: null, also: [], autoLocked: null } })
    expect(modesSaid([at('ASK'), at('ASK'), at('OFF'), at('AUTO')])).toBe('2 ask you, 1 is off')
    expect(wayToAuto(row('r', { autoWay: { days: [9, 14], checks: [9, 10], finds: [1, 1] } }))).toEqual({ pct: 64, words: '9 of 14 days, 9 of 10 checks, 1 of 1 find' })
    expect(wayToAuto(row('r', { autoWay: { days: [14, 14], checks: [10, 10], finds: [1, 1] } }))).toBeNull()
  })
  it('the chosen markets keep the Brain and the rules of every market', () => {
    expect([row('a', { market: 'IT' }), row('b', { market: 'FR' }), row('c'), row('brain', { kind: 'brain', market: 'FR' })].filter((r) => inMarkets(r, ['IT', 'DE'])).map((r) => r.id)).toEqual(['a', 'c', 'brain'])
  })
})

describe('an eBay rule in the same list', () => {
  const rule: EbayRule = { id: 'e1', name: 'Too expensive', enabled: true, mode: 'AUTOPILOT', marketplace: 'EBAY_IT', scope: { campaignIds: ['c1', 'c2'] }, trigger: { scope: 'CPC_KEYWORD', all: [{ metric: 'acos_pct', windowDays: 14, op: 'gt', threshold: 30 }, { metric: 'clicks', windowDays: 14, op: 'gte', threshold: 8 }] }, action: { type: 'bid_down_keyword', bidDeltaPct: -15 }, cooldownHours: 24, lastEvaluatedAt: null }
  it('says what it does in plain words', () => {
    expect(ebaySays(rule)).toBe('ACoS over 30% and 8 clicks in 14 days: lower the keyword bid by 15%')
    expect(ebaySays({ ...rule, trigger: { scope: 'CPS_AD', all: [{ metric: 'rate_minus_breakeven', windowDays: 30, op: 'gt', threshold: 0 }] }, action: { type: 'set_rate_to_breakeven_factor', factor: 1 } })).toBe('Rate over what the listing earns in 30 days: set the rate to break-even')
    expect([setsABid(rule), setsABid({ ...rule, action: { type: 'pause_ad' } })]).toEqual([true, false])
  })
  it('acts no higher than the switch of eBay', () => {
    expect(ebayRow(rule, 2, { globalMode: 'AUTO' })).toMatchObject({ id: 'ebay:e1', market: 'IT', waiting: 2, mode: { set: 'AUTO', acts: 'AUTO', heldBy: null } })
    expect(ebayRow(rule, 0, { globalMode: 'SUGGEST' }).mode).toMatchObject({ set: 'AUTO', acts: 'ASK', heldBy: { label: 'eBay: Ask me' } })
    expect(ebayRow(rule, 0, { globalMode: 'AUTO', halted: true }).mode.acts).toBe('OFF')
    expect(ebayRow(rule, 0, { globalMode: 'AUTO', held: ['IT'] }).mode).toMatchObject({ set: 'AUTO', acts: 'OFF', heldBy: { kind: 'stopped', label: 'Italy stopped' } }); expect(ebayRow(rule, 0, { globalMode: 'AUTO', held: ['DE'] }).mode.acts).toBe('AUTO')
    expect(ebayRow({ ...rule, marketplace: null }, 0, { globalMode: 'AUTO', held: ['IT'] }).mode.acts).toBe('AUTO')
    expect(ebayRow({ ...rule, enabled: false }, 0, { globalMode: 'OFF' }).mode).toMatchObject({ set: 'OFF', acts: 'OFF', heldBy: null })
  })
  it('a step is what the route of eBay takes', () => {
    expect([ebayModeBody('OFF'), ebayModeBody('ASK'), ebayModeBody('AUTO')]).toEqual([{ enabled: false }, { enabled: true, mode: 'PROPOSE' }, { enabled: true, mode: 'AUTOPILOT' }])
  })
})
