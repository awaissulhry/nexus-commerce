import { describe, expect, it } from 'vitest'
import { BLANK_PERSON, isBlankPerson, PEOPLE_LIMITS, personPlaceWords, personShapeProblems, rosterChange, type RosterPerson } from './people'

/** Session 2 PR 4: the number typed on a made-to-measure row ("3" is three people, measured later). Every name is made up. */
const open = (id: string): RosterPerson => ({ ...BLANK_PERSON, id })
const anna: RosterPerson = { ...open('anna'), name: 'Anna Rossi' }
const number7: RosterPerson = { ...open('seven'), number: '7' }

describe('the number typed on a made-to-measure row', () => {
  it('more adds people with no name yet; the same number changes nothing', () => {
    expect(rosterChange([], 3)).toEqual({ ok: true, add: 3, remove: [] })
    expect(rosterChange([anna, open('b')], 5)).toEqual({ ok: true, add: 3, remove: [] })
    expect(rosterChange([anna, open('b')], 2)).toEqual({ ok: true, add: 0, remove: [] })
  })
  it('fewer takes away only people nobody filled in, the last ones first, whoever stands between them', () => {
    expect(rosterChange([open('a'), open('b'), open('c')], 1)).toEqual({ ok: true, add: 0, remove: ['b', 'c'] })
    expect(rosterChange([open('a'), anna, open('b'), open('c')], 2)).toEqual({ ok: true, add: 0, remove: ['b', 'c'] })
    expect(rosterChange([open('a'), open('b'), anna], 1)).toEqual({ ok: true, add: 0, remove: ['a', 'b'] })
  })
  it('when people already filled in would have to go, nothing does, and it says who they are (by place when they have no name)', () => {
    expect(rosterChange([anna, number7, open('c')], 1)).toEqual({ ok: false, refusal: 'PEOPLE_NAMED', who: { it: 'Anna Rossi, Persona 2', en: 'Anna Rossi, Person 2' } })
    const many = Array.from({ length: 7 }, (_, index) => ({ ...open(`p${index}`), name: `Rider ${index + 1}` }))
    expect(rosterChange(many, 2)).toMatchObject({ ok: false, who: { en: 'Rider 1, Rider 2, Rider 3, Rider 4, Rider 5, + 2' } })
  })
  it('a row holds at most its number of people', () => {
    expect(rosterChange([], PEOPLE_LIMITS.perLine)).toMatchObject({ ok: true })
    expect(rosterChange([], PEOPLE_LIMITS.perLine + 1)).toEqual({ ok: false, refusal: 'PEOPLE_FULL' })
  })
  it('a person is nobody yet only with no name, number, note, size or sheet, measured later; "Person 2" is said by its place', () => {
    expect(isBlankPerson(BLANK_PERSON)).toBe(true)
    for (const filled of [{ name: 'Anna' }, { number: '7' }, { note: 'Tall' }, { measureBy: 'SIZE' as const, size: '48' }, { measureBy: 'SHEET' as const, measurementFileId: 'file' }]) expect(isBlankPerson({ ...BLANK_PERSON, ...filled }), JSON.stringify(filled)).toBe(false)
    expect(personPlaceWords(2)).toEqual({ it: 'Persona 2', en: 'Person 2' })
  })
  it('a person somebody fills in has a name (the people window asks it)', () => {
    expect(personShapeProblems({ name: '', measureBy: 'SIZE', size: '48' })).toEqual([`A name is 1 to ${PEOPLE_LIMITS.name} characters.`])
  })
})
