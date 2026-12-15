import { describe, expect, it } from 'vitest'

import type { TodayAnswer, TodayVoidWindow } from '../today/todayModel'
import {
  BOOKING_LATER_DEFAULT, bookingsOf, decisionsByCard, leftWords, nightBars, nightLabel, nightsNote, nightsOf, nightsSummary, perSkuWords,
  readDecisions, ruleOutcomes, runRowView, sendKind, sendRows, sendsHeading, sendsOf, skuPicks, tally, watchOnly,
  type Bookings,
} from './runBoard'
import { batchRuns, readRunList, type RunRow, type SkuLine } from './runLogModel'

const TZ = 'Europe/Rome'
const NOW = Date.parse('2026-12-14T07:31:00Z')
const counts = (o: Partial<Record<string, number>> = {}) => ({ looked: 42, due: 16, proposed: 11, skipped: 0, capped: 2, inDraft: 2, belowMin: 1, units: 120, proposals: 5, ...o })

function run(o: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'r1', ruleId: 'rule-it', ruleName: 'IT', market: 'IT', kind: 'SCHEDULED', level: 'AUTO', runDay: '2026-12-14', status: 'DONE',
    counts: counts(), startedAt: '2026-12-14T01:00:00.000Z', finishedAt: '2026-12-14T01:00:40.000Z', proposals: [], ...o,
  }
}
const rows = (...raws: Record<string, unknown>[]): RunRow[] => {
  const r = readRunList(200, { runs: raws, next: null })
  if (!r.ok) throw new Error(r.message)
  return r.value.runs
}
const check = (code: string, pass: boolean | null, words = '') => ({ code, limit: 25000, value: 31240, pass, words, override: 'OWNER' })
const nine = (failing?: string) => Array.from({ length: 9 }, (_, i) => check(i === 0 && failing ? failing : `C${i}`, !(i === 0 && failing)))
function decision(o: Partial<Record<string, unknown>> = {}) {
  return {
    id: `d-${String(o.proposalId ?? 'x')}-${String(o.decidedBy ?? 'auto')}`, runId: 'r1', proposalId: 'p1', planRowId: null, ruleId: 'rule-it', level: 'AUTO', verdict: 'PASS',
    checks: nine(), held: 9, total: 9, words: 'Inside every limit', money: { estimateCents: 8640 }, decidedAt: '2026-12-14T01:00:30.000Z', decidedBy: 'auto', notes: null, ...o,
  }
}
const window = (o: Partial<TodayVoidWindow> = {}): TodayVoidWindow => ({
  planId: 'plan-1', carrier: 'UPS', mode: 'PARCEL', amountCents: 8640, bookedBy: 'AUTO', voidableUntil: '2026-12-15T01:14:00.000Z', msLeft: null, urgent: false, ...o,
})
const today = (voidWindows?: TodayVoidWindow[]) => ({ voidWindows, lastNight: null } as unknown as TodayAnswer)

const theRun = rows(run({
  proposals: [
    { id: 'p1', status: 'APPROVED', units: 120, fromLocationId: 'loc-main' },
    { id: 'p2', status: 'APPROVED', units: 40, fromLocationId: 'loc-main' },
    { id: 'p3', status: 'PENDING', units: 60, fromLocationId: 'loc-main' },
    { id: 'p4', status: 'SKIPPED', units: 36, fromLocationId: 'loc-main' },
    { id: 'p5', status: 'OBSERVED', units: 22, fromLocationId: 'loc-ric' },
  ],
}))
const decisions = (() => {
  const r = readDecisions(200, {
    decisions: [
      decision({ proposalId: 'p1', planRowId: 'plan-1' }),
      decision({ proposalId: 'p2', planRowId: 'plan-2', level: 'PROPOSE' }),
      decision({ proposalId: 'p2', planRowId: 'plan-2', decidedBy: 'anna@example.com', decidedAt: '2026-12-14T07:05:00.000Z' }),
      decision({ proposalId: 'p3', verdict: 'STOP', checks: nine('EUR_PER_SEND'), held: 8, words: 'UPS quote €312.40 over €250 a send' }),
      decision({ proposalId: 'p4', verdict: 'NEEDS_PERSON', checks: nine('AMAZON_FEE'), held: 8, words: 'Amazon prep €0.38 a unit on 36 helmets' }),
      { nope: true },
    ],
    next: null,
  })
  if (!r.ok) throw new Error(r.message)
  return r.value.decisions
})()
const byCard = decisionsByCard(decisions)
const [batch] = batchRuns(theRun)
const booked: Bookings = bookingsOf(today([window(), window({ planId: 'plan-2', mode: 'PALLET', amountCents: 14800, bookedBy: 'PERSON', voidableUntil: '2026-12-14T08:05:00.000Z' })]))
const codeOf = (id: string | null) => ({ 'loc-main': 'IT-MAIN', 'loc-ric': 'IT-RICCIONE' } as Record<string, string>)[id ?? ''] ?? null

describe('reads', () => {
  it('reads the decisions (planRowId = the plan), skips a bad row, refuses a bad answer in words', () => {
    expect(decisions).toHaveLength(5)
    expect(decisions[0]).toMatchObject({ proposalId: 'p1', planId: 'plan-1', verdict: 'PASS', estimateCents: 8640, held: 9, total: 9 })
    expect(readDecisions(403, { error: 'Forbidden' })).toEqual({ ok: false, message: 'Forbidden' })
    expect(readDecisions(200, { data: { decisions: [], next: 'c' } })).toEqual({ ok: true, value: { decisions: [], next: 'c' } })
  })
  it("a card's latest run decision and a person's later one", () => {
    expect(byCard.get('p2')?.auto?.level).toBe('PROPOSE')
    expect(byCard.get('p2')?.person?.decidedBy).toBe('anna@example.com')
    expect(byCard.get('p1')?.person).toBeNull()
  })
  it('bookings come only from Today\'s void windows; without FB-17 the server\'s reason is kept', () => {
    expect(booked.byPlan.size).toBe(2)
    expect(booked.later).toBe(BOOKING_LATER_DEFAULT)
    const later = bookingsOf({ lastNight: { comingLater: { booked: 'FB-17 books sends' } } } as unknown as TodayAnswer)
    expect(later).toMatchObject({ later: 'FB-17 books sends' })
    expect(later.byPlan.size).toBe(0)
    expect(bookingsOf(null).later).toBe(BOOKING_LATER_DEFAULT)
  })
})

describe('an open run: one line per send (F38)', () => {
  const sends = sendsOf(batch, byCard)
  const views = sendRows(sends, { codeOf, bookings: booked, now: NOW })

  it('booked first, then stopped, then watched', () => {
    expect(views.map((v) => v.decision)).toEqual(['Booked by Auto', 'Proposed · anna booked', 'Stopped', 'Stopped', 'Watched'])
    expect(views.map((v) => v.title)).toEqual([
      'IT-MAIN → Amazon IT · 120 u', 'IT-MAIN → Amazon IT · 40 u', 'IT-MAIN → Amazon IT · 60 u', 'IT-MAIN → Amazon IT · 36 u', 'IT-RICCIONE → Amazon IT · 22 u',
    ])
  })
  it('a booked send: its €, its plan and the void window left', () => {
    expect(views[0]).toMatchObject({ tone: 'success', money: '€86.40', planId: 'plan-1', heldWords: '9 of 9 held', chips: [], void: { kind: 'text', words: 'void open · 17 h 43 min' } })
    expect(views[1]).toMatchObject({ tone: 'info', money: '€148', void: { kind: 'text', words: 'void open · 34 min' } })
  })
  it('a stopped send: the limit that did not hold, €0, "Needs you" opens its exception while it waits', () => {
    expect(views[2]).toMatchObject({ tone: 'danger', why: 'UPS quote €312.40 over €250 a send', money: '€0', heldWords: '8 of 9 held', void: { kind: 'needsYou', proposalId: 'p3' } })
    expect(views[2].chips).toEqual([{ code: 'EUR_PER_SEND', label: '€ per send', state: 'fail' }])
    expect(views[3]).toMatchObject({ tone: 'warning', void: { kind: 'text', words: 'Skipped' } })
    expect(views[3].chips[0].label).toBe('Fee €0')
  })
  it('a watched send: not checked, no money', () => {
    expect(views[4]).toMatchObject({ tone: 'neutral', why: 'Would send 22 u · rule on Watch', notChecked: 'not checked (Watch)', money: '—' })
  })
  it('without a booking in any read, Auto\'s pass says so and holds € and void with why', () => {
    const none = bookingsOf(today([]))
    const v = sendRows(sendsOf(batch, byCard), { codeOf, bookings: none, now: NOW })
    expect(v[0]).toMatchObject({ decision: 'Inside limits · Auto', money: '—', moneyHeld: `Coming later: ${BOOKING_LATER_DEFAULT}`, void: { kind: 'text', words: '—', held: `Coming later: ${BOOKING_LATER_DEFAULT}` } })
    expect(v[1]).toMatchObject({ decision: 'Proposed · approved', moneyHeld: `Coming later: ${BOOKING_LATER_DEFAULT}` })
    expect(sendKind(sendsOf(batch, byCard)[0], none)).toBe('INSIDE')
  })
  it('the detail read adds the plan when the list had none', () => {
    const detailRuns = rows(run({ proposals: [{ id: 'p5', status: 'OBSERVED', units: 22, skus: 1, fromLocationId: 'loc-ric', planId: 'plan-9' }] }))
    const s = sendsOf(batch, byCard, detailRuns).find((x) => x.proposal.id === 'p5')!
    expect(s.planId).toBe('plan-9')
    expect(sendRows([s], { codeOf, bookings: booked, now: NOW })[0].why).toBe('Would send 22 u of 1 SKU · rule on Watch')
  })
  it('words around the sends', () => {
    expect(sendsHeading(5)).toBe('5 sends decided · stored numbers kept 90 days')
    expect(sendsHeading(0)).toBe('No send decided · stored numbers kept 90 days')
    expect(perSkuWords(batch.counts, false)).toBe('Per SKU: 42 looked · 16 due · 11 sent · 2 capped by max a SKU · 1 under min · 2 in a draft.')
    expect(perSkuWords({ ...batch.counts, capped: 0, belowMin: 0, inDraft: 0 }, true)).toBe('Per SKU: 42 looked · 16 due · 11 would send.')
    expect(perSkuWords(null, false)).toBe('Per SKU: nothing looked at.')
    expect([leftWords(30_000), leftWords(34 * 60_000), leftWords((17 * 60 + 43) * 60_000)]).toEqual(['under a minute', '34 min', '17 h 43 min'])
    expect(ruleOutcomes(rows(run({ status: 'SKIPPED', skipReason: 'data not fresh', ruleName: 'DE' })))).toEqual(['DE: skipped — data not fresh'])
  })
  it('the SKUs named for their stored waterfall: sent, watched or capped, up to 3', () => {
    const line = (id: string, decision: string) => ({ id, sku: id, decision } as SkuLine)
    expect(skuPicks([line('a', 'OK'), line('b', 'PROPOSE'), line('c', 'CAPPED'), line('d', 'OBSERVE'), line('e', 'PROPOSE')]).map((l) => l.id)).toEqual(['b', 'c', 'd'])
  })
})

describe('a run time\'s row', () => {
  it('Booked n · €, stopped for you, watched (F38 14 Dec)', () => {
    const v = runRowView(batch, sendsOf(batch, byCard), booked, TZ)
    expect(v).toMatchObject({ when: '14 Dec 02:00', kind: 'Nightly', statusWords: 'Done', tone: 'success', looked: '42', booked: { words: '2 · €234.40', held: null }, stopped: '2', watched: '1' })
    expect(v.voided).toEqual({ words: '0', held: null })
  })
  it('a booking no read carries yet is "—" with why, never 0', () => {
    const v = runRowView(batch, sendsOf(batch, byCard), bookingsOf(today([])), TZ)
    expect(v.booked).toEqual({ words: '—', held: `Coming later: ${BOOKING_LATER_DEFAULT}` })
  })
  it('decisions not read: Booked and Stopped for you are "—"', () => {
    const v = runRowView(batch, sendsOf(batch, new Map()), booked, TZ, 'not read')
    expect(v).toMatchObject({ booked: { words: '—', held: 'not read' }, stopped: '—' })
  })
  it('a watch-only run: Watched, "0 (would 2)", watched "—" (F38 10 Dec)', () => {
    const [b] = batchRuns(rows(run({ id: 'm', kind: 'MANUAL', level: 'OBSERVE', startedBy: 'me@example.com', proposals: [{ id: 'w1', status: 'OBSERVED', units: 4 }, { id: 'w2', status: 'OBSERVED', units: 6 }] })))
    expect(watchOnly(b)).toBe(true)
    expect(runRowView(b, sendsOf(b, byCard), booked, TZ)).toMatchObject({ kind: 'Manual · watch only', statusWords: 'Watched', tone: 'info', booked: { words: '0 (would 2)' }, watched: '—' })
  })
  it('a skipped run', () => {
    const [b] = batchRuns(rows(run({ status: 'SKIPPED', counts: {}, skipReason: 'data not fresh' })))
    expect(runRowView(b, [], booked, TZ)).toMatchObject({ statusWords: 'Skipped', tone: 'warning', looked: '0', booked: { words: '0' }, stopped: '0', watched: '0' })
  })
})

describe('the booking each send carries (FB-17d)', () => {
  const booking = (o: Record<string, unknown>) => ({ planId: 'plan-1', booked: true, bookedBy: 'AUTO', person: null, mode: 'PARCEL', amountCents: 8640, voidableUntil: '2026-12-13T08:00:00.000Z', voided: false, refundCents: null, ...o })
  const list = rows(run({
    proposals: [
      { id: 'p1', status: 'APPROVED', units: 120, planId: 'plan-1', booking: booking({}) },
      { id: 'p2', status: 'APPROVED', units: 40, planId: 'plan-2', booking: booking({ planId: 'plan-2', voided: true, refundCents: 5000, amountCents: 5000 }) },
      { id: 'p6', status: 'APPROVED', units: 10, planId: null, booking: null },
    ],
  }))
  const b = bookingsOf(today([]), list)
  const nights = nightsOf(list, byCard, '2026-12-14', 30)
  it('a closed window and a void are drawn; a send with no plan is simply not booked', () => {
    const [bt] = batchRuns(list)
    expect(runRowView(bt, sendsOf(bt, byCard), b, TZ)).toMatchObject({ booked: { words: '2 · €86.40', held: null }, voided: { words: '1 · €50', held: null } })
    const v = sendRows(sendsOf(bt, byCard), { codeOf, bookings: b, now: NOW })
    expect(v.map((x) => x.void)).toEqual([{ kind: 'text', words: 'void closed' }, { kind: 'text', words: 'voided · €50 back' }, { kind: 'text', words: '—' }])
  })
  it('the nights: spent without the voided €, its own bar part, no "coming later" line', () => {
    expect(nightBars(nights, b)[29].parts).toMatchObject({ parcels: 86.4, pallets: 0, voided: 50 })
    expect(nightsSummary(nights, b)).toMatchObject({ autoSends: 2, spent: '€86.40', voided: '€50' })
    const none = rows(run({ proposals: [{ id: 'p1', status: 'APPROVED', units: 120, planId: null, booking: null }] }))
    expect(nightsSummary(nightsOf(none, byCard, '2026-12-14', 30), bookingsOf(today([]), none))).toMatchObject({ autoSends: 0, spent: '€0' })
    expect(nightsNote(nights, b)).toMatch(/^Voided = /)
  })
})

describe('the 30 nights', () => {
  const list = rows(
    ...theRun.map((r) => ({ ...r }) as unknown as Record<string, unknown>),
    run({ id: 's', runDay: '2026-12-13', startedAt: '2026-12-13T01:00:00.000Z', status: 'SKIPPED', counts: {}, skipReason: 'data not fresh' }),
  )
  const nights = nightsOf(list, byCard, '2026-12-14', 30)
  const bars = nightBars(nights, booked)
  it('one bar a night, oldest first; € parcels and pallets from the bookings', () => {
    expect(bars).toHaveLength(30)
    expect(bars[29]).toMatchObject({ id: '2026-12-14', value: 234.4, parts: { parcels: 86.4, pallets: 148, voided: 0, runSkipped: 0 } })
    expect(bars[29].label).toBe('14 Dec · 2 sends booked €234.40 · 2 stopped for you · 1 watched')
  })
  it('a skipped night: a short red stub and why', () => {
    expect(bars[28].parts?.runSkipped).toBeGreaterThan(0)
    expect(bars[28].label).toBe('13 Dec: run skipped, data not fresh')
    expect(nightLabel(nights[0], booked)).toMatch(/: no run$/)
  })
  it('the summary', () => {
    expect(nightsSummary(nights, booked)).toEqual({ ran: 1, skipped: 1, failed: 0, autoSends: 1, spent: '€234.40', voided: '€0', stopped: 2, decided: 1 })
    expect(nightsSummary(nights, bookingsOf(today([]))).spent).toBe('€ —')
    expect(tally(nights[29].sends, booked)).toMatchObject({ booked: 2, bookedCents: 23440, unknown: 0, stopped: 2, watched: 1 })
  })
})
