/**
 * The Negative Targeting builder's "Stop waste — may run alone" section (wave 4) — the pure half: the form a starter or a
 * saved rule opens on, the field checks, what the first action carries, and why Automate stays held. Values made up.
 * The ticks of the ad groups that go off with it, and come back exactly: `_maker/maker.vitest.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { autoHeldBy, EXACT_ONLY_ASKS, formOfSaved, formOfStarter, sectionProblems, stopWastePayload, type MappedGroup, type Starter } from './stopWasteSectionModel'

const TERM: Starter = { kind: 'NEGATE_TERM', windowDays: 60, minClicks: 20, cpaMultiple: 1.5, spendFloorCents: 1500 }
const exactOnly: MappedGroup = { look: true, types: { P: false, E: true, product: false } }

describe('the form', () => {
  it('a starter opens off, its money only when the API gave it', () => {
    expect(formOfStarter(TERM)).toEqual({ on: false, kind: 'NEGATE_TERM', windowDays: '60', minClicks: '20', cpaMultiple: '1.5', spendFloor: '15' })
    expect(formOfStarter({ ...TERM, spendFloorCents: undefined }, true)).toMatchObject({ on: true, spendFloor: null })
  })

  it('a saved rule\'s section reads back on; none, or a kind it does not know, stays off', () => {
    expect(formOfSaved({ kind: 'PAUSE_KEYWORD', windowDays: 30, minClicks: 25, cpaMultiple: 2, spendFloorCents: 2500 }, true))
      .toEqual({ on: true, kind: 'PAUSE_KEYWORD', windowDays: '30', minClicks: '25', cpaMultiple: '2', spendFloor: '25' })
    expect(formOfSaved({ kind: 'PAUSE_KEYWORD', spendFloorCents: 2500 }, false)?.spendFloor).toBeNull()
    expect(formOfSaved(undefined, true)).toBeNull()
    expect(formOfSaved({ kind: 'OTHER' }, true)).toBeNull()
  })
})

describe('the checks and what is saved', () => {
  it('off: nothing to check, nothing carried — an old rule saves exactly as before', () => {
    const off = { ...formOfStarter(TERM), windowDays: 'nonsense' }
    expect(sectionProblems(off)).toEqual({})
    expect(stopWastePayload(off)).toBeNull()
  })

  it('on: the API\'s bounds, a decimal comma read', () => {
    const on = formOfStarter(TERM, true)
    expect(sectionProblems(on)).toEqual({})
    expect(stopWastePayload({ ...on, cpaMultiple: '2,5', spendFloor: '12,5' })).toEqual({ kind: 'NEGATE_TERM', windowDays: 60, minClicks: 20, cpaMultiple: 2.5, spendFloorCents: 1250 })
    expect(Object.keys(sectionProblems({ ...on, windowDays: '88', minClicks: '0', cpaMultiple: '11', spendFloor: '0' }))).toEqual(['windowDays', 'minClicks', 'cpaMultiple', 'spendFloor'])
    expect(sectionProblems({ ...on, windowDays: '30.5' }).windowDays).toMatch(/whole number of days, 14 to 87/)
    expect(stopWastePayload({ ...on, minClicks: '' })).toBeNull()
    // Money hidden: no bar is sent, the API keeps its default.
    expect(stopWastePayload({ ...on, spendFloor: null })).not.toHaveProperty('spendFloorCents')
  })
})

describe('Automate: may run alone, or why it stays held (the API\'s own shape and words)', () => {
  const on = formOfStarter(TERM, true)
  it('a negative exact only — E where it looks, no P or product target anywhere — at ad-group level: may run alone', () => {
    expect(autoHeldBy(on, { negationLevel: 'adgroup', groups: [exactOnly, { look: false, types: { P: false, E: true, product: false } }] })).toBeNull()
  })
  it('a phrase or a product target ticked (where it looks or not), E missing, a campaign-level negative, or no ad group: held, with why', () => {
    expect(autoHeldBy(on, { negationLevel: 'adgroup', groups: [{ look: true, types: { P: true, E: true, product: false } }] })).toBe(EXACT_ONLY_ASKS)
    expect(autoHeldBy(on, { negationLevel: 'adgroup', groups: [exactOnly, { look: false, types: { P: false, E: false, product: true } }] })).toBe(EXACT_ONLY_ASKS)
    expect(autoHeldBy(on, { negationLevel: 'adgroup', groups: [{ look: true, types: { P: false, E: false, product: false } }] })).toBe(EXACT_ONLY_ASKS)
    expect(autoHeldBy(on, { negationLevel: 'both', groups: [exactOnly] })).toMatch(/Negation Level to Ad Group/)
    expect(autoHeldBy(on, { negationLevel: 'adgroup', groups: [] })).toMatch(/Add an ad group/)
  })
  it('"Pause keyword, keep it paused" and the section off are never held here', () => {
    expect(autoHeldBy({ ...on, kind: 'PAUSE_KEYWORD' }, { negationLevel: 'campaign', groups: [] })).toBeNull()
    expect(autoHeldBy({ ...on, on: false }, { negationLevel: 'campaign', groups: [] })).toBeNull()
  })
})
