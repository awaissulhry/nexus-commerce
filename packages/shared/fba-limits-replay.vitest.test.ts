/**
 * FBA v3 FB-12 — the limits replay (F33): each stored send checked again with proposed limits, the € per Rome month
 * carried night by night, stops counted by code, a missing fact NEEDS_PERSON, the stored rows never changed.
 */
import { describe, expect, it } from 'vitest'
import { FBA_AUTO_LIMIT_DEFAULTS, checkFbaLimits, type FbaLimitFacts, type FbaLimitSend } from './fba-limits.js'
import { fbaReplaySendOf, fbaReplayWords, replayFbaLimits, type FbaReplaySend } from './fba-limits-replay.js'

const L = { ...FBA_AUTO_LIMIT_DEFAULTS }
const FACTS: FbaLimitFacts = { amazonFeeCents: 0, dataAgeHours: 2, capacity: { fits: true } }
const sendOf = (estimateCents: number | null, extra: Partial<FbaLimitSend> = {}): FbaLimitSend => ({
  units: 100, estimateCents, boxes: 5, pallets: 0, skus: [{ sku: 'A', units: 60, ownDaysAfter: 30 }, { sku: 'B', units: 40, ownDaysAfter: null }], ...extra,
})
let n = 0
const s = (day: string, estimateCents: number | null, extra: Partial<FbaReplaySend> = {}): FbaReplaySend => ({
  decisionId: `d${++n}`, proposalId: `p${n}`, ruleId: 'r1', day, send: sendOf(estimateCents), facts: FACTS, ...extra,
})

describe('replayFbaLimits', () => {
  it('a verdict per send; every night of the window is answered, oldest first', () => {
    const r = replayFbaLimits([s('2026-12-02', 30_000), s('2026-12-01', 8_000)], L, { from: '2026-12-01', to: '2026-12-03' })
    expect(r.nights.map((x) => x.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(r.nights[0].sends[0]).toMatchObject({ verdict: 'PASS', estimateCents: 8_000, stopCodes: [], openCodes: [] })
    expect(r.nights[1].sends[0]).toMatchObject({ verdict: 'STOP', estimateCents: 30_000, stopCodes: ['EUR_PER_SEND'] })
    expect(r.nights[2].sends).toEqual([])
    expect(r).toMatchObject({ wouldGo: { sends: 1, cents: 8_000 }, wouldStop: { sends: 1, byCode: { EUR_PER_SEND: 1 } }, unknown: 0, largestSendCents: 30_000 })
  })

  it('carries € per Rome month: a send over what is left stops; a new month starts at 0; earlier sends warm it up', () => {
    const limits = { ...L, monthEurCents: 50_000 }
    const r = replayFbaLimits([
      s('2026-11-10', 20_000), // before the window: counts only towards November
      s('2026-11-29', 20_000), s('2026-11-30', 20_000), // 40 000 → 60 000 > 50 000: stops
      s('2026-12-01', 20_000),
    ], limits, { from: '2026-11-29', to: '2026-12-01' })
    expect(r.nights.flatMap((x) => x.sends.map((y) => y.verdict))).toEqual(['PASS', 'STOP', 'PASS'])
    expect(r.nights[1].sends[0].stopCodes).toEqual(['EUR_PER_MONTH'])
    expect(r.monthMaxCents).toEqual({ '2026-11': 40_000, '2026-12': 20_000 })
    expect(r.monthUsedCents).toBe(20_000)
    expect(r.wouldGo).toEqual({ sends: 2, cents: 40_000 })
    expect(r.words).toBe('2 sends would have gone by themselves (€400, under €500 in every month) · 1 would have stopped for you: 1 over € per month.')
  })

  it('counts stops by code, keeps the rule lower, and a missing fact is NEEDS_PERSON (unknown)', () => {
    const r = replayFbaLimits([
      s('2026-12-01', 8_000, { facts: { ...FACTS, amazonFeeCents: 1_368 } }),
      s('2026-12-01', 8_000, { facts: { ...FACTS, amazonFeeCents: 50, capacity: { fits: false } } }),
      s('2026-12-01', 8_000, { ruleLimits: { sendEurCents: 5_000 } }),
      s('2026-12-01', null),
    ], L, { from: '2026-12-01', to: '2026-12-01' })
    expect(r.wouldStop).toEqual({ sends: 3, byCode: { AMAZON_FEE: 2, CAPACITY: 1, EUR_PER_SEND: 1 } })
    expect(r.unknown).toBe(1)
    expect(r.nights[0].sends[3]).toMatchObject({ verdict: 'NEEDS_PERSON', estimateCents: null, openCodes: ['EUR_PER_SEND', 'EUR_PER_MONTH'] })
    expect(r.words).toContain('3 would have stopped for you: 2 Amazon fee, 1 capacity, 1 over € per send')
    expect(r.words).toContain('1 send a person would decide')
  })

  it('writes nothing: the sends and the limits given are left as they were', () => {
    const sends = [s('2026-12-01', 8_000), s('2026-12-01', 30_000)]
    const before = JSON.stringify(sends)
    const limits = Object.freeze({ ...L })
    replayFbaLimits(Object.freeze(sends.map((x) => Object.freeze(x))), limits, { from: '2026-12-01', to: '2026-12-01' })
    expect(JSON.stringify(sends)).toBe(before)
  })
})

describe('fbaReplaySendOf', () => {
  it('a stored decision checked again with the same limits gives the same verdict and codes', () => {
    const cases: Array<[FbaLimitSend, FbaLimitFacts]> = [
      [sendOf(8_000), FACTS],
      [sendOf(30_000, { skus: [{ sku: 'BIG', units: 130, ownDaysAfter: 3 }] }), { ...FACTS, amazonFeeCents: 10, exceptions: [{ code: 'NO_FNSKU', words: 'no FNSKU' }] }],
      [sendOf(null, { boxes: null, pallets: 1, skus: [{ sku: 'A', units: 10 }] }), {}],
      [sendOf(8_000, { pallets: 3 }), { ...FACTS, dataAgeHours: 9, capacity: { fits: false } }],
    ]
    for (const [send, facts] of cases) {
      const live = checkFbaLimits(send, L, 10_000, facts)
      const stored = { checks: live.checks, money: { estimateCents: send.estimateCents ?? null, monthToDateCents: 10_000, feeCents: facts.amazonFeeCents ?? null } }
      const again = fbaReplaySendOf(stored)
      const replayed = checkFbaLimits(again.send, L, 10_000, again.facts)
      expect(replayed.verdict).toBe(live.verdict)
      expect(replayed.checks.map((c) => [c.code, c.pass])).toEqual(live.checks.map((c) => [c.code, c.pass]))
    }
  })

  it('a decision stored with two capacity lines (held, then not known) replays as not known, never PASS', () => {
    const live = checkFbaLimits(sendOf(8_000), L, 0, FACTS)
    const checks = [...live.checks, { code: 'CAPACITY', limit: null, value: null, pass: null, words: 'typed 40 d ago', override: 'ROLE' }]
    const again = fbaReplaySendOf({ checks, money: { estimateCents: 8_000, feeCents: 0 } })
    expect(live.verdict).toBe('PASS')
    expect(checkFbaLimits(again.send, L, 0, again.facts).verdict).toBe('NEEDS_PERSON')
  })

  it('a decision with no checks is all unknown: NEEDS_PERSON, never PASS', () => {
    const again = fbaReplaySendOf({ checks: null, money: null })
    expect(checkFbaLimits(again.send, L, 0, again.facts).verdict).toBe('NEEDS_PERSON')
  })

  it('words for nothing stopped', () => {
    expect(fbaReplayWords({ wouldGo: { sends: 0, cents: 0 }, wouldStop: { sends: 0, byCode: {} }, unknown: 0, monthMaxCents: {} }, L))
      .toBe('0 sends would have gone by themselves (€0, under €1,500 in every month).')
  })
})
