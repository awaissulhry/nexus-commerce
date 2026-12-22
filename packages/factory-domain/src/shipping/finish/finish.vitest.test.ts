import { describe, expect, it } from 'vitest'
import type { PackLine } from '../shipments'
import { FINISH_REFUSALS, finishRefusalPath, planBoxes, serialNeeds, serialPlan, serialsNeededWords, takeBackRefusal, weightsNeededWords } from './rules'

const jacket = { cellId: 'jacket-L', label: 'Jacket black L', quantity: 3 }
const gloves = { cellId: 'gloves-M', label: 'Gloves M', quantity: 2 }
const all = [jacket, gloves]
const none = new Map<string, number>()
const box = (said?: Record<string, number>, now: Record<string, number> = {}) => ({ ...(said ? { said: new Map(Object.entries(said)) } : {}), now: new Map(Object.entries(now)) })
const plain = (plan: ReturnType<typeof planBoxes>) => (plan.ok ? plan.boxes.map((contents) => Object.fromEntries(contents)) : plan.problems.map((problem) => problem.code))

describe('what lies in each box after the press', () => {
  it('one box takes every piece by itself, whatever lies in it now', () => {
    expect(plain(planBoxes(all, [{ now: none }]))).toEqual([{ 'jacket-L': 3, 'gloves-M': 2 }])
    expect(plain(planBoxes(all, [box(undefined, { 'jacket-L': 1 })]))).toEqual([{ 'jacket-L': 3, 'gloves-M': 2 }])
  })

  it('takes what is said, keeps what lies there, and puts what is left into the one box with nothing', () => {
    expect(plain(planBoxes(all, [box({ 'jacket-L': 1 }), { now: none }]))).toEqual([{ 'jacket-L': 1 }, { 'jacket-L': 2, 'gloves-M': 2 }])
    expect(plain(planBoxes(all, [box(undefined, { 'jacket-L': 3 }), { now: none }]))).toEqual([{ 'jacket-L': 3 }, { 'gloves-M': 2 }])
  })

  it('says what lies in no box instead of guessing', () => {
    const plan = planBoxes(all, [box({ 'jacket-L': 3 }), box({ 'gloves-M': 1 })])
    expect(plan.ok).toBe(false)
    if (!plan.ok) expect(plan.problems[0]).toMatchObject({ code: 'NOT_IN_A_BOX', path: 'refusal/NOT_IN_A_BOX', message: '1 piece is in no box yet (1 × Gloves M).' })
    // Two boxes with nothing: the app does not choose.
    expect(plain(planBoxes(all, [{ now: none }, { now: none }]))).toEqual(['NOT_IN_A_BOX'])
  })

  it('refuses more than there is, and an empty box', () => {
    expect(plain(planBoxes(all, [box({ 'jacket-L': 4, 'gloves-M': 2 })]))).toEqual(['TOO_MANY'])
    expect(plain(planBoxes(all, [box({ 'jacket-L': 3, 'gloves-M': 2 }), { now: none }]))).toEqual(['EMPTY_BOX'])
  })
})

describe('garments with a number of their own', () => {
  const line = (id: string, more: Partial<PackLine> = {}): PackLine => ({ id, workOrderSizeId: 'suit-50', parcelId: 'box-1', quantity: 1, serials: 0, serialTracked: true, ...more })
  const labels = new Map([['suit-50', 'Racing suit 50']])

  it('takes them by itself only when there is no choice', () => {
    const exact = serialPlan(serialNeeds([line('a')], labels, new Map([['suit-50', ['S-1']]])), [])
    expect(exact).toEqual({ take: [{ serial: 'S-1', lineId: 'a' }], open: [] })
    const choice = serialPlan(serialNeeds([line('a')], labels, new Map([['suit-50', ['S-1', 'S-2']]])), [])
    expect(choice.take).toEqual([])
    expect(serialsNeededWords(choice.open)).toBe('Say which numbers go: 1 × Racing suit 50. Each of these garments has a number of its own.')
    expect(serialPlan(serialNeeds([line('a')], labels, new Map([['suit-50', ['S-1', 'S-2']]])), ['S-2']).take).toEqual([{ serial: 'S-2', lineId: 'a' }])
  })

  it('never guesses which number lies in which of two boxes', () => {
    const needs = serialNeeds([line('a'), line('b', { parcelId: 'box-2' })], labels, new Map([['suit-50', ['S-1', 'S-2']]]))
    expect(serialPlan(needs, []).open).toHaveLength(2)
    // One said: the other is the only one left for the only line left.
    expect(serialPlan(needs, ['S-2'])).toEqual({ take: [{ serial: 'S-2', lineId: 'a' }, { serial: 'S-1', lineId: 'b' }], open: [] })
  })

  it('leaves goods by batch and lines that have their numbers alone', () => {
    expect(serialNeeds([line('a', { serialTracked: false }), line('b', { serials: 1 })], labels, new Map())).toEqual([])
  })
})

describe('the way back', () => {
  const facts = { number: 'SH-1', status: 'PACKED' as const, liveNote: null, labelled: 0, mayCancelNote: false, mayVoidLabels: false }
  it('goes while the goods are here, and asks the office where a paper or a label names them', () => {
    expect(takeBackRefusal(facts)).toBeNull()
    expect(takeBackRefusal({ ...facts, liveNote: '7/2026' })?.code).toBe('NOTE_RIGHT')
    expect(takeBackRefusal({ ...facts, liveNote: '7/2026', mayCancelNote: true })).toBeNull()
    expect(takeBackRefusal({ ...facts, labelled: 1 })?.code).toBe('LABEL_RIGHT')
    expect(takeBackRefusal({ ...facts, status: 'SHIPPED' })?.code).toBe('LEFT')
    expect(takeBackRefusal({ ...facts, status: 'DRAFT' })?.code).toBe('NOTHING_TO_TAKE_BACK')
  })
})

it('names each refusal by its path', () => {
  expect(FINISH_REFUSALS.map(finishRefusalPath).every((path) => path.startsWith('refusal/'))).toBe(true)
  expect(weightsNeededWords([2, 1])).toBe('Type the weight of box 1, 2: the delivery note says it.')
})
