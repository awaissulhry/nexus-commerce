import { describe, expect, it } from 'vitest'
import { canTick, cardRows, lineId, skipTargets, skipWords, underCard, type ProposalRow } from './proposalRows'
import { readProposal, type Proposal } from './proposalsModel'

const card = (id: string, lines: Array<Record<string, unknown>>, status = 'PENDING'): Proposal => readProposal({
  id, status, market: 'IT', from: { id: 'w', code: 'IT-MAIN' }, createdAt: '2026-12-15T05:30:00Z',
  lines: lines.map((l) => ({ sku: String(l.productId).toUpperCase(), name: `Name ${l.productId}`, units: 10, cases: [], looseUnits: 10, ...l })),
})!
const WAITS = { units: 0, looseUnits: 0, cap: { cappedTo: 0, need: 5, reasons: [{ code: 'OWN_STOCK', units: 5, words: 'None free.' }] } }
const A = card('a', [{ productId: 'a1' }, { productId: 'a2' }, { productId: 'a3', ...WAITS }, { productId: 'a4', skipped: true }])
const B = card('b', [{ productId: 'b1' }, { productId: 'b2' }])
const W = card('w', [{ productId: 'w1' }], 'OBSERVED')
const open = (...cards: Proposal[]): ProposalRow[] => cards.flatMap((c) => [...cardRows([c]), ...underCard(c, { band: true, panelOf: () => false })])
const take = (shown: ProposalRow[], ...ids: string[]) => skipTargets(shown, new Set(ids)).map((t) => [t.card.id, t.productIds])

describe('the rows', () => {
  it('a card, its band, its lines; a line taken out is gone, a waiting line stays; a Why stands right under its line', () => {
    const rows = underCard(A, { band: true, panelOf: (l) => l.productId === 'a1' })
    expect(rows.map((r) => [r.kind, r.kind === 'card' ? null : r.line?.productId ?? null])).toEqual([
      ['panel', null], ['line', 'a1'], ['panel', 'a1'], ['line', 'a2'], ['line', 'a3'],
    ])
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
  })
  it('a box only where Skip works: a pending card and its lines, never a panel, never a Watch card', () => {
    expect(open(A).filter(canTick).map((r) => r.id)).toEqual(['a', 'a~a1', 'a~a2', 'a~a3'])
    expect(open(W).some(canTick)).toBe(false)
  })
})

describe('Skip with ticks', () => {
  it('parent only: the whole card', () => {
    expect(take(open(A, B), 'a')).toEqual([['a', null]])
  })
  it('child only: that line, its card stays', () => {
    expect(take(open(A, B), lineId('a', 'a2'))).toEqual([['a', ['a2']]])
  })
  it('both: the parent wins, and another card keeps its own lines', () => {
    expect(take(open(A, B), 'a', lineId('a', 'a1'), lineId('b', 'b2'))).toEqual([['a', null], ['b', ['b2']]])
  })
  it('a filter hides ticked rows: they are not skipped', () => {
    const shown = open(A, B).filter((r) => r.card.id === 'b' && (r.kind !== 'line' || r.line.productId === 'b1'))
    expect(take(shown, 'a', lineId('a', 'a1'), lineId('b', 'b1'), lineId('b', 'b2'))).toEqual([['b', ['b1']]])
  })
  it('a closed card hides its lines: their ticks do nothing', () => {
    expect(take(cardRows([A, B]), lineId('a', 'a1'))).toEqual([])
  })
  it('every sending line = the whole card; a waiting line alone is only that line', () => {
    expect(take(open(A), lineId('a', 'a1'), lineId('a', 'a2'))).toEqual([['a', null]])
    expect(take(open(A), lineId('a', 'a3'))).toEqual([['a', ['a3']]])
  })
  it('a tick left on a card decided since does nothing', () => {
    expect(take(open({ ...A, status: 'APPROVED' }), 'a', lineId('a', 'a1'))).toEqual([])
  })
  it('the words', () => {
    const both = skipTargets(open(A, B), new Set(['a', lineId('b', 'b1')]))
    expect(skipWords(both)).toBe('1 proposal and 1 SKU')
    expect(skipWords([])).toBe('')
  })
})
