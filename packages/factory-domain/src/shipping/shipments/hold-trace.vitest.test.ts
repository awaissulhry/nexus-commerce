import { describe, expect, it } from 'vitest'
import { traceHold, type HoldArea, type TraceMove } from './hold-trace'

const AREA: Record<string, HoldArea> = { hold: 'hold', hold2: 'hold', good: 'finished', second: 'shelf' }
const areaOf = (place: string): HoldArea => AREA[place]!
/** "in", "good", "good:1" (names the garment of move 1), "scrap", "second", "undo:3" … one move each, of one piece. */
const story = (...steps: string[]): TraceMove[] => {
  const moves: TraceMove[] = []
  const WAYS: Record<string, readonly [string | null, string | null, boolean]> = {
    in: [null, 'hold', true],
    offShelf: ['good', 'hold', true],
    good: ['hold', 'good', false],
    scrap: ['hold', null, false],
    second: ['hold', 'second', false],
    secondGood: ['second', 'good', false],
    secondOut: ['second', null, false],
    secondBack: ['second', 'hold', false],
    byHand: ['good', 'hold', false],
  }
  steps.forEach((step, index) => {
    const [name, what] = step.split(':') as [string, string | undefined]
    if (name === 'undo') {
      const undone = moves[Number(what)]!
      moves.push({ ...undone, id: `m${index}`, from: undone.to, to: undone.from, reversalOfId: undone.id })
      return
    }
    const [from, to, named] = WAYS[name]!
    moves.push({ id: `m${index}`, pieces: 1, from, to, of: what === undefined ? null : `m${what}`, named, reversalOfId: null })
  })
  return moves
}
const waiting = (steps: string[], ...came: number[]) => {
  const trace = traceHold(story(...steps), areaOf)
  return came.map((index) => trace.waits(`m${index}`))
}

describe('which garment waits for Quality', () => {
  it('until it is good, or scrapped', () => {
    expect([waiting(['in'], 0), waiting(['in', 'good'], 0), waiting(['offShelf', 'scrap'], 0)]).toEqual([[true], [false], [false]])
  })

  it('two wait and Quality names the good one: that one is free, the other one waits', () => {
    expect(waiting(['in', 'in', 'good:1'], 0, 1)).toEqual([true, false])
    expect(waiting(['in', 'in', 'good:1', 'scrap:0'], 0, 1)).toEqual([false, false])
  })

  it('two wait and nobody says which: both wait, until something names them or none of them waits', () => {
    expect(waiting(['in', 'in', 'good'], 0, 1)).toEqual([true, true])
    expect(waiting(['in', 'in', 'good', 'scrap'], 0, 1)).toEqual([false, false])
    // The first was free in the count; Quality names it as the one that still lies there: the other one was the good one.
    const trace = traceHold(story('in', 'in', 'good', 'scrap:0'), areaOf)
    expect([trace.good('m0'), trace.good('m1'), trace.waits('m0'), trace.waits('m1')]).toEqual([0, 1, false, false])
  })

  it('what is decided stays decided when another one comes later', () => {
    expect(waiting(['in', 'good', 'in'], 0, 2)).toEqual([false, true])
  })

  it('the word taken back never was; one that is put back by hand may be any that was good', () => {
    expect(waiting(['in', 'good', 'undo:1'], 0)).toEqual([true])
    expect(waiting(['in', 'in', 'good:0', 'byHand'], 0, 1)).toEqual([true, true])
    expect(waiting(['in', 'in', 'good:0', 'byHand', 'good:1', 'scrap'], 0, 1)).toEqual([false, false])
    // A row of a return says which one it brings: no other is meant.
    expect(waiting(['in', 'good', 'offShelf'], 0, 2)).toEqual([false, true])
  })

  it('put back by hand: one less is good, until it is good again; scrapped, it never is', () => {
    const ten = (...then: Omit<TraceMove, 'id' | 'named' | 'reversalOfId'>[]) => {
      const moves = [{ pieces: 10, from: null, to: 'hold', of: null }, { pieces: 10, from: 'hold', to: 'good', of: null }, { pieces: 3, from: 'good', to: 'hold', of: null }, ...then]
      const trace = traceHold(moves.map((move, index) => ({ ...move, id: `m${index}`, named: index === 0, reversalOfId: null })), areaOf)
      return [trace.good('m0'), trace.scrapped('m0'), trace.waits('m0')]
    }
    expect(ten()).toEqual([7, 0, true])
    expect(ten({ pieces: 3, from: 'hold', to: null, of: null })).toEqual([7, 3, false])
    expect(ten({ pieces: 1, from: 'hold', to: null, of: null }, { pieces: 2, from: 'hold', to: 'good', of: null })).toEqual([9, 1, false])
    expect(ten({ pieces: 3, from: 'hold', to: 'good', of: null }, { pieces: 2, from: 'good', to: 'hold', of: null })).toEqual([8, 0, true])
  })

  it('a hand put ordinary ones there before: those that came back lend first, whichever the hand took', () => {
    const moves = [
      { pieces: 2, from: 'good', to: 'hold', named: false },
      { pieces: 2, from: 'hold', to: 'good', named: false },
      { pieces: 2, from: null, to: 'hold', named: true },
      { pieces: 2, from: 'hold', to: 'good', named: false },
      { pieces: 2, from: 'good', to: 'hold', named: false },
      { pieces: 2, from: 'hold', to: null, named: false },
    ].map((move, index): TraceMove => ({ ...move, id: `m${index}`, of: null, reversalOfId: null }))
    const good = (until: number) => traceHold(moves.slice(0, until), areaOf).good('m2')
    expect([good(4), good(5), good(6)]).toEqual([2, 0, 0])
  })

  it('what a hand took before a garment came is not that garment: scrapped or still waiting, it holds back none that came later', () => {
    const came = (...then: Omit<TraceMove, 'id' | 'reversalOfId'>[]) => {
      const moves = [{ pieces: 2, from: 'good', to: 'hold', of: null, named: false }, ...then]
      const trace = traceHold(moves.map((move, index) => ({ ...move, id: `m${index}`, reversalOfId: null })), areaOf)
      const parcel = `m${moves.findIndex((move) => move.named)}`
      return [trace.good(parcel), trace.scrapped(parcel)]
    }
    const [scrap, parcel, good] = [{ pieces: 2, from: 'hold', to: null, of: null, named: false }, { pieces: 2, from: null, to: 'hold', of: null, named: true }, { pieces: 2, from: 'hold', to: 'good', of: null, named: false }]
    expect(came(scrap, parcel, good)).toEqual([2, 0])
    // The first two still lie there, and Quality named the parcel.
    expect(came(parcel, { ...good, of: 'm1' })).toEqual([2, 0])
    // Nobody named it: it can be the parcel that still lies there. In doubt, it is held.
    expect(came(parcel, good)).toEqual([0, 0])
  })

  it('says what is sure: good, or scrapped; of two of which one was scrapped without a word, neither is', () => {
    const sure = (steps: string[], ...came: number[]) => {
      const trace = traceHold(story(...steps), areaOf)
      return came.map((index) => (trace.surelyGood(`m${index}`) ? 'good' : trace.surelyScrapped(`m${index}`) ? 'scrapped' : null))
    }
    expect(sure(['in', 'in', 'good:0', 'scrap:1'], 0, 1)).toEqual(['good', 'scrapped'])
    expect(sure(['in', 'in', 'good', 'scrap'], 0, 1)).toEqual([null, null])
    expect(sure(['in', 'in', 'good', 'good'], 0, 1)).toEqual(['good', 'good'])
    expect(sure(['in', 'in', 'good:0'], 0, 1)).toEqual(['good', null])
    expect(sure(['in', 'good', 'byHand'], 0)).toEqual([null])
    expect(sure(['in', 'good', 'byHand', 'scrap'], 0)).toEqual([null])
  })

  it('a garment that was shipped since is not the one that somebody put back by hand', () => {
    const moves = story('in', 'in', 'good:0', 'good:1', 'byHand')
    const trace = traceHold(moves, areaOf, new Set(['m0']))
    expect([trace.waits('m0'), trace.surelyGood('m0'), trace.good('m0')]).toEqual([false, true, 1])
    expect([trace.waits('m1'), trace.good('m1'), trace.lying('hold').origins.map((origin) => origin.id)]).toEqual([true, 0, ['m1', 'm4']])
    const both = traceHold(moves, areaOf, new Set(['m0', 'm1']))
    expect([both.waits('m0'), both.waits('m1'), both.waits('m4'), both.good('m0') + both.good('m1')]).toEqual([false, false, true, 2])
  })

  it('second quality is not good: of two, the one that goes to the good ones is free when it is named, and nobody is when it is not', () => {
    const two = ['in', 'second', 'in', 'second']
    expect(waiting([...two, 'secondGood:2'], 0, 2)).toEqual([true, false])
    expect(waiting([...two, 'secondGood'], 0, 2)).toEqual([true, true])
    expect(waiting([...two, 'secondGood', 'secondOut'], 0, 2)).toEqual([false, false])
    expect(waiting(['in', 'second', 'secondBack', 'good'], 0)).toEqual([false])
  })

  it('says what may lie at a place, for the one who looks', () => {
    const lying = (...steps: string[]) => traceHold(story(...steps), areaOf).lying('hold')
    expect(lying('in', 'in', 'good:0')).toEqual({ pieces: 1, origins: [{ id: 'm1', atMost: 1 }] })
    expect(lying('in', 'in', 'good')).toEqual({ pieces: 1, origins: [{ id: 'm0', atMost: 1 }, { id: 'm1', atMost: 1 }] })
    expect(lying('in', 'good')).toEqual({ pieces: 0, origins: [] })
  })

  it('several pieces of one origin', () => {
    const moves: TraceMove[] = [
      { id: 'a', pieces: 3, from: null, to: 'hold', of: null, named: true, reversalOfId: null },
      { id: 'b', pieces: 2, from: null, to: 'hold', of: null, named: true, reversalOfId: null },
      { id: 'c', pieces: 2, from: 'hold', to: 'good', of: 'a', named: false, reversalOfId: null },
    ]
    const trace = traceHold(moves, areaOf)
    expect([trace.good('a'), trace.good('b'), trace.lying('hold')]).toEqual([2, 0, { pieces: 3, origins: [{ id: 'a', atMost: 1 }, { id: 'b', atMost: 2 }] }])
  })
})

/** Random stories in which each garment has a true place: the trace never frees one that waits, and nobody waits for ever. */
describe('against the truth', () => {
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
  const play = (seed: number, says: number) => {
    const random = rng(seed)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const moves: TraceMove[] = []
    const garments: { id: string; at: string | null }[] = []
    const last: { move: TraceMove; garment: { id: string; at: string | null } }[] = []
    for (let step = 0; step < 12; step++) {
      const id = `m${step}`
      const waits = garments.filter((garment) => garment.at === 'hold' || garment.at === 'second' || garment.at === 'hold2')
      const roll = random()
      const undo = last.filter((entry) => entry.garment.at === entry.move.to && !moves.some((move) => move.reversalOfId === entry.move.id))
      const before = last[last.length - 1]
      if (roll < 0.4 || waits.length === 0) {
        moves.push({ id, pieces: 1, from: null, to: 'hold', of: null, named: true, reversalOfId: null })
        garments.push({ id, at: 'hold' })
        last.length = 0
      } else if (roll < 0.5 && before && undo.includes(before)) {
        moves.push({ id, pieces: 1, from: before.move.to, to: before.move.from, of: before.move.of, named: false, reversalOfId: before.move.id })
        before.garment.at = before.move.from
        last.length = 0
      } else {
        const garment = pick(waits)
        const to = pick(['good', 'good', null, 'second', 'hold2', 'hold'].filter((place) => place !== garment.at))
        const move: TraceMove = { id, pieces: 1, from: garment.at, to, of: random() < says ? garment.id : null, named: false, reversalOfId: null }
        moves.push(move)
        garment.at = to
        last.push({ move, garment })
      }
    }
    return { moves, garments, trace: traceHold(moves, areaOf) }
  }
  const lies = (at: string | null) => at !== null && at !== 'good'

  it('also when somebody puts a good garment back by hand, and calls it by its number or only "put there by hand"', () => {
    for (let seed = 1; seed <= 12_000; seed++) {
      const random = rng(seed)
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      const moves: TraceMove[] = []
      const garments: { id: string; names: string[]; at: string | null }[] = []
      for (let step = 0; step < 12; step++) {
        const id = `m${step}`
        const waits = garments.filter((garment) => lies(garment.at))
        const good = garments.filter((garment) => garment.at === 'good')
        const roll = random()
        if (roll < 0.25 && good.length > 0) {
          const garment = pick(good)
          moves.push({ id, pieces: 1, from: 'good', to: 'hold', of: null, named: false, reversalOfId: null })
          garment.names.push(id)
          garment.at = 'hold'
        } else if (roll < 0.5 || waits.length === 0) {
          moves.push({ id, pieces: 1, from: null, to: 'hold', of: null, named: true, reversalOfId: null })
          garments.push({ id, names: [id], at: 'hold' })
        } else {
          const garment = pick(waits)
          const to = pick(['good', 'good', null, 'second'].filter((place) => place !== garment.at))
          moves.push({ id, pieces: 1, from: garment.at, to, of: random() < 0.7 ? pick([garment.names[0]!, garment.names[garment.names.length - 1]!]) : null, named: false, reversalOfId: null })
          garment.at = to
        }
      }
      const trace = traceHold(moves, areaOf)
      const story = JSON.stringify(moves.map((move) => [move.id, move.from, move.to, move.of]))
      const sum = (say: (origin: string) => number) => garments.reduce((all, garment) => all + say(garment.id), 0)
      expect([sum(trace.good), sum(trace.scrapped)], story).toEqual([garments.filter((garment) => garment.at === 'good').length, garments.filter((garment) => garment.at === null).length])
      for (const garment of garments) if (trace.surelyGood(garment.id)) expect(garment.at, `${garment.id} in ${story}`).toBe('good')
      for (const garment of garments) if (trace.surelyScrapped(garment.id)) expect(garment.at, `${garment.id} in ${story}`).toBeNull()
      for (const garment of garments) if (lies(garment.at)) expect(trace.waits(garment.id), `${garment.id} in ${story}`).toBe(true)
      if (!garments.some((garment) => lies(garment.at))) for (const garment of garments) expect(trace.waits(garment.id), `${garment.id} in ${story}`).toBe(false)
    }
  })

  it('never frees a garment that still waits, however many moves name nobody; and when none waits, none is kept', () => {
    for (const says of [0, 0.3, 0.7, 1])
      for (let seed = 1; seed <= 4000; seed++) {
        const { moves, garments, trace } = play(seed * 7 + says * 10, says)
        const story = JSON.stringify(moves.map((move) => [move.id, move.from, move.to, move.of, move.reversalOfId]))
        for (const garment of garments) if (lies(garment.at)) expect(trace.waits(garment.id), `${garment.id} in ${story}`).toBe(true)
        if (!garments.some((garment) => lies(garment.at))) for (const garment of garments) expect(trace.waits(garment.id), `${garment.id} in ${story}`).toBe(false)
        // The count is right in every story, whoever is meant.
        expect(garments.reduce((sum, garment) => sum + trace.good(garment.id), 0), story).toBe(garments.filter((garment) => garment.at === 'good').length)
        for (const place of ['hold', 'hold2', 'second']) {
          const seen = trace.lying(place)
          expect(seen.pieces, story).toBe(garments.filter((garment) => garment.at === place).length)
          for (const garment of garments) if (garment.at === place) expect(seen.origins.map((origin) => origin.id), story).toContain(garment.id)
        }
      }
  })

  it('several pieces in one move, some put back by hand: the count is right, and none is called good or scrapped that is not', () => {
    for (let seed = 1; seed <= 12_000; seed++) {
      const random = rng(seed)
      const some = <T>(list: readonly T[]): T[] => [...list].sort(() => random() - 0.5).slice(0, 1 + Math.floor(random() * Math.min(3, list.length)))
      const moves: TraceMove[] = []
      const garments: { origin: string; at: string | null }[] = []
      const move = (id: string, some: { at: string | null }[], from: string | null, to: string | null, of: string | null, named: boolean) => {
        moves.push({ id, pieces: some.length, from, to, of, named, reversalOfId: null })
        for (const garment of some) garment.at = to
      }
      for (let step = 0; step < 10; step++) {
        const id = `m${step}`
        const good = garments.filter((garment) => garment.at === 'good')
        const from = ['hold', 'second'].filter((place) => garments.some((garment) => garment.at === place))[Math.floor(random() * 2)]
        const roll = random()
        if (roll < 0.2 && good.length > 0) move(id, some(good), 'good', 'hold', null, false)
        else if (roll < 0.5 || from === undefined) {
          const came = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({ origin: id, at: null as string | null }))
          garments.push(...came)
          move(id, came, null, 'hold', null, true)
        } else {
          const there = garments.filter((garment) => garment.at === from)
          const to = ['good', 'good', null, 'second'].filter((place) => place !== from)[Math.floor(random() * 3)]!
          const origin = random() < 0.6 ? there[Math.floor(random() * there.length)]!.origin : null
          move(id, some(there.filter((garment) => origin === null || garment.origin === origin)), from, to, origin, false)
        }
      }
      const trace = traceHold(moves, areaOf)
      const story = JSON.stringify(moves.map((entry) => [entry.id, entry.pieces, entry.from, entry.to, entry.of]))
      const origins = [...new Set(garments.map((garment) => garment.origin))]
      const sum = (say: (origin: string) => number) => origins.reduce((all, origin) => all + say(origin), 0)
      expect([sum(trace.good), sum(trace.scrapped)], story).toEqual([garments.filter((garment) => garment.at === 'good').length, garments.filter((garment) => garment.at === null).length])
      for (const origin of origins) {
        const own = garments.filter((garment) => garment.origin === origin)
        if (own.some((garment) => lies(garment.at))) expect(trace.waits(origin), `${origin} in ${story}`).toBe(true)
        if (trace.surelyGood(origin)) expect(own.every((garment) => garment.at === 'good'), `${origin} in ${story}`).toBe(true)
        if (trace.surelyScrapped(origin)) expect(own.every((garment) => garment.at === null), `${origin} in ${story}`).toBe(true)
        expect(Math.min(trace.good(origin), trace.scrapped(origin), own.length - trace.good(origin) - trace.scrapped(origin)), story).toBeGreaterThanOrEqual(0)
      }
    }
  })

  it('ordinary garments among them, that a hand took off the shelf: never fewer are held than of those that came are not good, and never more than are not good', () => {
    for (let seed = 1; seed <= 12_000; seed++) {
      const random = rng(seed)
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      const moves: TraceMove[] = []
      const garments: { id: string | null; at: string | null }[] = [{ id: null, at: 'good' }, { id: null, at: 'good' }]
      for (let step = 0; step < 12; step++) {
        const id = `m${step}`
        const [waits, good] = [garments.filter((garment) => garment.at === 'hold'), garments.filter((garment) => garment.at === 'good')]
        const roll = random()
        if (roll < 0.3 && good.length > 0) {
          const garment = pick(good)
          moves.push({ id, pieces: 1, from: 'good', to: 'hold', of: null, named: false, reversalOfId: null })
          garment.at = 'hold'
        } else if (roll < 0.5 || waits.length === 0) {
          moves.push({ id, pieces: 1, from: null, to: 'hold', of: null, named: true, reversalOfId: null })
          garments.push({ id, at: 'hold' })
        } else {
          const garment = pick(waits)
          garment.at = pick(['good', 'good', null])
          moves.push({ id, pieces: 1, from: 'hold', to: garment.at, of: random() < 0.5 ? garment.id : null, named: false, reversalOfId: null })
        }
      }
      const trace = traceHold(moves, areaOf)
      const story = JSON.stringify(moves.map((move) => [move.id, move.from, move.to, move.of]))
      const came = garments.flatMap((garment) => garment.id ?? [])
      const held = came.reduce((sum, id) => sum + 1 - trace.good(id), 0)
      const notGood = garments.filter((garment) => garment.at !== 'good')
      expect(held, story).toBeGreaterThanOrEqual(notGood.filter((garment) => garment.id).length)
      expect(held, story).toBeLessThanOrEqual(notGood.length)
      for (const garment of garments) if (garment.id && garment.at === 'hold') expect(trace.waits(garment.id), `${garment.id} in ${story}`).toBe(true)
    }
  })

  it('knows every garment when every move names it', () => {
    for (let seed = 1; seed <= 4000; seed++) {
      const { garments, trace } = play(seed, 1)
      for (const garment of garments) expect([trace.waits(garment.id), trace.good(garment.id)]).toEqual([lies(garment.at), garment.at === 'good' ? 1 : 0])
    }
  })
})
