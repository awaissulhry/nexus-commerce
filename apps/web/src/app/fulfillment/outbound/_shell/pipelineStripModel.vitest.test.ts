/** The pipeline strip's model (P1 §1, boards V01): nodes, the page's node, the bracket, the end words, the menu counts. */
import { describe, expect, it } from 'vitest'
import {
  allClearCandidate, bracketFor, countsFromPipeline, currentNode, pipelineFrom, shippedTodayFrom, showsStrip,
  stripEnd, stripSegments, type OutboundPipelineBody,
} from './pipelineStripModel'
import { STALE_AFTER_MS } from '../../_area/strip/stripModel'

const R = '/fulfillment/outbound'
const n = (count: number, late: number | null = 0) => ({ count, late })

/** The boards' FIXTURES: Queue 16 (2 late), To pick 4 (1 late), To pack 2, Packed 1, Label printed 3 (1 late) … */
function body(over: Partial<OutboundPipelineBody['nodes']> = {}): OutboundPipelineBody {
  return {
    generatedAt: '2026-12-14T13:52:00.000Z',
    nodes: {
      queue: n(16, 2), toPick: n(4, 1), toPack: n(2), packedNoLabel: n(1), labelPrinted: n(3, 1), onTheWay: n(6, null),
      delivered: { ...n(23, null), since: '2026-12-07T23:00:00.000Z', days: 7 }, exceptions: n(1, null),
      onHold: { orders: 2, parcels: 1 }, tracking: { failed: 2, waiting: 1 },
      ...over,
    },
    tabs: { labelToBuy: 7, labelPrinted: 3, inTransit: 6, delivered: 40, exceptions: 1 },
  }
}

describe('pipeline strip — the read', () => {
  it('takes a whole answer; a broken one is a failed read, never zeros', () => {
    expect(pipelineFrom(body())).not.toBeNull()
    expect(pipelineFrom(null)).toBeNull()
    expect(pipelineFrom({})).toBeNull()
    expect(pipelineFrom({ ...body(), nodes: { ...body().nodes, toPick: { count: -1, late: 0 } } })).toBeNull()
    expect(pipelineFrom({ ...body(), nodes: { ...body().nodes, tracking: { failed: 1 } } })).toBeNull()
    expect(pipelineFrom({ ...body(), tabs: {} })).toBeNull()
  })

  it('the menu counts come from the same reading', () => {
    expect(countsFromPipeline(body())).toEqual({ shipQueue: 16, labelToBuy: 7, trackingFailed: 2 })
    expect(countsFromPipeline(null)).toEqual({})
  })

  it('reads shipped today from /today', () => {
    expect(shippedTodayFrom({ done: { shipped: 23 } })).toBe(23)
    expect(shippedTodayFrom({ done: {} })).toBeUndefined()
    expect(shippedTodayFrom(null)).toBeUndefined()
  })
})

describe('pipeline strip — the nodes', () => {
  it('draws the boards: counts, late words, branches, subs and red tones', () => {
    const segs = stripSegments(body())
    expect(segs.map((s) => [s.id, s.value, s.late ?? null])).toEqual([
      ['queue', 16, 2], ['toPick', 4, 1], ['toPack', 2, null], ['packed', 1, null], ['labelPrinted', 3, 1],
      ['onTheWay', 6, null], ['delivered', 23, null], ['exceptions', 1, null], ['onHold', 3, null], ['tracking', 3, null],
    ])
    expect(segs.filter((s) => s.branch).map((s) => s.id)).toEqual(['exceptions', 'onHold', 'tracking'])
    expect(segs.find((s) => s.id === 'delivered')?.label).toBe('Delivered · 7 d')
    expect(segs.find((s) => s.id === 'onHold')?.sub).toBe('2 orders · 1 more parcel')
    expect(segs.find((s) => s.id === 'tracking')?.sub).toBe('2 failed · 1 waiting')
    expect(segs.find((s) => s.id === 'exceptions')?.tone).toBe('bad')
    expect(segs.find((s) => s.id === 'tracking')?.tone).toBe('bad')
  })

  it('On hold counts every hold once (R-V7): 2 held orders with their own held parcels = 2, the Problem shelf', () => {
    const segs = stripSegments(body({ onHold: { orders: 2, parcels: 0 } }))
    expect(segs.find((s) => s.id === 'onHold')).toMatchObject({ value: 2, sub: '2 orders' })
  })

  it('zeros carry no red and no sub', () => {
    const segs = stripSegments(body({ exceptions: n(0, null), onHold: { orders: 0, parcels: 0 }, tracking: { failed: 0, waiting: 0 } }))
    expect(segs.find((s) => s.id === 'exceptions')?.tone).toBeUndefined()
    expect(segs.find((s) => s.id === 'onHold')).toMatchObject({ value: 0, sub: undefined })
    expect(segs.find((s) => s.id === 'tracking')).toMatchObject({ value: 0, sub: undefined, tone: undefined })
  })

  it('with no reading every count is unknown (the strip says "…" or "—")', () => {
    expect(stripSegments(null).every((s) => s.value === null)).toBe(true)
  })

  it('each node opens its page, filtered', () => {
    const href = Object.fromEntries(stripSegments(body()).map((s) => [s.id, s.href]))
    expect(href).toEqual({
      queue: R, toPick: `${R}/pick-list`, toPack: `${R}/pack`, packed: `${R}/shipments?stage=packed`,
      labelPrinted: `${R}/shipments?tab=label_printed`, onTheWay: `${R}/shipments?tab=in_transit`,
      delivered: `${R}/shipments?tab=delivered`, exceptions: `${R}/shipments?tab=exceptions`, onHold: `${R}?tab=held`,
      tracking: `${R}/tracking`,
    })
  })
})

describe('pipeline strip — where it shows and which node is the page', () => {
  it('every Outbound page but FBA and the pack station', () => {
    for (const p of [R, `${R}/pick-list`, `${R}/pack`, `${R}/shipments?tab=exceptions`, `${R}/analytics`, `${R}/removals`]) expect(showsStrip(p)).toBe(true)
    for (const p of [`${R}/fba`, `${R}/fba/automation`, `${R}/pack/shp_1`, '/orders']) expect(showsStrip(p)).toBe(false)
  })

  it('the page node (aria-current)', () => {
    expect(currentNode(R)).toBe('queue')
    expect(currentNode(`${R}?tab=waiting`)).toBe('queue')
    expect(currentNode(`${R}?tab=held`)).toBe('onHold')
    expect(currentNode(`${R}?tab=snoozed`)).toBeNull()
    expect(currentNode(`${R}/pick-list`)).toBe('toPick')
    expect(currentNode(`${R}/pack`)).toBe('toPack')
    expect(currentNode(`${R}/shipments`)).toBe('packed')
    expect(currentNode(`${R}/shipments?tab=label_printed`)).toBe('labelPrinted')
    expect(currentNode(`${R}/shipments?tab=in_transit`)).toBe('onTheWay')
    expect(currentNode(`${R}/shipments?tab=delivered`)).toBe('delivered')
    expect(currentNode(`${R}/shipments?tab=exceptions`)).toBe('exceptions')
    expect(currentNode(`${R}/shipments?tab=trash`)).toBeNull()
    expect(currentNode(`${R}/tracking?tab=pending`)).toBe('tracking')
    expect(currentNode(`${R}/analytics`)).toBeNull()
  })

  it('Label to buy brackets To pick → Packed with its own count', () => {
    expect(bracketFor(`${R}/shipments`, body())).toEqual({ from: 'toPick', to: 'packed', count: 7 })
    expect(bracketFor(`${R}/shipments?tab=label_to_buy&stage=packed`, null)).toEqual({ from: 'toPick', to: 'packed', count: null })
    expect(bracketFor(`${R}/shipments?tab=label_printed`, body())).toBeNull()
    expect(bracketFor(R, body())).toBeNull()
  })
})

describe('pipeline strip — the end words', () => {
  const now = Date.parse('2026-12-14T14:00:00.000Z')
  const clear = body({ queue: n(0), toPick: n(0), toPack: n(0), packedNoLabel: n(0), labelPrinted: n(0), exceptions: n(0, null) })

  it('no reading and a failed read → "Counts not read"', () => {
    expect(stripEnd(null, { failed: true, readAt: null, now })).toEqual({ kind: 'failed' })
    expect(stripEnd(null, { failed: false, readAt: null, now })).toBeNull()
  })

  it('a reading older than 2 min says its Rome time', () => {
    expect(stripEnd(body(), { failed: true, readAt: now - STALE_AFTER_MS - 1, now })).toEqual({ kind: 'stale', at: '14:57' })
    expect(stripEnd(body(), { failed: false, readAt: now - 1000, now })).toBeNull()
  })

  it('all clear is earned: zeros through Label printed, no exceptions AND something shipped today', () => {
    expect(allClearCandidate(clear)).toBe(true)
    expect(allClearCandidate(body())).toBe(false)
    expect(stripEnd(clear, { failed: false, readAt: now, now, shippedToday: 23 })).toEqual({ kind: 'clear', shipped: 23 })
    expect(stripEnd(clear, { failed: false, readAt: now, now, shippedToday: 0 })).toBeNull()
    expect(stripEnd(clear, { failed: false, readAt: now, now })).toBeNull()
    expect(stripEnd(body(), { failed: false, readAt: now, now, shippedToday: 23 })).toBeNull()
  })
})
