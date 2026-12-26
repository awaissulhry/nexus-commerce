import { describe, expect, it } from 'vitest'
import { draftOf, hidesValues, isDirty, newDraft, planBody, saveHeld, setOwn, splitValues, type StoredPlan } from './planDraft'
import { paint } from './week'

/** Plans as the page of before stored them: every one must come back byte for byte. */
const base: StoredPlan = { id: 'g', name: 'Evenings', enabled: true, timezone: 'Europe/Rome', marketplace: 'IT', portfolioId: null, defaultTargetKey: 'rest-of-search', campaignIds: ['c1', 'c2', 'c3'], values: {}, windows: [{ days: [1, 2, 3, 4, 5], endHour: 22, startHour: 18, targetKey: 'own-top' }] }
const STORED: Record<string, StoredPlan> = {
  plain: base,
  'off, London, no level for other hours, a whole portfolio': { ...base, enabled: false, timezone: 'Europe/London', defaultTargetKey: null, portfolioId: '7001' },
  'two rows on one hour, a row for every day, a level that is gone': { ...base, windows: [{ days: [6], startHour: 9, endHour: 11, targetKey: 'deleted-one' }, { days: [5, 6, 0], startHour: 8, endHour: 20, targetKey: 'defend-top' }, { days: [], startHour: 0, endHour: 5, targetKey: 'pause' }] },
  'own values of campaigns, with fields this page does not show': { ...base, values: { c2: { 'own-top': { maxCpcCents: 120, stepUpPct: 10, targetISPct: 70 }, pause: { floorBidCents: 10 } }, c3: { 'own-top': { lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 80, maxBiasPct: 400 }], bidMode: 'deltaPct', bidDeltaPct: 12, bidValueCents: null } } } },
  'a value for the whole plan, and one campaign’s own over it': { ...base, values: { '*': { 'own-top': { biasPct: 70 } }, c1: { 'own-top': { biasPct: 70 } }, c2: { 'own-top': { biasPct: 70, maxCpcCents: 90 } }, c3: { 'own-top': { biasPct: 70 } } } },
  'the same value in every campaign': { ...base, values: { c1: { pause: { biasPct: 0 } }, c2: { pause: { biasPct: 0 } }, c3: { pause: { biasPct: 0 } } } },
  'no market, no campaign': { ...base, marketplace: null, campaignIds: [] },
}

describe('a plan for a person who may not see money', () => {
  // The server takes the highest click price and the bid out of the own values; what is left of a level can be nothing.
  const only = { ...base, values: { c1: { 'own-top': {} } } }, some = { ...base, values: { '*': { 'own-top': { biasPct: 20 } } } }
  it('own values may hold a price they did not get, also when nothing of them is left', () => {
    expect([only, some, base, { ...base, values: { c1: {} } }].map((p) => hidesValues(p, false))).toEqual([true, true, false, false])
    expect([only, some].map((p) => hidesValues(p, true))).toEqual([false, false]); expect(hidesValues(null, false)).toBe(false)
  })
})

describe('a stored plan, opened and saved', () => {
  it.each(Object.entries(STORED))('%s: nothing changed, the same bytes', (_name, p) => {
    const d = draftOf(p), body = planBody(p, d)
    expect(JSON.stringify([body.name, body.windows, body.defaultTargetKey, body.targetOverrides, body.timezone, body.portfolioId, body.campaignIds])).toBe(JSON.stringify([p.name, p.windows, p.defaultTargetKey, p.values, p.timezone, p.portfolioId, p.campaignIds]))
    expect('enabled' in body).toBe(false) // on or off is not said, so it stays
    expect(body.marketplace ?? null).toBe(p.marketplace)
    expect(isDirty(d, draftOf(p))).toBe(false)
  })

  it('hours changed: the values and all else stay the same bytes', () => {
    const p = STORED['own values of campaigns, with fields this page does not show']!
    const d = draftOf(p), body = planBody(p, { ...d, week: paint(d.week, 'pause', (_d, h) => h < 5) })
    expect(body.windows).toHaveLength(3) // the night of every day, in two groups of days, and the evenings
    expect(JSON.stringify(body.targetOverrides)).toBe(JSON.stringify(p.values))
  })

  it('on or off is sent only when it was changed; a new plan always says it, and starts Off', () => {
    expect(planBody(base, { ...draftOf(base), auto: false }).enabled).toBe(false)
    const made = planBody(null, { ...newDraft('rest-of-search'), name: ' A ', campaignIds: ['c1'] })
    expect(made).toEqual({ name: 'A', campaignIds: ['c1'], windows: [], defaultTargetKey: 'rest-of-search', targetOverrides: {}, timezone: 'Europe/Rome', portfolioId: null, enabled: false })
  })
})

describe('the values of the levels', () => {
  it('the plan’s and a campaign’s own are told apart', () => {
    expect(splitValues(STORED['a value for the whole plan, and one campaign’s own over it']!.values, base.campaignIds)).toEqual({ plan: { 'own-top': { biasPct: 70 } }, campaigns: { c2: { 'own-top': { maxCpcCents: 90 } } } })
    expect(splitValues(STORED['the same value in every campaign']!.values, base.campaignIds)).toEqual({ plan: { pause: { biasPct: 0 } }, campaigns: {} })
    // One campaign: its value is its own; two of three is not the plan's.
    expect(splitValues({ c1: { pause: { biasPct: 0 } } }, ['c1'])).toEqual({ plan: {}, campaigns: { c1: { pause: { biasPct: 0 } } } })
    expect(splitValues({ c1: { pause: { biasPct: 0 } }, c2: { pause: { biasPct: 0 } } }, base.campaignIds).plan).toEqual({})
  })

  it('a changed value is saved once for the plan, and beside it only what one campaign has of its own', () => {
    const p = STORED['own values of campaigns, with fields this page does not show']!
    let d = setOwn(draftOf(p), 'defend-top', { biasPct: 60 })
    d = setOwn(d, 'pause', null, 'c2')
    expect(planBody(p, d).targetOverrides).toEqual({ '*': { 'defend-top': { biasPct: 60 } }, c2: { 'own-top': { maxCpcCents: 120, stepUpPct: 10, targetISPct: 70 } }, c3: p.values.c3 })
    d = setOwn(setOwn(d, 'defend-top', null), 'own-top', null, 'c2')
    expect(planBody(p, d).targetOverrides).toEqual({ c3: p.values.c3 })
    expect(d.campaignOwn).not.toHaveProperty('c2')
    // Put back as it was: the stored bytes again.
    const was = draftOf(p), back = setOwn(setOwn(was, 'x', { biasPct: 1 }), 'x', null)
    expect(JSON.stringify(planBody(p, back).targetOverrides)).toBe(JSON.stringify(p.values))
  })

  it('a campaign that leaves takes its values along', () => {
    const p = STORED['own values of campaigns, with fields this page does not show']!
    expect(planBody(p, { ...draftOf(p), campaignIds: ['c1', 'c3'] })).toMatchObject({ targetOverrides: { c3: p.values.c3 }, campaignIds: ['c1', 'c3'] })
    expect('marketplace' in planBody(p, { ...draftOf(p), campaignIds: ['c1'] })).toBe(false)
  })
})

it('what is missing before a save, one thing at a time', () => {
  let d = newDraft('')
  expect(saveHeld({ ...d, auto: null })).toContain('cannot read now')
  expect(saveHeld(d)).toContain('name')
  d = { ...d, name: 'A' }
  expect(saveHeld(d)).toContain('campaign')
  d = { ...d, campaignIds: ['c1'] }
  expect(saveHeld(d)).toContain('Paint')
  expect(saveHeld({ ...d, rest: 'x' })).toBeNull()
  expect(saveHeld({ ...d, week: paint(d.week, 'x', () => true) })).toBeNull()
})
