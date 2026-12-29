import { describe, expect, it } from 'vitest'
import { keptValues, memberValues, storedValues } from './values.js'

const same = (a: unknown, b: unknown) => expect(JSON.stringify(a)).toBe(JSON.stringify(b))

describe('own values of an hourly plan', () => {
  it('a map without a plan value is stored and read exactly as before', () => {
    const map = { c2: { 'own-top': { maxCpcCents: 120, biasPct: 80 } }, gone: { pause: { floorBidCents: 5 } } }
    same(storedValues(map, ['c1', 'c2']), map)
    same(memberValues(map, 'c2'), map.c2)
    same(memberValues(map, 'c1'), {})
    same(storedValues({}, ['c1']), {})
    same(storedValues(null, ['c1']), {})
  })

  it('the plan’s value goes to every campaign, also to one that joins; a campaign’s own field wins', () => {
    const map = { '*': { 'own-top': { biasPct: 90, maxCpcCents: 110 } }, c1: { 'own-top': { biasPct: 40 }, pause: { biasPct: 0 } } }
    expect(memberValues(map, 'c1')).toEqual({ 'own-top': { biasPct: 40, maxCpcCents: 110 }, pause: { biasPct: 0 } })
    expect(memberValues(map, 'joined-later')).toEqual({ 'own-top': { biasPct: 90, maxCpcCents: 110 } })
    const stored = storedValues(map, ['c1', 'c2'])
    expect(stored).toEqual({ '*': map['*'], c1: memberValues(map, 'c1'), c2: { 'own-top': { biasPct: 90, maxCpcCents: 110 } } })
    // Saved again without a change: the same bytes.
    same(storedValues(stored, ['c1', 'c2']), stored)
  })

  it('an empty plan value leaves no trace', () => {
    same(storedValues({ '*': {}, c1: { pause: { biasPct: 0 } } }, ['c1']), { c1: { pause: { biasPct: 0 } } })
  })

  it('a later save keeps what a person set on one campaign’s row', () => {
    const kept = keptValues({}, [{ campaignId: 'c1', targetOverrides: { pause: { floorBidCents: 10 } } }, { campaignId: 'c2', targetOverrides: {} }])
    same(kept, { c1: { pause: { floorBidCents: 10 } } })
    // Taken away on the row: not brought back from an old map.
    same(keptValues({ c1: { pause: { floorBidCents: 10 } } }, [{ campaignId: 'c1', targetOverrides: {} }]), {})
    // A plan value stays, and with it a row that holds nothing yet.
    expect(keptValues({ '*': { pause: { biasPct: 0 } } }, [{ campaignId: 'c1', targetOverrides: null }])).toEqual({ '*': { pause: { biasPct: 0 } } })
  })
})
