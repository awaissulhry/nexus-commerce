import { describe, expect, it } from 'vitest'
import { basketsOfLook, hadLabels, toLookOn, unlookedHere, unlookedOn, type CheckedRelease, type LookedEntry, type LookFacts, type ShipmentGarments } from './looks'
import { releasedAsTheyLeft, standingOf, type LabelEvent, type LabelTally, type Leaving } from './owed'

const of = (basketId: string | null, at: number, quantity: number) => ({ at, quantity, basketId })
const released = (basketId: string | null, at: number, quantity: number, looked = false): CheckedRelease => ({ ...of(basketId, at, quantity), looked })
const looked = (basketId: string | null, at: number, quantity: number, shipmentId: string | null = null): LookedEntry => ({ ...of(basketId, at, quantity), shipmentId })
const out = (at: number, quantity: number, basketId: string | null, shipmentId: string): Leaving => ({ at, quantity, basketId, shipmentId })
const facts = (more: Partial<LookFacts>): LookFacts => ({ released: [], entries: [], settled: [], again: [], leavings: [], ...more })
const box = (id: string, boxes: Record<string, number>, rest = 0, gone = false): ShipmentGarments => ({ id, gone, rest, boxes: new Map(Object.entries(boxes)) })
const LAST = Number.MAX_SAFE_INTEGER
/** What is packed in a shipment that is here: it leaves last. */
const parts = (shipment: ShipmentGarments, at = LAST): Leaving[] => [...[...shipment.boxes].map(([basketId, quantity]) => out(at, quantity, basketId, shipment.id)), ...(shipment.rest > 0 ? [out(at, shipment.rest, null, shipment.id)] : [])]
const door = (given: LookFacts, shipment: ShipmentGarments, others: readonly Leaving[] = []) => unlookedOn(given, shipment, shipment.gone ? [] : [...others, ...parts(shipment)]).count

describe('a person looks at every label once', () => {
  it('a check of the whole order, then the print, then the door: every box is asked for what is in it', () => {
    const plan = facts({ released: [released(null, 10, 10)] })
    expect([unlookedHere(plan).here, door(plan, box('s1', { A: 4 })), door(plan, box('s2', {}, 6))]).toEqual([10, 4, 6])
    // One press on the first box: it is done, and the others are not.
    const pressed = facts({ ...plan, entries: [looked('A', 20, 4, 's1')] })
    expect([unlookedHere(pressed).here, door(pressed, box('s1', { A: 4 })), door(pressed, box('s3', { B: 6 }))]).toEqual([6, 0, 6])
    // One press for the order, before the boxes were packed: nobody is asked any more.
    const whole = facts({ ...plan, entries: [looked(null, 20, 10)] })
    expect([unlookedHere(whole).here, door(whole, box('s1', { A: 4 })), door(whole, box('s2', {}, 6))]).toEqual([0, 0, 0])
  })

  it('a look of the whole order hides no basket that was released by itself', () => {
    const both = facts({ released: [released(null, 10, 10, true), released('C', 11, 5)] })
    expect([door(both, box('s1', { C: 5 })), door(both, box('s2', { A: 5 })), unlookedHere(both).here]).toEqual([5, 0, 5])
  })

  it('what lies in a warehouse of ours answers for itself: never for the garments that are still in the factory', () => {
    const gone = box('there', {}, 10, true)
    const leavings = parts(gone, 30)
    // All ten were looked at before they left; ten more have new labels in the factory.
    const good = facts({ released: [released('A', 10, 10, true), released('B', 40, 10)], leavings })
    expect([door(good, gone), unlookedHere(good).here]).toEqual([0, 10])
    // Nobody looked before they left (they left bare): asked there, and that press is of no garment in the house.
    const bare = facts({ released: [released('A', 10, 10), released('B', 40, 10)], leavings })
    expect([door(bare, gone), unlookedHere(bare).here]).toEqual([10, 10])
    const pressed = facts({ ...bare, entries: [looked(null, 50, 10, 'there')] })
    expect([door(pressed, gone), unlookedHere(pressed).here]).toEqual([0, 10])
  })

  it('six of a basket of ten in a box: six are asked for, and the four others later', () => {
    const basket = facts({ released: [released('A', 10, 10)] })
    expect(door(basket, box('s1', { A: 6 }))).toBe(6)
    const pressed = facts({ ...basket, entries: [looked('A', 20, 6, 's1')] })
    expect([door(pressed, box('s1', { A: 6 })), door(pressed, box('s2', { A: 4 }), parts(box('s1', { A: 6 }), 90)), unlookedHere(pressed).lacks('A')]).toEqual([0, 4, 4])
  })

  it('a second press for the same box is of the baskets that the first one was not of; and of no label that is not there', () => {
    const base = facts({ released: [released('A', 10, 10), released('B', 11, 4)] })
    const [one, two] = [box('s1', { B: 4, A: 6 }), box('s2', { A: 4 })]
    const look = (given: LookFacts, log: readonly LabelEvent[], shipment: ShipmentGarments) => {
      const stand = standingOf({ tally: { log, again: [], failed: [], then: 0, splits: [] }, released: releasedAsTheyLeft(given.released, parts(shipment)), leavings: [] })
      const owed = [...shipment.boxes].reduce((sum, [basketId, garments]) => sum + Math.min(garments, stand.lacks(basketId)), 0)
      const { count, baskets } = toLookOn(given, shipment, parts(shipment), { ...stand, owed })
      return basketsOfLook(count, baskets)
    }
    const labels = [of('A', 9, 10)]
    expect(look(base, labels, one)).toEqual([{ basketId: 'A', quantity: 6 }])
    const pressed = facts({ ...base, entries: [looked('A', 20, 6, 's1')] })
    expect(look(pressed, labels, one)).toEqual([])
    // The labels of the other basket came since.
    const all = [...labels, { ...of('B', 25, 4), shipmentId: 's1' }]
    expect(look(pressed, all, one)).toEqual([{ basketId: 'B', quantity: 4 }])
    const twice = facts({ ...pressed, entries: [...pressed.entries, looked('B', 30, 4, 's1')] })
    expect([look(twice, all, one), look(twice, all, two), unlookedHere(twice).here]).toEqual([[], [{ basketId: 'A', quantity: 4 }], 4])
  })

  it('a word that leaves nothing to look at, said of one box, is of that box alone', () => {
    const base = { released: [released('A', 10, 10)] }
    const word = facts({ ...base, settled: [{ ...of('A', 20, 6), shipmentId: 's1' }] })
    expect([door(word, box('s1', { A: 6 })), door(word, box('s2', { A: 4 })), unlookedHere(word).here]).toEqual([0, 4, 4])
    // Said when it lay in our warehouse.
    const leavings = [out(15, 6, 'A', 's1')]
    expect([door(facts({ ...word, leavings }), box('s1', { A: 6 }, 0, true)), unlookedHere(facts({ ...word, leavings })).lacks('A')]).toEqual([0, 4])
  })

  it('garments that leave before their release are asked for the look too', () => {
    expect([door(facts({}), box('s1', { A: 5 })), door(facts({}), box('s2', {}, 3))]).toEqual([5, 3])
  })

  it('a label that is printed again after "on and good" is looked at again; one that nobody looked at yet is asked for once', () => {
    const base = { released: [released('A', 10, 5)] }
    expect(unlookedHere(facts({ ...base, again: [of('A', 15, 1)], entries: [looked('A', 20, 5)] })).here).toBe(0)
    const later = facts({ ...base, entries: [looked('A', 20, 5)], again: [of('A', 25, 1)] })
    expect([unlookedHere(later).here, door(later, box('s1', { A: 5 }))]).toEqual([1, 1])
    // Said of the shipment: the shipment is asked again.
    expect(door(facts({ ...base, entries: [looked('A', 20, 5, 's1')], again: [of('A', 25, 1)] }), box('s1', { A: 5 }))).toBe(1)
  })

  it('a word that leaves nothing to look at counts as a look, with its basket', () => {
    const word = facts({ released: [released('A', 10, 5), released('B', 11, 5)], settled: [of('A', 20, 5)] })
    expect([door(word, box('s1', { A: 5 })), door(word, box('s2', { B: 5 })), unlookedHere(word).here]).toEqual([0, 5, 5])
  })

  it('a press is on the baskets that lack it, the sure ones first; what is left names none', () => {
    expect(basketsOfLook(7, [{ basketId: 'A', most: 2 }, { basketId: 'B', most: 0 }, { basketId: 'A', most: 3 }])).toEqual([{ basketId: 'A', quantity: 5 }, { basketId: null, quantity: 2 }])
    expect(basketsOfLook(2, [{ basketId: 'A', most: 5 }])).toEqual([{ basketId: 'A', quantity: 2 }])
  })
})

describe('did the check look at the label', () => {
  const tally = (more: Partial<LabelTally> = {}): LabelTally => ({ log: [], again: [], failed: [], then: 0, splits: [], ...more })
  const check = { signedAt: 20, releasedAt: 25, basketId: 'A', garments: 5 }

  it('only when the garments had their labels as it was signed: a label of the same press, or of later, came after it', () => {
    expect(hadLabels(tally({ log: [of('A', 10, 5)] }), [], [], check)).toBe(true)
    for (const log of [[], [of('A', 20, 5)], [of('A', 22, 5)], [of('A', 10, 4)], [of('B', 10, 5)]]) expect(hadLabels(tally({ log }), [], [], check), JSON.stringify(log)).toBe(false)
    // The printer did not print it.
    expect(hadLabels(tally({ log: [of('A', 10, 5)], failed: [{ id: 'job', at: 10, quantity: 5, basketId: 'A' }] }), [], [], check)).toBe(false)
  })

  it('a check of the whole order: the labels that were there go to what was released first', () => {
    const lot = { signedAt: 20, basketId: null }
    const log = [of('A', 10, 4)]
    expect(hadLabels(tally({ log }), [], [], { ...lot, releasedAt: 25, garments: 4 })).toBe(true)
    expect(hadLabels(tally({ log }), [], [of(null, 25, 4)], { ...lot, releasedAt: 30, garments: 6 })).toBe(false)
  })

  it('"it is on the garment already" counts while it stands, and was never there once it is taken back', () => {
    const note = of('A', 20, 5)
    const log = [{ ...note, said: true }, { ...note, at: 40, quantity: -5, said: true }]
    expect(hadLabels(tally({ log: [log[0]!] }), [note], [], check)).toBe(true)
    // Undone, and the label printed later.
    expect(hadLabels(tally({ log: [...log, of('A', 50, 5)] }), [], [], check)).toBe(false)
  })
})

describe('whatever happens in between', () => {
  // A small factory whose garments we can see. A person at a door looks at what is in the boxes, or gives a reason.
  type Garment = { readonly basketId: string; released: boolean; looked: boolean; shipmentId: string | null; gone: boolean }
  const NAMES = ['A', 'B', 'C']
  const run = (next: (most: number) => number, named: boolean) => {
    const wrong: string[] = []
    const garments: Garment[] = NAMES.flatMap((basketId) => Array.from({ length: next(4) + 1 }, () => ({ basketId, released: false, looked: false, shipmentId: null, gone: false })))
    const [checks, entries, leavings] = [[] as CheckedRelease[], [] as LookedEntry[], [] as Leaving[]]
    const all = () => facts({ released: checks, entries, leavings })
    const ships: { readonly id: string; readonly named: boolean; gone: boolean }[] = []
    const shipmentOf = (ship: (typeof ships)[number]): ShipmentGarments => {
      const own = garments.filter((garment) => garment.shipmentId === ship.id)
      const boxes = new Map<string, number>()
      if (ship.named) for (const garment of own) boxes.set(garment.basketId, (boxes.get(garment.basketId) ?? 0) + 1)
      return { id: ship.id, gone: ship.gone, boxes, rest: ship.named ? 0 : own.length }
    }
    const release = (own: Garment[], at: number, basketId: string | null) => {
      if (own.length === 0) return
      const seen = next(2) === 0
      checks.push(released(basketId, at, own.length, seen))
      for (const garment of own) [garment.released, garment.looked] = [true, garment.looked || seen]
    }
    for (let at = 1; at <= 14; at += 1) {
      const act = next(6)
      const free = garments.filter((garment) => !garment.released)
      if (act === 0) {
        const basketId = NAMES[next(3)]!
        if (garments.every((garment) => garment.basketId !== basketId || !garment.released)) release(free.filter((garment) => garment.basketId === basketId), at, basketId)
      } else if (act === 1) release(free, at, null)
      else if (act === 2) {
        const ready = garments.filter((garment) => garment.released && garment.shipmentId === null)
        if (ready.length === 0) continue
        const ship = { id: `s${at}`, named: named || next(2) === 0, gone: false }
        ships.push(ship)
        for (let count = next(ready.length) + 1; count > 0; count -= 1) ready.splice(next(ready.length), 1)[0]!.shipmentId = ship.id
      } else if (act <= 4) {
        const ship = ships.find((one) => !one.gone)
        if (!ship) continue
        const own = garments.filter((garment) => garment.shipmentId === ship.id)
        const asked = unlookedOn(all(), shipmentOf(ship), [...ships.filter((one) => !one.gone && one !== ship).flatMap((one) => parts(shipmentOf(one), 900)), ...parts(shipmentOf(ship))])
        const truth = own.filter((garment) => !garment.looked).length
        if (asked.count < truth) wrong.push(`${at}: ${truth} leave unlooked, ${asked.count} are asked for`)
        if (named && asked.count > truth) wrong.push(`${at}: ${asked.count} are asked for, ${truth} are open`)
        if (asked.count > 0 && next(3) > 0) {
          for (const { basketId, quantity } of basketsOfLook(asked.count, asked.baskets)) entries.push(looked(basketId, at, quantity, ship.id))
          for (const garment of own) garment.looked = true
        }
        if (act === 4) {
          leavings.push(...parts(shipmentOf(ship), at))
          ship.gone = true
          for (const garment of own) garment.gone = true
        }
      } else {
        const house = unlookedHere(all())
        const here = garments.filter((garment) => garment.released && !garment.gone)
        if (named && house.here !== here.filter((garment) => !garment.looked).length) wrong.push(`${at}: the order says ${house.here}`)
        if (house.here === 0 || next(2) === 0) continue
        for (const { basketId, quantity } of basketsOfLook(house.here, NAMES.map((one) => ({ basketId: one, most: house.lacks(one) })))) entries.push(looked(basketId, at, quantity))
        for (const garment of here) garment.looked = true
      }
    }
    return wrong
  }
  const dice = (seed: number) => (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most

  it('where the boxes name their baskets, what is asked is exactly what nobody looked at', () => {
    const next = dice(11)
    for (let count = 0; count < 400; count += 1) expect(run(next, true), `run ${count}`).toEqual([])
  })
  it('where they do not, nobody leaves without a question', () => {
    const next = dice(12)
    for (let count = 0; count < 400; count += 1) expect(run(next, false), `run ${count}`).toEqual([])
  })
})
