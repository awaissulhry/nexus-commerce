import { describe, expect, it } from 'vitest'

import {
  batchOf, batchOfDay, batchRuns, kindWords, readRunDetail, readRunList,
  ruleLineWords, runNowHeld, runNowNotice, runTime, runsCsv, todayIn, whyView, type RunRow,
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
  it('the kind in the board words (F38)', () => {
    expect([kindWords('SCHEDULED'), kindWords('LOW_STOCK'), kindWords('MANUAL'), kindWords('OTHER')]).toEqual(['Nightly', 'Low stock', 'Manual · watch only', 'OTHER'])
  })
  it('rule lines and the data the run used', () => {
    expect(ruleLineWords(batches[0].runs[0])).toBe('2 SKUs, 14 u in a send')
    expect(ruleLineWords(batches[0].runs[2])).toBe('would send 2 SKUs, 14 u · nothing to approve')
    expect(ruleLineWords(batches[1].runs[0])).toBe('Skipped — FBA stock read 7 h old (limit 6 h)')
    expect(ruleLineWords(rows(run({ counts: counts({ proposed: 0, due: 0, capped: 1 }) }))[0])).toBe('Looked at 5 SKUs · none due · 1 capped')
    expect(ruleLineWords(rows(run({ counts: counts({ skipped: 3, snoozed: 2 }) }))[0])).toBe('2 SKUs, 14 u in a send · 3 skipped (2 snoozed)')
  })
  it('Export CSV: one line per rule run, quoted where needed', () => {
    const csv = runsCsv(batches, TZ).trim().split('\n')
    expect(csv[0]).toBe('Run,Kind,Rule,Market,Level,Status,Looked,Due,In a send,Skipped,Capped,In a draft,Units,Result')
    expect(csv).toHaveLength(6)
    expect(csv[4]).toContain('12 Dec 06:30') // d's run
    expect(csv[4]).toContain(',,') // a skipped run stores no counts: empty, not 0
  })
})

describe('time words', () => {
  it('today in the zone', () => {
    expect(todayIn(TZ, Date.parse('2026-12-13T23:30:00Z'))).toBe('2026-12-14')
    expect(runTime('2026-12-13T05:30:00Z', TZ)).toBe('13 Dec 06:30')
  })
})

describe('Why (the stored waterfall)', () => {
  const steps = ['FBA in transit = max(Amazon 0, marked shipped 0) = 0', 'Send qty = 48 (2 × 24)']
  const line = {
    id: 's1', runId: 'r1', productId: 'p', sku: 'GALE-JKT-BLK-L', name: null, imageUrl: null, fromLocationId: 'loc1', band: 'HIGH' as const, cover: 7, need: 47, ours: 48,
    decision: 'PROPOSE', reason: 'band HIGH', steps,
    inputs: { from: 'IT-MAIN', speed: 1.9, settings: { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, rounding: 'UP' } },
    result: { speed: 1.9, fbaAvailable: 14, fbaInTransit: 0, inOpenPlansOrDrafts: 36, need: 47, limitedBy: null, ours: { cases: [{ unitsPerCase: 24, cases: 2 }], looseUnits: 0, units: 48 } },
  }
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
    expect(runNowNotice('A', 200, { status: 'DONE', counts: counts() })).toMatchObject({ tone: 'success', description: 'would send 2 SKUs, 14 u · nothing to approve. The run is in the log.' })
    expect(runNowNotice('A', 200, { status: 'SKIPPED', skipReason: 'old' })).toMatchObject({ tone: 'warning', description: 'old' })
    expect(runNowNotice('A', 409, { error: 'busy' })).toMatchObject({ tone: 'danger', description: 'busy' })
  })
})
