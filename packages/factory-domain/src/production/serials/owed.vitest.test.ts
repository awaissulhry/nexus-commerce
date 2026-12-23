import { describe, expect, it } from 'vitest'
import { elsewhereWords, basketsOfPrint, labelledOf, labelledReleased, labelledThen, labelsOfBasket, labelsOwed, notesTakenBack, openFailures, owedAmong, saysItIsOnIt, type LabelTally, asksNoLabelPoints, ELSEWHERE_REASONS, leavesNothingToLookAt, owedOnShipment, releasedAsTheyLeft, standingOf, type Leaving, type OfBasket, splitAsksLabels, bareInBoxes, type LabelEvent } from './owed'

/** A tally of labels of no basket, all printed at once; `log` for those that say when, and of which basket. */
const tally = ({ printed = 0, elsewhere = 0, missing = 0, ...extra }: Partial<LabelTally> & { readonly printed?: number; readonly elsewhere?: number; readonly missing?: number } = {}): LabelTally => ({
  log: [{ at: 1, quantity: printed + elsewhere - missing, basketId: null }],
  again: [],
  failed: [],
  then: 0,
  splits: [],
  ...extra,
})
const owed = (released: number, extra: Parameters<typeof tally>[0] = {}) => labelsOwed(released, labelledOf(tally(extra)))
const job = (id: string, at: number, quantity: number, basketId: string | null = null) => ({ id, at, quantity, basketId })
const lot = (at: number, quantity: number) => ({ at, quantity, basketId: null })
const out = (at: number, quantity: number, basketId: string | null = null, shipmentId = 'ship') => ({ at, quantity, basketId, shipmentId })

describe('labels still to print', () => {
  it('a garment released without its label is owed one, until it is printed or has one from elsewhere', () => {
    expect(owed(3, { printed: 1 })).toBe(2)
    expect(owed(3, { printed: 3 })).toBe(0)
    expect(owed(3, { printed: 1, elsewhere: 2 })).toBe(0)
    // Taken back: owed again.
    expect(owed(3, { printed: 1, elsewhere: 2, missing: 2 })).toBe(2)
    expect(owed(1, { printed: 4 })).toBe(0)
  })

  it('a print that failed is no label; a later print again makes up for it, an earlier one does not', () => {
    const failed = [job('job-1', 20, 3)]
    expect(labelledOf(tally({ printed: 5, failed }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 10, quantity: 3 }] }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 30, quantity: 2 }] }))).toBe(4)
    // One print again never makes up for two failures.
    expect(openFailures({ failed: [job('a', 20, 1), job('b', 21, 1)], again: [{ at: 30, quantity: 1 }] })).toEqual([job('b', 21, 1)])
    expect(labelledOf(tally({ printed: 1, failed }))).toBe(0)
  })

  it('a failure is paid once: after the new print the job counts no more, whatever is printed or sent again later', () => {
    const failed = [job('job-1', 20, 3)]
    expect(labelledOf(tally({ printed: 3, failed }))).toBe(0)
    // "Print now": three new ones, and the log says that the first three were none. The job is not among the open ones any more.
    const paid = { printed: 6, missing: 3 }
    expect(labelledOf(tally(paid))).toBe(3)
    expect(labelledOf(tally({ ...paid, again: [{ at: 40, quantity: 1 }] }))).toBe(3)
  })

  describe('from the moment labels are counted here', () => {
    it('what was released before is never owed one, with or without a label; what is released after it is', () => {
      const bare = labelledThen({ released: 40, releasedThen: 40, printed: 0 })
      expect([owed(40, { then: bare }), owed(42, { then: bare }), owed(42, { then: bare, printed: 2 })]).toEqual([0, 2, 0])
      // Gone long ago: nothing is said of it.
      expect(standingOf({ tally: tally({ then: bare }), released: [lot(1, 40)], leavings: [out(2, 40)] })).toMatchObject({ here: 0, left: 0 })
    })

    it('the labels of the old garments do not pay for the new ones', () => {
      const labelled = labelledThen({ released: 10, releasedThen: 10, printed: 10 })
      expect([owed(10, { then: labelled }), owed(20, { then: labelled })]).toEqual([0, 10])
      const some = labelledThen({ released: 4, releasedThen: 4, printed: 1 })
      expect(owed(10, { then: some })).toBe(6)
    })

    it('labels printed ahead count for the garments released after it: no spare one is printed', () => {
      const ahead = labelledThen({ released: 4, releasedThen: 4, printed: 6 })
      expect([owed(4, { then: ahead }), owed(6, { then: ahead }), owed(10, { then: ahead })]).toEqual([0, 0, 4])
    })

    it('an old garment taken back later does not lower what the new ones are owed', () => {
      for (const printed of [10, 0]) {
        const then = labelledThen({ released: 7, releasedThen: 10, printed })
        expect(owed(7 + 10, { then }), `${printed} printed`).toBe(10)
      }
    })
  })

  it('says how many are here and how many left without; of one shipment it asks as many as may be without', () => {
    const cell = (printed: number, gone: number, later: { readonly printed?: number; readonly elsewhere?: number } = {}) => {
      const own = tally({ log: [lot(20, printed), lot(40, (later.printed ?? 0) + (later.elsewhere ?? 0))] })
      const { here, left } = standingOf({ tally: own, released: [lot(10, 10)], leavings: gone > 0 ? [out(30, gone)] : [] })
      return { here, left }
    }
    expect(cell(8, 0)).toEqual({ here: 2, left: 0 })
    // Those with a label are taken to leave first.
    expect(cell(8, 4)).toEqual({ here: 2, left: 0 })
    expect(cell(8, 9)).toEqual({ here: 1, left: 1 })
    expect(cell(10, 10)).toEqual({ here: 0, left: 0 })
    // Four left bare, six labels are printed for the six that are here: the four are not forgotten, and nobody prints four spare ones.
    expect(cell(0, 4)).toEqual({ here: 6, left: 4 })
    expect(cell(0, 4, { printed: 6 })).toEqual({ here: 0, left: 4 })
    // Somebody says that the four had one from elsewhere.
    expect(cell(0, 4, { printed: 6, elsewhere: 4 })).toEqual({ here: 0, left: 0 })
    // A print that failed was on none of them.
    const failed = tally({ log: [lot(20, 4)], failed: [job('job', 21, 4)] })
    expect(standingOf({ tally: failed, released: [lot(10, 10)], leavings: [out(30, 4)] }).left).toBe(4)
    expect([owedAmong(2, 1), owedAmong(2, 5), owedAmong(0, 5)]).toEqual([1, 2, 0])
  })

  describe('a label is on the basket it was printed for', () => {
    const of = (basketId: string, at: number, quantity: number) => ({ at, quantity, basketId })
    const owedOf = (log: LabelTally['log'], released: LabelTally['log'], extra: Partial<LabelTally> = {}) => labelsOwed(released.reduce((sum, event) => sum + event.quantity, 0), labelledReleased(tally({ log, ...extra }), released))

    it('the labels of basket B, printed ahead, do not hide that basket A was released without', () => {
      const ahead = [of('B', 10, 10)]
      expect(owedOf(ahead, [of('A', 20, 10)])).toBe(10)
      expect(owedOf(ahead, [of('A', 20, 10), of('B', 30, 10)])).toBe(10)
      expect(owedOf([...ahead, of('A', 40, 10)], [of('A', 20, 10), of('B', 30, 10)])).toBe(0)
      expect(labelledOf(tally({ log: ahead }))).toBe(10)
    })

    it('a label of no basket is good for any; where a whole lot was released, every label counts', () => {
      expect(owedOf([lot(10, 4)], [of('A', 20, 10)])).toBe(6)
      expect(owedOf([of('B', 10, 10)], [lot(20, 10)])).toBe(0)
    })

    it('one garment released without its basket takes one label of a basket that waits, and hides no other debt', () => {
      expect(owedOf([of('B', 10, 10)], [of('A', 20, 10), lot(21, 1)])).toBe(10)
      expect(owedOf([of('B', 10, 10)], [of('A', 20, 10), lot(21, 1), lot(22, -1)])).toBe(10)
      expect(owedOf([of('B', 10, 1)], [lot(20, 4)])).toBe(3)
    })

    it('garments that go off into a basket of their own take their labels along; back from there they bring them', () => {
      const labels = [of('A', 10, 10)]
      const off = { at: 15, from: 'A', to: 'C', stays: 8 }
      expect(owedOf(labels, [of('A', 20, 8), of('C', 21, 2)], { splits: [off] })).toBe(0)
      expect(owedOf(labels, [of('C', 21, 2)], { splits: [off] })).toBe(0)
      expect(labelsOfBasket(tally({ log: labels, splits: [off] }), 'C')).toBe(2)
      // Printed after they went off: the labels are on the ones that stayed.
      expect(owedOf([of('A', 16, 8)], [of('A', 20, 8), of('C', 21, 2)], { splits: [off] })).toBe(2)
      // Half of them had a label: it may be on the ones that stay, so the others are asked for theirs. The sum is right.
      expect(owedOf([of('A', 10, 5)], [of('A', 20, 8), of('C', 21, 2)], { splits: [off] })).toBe(5)
      // Somebody saw how many: the bare ones are among those that stay, and they are asked for.
      expect(owedOf([of('A', 10, 5)], [of('A', 20, 5)], { splits: [{ at: 15, from: 'A', to: 'C', stays: 5, took: 5 }] })).toBe(5)
      expect(owedOf([of('A', 10, 5)], [of('C', 20, 5)], { splits: [{ at: 15, from: 'A', to: 'C', stays: 5, took: 5 }] })).toBe(0)
      expect([splitAsksLabels({ live: 10, labels: 5, quantity: 5 }), splitAsksLabels({ live: 10, labels: 8, quantity: 5 })]).toEqual([{ least: 0, most: 5 }, { least: 3, most: 5 }])
      expect([splitAsksLabels({ live: 10, labels: 0, quantity: 5 }), splitAsksLabels({ live: 10, labels: 10, quantity: 5 }), splitAsksLabels({ live: 10, labels: 12, quantity: 5 })]).toEqual([null, null, null])
      expect(owedOf(labels, [of('A', 20, 10)], { splits: [off, { at: 18, from: 'C', to: 'A', stays: 0 }] })).toBe(0)
      // Off again from there.
      expect(owedOf(labels, [of('D', 30, 1)], { splits: [off, { at: 17, from: 'C', to: 'D', stays: 1 }] })).toBe(0)
    })

    it('garments taken back leave their labels with them: they pay for no other basket, and count again when it is released again', () => {
      const labels = [of('A', 10, 3)]
      expect(owedOf(labels, [of('A', 20, 3), of('A', 30, -3), of('B', 40, 3)])).toBe(3)
      expect(owedOf(labels, [of('A', 20, 3), of('A', 30, -3), of('A', 40, 3)])).toBe(0)
    })

    it('a print that failed is missing on its own basket', () => {
      expect(owedOf([of('A', 10, 2), of('B', 11, 2)], [of('A', 20, 2)], { failed: [job('of B', 12, 2, 'B')] })).toBe(0)
      expect(owedOf([of('A', 10, 2), of('B', 11, 2)], [of('A', 20, 2)], { failed: [job('of A', 12, 2, 'A')] })).toBe(2)
    })

    it('a print names its baskets: the one of the press, those released without, the finished ones; the rest is of none', () => {
      const baskets = [
        { basketId: 'old', finished: 2, released: 2, labelled: 0 },
        { basketId: 'done', finished: 2, released: 2, labelled: 2 },
        { basketId: 'waits', finished: 3, released: 0, labelled: 1 },
        { basketId: 'here', finished: 4, released: 0, labelled: 0 },
      ]
      expect(basketsOfPrint({ count: 6, press: { basketId: 'here', garments: 4 }, baskets })).toEqual([{ basketId: 'here', count: 4 }, { basketId: 'old', count: 2 }])
      expect(basketsOfPrint({ count: 9, press: null, baskets })).toEqual([{ basketId: 'old', count: 2 }, { basketId: 'waits', count: 2 }, { basketId: 'here', count: 4 }, { basketId: null, count: 1 }])
      expect(basketsOfPrint({ count: 1, press: null, baskets })).toEqual([{ basketId: 'old', count: 1 }])
      // The one that left without gets none: they are for the ones that are here.
      const parted = [{ basketId: 'left', finished: 3, released: 3, labelled: 0, gone: 3 }, { basketId: 'stays', finished: 3, released: 3, labelled: 0, gone: 1 }]
      expect(basketsOfPrint({ count: 3, press: null, baskets: parted })).toEqual([{ basketId: 'stays', count: 3 }])
      // The one in the box that leaves now, before all others.
      expect(basketsOfPrint({ count: 2, press: null, leaves: new Map([['new', 2]]), baskets: [...parted, { basketId: 'new', finished: 2, released: 0, labelled: 0 }] })).toEqual([{ basketId: 'new', count: 2 }])
      expect(basketsOfPrint({ count: 2, press: null, baskets: [] })).toEqual([{ basketId: null, count: 2 }])
    })
  })

  it('garments taken back take their "from elsewhere" with them: the word of their own release, then what was said later; never another release\'s', () => {
    const own = { id: 'own', quantity: 3, by: 'THIS' as const }
    const other = { id: 'other', quantity: 5, by: 'OTHER' as const }
    const cards = [{ id: 'card-1', quantity: 2, by: 'CARD' as const }, { id: 'card-2', quantity: 1, by: 'CARD' as const }]
    expect(notesTakenBack([other, own], 2)).toEqual([{ id: 'own', quantity: 2 }])
    expect(notesTakenBack([other, own, ...cards], 5)).toEqual([{ id: 'own', quantity: 3 }, { id: 'card-2', quantity: 1 }, { id: 'card-1', quantity: 1 }])
    expect(notesTakenBack([other], 5)).toEqual([])
    expect(notesTakenBack([], 5)).toEqual([])
  })

  it('only the words "it is on the garment already" say so; every other reason leaves the label owed', () => {
    expect(saysItIsOnIt('The label is on the garment already.')).toBe(true)
    expect([elsewhereWords('It was sewn in before.', 'it'), elsewhereWords('The label is on the garment already.', 'it'), elsewhereWords('From the old stock', 'it')]).toEqual(['È stata cucita prima.', "L'etichetta è già sul capo.", 'From the old stock'])
    for (const reason of ['The label goes on before it leaves.', 'No printer today', '', null, undefined]) expect(saysItIsOnIt(reason)).toBe(false)
  })
})

describe('labels to look at', () => {
  it('sewn in before, or put on by the customer: nothing is left to look at; any other label from elsewhere is still looked at', () => {
    expect(ELSEWHERE_REASONS.map(({ words }) => leavesNothingToLookAt(words.en))).toEqual([true, true])
    expect(leavesNothingToLookAt('The customer sent labels, we sew them in')).toBe(false)
  })

  it('the check asks nothing of a label that is still to come, unless somebody says that it is on the garment already', () => {
    expect(asksNoLabelPoints(true, '')).toBe(true)
    expect(asksNoLabelPoints(true, 'The label goes on before it leaves.')).toBe(true)
    expect(asksNoLabelPoints(true, 'The label is on the garment already.')).toBe(false)
    expect([asksNoLabelPoints(false, null), asksNoLabelPoints(undefined, null)]).toEqual([false, false])
  })
})

describe('where goods leave: whose labels are missing', () => {
  const of = (basketId: string, at: number, quantity: number) => ({ at, quantity, basketId })
  const box = (id: string, boxes: Record<string, number>, rest = 0, gone = false) => ({ id, gone, rest, boxes: new Map(Object.entries(boxes)) })
  const stand = (log: LabelTally['log'], released: readonly OfBasket[], leavings: readonly Leaving[] = []) => standingOf({ tally: tally({ log }), released: releasedAsTheyLeft(released, leavings), leavings })
  /** A shipment that is here: its garments leave last. */
  const door = (log: LabelTally['log'], released: readonly OfBasket[], shipment: ReturnType<typeof box>, leavings: readonly Leaving[] = []) => {
    const parts = [...[...shipment.boxes].map(([basketId, quantity]) => out(99, quantity, basketId, shipment.id)), ...(shipment.rest > 0 ? [out(99, shipment.rest, null, shipment.id)] : [])]
    return owedOnShipment(standingOf({ tally: tally({ log }), released: releasedAsTheyLeft(released, [...leavings, ...parts]), leavings }), shipment)
  }

  it('two baskets of one size, one with its labels: each box answers for the basket in it', () => {
    const labels = [of('A', 10, 5)]
    const released = [of('A', 20, 5), of('B', 21, 5)]
    expect([door(labels, released, box('s1', { A: 5 })), door(labels, released, box('s2', { B: 5 })), door(labels, released, box('s3', { A: 5, B: 5 })), door(labels, released, box('s4', { B: 2 }))]).toEqual([0, 5, 5, 2])
    // B left first with a reason: A is not asked for it.
    expect(door(labels, released, box('s1', { A: 5 }), [out(30, 5, 'B', 's2')])).toBe(0)
    // No box names a basket: by size, as many as may be without.
    expect(door(labels, released, box('s5', {}, 7))).toBe(5)
    // A label of no basket is good for any of them.
    expect(door([...labels, lot(11, 3)], released, box('s2', { B: 5 }))).toBe(2)
  })

  it('garments that leave before their release are asked for their label too', () => {
    expect(door([], [], box('s1', { A: 5 }))).toBe(5)
    expect(door([], [], box('s1', {}, 5))).toBe(5)
    // Ten released with labels, and five that nobody released.
    expect(door([of('A', 10, 10)], [of('A', 20, 10)], box('s1', { A: 10, C: 5 }))).toBe(5)
    expect(door([of('A', 10, 10)], [of('A', 20, 10)], box('s1', {}, 15))).toBe(5)
    // Their labels lie on them already, printed before the check.
    expect(door([of('C', 10, 5)], [], box('s1', { C: 5 }))).toBe(0)
    // Five of them left first; then five that were released bare go.
    expect(door([], [of('B', 40, 5)], box('s2', { B: 5 }), [out(30, 5, 'C', 's1')])).toBe(5)
    expect(door([], [of('B', 40, 5)], box('s2', {}, 5), [out(30, 5, null, 's1')])).toBe(5)
    // Their release comes later: they are not counted twice.
    const later = releasedAsTheyLeft([of('C', 40, 5)], [out(30, 5, 'C')])
    expect(later.reduce((sum, event) => sum + event.quantity, 0)).toBe(5)
    expect(stand([], [of('C', 40, 5)], [out(30, 5, 'C')])).toMatchObject({ here: 0, left: 5 })
  })

  it('what left answers for itself: a good shipment is not stopped because another one left bare', () => {
    const labels = [of('A', 10, 5)]
    const released = [of('A', 20, 5), of('B', 21, 5)]
    const left = [out(30, 5, 'B', 'bare'), out(31, 5, 'A', 'good')]
    const now = stand(labels, released, left)
    expect([owedOnShipment(now, box('good', { A: 5 }, 0, true)), owedOnShipment(now, box('bare', { B: 5 }, 0, true))]).toEqual([0, 5])
    // Its labels are printed now, for it lies in a warehouse of ours: they are on it, and on no other one.
    const more = [out(29, 4, 'D', 'other'), ...left]
    const paid = stand([...labels, of('B', 50, 5)], [...released, of('D', 22, 4)], more)
    expect([owedOnShipment(paid, box('bare', { B: 5 }, 0, true)), owedOnShipment(paid, box('other', { D: 4 }, 0, true)), paid.left]).toEqual([0, 4, 4])
    // By size: of two shipments the first took the labels.
    const sizes = stand([lot(10, 5)], [lot(20, 10)], [out(30, 5, null, 'first'), out(31, 5, null, 'second')])
    expect([owedOnShipment(sizes, box('first', {}, 5, true)), owedOnShipment(sizes, box('second', {}, 5, true))]).toEqual([0, 5])
  })

  it('says of every basket what is true, whatever happens in between', () => {
    // A small factory whose garments we can see: each one knows its basket, its label and its shipment.
    let seed = 7
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    for (let run = 0; run < 400; run += 1) {
      const garments: { basketId: string; label: boolean; released: boolean; shipmentId: string | null }[] = []
      const log: OfBasket[] = []
      const released: OfBasket[] = []
      const leavings: Leaving[] = []
      for (const basketId of ['A', 'B', 'C']) for (let count = next(4) + 1; count > 0; count -= 1) garments.push({ basketId, label: false, released: false, shipmentId: null })
      for (let at = 1; at <= 9; at += 1) {
        const basketId = ['A', 'B', 'C'][next(3)]!
        const own = garments.filter((garment) => garment.basketId === basketId)
        const here = own.filter((garment) => garment.shipmentId === null)
        const act = next(3)
        if (act === 0 && own.some((garment) => !garment.released)) {
          released.push({ at, quantity: own.filter((garment) => !garment.released).length, basketId })
          for (const garment of own) garment.released = true
        } else if (act === 1) {
          // A print is for the garments of the basket that are here without one.
          const bare = here.filter((garment) => !garment.label)
          if (bare.length > 0) log.push({ at, quantity: bare.length, basketId })
          for (const garment of bare) garment.label = true
        } else if (act === 2 && here.length > 0 && own.every((garment) => garment.released)) {
          // Those with a label go first: nobody can say it of a batch.
          const go = [...here].sort((a, b) => Number(b.label) - Number(a.label)).slice(0, next(here.length) + 1)
          leavings.push({ at, quantity: go.length, basketId, shipmentId: `s${at}` })
          for (const garment of go) garment.shipmentId = `s${at}`
        }
      }
      const now = standingOf({ tally: tally({ log }), released, leavings })
      const bare = garments.filter((garment) => garment.released && !garment.label)
      expect([now.here, now.left], `run ${run}`).toEqual([bare.filter((garment) => garment.shipmentId === null).length, bare.filter((garment) => garment.shipmentId !== null).length])
      for (const { shipmentId } of leavings) expect(now.leftOn.get(shipmentId) ?? 0, `run ${run} ${shipmentId}`).toBe(bare.filter((garment) => garment.shipmentId === shipmentId).length)
      for (const basketId of ['A', 'B', 'C']) expect(now.lacks(basketId), `run ${run} ${basketId}`).toBe(bare.filter((garment) => garment.basketId === basketId && garment.shipmentId === null).length)
    }
  })
  it('a label printed for goods in a warehouse of ours is on those goods: never on the garments of that basket that stayed', () => {
    const [released, leavings] = [[{ at: 1, quantity: 10, basketId: 'A' }, { at: 2, quantity: 5, basketId: 'B' }], [out(5, 6, 'A', 'there')]]
    const label = { at: 8, quantity: 6, basketId: 'A', shipmentId: 'there' }
    const now = standingOf({ tally: tally({ log: [label] }), released, leavings })
    expect([now.here, now.left, now.lacks('A'), now.lacks('B'), now.bareOn('there').size]).toEqual([9, 0, 4, 5, 0])
    // Said of no shipment, it is on what stayed first.
    expect(standingOf({ tally: tally({ log: [{ ...label, quantity: 4, shipmentId: null }] }), released, leavings }).bareOn('there')).toEqual(new Map([['A', 6]]))
    // The printer did not print two of them, or somebody took a word back: they are bare again, there and nowhere else.
    for (const back of [{ failed: [{ ...job('j', 8, 2, 'A'), shipmentId: 'there' }] }, { log: [label, { ...label, at: 9, quantity: -2 }] }]) {
      const again = standingOf({ tally: tally({ log: [label], ...back }), released, leavings })
      expect([again.leftOn.get('there'), again.lacks('A'), again.here]).toEqual([2, 4, 9])
    }
  })

  it('a label printed for one box leaves with that box, and is asked for once', () => {
    const released = [{ at: 1, quantity: 10, basketId: 'A' }]
    const log = [{ at: 3, quantity: 6, basketId: 'A', shipmentId: 's1' }]
    const here = standingOf({ tally: tally({ log }), released, leavings: [] })
    const box = (id: string, garments: number) => ({ id, gone: false, boxes: new Map([['A', garments]]), rest: 0 })
    expect([owedOnShipment(here, box('s1', 6)), owedOnShipment(here, box('s2', 4)), bareInBoxes(here, box('s2', 4))]).toEqual([0, 4, new Map([['A', 4]])])
    // The other box leaves first, bare.
    const later = standingOf({ tally: tally({ log }), released, leavings: [out(5, 4, 'A', 's2')] })
    expect([later.here, later.leftOn.get('s2')]).toEqual([0, 4])
  })

  it('after a check of the whole order too: the garments get their basket when a box leaves, and the labels for the other box stay for it', () => {
    const leavings = [out(5, 4, 'A', 's1')]
    const log = [{ at: 3, quantity: 4, basketId: 'A', shipmentId: 's2' }]
    const now = standingOf({ tally: tally({ log }), released: releasedAsTheyLeft([lot(1, 8)], [...leavings, out(90, 4, 'A', 's2')]), leavings })
    expect([now.leftOn.get('s1'), now.here, owedOnShipment(now, { id: 's2', gone: false, boxes: new Map([['A', 4]]), rest: 0 })]).toEqual([4, 0, 0])
  })

  it('where boxes are packed, printed for and sent, here and in our warehouse, each is asked for exactly what its garments lack', () => {
    let seed = 5
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    const NAMES = ['A', 'B', 'C']
    for (let run = 0; run < 400; run += 1) {
      const garments: { readonly basketId: string; label: boolean; released: boolean; shipmentId: string | null; gone: boolean }[] = []
      for (const basketId of NAMES) for (let count = next(4) + 1; count > 0; count -= 1) garments.push({ basketId, label: false, released: false, shipmentId: null, gone: false })
      const [released, log, leavings, ships] = [[] as OfBasket[], [] as LabelEvent[], [] as Leaving[], [] as { readonly id: string; gone: boolean }[]]
      const boxOf = (ship: { readonly id: string; readonly gone: boolean }) => {
        const boxes = new Map<string, number>()
        for (const garment of garments) if (garment.shipmentId === ship.id) boxes.set(garment.basketId, (boxes.get(garment.basketId) ?? 0) + 1)
        return { ...ship, boxes, rest: 0 }
      }
      const now = () => standingOf({ tally: tally({ log }), released, leavings })
      for (let at = 1; at <= 16; at += 1) {
        const [act, basketId, ship] = [next(5), NAMES[next(3)]!, ships[next(Math.max(1, ships.length))]]
        const own = garments.filter((garment) => garment.basketId === basketId)
        if (act === 0 && own.some((garment) => !garment.released)) {
          released.push({ at, quantity: own.length, basketId })
          if (next(2) === 0) log.push({ at, quantity: own.length, basketId })
          for (const garment of own) [garment.released, garment.label] = [true, log.at(-1)?.at === at]
        } else if (act === 1) {
          const free = garments.filter((garment) => garment.released && garment.shipmentId === null)
          if (free.length > 0) ships.push({ id: `s${at}`, gone: false })
          for (let count = Math.min(free.length, next(5) + 1); count > 0; count -= 1) free.splice(next(free.length), 1)[0]!.shipmentId = `s${at}`
        } else if (act === 2 && ship) {
          const shipment = boxOf(ship)
          for (const [name, quantity] of bareInBoxes(now(), shipment)) if (quantity > 0) log.push({ at, quantity, basketId: name, shipmentId: ship.id })
          for (const garment of garments) if (garment.shipmentId === ship.id) garment.label = true
        } else if (act === 3 && ship && !ship.gone) {
          for (const [name, quantity] of boxOf(ship).boxes) leavings.push(out(at, quantity, name, ship.id))
          ship.gone = true
          for (const garment of garments) if (garment.shipmentId === ship.id) garment.gone = true
        }
        const stand = now()
        for (const one of ships) expect(owedOnShipment(stand, boxOf(one)), `run ${run}, ${at}: ${one.id}`).toBeGreaterThanOrEqual(garments.filter((garment) => garment.shipmentId === one.id && !garment.label).length)
        expect(stand.here, `run ${run}, ${at}: in the house`).toBe(garments.filter((garment) => garment.released && !garment.gone && !garment.label).length)
        expect(stand.left, `run ${run}, ${at}: gone`).toBe(garments.filter((garment) => garment.gone && !garment.label).length)
      }
    }
  })
})
