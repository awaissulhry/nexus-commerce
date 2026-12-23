import { describe, expect, it } from 'vitest'
import { maySayBack, sayPlan, type SayRow } from './say-protection'

const row = (name: string, over: Partial<SayRow> = {}): SayRow => ({ id: name, name, ppeCategory: 'CATEGORY_II', protectionSaid: false, open: true, mayEdit: true, mayDeclare: false, outThere: false, ...over })

describe('"does it protect the rider?" for many in one press', () => {
  it('answers for what waits, and names what stays open and why', () => {
    const plan = sayPlan([row('Tee'), row('Said', { protectionSaid: true }), row('Old', { open: false }), row('Theirs', { mayEdit: false }), row('Sold', { outThere: true })], false)
    expect(plan.say.map((entry) => entry.name)).toEqual(['Tee'])
    expect(plan.left.map((entry) => [entry.row.name, entry.because])).toEqual([['Said', 'SAID'], ['Old', 'ARCHIVED'], ['Theirs', 'EDIT'], ['Sold', 'DECLARATIONS']])
    expect(plan.check).toBeNull()
  })

  it('"no" with pieces out there: one reason for all of them, three named; without the right for the declarations it stops', () => {
    const sold = ['Tee', 'Polo', 'Cap', 'Scarf', 'Belt'].map((name) => row(name, { outThere: true, mayDeclare: true }))
    const plan = sayPlan([row('New'), ...sold], false)
    expect(plan.say).toHaveLength(6)
    expect(plan.check).toMatchObject({ code: 'PROTECTION_GOES', overridable: true })
    expect(plan.check!.said).toMatchObject({ en: expect.stringContaining('Tee, Polo, Cap and 2 more'), it: expect.stringContaining('Tee, Polo, Cap e altri 2') })
    expect(sayPlan([row('Tee', { outThere: true })], false)).toMatchObject({ say: [], check: { code: 'PROTECTION_GOES', overridable: false } })
    // "Yes" never asks a reason.
    expect(sayPlan([...sold, row('Belt 2', { outThere: true })], true)).toMatchObject({ left: [], check: null })
  })

  it('"Undo" opens the question again; it never makes a protective one "not protective"', () => {
    const plain = { ppeStandard: null, ppeClass: null }
    expect(maySayBack({ ppeCategory: 'NOT_PPE', ...plain }, 'CATEGORY_II')).toBe(true)
    expect(maySayBack({ ppeCategory: 'NOT_PPE', ...plain }, 'NOT_PPE')).toBe(true)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ...plain }, 'CATEGORY_II')).toBe(true)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ...plain }, 'NOT_PPE')).toBe(false)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-4:2020', ppeClass: 'A' }, 'CATEGORY_II')).toBe(false)
  })
})
