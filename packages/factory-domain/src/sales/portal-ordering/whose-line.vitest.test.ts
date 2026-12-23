import { describe, expect, it } from 'vitest'
import { MAX_QUOTE_LINES } from '../quotes/quotes'
import { acceptPlanOf, lineMapOf, orderFullProblem, type AcceptInto, type AcceptLineFacts, type PlannedLine } from './office'
import type { LinePerson } from './whose-line'

/** Whose line it is: a garment made to measure is one person's, and the line says which (./whose-line.ts). */
const row = (people: readonly LinePerson[], over: Partial<AcceptLineFacts> = {}): AcceptLineFacts => ({
  id: 'row-1', seq: 1, kind: 'MADE_TO_MEASURE', styleId: 'suit', colourwayId: 'black', sizes: [], quantity: null, byPerson: true, people, peopleSizes: people.map((person) => person.size), note: null, ownWords: 'Made-up suits', colourText: null, ...over,
})
const linesOf = (lines: readonly AcceptLineFacts[], into?: readonly AcceptInto[]): readonly PlannedLine[] => {
  const plan = acceptPlanOf({ number: 'SEED-REQ-1', as: 'ORDER', lines, map: into ? [{ lineId: 'row-1', into }] : [], prices: [], madeToMeasureOrder: true, sizesToFollow: true })
  if (plan.kind !== 'PLAN') throw new Error(plan.words)
  return plan.lines
}
const whose = (lines: readonly PlannedLine[]) => lines.map((line) => [line.sizes.map((size) => size.size).join(' '), line.measured ?? false, line.people?.map((person) => person.id) ?? null])
const SETTE = { id: 'sette', size: null, sheet: true }
const OTTO = { id: 'otto', size: null, sheet: true }
const LATER = { id: 'later', size: null }
const NOVE = { id: 'nove', size: '50' }

describe('whose line it is', () => {
  it('two people with their own sheet and one in a known size: each measured line is of its own person, in whatever order they were typed', () => {
    expect(whose(linesOf([row([SETTE, OTTO, NOVE])]))).toEqual([['50', false, ['nove']], ['', true, ['sette']], ['', true, ['otto']]])
    expect(whose(linesOf([row([NOVE, OTTO, SETTE])]))).toEqual([['50', false, ['nove']], ['', true, ['otto']], ['', true, ['sette']]])
  })
  it('everybody in a known size: one line, of all of them; one person: always theirs', () => {
    expect(whose(linesOf([row([NOVE, { id: 'dieci', size: '52' }])]))).toEqual([['50 52', false, ['nove', 'dieci']]])
    expect(whose(linesOf([row([SETTE])], [{ styleId: 'jacket', colourwayId: 'black', sizes: [{ size: '50', quantity: 1 }] }, { styleId: 'trousers', colourwayId: 'black', sizes: [{ size: '50', quantity: 1 }] }]))).toEqual([['50', false, ['sette']], ['50', false, ['sette']]])
  })
  it('the office divided a row of several people by hand: nobody can know, so it says nobody', () => {
    const half = { styleId: 'suit', sizes: [{ size: '50', quantity: 1 }] }
    expect(whose(linesOf([row([SETTE, OTTO])], [{ ...half, colourwayId: 'black' }, { ...half, colourwayId: 'red' }]))).toEqual([['50', false, null], ['50', false, null]])
  })
  it('the map of the lines keeps the ids of the people, never a size or a name, and says which line has one garment', () => {
    const lines = linesOf([row([SETTE, NOVE, { id: 'dieci', size: '52' }])])
    expect(lineMapOf(lines, [{ id: 'line-a', seq: 10 }, { id: 'line-b', seq: 20 }])).toEqual([
      { requestLineId: 'row-1', requestSeq: 1, into: [{ lineId: 'line-a', seq: 10, people: ['nove', 'dieci'] }, { lineId: 'line-b', seq: 20, people: ['sette'], alone: true }] },
    ])
  })
  it('a row described in words, counted by person: who is measured by a sheet has their own line there too; the others stay together', () => {
    const team = (people: readonly LinePerson[]) => row(people, { kind: 'DESCRIBED' })
    const lines = linesOf([team([NOVE, SETTE, { id: 'dieci', size: '50' }, LATER])])
    expect(whose(lines)).toEqual([['50', false, ['nove', 'dieci', 'later']], ['', true, ['sette']]])
    // One of the three waits for a size; the one with a sheet waits for none and is made to measure.
    expect(lines.map((line) => [line.pieces, line.madeToMeasure ?? false])).toEqual([[3, false], [1, true]])
    // Nobody else is without a size: no size is asked to come later.
    const plan = acceptPlanOf({ number: 'SEED-REQ-1', as: 'ORDER', lines: [team([NOVE, SETTE])], map: [], prices: [], madeToMeasureOrder: false, sizesToFollow: false })
    expect(plan.kind === 'PLAN' && whose(plan.lines)).toEqual([['50', false, ['nove']], ['', true, ['sette']]])
  })
  it('the office typed a size of ours for people with a sheet: a line each, in that size; the sizes that do not say who is who: nobody', () => {
    const typed = (sizes: [string, number][], people: readonly LinePerson[]) => whose(linesOf([row(people)], [{ styleId: 'suit', colourwayId: 'black', sizes: sizes.map(([size, quantity]) => ({ size, quantity })) }]))
    expect(typed([['50', 2]], [SETTE, OTTO])).toEqual([['50', false, ['sette']], ['50', false, ['otto']]])
    expect(typed([['50', 2]], [NOVE, SETTE])).toEqual([['50', false, ['nove']], ['50', false, ['sette']]])
    expect(typed([['50', 1], ['54', 1]], [NOVE, SETTE])).toEqual([['50', false, ['nove']], ['54', false, ['sette']]])
    // Two sizes for two people with a sheet; another number of pieces; another size than the person gave: never a guess.
    expect(typed([['50', 1], ['54', 1]], [SETTE, OTTO])).toEqual([['50 54', false, null]])
    expect(typed([['54', 1]], [NOVE, SETTE])).toEqual([['54', false, null]])
    expect(typed([['54', 2]], [NOVE, SETTE])).toEqual([['54', false, null]])
    // Two suits of one person: a line each, both theirs.
    expect(typed([['50', 2]], [SETTE])).toEqual([['50', false, ['sette']], ['50', false, ['sette']]])
  })
  it('an order without room for a line each is refused in words: never one line, and one sheet, for several people', () => {
    const riders = (count: number) => linesOf([row(Array.from({ length: count }, (_, index) => ({ id: `rider-${index}`, size: null })))])
    expect(orderFullProblem(riders(MAX_QUOTE_LINES))).toBeNull()
    const over = riders(MAX_QUOTE_LINES + 1)
    expect(over.every((line) => line.pieces === 1)).toBe(true)
    expect(orderFullProblem(over)).toEqual({ path: 'order/lines', message: 'An order holds 200 lines, and each garment made to measure is its own line: this one would have 201. Make two orders.' })
  })
})
