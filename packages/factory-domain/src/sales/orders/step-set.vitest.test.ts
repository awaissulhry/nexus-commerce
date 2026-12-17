import { describe, expect, it } from 'vitest'
import { SHEET_LIFE_KEEPS } from '../orders-sheet/rules'
import {
  customerStepOf,
  HAND_STEPS,
  handStepsKept,
  shownStepFactsOf,
  shownStepOf,
  stepChoicesOf,
  stepSetAskProblems,
  stepSetOpen,
  stepSetStateProblem,
  stepStands,
  STEP_SET_REFUSAL_WORDS,
  STEP_SET_REFUSALS,
} from './step-set'

describe('N16 step by hand: THE shown step', () => {
  it('shows the standing hand step, else the facts', () => {
    expect(shownStepOf('READY', null)).toBe('READY')
    expect(shownStepOf('READY', { step: 'SHIPPED' })).toBe('SHIPPED')
    expect(shownStepOf('IN_PRODUCTION', { step: 'CONFIRMED', factStatusAtSet: 'IN_PRODUCTION' })).toBe('CONFIRMED')
    expect(shownStepFactsOf('READY', { step: 'SHIPPED' })).toEqual({ step: 'SHIPPED', byHand: true })
    expect(shownStepFactsOf('READY', null)).toEqual({ step: 'READY', byHand: false })
  })

  it('a hand step no longer stands once the facts moved (the trigger ends it; a read in between agrees)', () => {
    expect(stepStands('SHIPPED', { step: 'DELIVERED', factStatusAtSet: 'READY' })).toBe(false)
    expect(shownStepOf('SHIPPED', { step: 'DELIVERED', factStatusAtSet: 'READY' })).toBe('SHIPPED')
    // the facts reached the hand step
    expect(shownStepOf('SHIPPED', { step: 'SHIPPED' })).toBe('SHIPPED')
    expect(shownStepFactsOf('SHIPPED', { step: 'SHIPPED' }).byHand).toBe(false)
  })

  it('never on a closed or cancelled order, or one waiting for a yes', () => {
    for (const facts of ['CLOSED', 'CANCELLED', 'PENDING_APPROVAL'] as const) {
      expect(shownStepOf(facts, { step: 'SHIPPED' })).toBe(facts)
      expect(stepSetOpen(facts)).toBe(false)
    }
    expect(stepSetOpen('DELIVERED')).toBe(true)
  })
})

describe('N16: what is asked and when it is refused', () => {
  it('asks a known step and a reason of 3 to 500', () => {
    expect(stepSetAskProblems({ step: 'SHIPPED', reason: 'Picked up at the factory' })).toEqual([])
    expect(stepSetAskProblems({ step: 'PARTLY_SHIPPED', reason: 'ok!' }).map((p) => p.code)).toEqual(['UNKNOWN_STEP'])
    expect(stepSetAskProblems({ step: 'SHIPPED', reason: '  a ' }).map((p) => p.code)).toEqual(['REASON_SHORT'])
    expect(stepSetAskProblems({ step: 'SHIPPED', reason: 'x'.repeat(501) }).map((p) => p.code)).toEqual(['REASON_LONG'])
  })

  it('any step to any step: In production → Confirmed, Confirmed → Delivered, Delivered → Shipped', () => {
    expect(stepSetStateProblem('IN_PRODUCTION', null, 'CONFIRMED')).toBeNull()
    expect(stepSetStateProblem('CONFIRMED', null, 'DELIVERED')).toBeNull()
    expect(stepSetStateProblem('DELIVERED', null, 'SHIPPED')).toBeNull()
    expect(stepSetStateProblem('PARTLY_SHIPPED', null, 'SHIPPED')).toBeNull()
  })

  it('refuses the facts own step, the hand step that stands, and the closed states', () => {
    expect(stepSetStateProblem('READY', null, 'READY')?.code).toBe('SAME_AS_FACTS')
    expect(stepSetStateProblem('READY', { step: 'SHIPPED' }, 'SHIPPED')?.code).toBe('SAME_AS_SHOWN')
    expect(stepSetStateProblem('READY', { step: 'SHIPPED' }, 'DELIVERED')).toBeNull()
    expect(stepSetStateProblem('CLOSED', null, 'SHIPPED')?.code).toBe('CLOSED')
    expect(stepSetStateProblem('CANCELLED', null, 'SHIPPED')?.code).toBe('CANCELLED')
    expect(stepSetStateProblem('PENDING_APPROVAL', null, 'CONFIRMED')?.code).toBe('WAITS_FOR_YES')
  })

  it('the window marks the facts step and the shown one', () => {
    const choices = stepChoicesOf('READY', { step: 'SHIPPED' })
    expect(choices.map((c) => c.step)).toEqual([...HAND_STEPS])
    expect(choices.find((c) => c.facts)?.step).toBe('READY')
    expect(choices.find((c) => c.shown)?.step).toBe('SHIPPED')
    expect(choices.filter((c) => c.refusal !== null).map((c) => c.step)).toEqual(['READY', 'SHIPPED'])
    expect(stepChoicesOf('PARTLY_SHIPPED', null).find((c) => c.facts)?.step).toBe('SHIPPED')
  })

  it('every refusal has its words in both languages', () => {
    for (const code of STEP_SET_REFUSALS) {
      expect(STEP_SET_REFUSAL_WORDS[code].en.length, code).toBeGreaterThan(5)
      expect(STEP_SET_REFUSAL_WORDS[code].it.length, code).toBeGreaterThan(5)
    }
  })
})

describe('N16: the list filters keep an order by its shown step', () => {
  it('each tab keeps the hand steps among its statuses; Shipped and Delivered by their own step', () => {
    expect(handStepsKept(SHEET_LIFE_KEEPS.all)).toEqual([...HAND_STEPS])
    expect(handStepsKept(SHEET_LIFE_KEEPS.confirmed)).toEqual(['CONFIRMED'])
    expect(handStepsKept(SHEET_LIFE_KEEPS.production)).toEqual(['IN_PRODUCTION'])
    expect(handStepsKept(SHEET_LIFE_KEEPS.ready)).toEqual(['READY'])
    expect(handStepsKept(SHEET_LIFE_KEEPS.shipped)).toEqual(['SHIPPED'])
    expect(handStepsKept(SHEET_LIFE_KEEPS.delivered)).toEqual(['DELIVERED'])
    expect(handStepsKept(SHEET_LIFE_KEEPS.incoming)).toEqual([])
    expect(handStepsKept(SHEET_LIFE_KEEPS.withdrawn)).toEqual([])
    expect(handStepsKept(SHEET_LIFE_KEEPS.drafts)).toEqual([])
  })
})

describe('N16: the step the customer reads', () => {
  it('is the shown hand step as a plain word, else the facts the customer way', () => {
    expect(customerStepOf('DELIVERED', 'SHIPPED', { left: 1, delivered: 1 })).toBe('SHIPPED')
    expect(customerStepOf('READY', 'SHIPPED', { left: 0, delivered: 0 })).toBe('SHIPPED')
    expect(customerStepOf('SHIPPED', null, { left: 1, delivered: 1 })).toBe('DELIVERED')
    expect(customerStepOf('PENDING_APPROVAL', 'CONFIRMED', { left: 0, delivered: 0 })).toBe('REQUESTED')
  })
})
