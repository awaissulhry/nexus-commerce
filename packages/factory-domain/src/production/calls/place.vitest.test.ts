import { describe, expect, it } from 'vitest'
import { placeAtStation, placeShown, plainWords, saidPlaceOf, TOLD_PLACES, toldPlaceOf, withPlace, wordsOfNote } from './place'

describe('where a call for help comes from when its sender stands at no station', () => {
  it('says that the place is not known, then the place the person named; their words stay', () => {
    const sent = withPlace(null, { name: null, locale: 'en' }, 500)
    expect(sent).toBe('Where: not said yet')
    expect(saidPlaceOf(sent)).toEqual({ name: null, locale: 'en' })
    expect(placeShown(saidPlaceOf(sent)!)).toEqual({ code: 'Place not known', name: 'Ask the person' })

    const told = withPlace(wordsOfNote(sent), { name: 'Stitching', locale: 'en' }, 500)
    expect(saidPlaceOf(told)).toEqual({ name: 'Stitching', locale: 'en' })
    expect(placeShown(saidPlaceOf(told)!)).toEqual({ code: 'Stitching', name: 'Said by the person' })

    const both = withPlace('My hand is caught', saidPlaceOf(told)!, 500)
    expect(both).toBe('Where: Stitching\nMy hand is caught')
    expect(wordsOfNote(both)).toBe('My hand is caught')
  })

  it('a call from its own station has no place line, whatever its words', () => {
    expect(saidPlaceOf(null)).toBeNull()
    expect(saidPlaceOf('The thread is finished')).toBeNull()
    expect(wordsOfNote('The thread is finished')).toBe('The thread is finished')
    // Only the first line counts.
    expect(saidPlaceOf('Come now\nWhere: here')).toBeNull()
  })

  it('in Italian too; the place is never cut and never takes a second line', () => {
    const it = withPlace('x'.repeat(600), { name: 'Cucitura\nsala 2', locale: 'it' }, 500)
    expect(it.length).toBe(500)
    expect(saidPlaceOf(it)).toEqual({ name: 'Cucitura sala 2', locale: 'it' })
    expect(saidPlaceOf(withPlace(null, { name: null, locale: 'it' }, 500))).toEqual({ name: null, locale: 'it' })
  })

  it('a call that another station carries names the station its sender stands at', () => {
    const place = placeAtStation({ code: 'SEW-01', name: 'Sewing 1' }, 'en')
    const note = withPlace('My hand is caught', place, 500)
    expect(note).toBe('Station: SEW-01 · Sewing 1\nMy hand is caught')
    expect(saidPlaceOf(note)).toEqual({ name: 'SEW-01 · Sewing 1', locale: 'en', station: 'SEW-01' })
    expect(placeShown(saidPlaceOf(note)!)).toEqual({ code: 'SEW-01', name: 'Sewing 1' })
    expect(wordsOfNote(note)).toBe('My hand is caught')
    expect(saidPlaceOf(withPlace(null, placeAtStation({ code: 'CUC-1', name: 'Cucito' }, 'it'), 500))).toMatchObject({ station: 'CUC-1', locale: 'it' })
  })

  it('a basket says where to go while no place is known', () => {
    expect(placeShown({ name: null, locale: 'en' }, 'B-0431')).toEqual({ code: 'B-0431', name: 'With the basket' })
    expect(placeShown({ name: 'Cutting', locale: 'en' }, 'B-0431').code).toBe('Cutting')
  })

  it('what a person at a station types never reads as a place line', () => {
    expect(saidPlaceOf(plainWords('Where: at the back'))).toBeNull()
    expect(saidPlaceOf(plainWords('Postazione: 4'))).toBeNull()
    expect(plainWords('The belt is loose')).toBe('The belt is loose')
    expect(plainWords(null)).toBeNull()
  })

  it('a notice names a station only for a call from it', () => {
    const call = { note: null, stationCode: 'SEW-01', basket: null, team: null }
    expect(toldPlaceOf(call)).toEqual({ told: 'STATION', label: 'SEW-01' })
    expect(toldPlaceOf({ ...call, note: 'Station: CUT-02 · Cutting table' })).toEqual({ told: 'STATION', label: 'CUT-02' })
    expect(toldPlaceOf({ ...call, note: 'Where: Cutting' })).toEqual({ told: 'NEAR', label: 'Cutting' })
    expect(toldPlaceOf({ ...call, note: 'Where: not said yet' })).toEqual({ told: 'UNKNOWN', label: 'Place not known' })
    expect(toldPlaceOf({ ...call, note: 'Where: not said yet', basket: 'B-0431' })).toEqual({ told: 'BASKET', label: 'B-0431' })
    expect(toldPlaceOf({ ...call, team: 'Night team' })).toEqual({ told: 'TEAM', label: 'Night team' })
    expect(TOLD_PLACES).toHaveLength(5)
  })
})
