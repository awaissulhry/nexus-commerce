import { describe, expect, it } from 'vitest'

import {
  addDay, batchOf, batchOfDay, batchRuns, dataWords, dayBars, daysSummary, readRunDetail, readRunList, resultWords,
  ruleLineWords, runNowHeld, runNowNotice, runRowView, runTime, runsCsv, skuLineView, todayIn, whyLine, whyView, type RunRow,
} from './runLogModel'

const TZ = 'Europe/Rome'
const counts = (o: Partial<Record<string, number>> = {}) => ({ looked: 5, due: 2, proposed: 2, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 14, proposals: 1, ...o })

function run(o: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'r1', ruleId: 'rule1', ruleName: 'GALE jackets → Amazon DE', market: 'DE', kind: 'SCHEDULED', level: 'PROPOSE', runDay: '2026-12-13',
    status: 'DONE', skipReason: null, counts: counts(), dataAges: { fbaStockHours: 1, staleHours: 26, fbaStockFailed: false, salesOk: true, salesDay: '2026-12-12', amazonAccountOk: true },
    startedBy: null, startedAt: '2026-12-13T05:30:00.000Z', finishedAt: '2026-12-13T05:30:02.100Z', durationMs: 2100, error: null,
    proposals: [{ id: 'p1', status: 'PENDING', units: 14, fromLocationId: 'loc1' }], ...o,
  }
}
const rows = (...raws: Record<string, unknown>[]): RunRow[] => {
  const r = readRunList(200, { runs: raws, next: null })
  if (!r.ok) throw new Error(r.message)
  return r.value.runs
}

describe('reads', () => {
  it('reads a list and refuses a bad answer in words', () => {
    const list = readRunList(200, { runs: [run(), { nope: 1 }], next: 'r9' })
    expect(list.ok && list.value.runs.map((r) => r.id)).toEqual(['r1'])
    expect(list.ok && list.value.next).toBe('r9')
    expect(readRunList(403, { error: 'Forbidden' })).toEqual({ ok: false, message: 'Forbidden' })
    expect(readRunList(0, null)).toEqual({ ok: false, message: 'No answer from the server.' })
  })
  it('a skipped run with empty counts has no counts (not zeros)', () => {
    expect(rows(run({ status: 'SKIPPED', counts: {} }))[0].counts).toBeNull()
  })
  it('reads a run with its SKU lines and settings', () => {
    const d = readRunDetail(200, { run: { ...run(), settings: { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 } }, skus: [{ id: 's1', sku: 'A', band: 'HIGH', cover: 6, need: 10, ours: 6, decision: 'PROPOSE', steps: ['x'] }], next: null })
    expect(d.ok && d.value.skus[0]).toMatchObject({ id: 's1', runId: 'r1', band: 'HIGH', ours: 6 })
    expect(d.ok && d.value.settings?.targetCoverDays).toBe(35)
  })
})

describe('batches', () => {
  const list = rows(
    run({ id: 'a', ruleName: 'IT · every brand', proposals: [{ id: 'p1', status: 'PENDING', units: 204 }] }),
    run({ id: 'b', ruleName: 'DE · GALE', proposals: [{ id: 'p2', status: 'PENDING', units: 72 }] }),
    run({ id: 'c', level: 'OBSERVE', ruleName: 'FR · MOSS', proposals: [{ id: 'p3', status: 'OBSERVED', units: 22 }] }),
    run({ id: 'd', runDay: '2026-12-12', startedAt: '2026-12-12T05:30:00.000Z', status: 'SKIPPED', counts: {}, skipReason: 'FBA stock read 7 h old (limit 6 h)', proposals: [] }),
    run({ id: 'e', runDay: '2026-12-11', kind: 'MANUAL', startedBy: 'me@x.it', startedAt: '2026-12-11T14:12:00.000Z', proposals: [] }),
  )
  const batches = batchRuns(list)

  it('groups rule runs of one minute, kind and person into one run time, newest first', () => {
    expect(batches.map((b) => b.runIds)).toEqual([['a', 'b', 'c'], ['d'], ['e']])
    expect(batches[0].counts.looked).toBe(15)
    expect(batchOf(batches, 'b')?.id).toBe('a')
    expect(batchOfDay(batches, '2026-12-12')?.id).toBe('d')
  })
  it('says the result in the board words', () => {
    expect(resultWords(batches[0])).toBe('204 + 72 u · 2 cards + 1 observe')
    expect(resultWords(batches[1])).toBe('FBA stock read 7 h old (limit 6 h)')
    expect(resultWords(batches[2])).toBe('Nothing to send')
  })
  it('a row: time in the zone, kind, status, counts', () => {
    const v = runRowView(batches[2], TZ, 'me@x.it')
    expect(v).toMatchObject({ when: '11 Dec 15:12', kind: 'Manual · you', statusWords: 'Done', tone: 'success' })
    expect(runRowView(batches[1], TZ).counts).toBeNull()
    expect(runRowView(batches[1], TZ)).toMatchObject({ statusWords: 'Skipped', tone: 'warning' })
    expect(runRowView({ ...batches[1], status: 'FAILED' }, TZ).tone).toBe('danger')
  })
  it('rule lines and the data the run used', () => {
    expect(ruleLineWords(batches[0].runs[0])).toBe('2 SKUs, 14 u proposed')
    expect(ruleLineWords(batches[0].runs[2])).toBe('would propose 2 SKUs, 14 u · nothing to approve')
    expect(ruleLineWords(batches[1].runs[0])).toBe('Skipped — FBA stock read 7 h old (limit 6 h)')
    expect(ruleLineWords(rows(run({ counts: counts({ proposed: 0, due: 0, capped: 1 }) }))[0])).toBe('Looked at 5 SKUs · none due · 1 capped')
    expect(dataWords(batches[0].runs[0])).toBe('Took 2.1 s · FBA stock read 1 h old (limit 26 h) · sales of 12 Dec in · Amazon account ok')
  })
  it('Export CSV: one line per rule run, quoted where needed', () => {
    const csv = runsCsv(batches, TZ).trim().split('\n')
    expect(csv[0]).toBe('Run,Kind,Rule,Market,Level,Status,Looked,Due,Proposed,Skipped,Capped,In a draft,Units,Result')
    expect(csv).toHaveLength(6)
    expect(csv[4]).toContain('12 Dec 06:30') // d's run
    expect(csv[4]).toContain(',,') // a skipped run stores no counts: empty, not 0
  })
})

describe('day bars', () => {
  const list = rows(
    run({ id: 'a', proposals: [{ id: 'p1', status: 'APPROVED', units: 10 }, { id: 'p2', status: 'OBSERVED', units: 4 }] }),
    run({ id: 'b', runDay: '2026-12-12', status: 'SKIPPED', counts: {}, skipReason: 'old stock', proposals: [] }),
  )
  const days = dayBars(list, '2026-12-13', 30)
  it('one bar per day, oldest first, ending today', () => {
    expect(days).toHaveLength(30)
    expect(days[0].id).toBe(addDay('2026-12-13', -29))
    expect(days[29]).toMatchObject({ id: '2026-12-13', value: 14, parts: { approved: 10, observed: 4, waiting: 0, skipped: 0, runSkipped: 0 } })
    expect(days[29].label).toBe('13 Dec: 10 u approved, 4 u observed')
  })
  it('a skipped run shows a short red stub and says why', () => {
    expect(days[28].parts?.runSkipped).toBeGreaterThan(0)
    expect(days[28].label).toBe('12 Dec: run skipped (old stock)')
    expect(days[0].label).toMatch(/no run$/)
  })
  it('summary over the days shown', () => {
    expect(daysSummary(list, '2026-11-14')).toBe('2 runs · 1 skipped · 10 u approved · 0 u skipped or expired · 4 u observed')
  })
  it('today in the zone', () => {
    expect(todayIn(TZ, Date.parse('2026-12-13T23:30:00Z'))).toBe('2026-12-14')
    expect(runTime('2026-12-13T05:30:00Z', TZ)).toBe('13 Dec 06:30')
  })
})

describe('SKU lines and Why', () => {
  const steps = ['FBA in transit = max(Amazon 0, marked shipped 0) = 0', 'Send qty = 48 (2 × 24)']
  const line = {
    id: 's1', runId: 'r1', productId: 'p', sku: 'GALE-JKT-BLK-L', fromLocationId: 'loc1', band: 'HIGH' as const, cover: 7, need: 47, ours: 48,
    decision: 'PROPOSE', reason: 'band HIGH', steps,
    inputs: { from: 'IT-MAIN', speed: 1.9, settings: { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, rounding: 'UP' } },
    result: { speed: 1.9, fbaAvailable: 14, fbaInTransit: 0, inOpenPlansOrDrafts: 36, need: 47, limitedBy: null, ours: { cases: [{ unitsPerCase: 24, cases: 2 }], looseUnits: 0, units: 48 } },
  }
  it('a line in words; "band X" is not a why, the last step is', () => {
    expect(skuLineView(line)).toMatchObject({ band: 'High', bandTone: 'warning', cover: '7 d', ours: '48', decided: 'Proposed', why: 'Send qty = 48 (2 × 24)' })
    expect(whyLine({ reason: 'Amazon inbound numbers older than 48 h', steps, decision: 'SKIP' })).toBe('Amazon inbound numbers older than 48 h')
  })
  it('Why: the stored numbers, as the board says them', () => {
    const r = rows(run())[0]
    const v = whyView(line, r, null, TZ)
    expect(v.title).toBe('Why 48 units on 13 Dec · GALE-JKT-BLK-L')
    expect(v.sub).toBe("The numbers the 06:30 run used (stored), not today's. Decision: proposed in the card IT-MAIN → Amazon DE, still pending.")
    expect(v.steps.map((s) => [s.label, s.amount])).toEqual([
      ['Speed 1.9 a day × 51 d', 97], ['− At Amazon now', -14], ['− On the way to Amazon', -0], ['− In open plans and drafts', -36],
      ['= Need', 47], ['Packed into cases', 1], ['Ours · 2 × 24, round up', 48],
    ])
    expect(v.runway).toMatchObject({ speed: 1.9, onHand: 14, inbound: [{ day: 9, units: 36 }], send: { units: 48, arriveDay: 9 }, targetDays: 51 })
    expect(v.maths).toEqual(steps)
  })
  it('Why of a skipped SKU: no send, need floored at 0 is said', () => {
    const v = whyView({ ...line, ours: null, need: 0, decision: 'SKIP', result: { ...line.result, ours: null, fbaAvailable: 200, need: 0 } }, rows(run())[0], null, TZ)
    expect(v.title).toBe('Why no send on 13 Dec · GALE-JKT-BLK-L')
    expect(v.steps.find((s) => s.id === 'floor')?.amount).toBe(139)
    expect(v.runway.send).toBeNull()
  })
})

describe('Run now', () => {
  const rules = [{ id: 'a', name: 'A', level: 'PROPOSE' }]
  it('held with a reason', () => {
    expect(runNowHeld({ heldReason: 'No permission', kill: false, rules })).toBe('No permission')
    expect(runNowHeld({ heldReason: null, kill: true, rules })).toMatch(/kill switch/)
    expect(runNowHeld({ heldReason: null, kill: false, rules: [{ ...rules[0], level: 'OFF' }] })).toMatch(/No rule is on/)
    expect(runNowHeld({ heldReason: null, kill: false, rules })).toBeNull()
  })
  it('says what the run did, watch only', () => {
    expect(runNowNotice('A', 200, { status: 'DONE', counts: counts() })).toMatchObject({ tone: 'success', description: 'would propose 2 SKUs, 14 u · nothing to approve. The run is in the log.' })
    expect(runNowNotice('A', 200, { status: 'SKIPPED', skipReason: 'old' })).toMatchObject({ tone: 'warning', description: 'old' })
    expect(runNowNotice('A', 409, { error: 'busy' })).toMatchObject({ tone: 'danger', description: 'busy' })
  })
})
