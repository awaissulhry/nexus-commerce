import { describe, expect, it } from 'vitest'
import { bookingsOf, decisionsByCard, sendRows, sendsOf } from './runBoard'
import { hasLines, linesWords, runWhy, underRun, type RunTableRow } from './runRows'
import { batchRuns, readRunDetail, readRunList, type RunBatch, type RunDetail } from './runLogModel'

const counts = { looked: 5, due: 4, proposed: 2, skipped: 0, capped: 1, inDraft: 0, belowMin: 1, units: 96, proposals: 1 }
const snap = (id: string, decision: string, o: Record<string, unknown> = {}) => ({
  id, productId: `p-${id}`, sku: id.toUpperCase(), name: `Name ${id}`, imageUrl: `${id}.jpg`, fromLocationId: 'loc', band: 'CRITICAL', cover: 3, need: 96, ours: 48,
  decision, reason: null, inputs: {}, result: {}, steps: [], ...o,
})
const line = (id: string, o: Record<string, unknown> = {}) => ({ productId: `p-${id}`, sku: id.toUpperCase(), name: `Name ${id}`, imageUrl: `${id}.jpg`, units: 48, skipped: false, skipReason: null, snapshot: snap(id, 'PROPOSE'), ...o })
const run = (o: Record<string, unknown> = {}) => ({
  id: 'r1', ruleId: 'rule', ruleName: 'IT', market: 'IT', kind: 'SCHEDULED', level: 'PROPOSE', runDay: '2026-12-14', status: 'DONE', counts, startedAt: '2026-12-14T01:00:00Z', finishedAt: null,
  proposals: [{ id: 'c1', status: 'PENDING', units: 48, skus: 1, fromLocationId: 'loc', planId: null, booking: null }], ...o,
})
const batchOfRun = (o?: Record<string, unknown>): RunBatch => {
  const r = readRunList(200, { runs: [run(o)], next: null })
  if (!r.ok) throw new Error(r.message)
  return batchRuns(r.value.runs)[0]
}
const detailOf = (lines: unknown[], skus: unknown[]): RunDetail => {
  const r = readRunDetail(200, { run: run({ proposals: [{ id: 'c1', status: 'PENDING', units: 48, skus: 1, fromLocationId: 'loc', planId: null, booking: null, lines }] }), skus, next: null })
  if (!r.ok) throw new Error(r.message)
  return r.value
}
const under = (detail: RunDetail, whyId: string | null = null, unread: string | null = null) => {
  const b = batchOfRun()
  const sends = sendRows(sendsOf(b, decisionsByCard([]), [detail.run]), { codeOf: () => 'IT-MAIN', bookings: bookingsOf(null, b.runs), now: 0 })
  return underRun(b, [detail], { sends, whyId, unread })
}
const short = (rows: RunTableRow[]) => rows.map((r) => (r.kind === 'sku' ? `sku ${r.sku}` : r.kind))

describe('the rows under a run', () => {
  const full = detailOf([line('a'), line('b', { skipped: true, skipReason: 'Enough at Amazon' })], [snap('a', 'PROPOSE'), snap('b', 'PROPOSE'), snap('c', 'CAPPED', { reason: 'Max 48 a SKU', ours: 0 }), snap('d', 'BELOW_MIN'), snap('e', 'OK')])
  it('the send, its SKUs, then the SKUs held back; a SKU that was not due has no line', () => {
    expect(short(under(full))).toEqual(['send', 'sku A', 'sku B', 'rest', 'sku C', 'sku D'])
    expect(new Set(under(full).map((r) => r.id)).size).toBe(6)
  })
  it('a SKU line has photo, name, band, units; taken out and held back say so', () => {
    const rows = under(full)
    expect(rows[1]).toMatchObject({ name: 'Name a', imageUrl: 'a.jpg', units: 48, status: 'Critical', why: 'Cover 3 d · needs 96' })
    expect(rows[2]).toMatchObject({ status: 'Taken out', why: 'Enough at Amazon · Cover 3 d · needs 96' })
    expect(rows[4]).toMatchObject({ status: 'Capped', units: 0, why: 'Max 48 a SKU · Cover 3 d · needs 96' })
  })
  it('a Why stands right under its SKU, in a send and held back', () => {
    expect(short(under(full, 'a')).slice(0, 3)).toEqual(['send', 'sku A', 'why'])
    expect(short(under(full, 'c')).slice(4, 6)).toEqual(['sku C', 'why'])
  })
  it('a line with no snapshot says nothing is stored; unread decisions are said first', () => {
    const rows = under(detailOf([line('a', { snapshot: null })], []), null, 'Not read')
    expect(short(rows)).toEqual(['warn', 'send', 'sku A'])
    expect(rows[1]).toMatchObject({ v: { decision: '—', money: '—', why: '' } })
    expect(rows[2]).toMatchObject({ status: '—', snapshot: null, why: expect.stringContaining('Nothing stored') })
  })
})

describe('the run row', () => {
  it('opens for a send or a held-back SKU, else an empty slot', () => {
    expect(hasLines(batchOfRun())).toBe(true)
    expect(hasLines(batchOfRun({ proposals: [] }))).toBe(true)
    expect(linesWords(batchOfRun())).toBe('1 send')
    expect(linesWords(batchOfRun({ proposals: [] }))).toBe('held-back SKUs')
    expect(hasLines(batchOfRun({ proposals: [], counts: { ...counts, capped: 0, belowMin: 0 } }))).toBe(false)
  })
  it('says why a rule did not run, else its SKU counts', () => {
    expect(runWhy(batchOfRun({ status: 'SKIPPED', skipReason: 'data not fresh', counts: null, proposals: [] }))).toBe('IT: skipped — data not fresh')
    expect(runWhy(batchOfRun())).toBe('Per SKU: 5 looked · 4 due · 2 in a send · 1 capped by max a SKU · 1 under min.')
  })
})
