import { describe, expect, it } from 'vitest'
import { USUAL_CALLS } from './usual'
import { READY_DEPARTMENTS, readyNames } from '../departments/ready'
import { answersNextPress, isPerPersonCode, maybeShown, PER_PERSON_CODES, PLACE_MAX, placeFor, placeLocaleOf, placeOfDepartment, placeOfStation, placeShown, placeText, READER_LOCALES, readerLocaleOf, stationShown, TOLD_PLACES, toldPlaceOf } from './place'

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

  it('is read in the language of the reader, whatever language the company keeps it in', () => {
    const departments = READY_DEPARTMENTS.map((entry) => ({ name: entry.name, shortName: entry.shortName, nameI18n: readyNames(entry) }))
    expect([placeFor('Cucitura', departments, 'en'), placeFor('Stitching', departments, 'it'), placeFor('Cucitura', departments, 'ur'), placeFor('Cucitura', departments, 'it')]).toEqual(['Stitching', 'Cucitura', 'سلائی', 'Cucitura'])
    // No department: a station, a person's own words. A department with no words in that language keeps its own name.
    expect(placeFor('SEW-01 · Sewing 1', departments, 'en')).toBe('SEW-01 · Sewing 1')
    expect(placeFor('lavaggio', [{ name: 'Lavaggio', shortName: 'Lav', nameI18n: null }], 'en')).toBe('Lavaggio')
    // The station picked by hand stands behind the department and keeps its name.
    const behind = placeOfDepartment('Cucitura', { code: 'SEW-01', name: 'Sewing 1' })
    expect([behind, placeFor(behind, departments, 'en'), placeOfDepartment('Cucitura')]).toEqual(['Cucitura · SEW-01 · Sewing 1', 'Stitching · SEW-01 · Sewing 1', 'Cucitura'])
    // Two departments of one name with different words for the reader: nobody is sent to the wrong one.
    const two = [{ name: 'Finishing', shortName: 'Fin', nameI18n: { it: 'Finitura' } }, { name: 'Trimming', shortName: 'Trim', nameI18n: { it: 'Finitura' } }]
    expect(placeFor('Finitura', two, 'en')).toBe('Finitura')
    expect([readerLocaleOf('en', 'it'), readerLocaleOf('en-GB', 'it'), readerLocaleOf('ur', 'it'), readerLocaleOf('ro', 'en'), readerLocaleOf(null, 'it')]).toEqual(['en', 'en', 'ur', 'en', 'it'])
    for (const locale of READER_LOCALES) expect(Object.values({ ...placeShown(null, locale), ...placeShown(null, locale, 'B-0431') }).every((words) => words.length > 0), locale).toBe(true)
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
    // Called again from a phone whose department was picked before: both places are said.
    expect(toldPlaceOf({ ...call, place: null, callerPlace: 'Stitching' }, 'en')).toEqual({ told: 'STATION', label: 'SEW-01 · who called is near Stitching now' })
    // From no station, or not said yet: the same, and never in the place of the place.
    expect(toldPlaceOf({ ...call, standsElsewhere: true, place: 'Packing', callerPlace: 'Stitching' }, 'en')).toEqual({ told: 'NEAR', label: 'Packing · who called is near Stitching now' })
    expect(toldPlaceOf({ ...call, standsElsewhere: true, place: null, callerPlace: 'Stitching' }, 'en').label).toBe('Place not known · who called is near Stitching now')
    for (const locale of READER_LOCALES) expect(stationShown('SEW-01', 'Packing', locale), locale).toMatch(/^SEW-01 · [^{]*Packing/)
    expect(stationShown('SEW-01', null, 'it')).toBe('SEW-01')
    expect([maybeShown('Stitching', 'en'), maybeShown(null, 'en')]).toEqual(['Who called is near Stitching now', null])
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

describe('the warehouse as a place', () => {
  it('is read in the language of the reader; a department of the factory with that name wins', () => {
    expect(placeFor('Magazzino', [], 'en')).toBe('Warehouse')
    expect(placeFor('Warehouse', [], 'ur')).toBe('گودام')
    expect(placeFor('Warehouse', [{ name: 'Warehouse', shortName: 'Warehouse', nameI18n: { it: 'Deposito' } }], 'it')).toBe('Deposito')
    expect(placeFor('Behind the warehouse door', [], 'it')).toBe('Behind the warehouse door')
  })
})
