import { describe, expect, it } from 'vitest'
import { mustBeDrawn, designReady, designStepOf, type DesignFacts } from './rules'

const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 22, hour))
const facts = (over: Partial<DesignFacts> = {}): DesignFacts => ({ needed: true, ask: null, handedOver: null, withDesigner: false, ...over })

describe('the design of an order before its work starts', () => {
  it('goes from nobody to the designer, the office, the customer and the yes', () => {
    expect(designStepOf(facts())).toBe('NOBODY')
    expect(designStepOf(facts({ withDesigner: true }))).toBe('DESIGNER')
    expect(designStepOf(facts({ withDesigner: true, handedOver: at(9) }))).toBe('OFFICE')
    expect(designStepOf(facts({ withDesigner: true, ask: { status: 'OPEN', at: at(10), passedAt: null } }))).toBe('CUSTOMER')
    expect(designStepOf(facts({ withDesigner: true, ask: { status: 'APPROVED', at: at(10), passedAt: null } }))).toBe('YES')
  })
  it('another picture on the order after the yes: the yes was for the picture before, and the design is not ready', () => {
    const yes = { status: 'APPROVED', at: at(10), passedAt: null, pictureBefore: true }
    expect(designStepOf(facts({ withDesigner: true, ask: yes }))).toBe('BEFORE')
    expect(designReady('BEFORE')).toBe(false)
    // While the question is open nobody can say yes to it any more: the office asks again. A newer design of the designer is the office's first.
    expect(designStepOf(facts({ ask: { ...yes, status: 'OPEN' } }))).toBe('BEFORE')
    expect(designStepOf(facts({ ask: { ...yes, status: 'REFUSED' } }))).toBe('CHANGE')
    expect(designStepOf(facts({ ask: yes, handedOver: at(12) }))).toBe('OFFICE')
  })
  it('an answer that the office took back is none: it asks again, whatever the answer was', () => {
    for (const status of ['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED']) expect(designStepOf(facts({ withDesigner: true, ask: { status, at: at(10), passedAt: null, back: true, pictureBefore: true } })), status).toBe('BACK')
    expect(designReady('BACK')).toBe(false)
    expect(designStepOf(facts({ ask: { status: 'APPROVED', at: at(10), passedAt: null, back: true }, handedOver: at(12) }))).toBe('OFFICE')
  })
  it('a wanted change is the office’s until it is passed on; then the designer has it; their new design is the office’s again', () => {
    const refused = { status: 'REFUSED', at: at(10), passedAt: null }
    expect(designStepOf(facts({ withDesigner: true, ask: refused }))).toBe('CHANGE')
    expect(designStepOf(facts({ withDesigner: true, ask: { ...refused, passedAt: at(11) } }))).toBe('DESIGNER')
    expect(designStepOf(facts({ withDesigner: true, ask: { ...refused, passedAt: at(11) }, handedOver: at(12) }))).toBe('OFFICE')
    // A design handed over before the question was asked with it: the answer is the news.
    expect(designStepOf(facts({ ask: refused, handedOver: at(9) }))).toBe('CHANGE')
  })
  it('a question that was withdrawn says nothing; products as they are need nobody', () => {
    expect(designStepOf(facts({ withDesigner: true, ask: { status: 'WITHDRAWN', at: at(10), passedAt: null } }))).toBe('DESIGNER')
    expect(designStepOf(facts({ needed: false }))).toBe('NOT_NEEDED')
    expect(designReady('NOT_NEEDED') && designReady('YES')).toBe(true)
    expect(designReady('CUSTOMER')).toBe(false)
  })
})

describe('what must be drawn', () => {
  it('no product yet, or the customer’s own design that is not finished; never a product as it is', () => {
    expect(mustBeDrawn(null)).toBe(true)
    expect(mustBeDrawn({ status: 'DRAFT', brandPartyId: 'party-1' })).toBe(true)
    expect(mustBeDrawn({ status: 'ACTIVE', brandPartyId: 'party-1' })).toBe(false)
    // One of ours whose papers are not released is no drawing.
    expect(mustBeDrawn({ status: 'DRAFT', brandPartyId: null })).toBe(false)
  })
})
