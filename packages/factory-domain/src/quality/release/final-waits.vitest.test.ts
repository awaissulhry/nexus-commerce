import { describe, expect, it } from 'vitest'
import { finalWaitOf, reachedCheck, waitingBaskets } from './final-waits'

describe('garments that wait for a final inspection of the whole order', () => {
  it('a basket with nothing left waits no more; a release that names no basket is taken off the first ones', () => {
    const one = (bundleId: string, garments = 1) => ({ bundleId, garments })
    expect(waitingBaskets([one('a'), one('own', 0)], 0)).toEqual(['a'])
    expect(waitingBaskets([one('own', 0), one('a'), one('b'), one('c')], 2)).toEqual(['c'])
    expect(waitingBaskets([one('ten', 10), one('five', 5)], 12)).toEqual(['five'])
    expect(waitingBaskets([one('ten', 10)], 9)).toEqual(['ten'])
  })
  it('is reached at the quality step, past it, and past the last step', () => {
    const route = [{ id: 'sew', seq: 10, workCentreKind: 'SEWING' }, { id: 'check', seq: 20, workCentreKind: 'INSPECTION' }, { id: 'pack', seq: 30, workCentreKind: 'PACKING' }]
    expect(['sew', 'check', 'pack', null].map((at) => reachedCheck(route, at))).toEqual([{ reached: false, past: false }, { reached: true, past: false }, { reached: true, past: true }, { reached: true, past: true }])
    expect(['pack', null].map((at) => reachedCheck(route.filter((step) => step.id !== 'check'), at).reached)).toEqual([false, true])
  })
  it('a passed check leaves the release, every other one the inspection', () => {
    expect([finalWaitOf({ why: 'PLAN', inspectionId: null }), finalWaitOf({ why: 'OPEN_CHECK', inspectionId: 'i' }), finalWaitOf({ why: 'PASSED_CHECK', inspectionId: 'i' })]).toEqual(['INSPECTION', 'INSPECTION', 'RELEASE'])
  })
})
