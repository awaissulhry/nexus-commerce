/** ISR v2 IN-1 — the Inbound flow strip (boards I00, I00P): nodes, words, links, current node, badges, broken answers. */
import { describe, expect, it } from 'vitest'
import {
  atStakeWords, countsFromStrip, currentInboundNode, inboundStripEnd, inboundStripFrom, inboundStripSegments,
  showsInboundStrip, type InboundStripBody,
} from './inboundStripModel'

/** The I00 board's numbers. */
const BOARD: InboundStripBody = {
  expected: { count: 4, dueToday: 1 },
  inTransit: { count: 2, late: 1, units: 540 },
  receiving: { count: 3, notStarted: 1 },
  qc: { units: 21, over7d: 5 },
  done: { count: 11, closedShort: 3, days: 30 },
  late: { count: 2, oldestDays: 5 },
  problems: { open: 6, atStake: [{ currencyCode: 'EUR', cents: 123_100 }], unpriced: 0 },
}

const I = '/fulfillment/inbound'

describe('Inbound strip', () => {
  it('draws the board: labels, numbers and sub-lines', () => {
    const segs = inboundStripSegments(BOARD)
    expect(segs.map(s => [s.label, s.value, s.late, s.sub, !!s.branch])).toEqual([
      ['Expected', 4, undefined, '1 due today', false],
      ['In transit', 2, 1, '540 units', false],
      ['Receiving', 3, undefined, '1 not started', false],
      ['Quality check', 21, undefined, 'units · 5 held > 7 d', false],
      ['Done · 30 d', 11, undefined, '3 closed short', false],
      ['Late', 2, undefined, 'oldest 5 d', true],
      ['Problems', 6, undefined, '€1,231 at stake', true],
    ])
    expect(segs.filter(s => s.tone === 'bad').map(s => s.id)).toEqual(['late', 'problems'])
  })

  it('nodes link to the list they count; QC to /qc (IN-11), Problems to its page (IN-13)', () => {
    const href = Object.fromEntries(inboundStripSegments(BOARD).map(s => [s.id, s.href]))
    expect(href).toEqual({
      expected: I, inTransit: `${I}?stage=in-transit`, receiving: `${I}?stage=receiving`, qc: `${I}/qc`,
      done: `${I}?stage=done`, late: `${I}?stage=all&late=1`, problems: `${I}/problems`,
    })
  })

  it('zeros say no sub-line and no warning tone', () => {
    const zero: InboundStripBody = {
      expected: { count: 0, dueToday: 0 }, inTransit: { count: 0, late: 0, units: 0 }, receiving: { count: 0, notStarted: 0 },
      qc: { units: 0, over7d: 0 }, done: { count: 0, closedShort: 0, days: 30 }, late: { count: 0, oldestDays: null },
      problems: { open: 0, atStake: [], unpriced: 0 },
    }
    const segs = inboundStripSegments(zero)
    expect(segs.filter(s => s.sub && s.id !== 'qc')).toEqual([])
    expect(segs.filter(s => s.tone)).toEqual([])
  })

  it('no reading: every count null (the strip says … or —)', () => {
    expect(inboundStripSegments(null).every(s => s.value === null)).toBe(true)
    expect(inboundStripEnd(null, { failed: true, readAt: null, now: 0 })).toEqual({ kind: 'failed' })
    expect(inboundStripEnd(BOARD, { failed: false, readAt: 0, now: 3 * 60_000 })).toMatchObject({ kind: 'stale' })
    expect(inboundStripEnd(BOARD, { failed: false, readAt: 0, now: 1000 })).toBeNull()
  })

  it('money at stake: € whole, several currencies, unpriced problems said', () => {
    expect(atStakeWords({ open: 2, atStake: [{ currencyCode: 'EUR', cents: 50_000 }, { currencyCode: 'USD', cents: 4_120 }], unpriced: 0 })).toBe('€500 + $41 at stake')
    expect(atStakeWords({ open: 2, atStake: [], unpriced: 2 })).toBe('2 not priced')
    expect(atStakeWords({ open: 0, atStake: [], unpriced: 0 })).toBeUndefined()
  })

  it('the page on screen is outlined; Late wins over the stage; the bin and Receive outline nothing', () => {
    expect(currentInboundNode(I)).toBe('expected')
    expect(currentInboundNode(`${I}?stage=in-transit&shipment=x`)).toBe('inTransit')
    expect(currentInboundNode(`${I}?stage=all&late=1`)).toBe('late')
    expect(currentInboundNode(`${I}?status=IN_TRANSIT`)).toBe('inTransit')
    expect(currentInboundNode(`${I}?stage=all`)).toBeNull()
    expect(currentInboundNode(`${I}?trash=1`)).toBeNull()
    expect(currentInboundNode(`${I}/receive`)).toBeNull()
  })

  it('drawn on every Inbound page but Receive', () => {
    expect(showsInboundStrip(I)).toBe(true)
    expect(showsInboundStrip(`${I}/qc`)).toBe(true)
    expect(showsInboundStrip(`${I}/receive?shipment=a`)).toBe(false)
    expect(showsInboundStrip('/fulfillment/stock')).toBe(false)
  })

  it('menu badges come from the same reading', () => {
    expect(countsFromStrip(BOARD)).toEqual({ arrivals: 9, qc: 21, problems: 6 })
    expect(countsFromStrip(null)).toEqual({})
  })

  it('X07: the Late tile names the late shipments that carry an urgent SKU ("oldest 5 d · 1 urgent"); null says nothing', () => {
    const read = inboundStripFrom({ strip: BOARD, lateUrgent: 1 })
    expect(read?.lateUrgent).toBe(1)
    expect(inboundStripSegments(read).find(s => s.id === 'late')?.sub).toBe('oldest 5 d · 1 urgent')
    const off = inboundStripFrom({ strip: BOARD, lateUrgent: null })
    expect(off?.lateUrgent).toBeNull()
    expect(inboundStripSegments(off).find(s => s.id === 'late')?.sub).toBe('oldest 5 d')
  })

  it('a broken answer is a failed read, never zeros', () => {
    expect(inboundStripFrom({ strip: BOARD })).toEqual({ ...BOARD, lateUrgent: null })
    expect(inboundStripFrom({})).toBeNull()
    expect(inboundStripFrom(null)).toBeNull()
    expect(inboundStripFrom({ strip: { ...BOARD, qc: { units: -1, over7d: 0 } } })).toBeNull()
    expect(inboundStripFrom({ strip: { ...BOARD, late: { count: 1, oldestDays: 'x' } } })).toBeNull()
    expect(inboundStripFrom({ strip: { ...BOARD, problems: { open: 1, atStake: [{ cents: 1 }], unpriced: 0 } } })).toBeNull()
  })
})
