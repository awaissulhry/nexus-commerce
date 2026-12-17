import { describe, expect, it } from 'vitest'
import { snapshotOf, type OrderSnapshot, type SnapshotLine } from './amendments'
import { acceptedAndNow, asksItself, leftToAccept, linesToAccept, waitingChanges, type SavedChange } from './waiting'

/** What an order still waits for the customer's yes to, over several changes. Made-up orders. */

const line = (id: string, pieces: number, price: string, more: Partial<SnapshotLine> = {}): SnapshotLine => ({
  id,
  seq: Number(id.slice(1)) * 10,
  kind: 'SIZE_GRID',
  styleId: 'S',
  colourwayId: 'BLK',
  description: null,
  note: null,
  quantity: pieces,
  unitPrice: price,
  netAmount: Math.round(pieces * Number(price) * 100),
  vatRatePct: '22.00',
  vatAmount: 0,
  closedShortQuantity: null,
  sizes: [{ size: '52', quantity: pieces, unitPrice: null }],
  ...more,
})
const out = (id: string, pieces: number, price: string): SnapshotLine => line(id, pieces, price, { closedShortQuantity: pieces, netAmount: 0 })
const order = (...lines: SnapshotLine[]): OrderSnapshot => {
  const netAmount = lines.reduce((sum, entry) => sum + entry.netAmount, 0)
  return snapshotOf({ customerRef: null, requestedDate: null, promiseDate: null, paymentTerms: null, currency: 'EUR', taxMode: 'IT_B2B', netAmount, vatAmount: 0, grossAmount: netAmount }, lines)
}
/** The order's versions one after the other, as the changes between them; a change asks when the total goes up, unless told otherwise. */
const saved = (versions: readonly OrderSnapshot[], told: Readonly<Record<number, Partial<SavedChange>>> = {}): SavedChange[] =>
  versions.slice(1).map((after, index) => {
    const before = versions[index]!
    return { revision: index + 1, before, after, reacceptanceNeeded: after.header.netAmount > before.header.netAmount, asked: false, feeAmount: null, ...told[index + 1] }
  })
const left = (changes: readonly SavedChange[], putBack: readonly number[] = [], theirs: readonly string[] = [], settled: readonly number[] = []) => leftToAccept(waitingChanges(changes, settled), new Set(putBack), new Set(theirs))

const was = order(line('L1', 10, '100'), line('L2', 5, '200'))
const dearer = order(line('L1', 10, '120'), line('L2', 5, '200'))

describe('what is left for the customer to accept', () => {
  it('a raise waits; the price back as accepted, or lower, leaves nothing; another raise stays', () => {
    expect(left(saved([was, dearer]))).toBe(true)
    expect(left(saved([was, dearer, was]))).toBe(false)
    expect(left(saved([was, dearer, order(line('L1', 10, '95'), line('L2', 5, '200'))]))).toBe(false)
    expect(left(saved([was, dearer, order(line('L1', 10, '110'), line('L2', 5, '200'))]))).toBe(true)
    // The other line asks more, though the order as a whole costs less than accepted.
    expect(left(saved([was, dearer, order(line('L1', 2, '100'), line('L2', 5, '210'))]))).toBe(true)
  })

  it('a new line waits until it is taken out again; pieces that moved to another order leave the rest as it was', () => {
    const added = order(line('L1', 10, '100'), line('L2', 5, '200'), line('L3', 1, '50'))
    expect(left(saved([was, added]))).toBe(true)
    expect(left(saved([was, added, order(line('L1', 10, '100'), line('L2', 5, '200'), out('L3', 1, '50'))]))).toBe(false)
    expect(left(saved([was, added, order(line('L1', 4, '100'), line('L2', 5, '200'), line('L3', 1, '50'))]))).toBe(true)
    expect(left(saved([was, dearer, order(line('L2', 5, '200'))]))).toBe(false)
  })

  it('a line accepted as taken out that comes back asks; one taken out since does not', () => {
    const without = order(line('L1', 10, '100'), out('L2', 5, '200'))
    expect(left(saved([without, was]))).toBe(true)
    expect(left(saved([was, dearer, order(line('L1', 10, '100'), out('L2', 5, '200'))]))).toBe(false)
  })

  it('a fee stays to accept until its change is put back', () => {
    const fee = { 1: { reacceptanceNeeded: true, feeAmount: 2500 } }
    expect(left(saved([was, was], fee))).toBe(true)
    expect(left(saved([was, was, was], fee), [1])).toBe(false)
  })

  it('a change the office ticked though it costs no more stays to accept, but for the order as it was', () => {
    const red = order(line('L1', 10, '100', { colourwayId: 'RED' }), line('L2', 5, '200'))
    const ticked = { 1: { reacceptanceNeeded: true } }
    expect(left(saved([was, red], ticked))).toBe(true)
    expect(left(saved([was, red, order(line('L1', 8, '100', { colourwayId: 'RED' }), line('L2', 5, '200'))], ticked))).toBe(true)
    expect(left(saved([was, red, was], ticked))).toBe(false)
    // Asked with the button after it was saved without the tick.
    expect(left(saved([was, order(line('L1', 9, '100'), line('L2', 5, '200'))], { 1: { asked: true } }))).toBe(true)
  })

  it('a version asked only because the order waited already is no tick', () => {
    const lower = order(line('L1', 10, '110'), line('L2', 5, '200'))
    expect(left(saved([was, dearer, lower, was], { 2: { asked: true } }))).toBe(false)
  })

  it("the customer's own price of a line is its yes to it, never to more pieces", () => {
    expect(left(saved([was, dearer]), [], ['L1'])).toBe(false)
    expect(left(saved([was, order(line('L1', 12, '120'), line('L2', 5, '200'))]), [], ['L1'])).toBe(true)
  })

  it("a size's own price counts, and the pieces of each size", () => {
    const sized = (a: number, b: number, price: string | null): OrderSnapshot => order(line('L1', a + b, '100', { sizes: [{ size: '50', quantity: a, unitPrice: null }, { size: '60', quantity: b, unitPrice: price }] }))
    const up = saved([sized(5, 5, null), sized(5, 5, '130'), sized(5, 4, '130')], { 1: { reacceptanceNeeded: true } })
    expect(left(up)).toBe(true)
    expect(left(saved([sized(5, 5, null), sized(5, 6, null), sized(4, 6, null)]))).toBe(true)
  })

  it('names the lines that ask more, and which of the changes asked for the yes themselves', () => {
    const waiting = waitingChanges(saved([was, dearer, order(line('L1', 4, '120'), line('L2', 5, '200'))]), [])
    expect([linesToAccept(waiting), linesToAccept(waiting, new Set(['L1']))]).toEqual([['L1'], []])
    expect(waiting.map((change) => asksItself(change, waiting))).toEqual([true, false])
    // Saved without a yes, then asked by hand: the first that waits is what the office asked about.
    const byHand = waitingChanges(saved([was, order(line('L1', 10, '90'), line('L2', 5, '200'))], { 1: { asked: true } }), [])
    expect(byHand.map((change) => asksItself(change, byHand))).toEqual([true])
  })

  it('nothing found to wait for: asked all the same, never closed by guess', () => {
    expect(leftToAccept([], new Set())).toBe(true)
  })
})

describe('the changes an ask is about', () => {
  const third = order(line('L1', 10, '120'), line('L2', 5, '230'))

  it('begin after the last yes, with the first change that asks', () => {
    const changes = saved([was, dearer, third, was])
    expect(waitingChanges(changes, []).map((change) => change.revision)).toEqual([1, 2, 3])
    expect(waitingChanges(changes, [1]).map((change) => change.revision)).toEqual([2, 3])
    expect(waitingChanges(saved([was, order(line('L1', 9, '100'), line('L2', 5, '200')), dearer]), []).map((change) => change.revision)).toEqual([2])
    expect(waitingChanges(changes, [3])).toEqual([])
  })

  it('of an older version stay as they were when it was asked, its own yes or not', () => {
    const changes = saved([was, dearer, third, was])
    expect(waitingChanges(changes, [2], 2).map((change) => change.revision)).toEqual([1, 2])
    expect(waitingChanges(saved([was, order(line('L1', 9, '100'), line('L2', 5, '200'))]), [], 1).map((change) => change.revision)).toEqual([1])
  })

  it('read together: every price typed in one sitting, not the last one only; a line added and taken out since is not named', () => {
    const ends = acceptedAndNow(waitingChanges(saved([was, dearer, third]), []))!
    expect([ends.accepted, ends.now]).toEqual([was, third])
    const gone = acceptedAndNow(waitingChanges(saved([was, order(...was.lines, line('L3', 1, '50')), order(...dearer.lines, out('L3', 1, '50'))]), []))!
    expect(gone.now.lines.map((entry) => entry.id)).toEqual(['L1', 'L2'])
  })
})
