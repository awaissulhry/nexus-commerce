import { describe, expect, it } from 'vitest'
import { readWrite } from './adsWrite'
import { wentBack, whyNotBack } from './wentBack'

describe('did an old value go back', () => {
  it('🔴 a 200 that reversed nothing is a no', () => {
    expect([wentBack(200, { ok: true, reversed: 1 }), wentBack(200, { ok: true, reversed: 0 }), wentBack(409, { ok: false, reversed: 0 }), wentBack(200, { ok: false }), wentBack(200, { ok: true })]).toEqual([true, false, false, false, true])
    expect(readWrite(200, { ok: true, reversed: 0, reason: 'Already undone.' })).toEqual({ ok: false, outcome: 'refused', reason: 'Already undone.' })
  })
  it('says why: for all of it, or for its first line', () => {
    expect([whyNotBack({ reason: 'Too late' }), whyNotBack({ details: [{}, { reason: 'Changed since' }] }), whyNotBack(null)]).toEqual(['Too late', 'Changed since', undefined])
  })
})
