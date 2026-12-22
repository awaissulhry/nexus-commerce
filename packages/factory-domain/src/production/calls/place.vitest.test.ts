import { describe, expect, it } from 'vitest'
import { USUAL_CALLS } from './usual'
import { answersNextPress, isPerPersonCode, PER_PERSON_CODES, PLACE_MAX, placeLocaleOf, placeOfStation, placeShown, placeText, TOLD_PLACES, toldPlaceOf } from './place'

describe('where a call for help comes from when its sender does not stand at the station it hangs on', () => {
  it('says that the place is not known, then the place the person said, in the language of the company', () => {
    expect(placeShown(null, 'en')).toEqual({ code: 'Place not known', name: 'Ask the person' })
    expect(placeShown(null, 'it')).toEqual({ code: 'Luogo non noto', name: 'Chiedi alla persona' })
    expect(placeShown('Stitching', 'en')).toEqual({ code: 'Stitching', name: 'Said by the person' })
    expect([placeLocaleOf('en'), placeLocaleOf('it'), placeLocaleOf('de'), placeLocaleOf(null)]).toEqual(['en', 'it', 'it', 'it'])
  })

  it('a basket says where to go while no place is known', () => {
    expect(placeShown(null, 'en', 'B-0431')).toEqual({ code: 'B-0431', name: 'With the basket' })
    expect(placeShown('Cutting', 'en', 'B-0431').code).toBe('Cutting')
  })

  it('a place to keep is one line, never blank and never too long', () => {
    expect(placeText('  Cucitura\nsala 2 ')).toBe('Cucitura sala 2')
    expect([placeText(' \n '), placeText(null), placeText(undefined)]).toEqual([null, null, null])
    expect(placeText('x'.repeat(600))).toHaveLength(PLACE_MAX)
    expect(placeOfStation({ code: 'SEW-01', name: 'Sewing 1' })).toBe('SEW-01 · Sewing 1')
  })

  it('a notice names a station only for a call from it', () => {
    const call = { standsElsewhere: false, place: null, stationCode: 'SEW-01', basket: null, team: null }
    const away = { ...call, standsElsewhere: true }
    expect(toldPlaceOf(call, 'en')).toEqual({ told: 'STATION', label: 'SEW-01' })
    expect(toldPlaceOf({ ...call, basket: 'B-0431' }, 'en')).toEqual({ told: 'STATION', label: 'SEW-01' })
    expect(toldPlaceOf({ ...away, place: 'Cutting' }, 'en')).toEqual({ told: 'NEAR', label: 'Cutting' })
    expect(toldPlaceOf(away, 'en')).toEqual({ told: 'UNKNOWN', label: 'Place not known' })
    expect(toldPlaceOf({ ...away, basket: 'B-0431' }, 'en')).toEqual({ told: 'BASKET', label: 'B-0431' })
    expect(toldPlaceOf({ ...away, team: 'Night team' }, 'en')).toEqual({ told: 'TEAM', label: 'Night team' })
    expect(TOLD_PLACES).toHaveLength(5)
  })
})

describe('whose call it is', () => {
  it('safety is one call for each person; every other kind one for each station', () => {
    expect(PER_PERSON_CODES).toEqual(['SAFETY'])
    expect(USUAL_CALLS.filter((call) => isPerPersonCode(call.code)).map((call) => call.code)).toEqual(['SAFETY'])
    expect(isPerPersonCode('MACHINE')).toBe(false)
  })

  it('an open call answers the next press; a safety call that names nobody only a second tap of the same minute', () => {
    const at = (seconds: number) => new Date(Date.parse('2026-11-17T10:00:00Z') + seconds * 1000)
    const safety = { code: 'SAFETY', named: false, sentAt: at(0) }
    expect([0, 5, 60, 61, 600].map((seconds) => answersNextPress(safety, at(seconds)))).toEqual([true, true, true, false, false])
    // A press kept on the device that comes in after it, of long before.
    expect(answersNextPress(safety, at(-300))).toBe(false)
    expect(answersNextPress({ ...safety, named: true }, at(600))).toBe(true)
    expect(answersNextPress({ ...safety, code: 'MACHINE' }, at(600))).toBe(true)
  })
})
