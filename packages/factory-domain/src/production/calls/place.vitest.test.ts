import { describe, expect, it } from 'vitest'
import { placeShown, saidPlaceOf, withPlace, wordsOfNote } from './place'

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
})
