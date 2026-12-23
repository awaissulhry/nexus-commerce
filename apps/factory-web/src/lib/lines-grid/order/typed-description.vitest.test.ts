import { describe, expect, it } from 'vitest'
import { noteStandsInDescription, typedDescriptionOf } from './schema'

const line = (description: string | null) => typedDescriptionOf({ description, style: { code: 'JKT-01', name: 'Leather jacket' }, colourway: { name: 'Black' } })

describe('the note of a line is what a person typed', () => {
  it('words that the server made are no note, in whatever language it made them', () => {
    for (const made of ['JKT-01 Leather jacket - Black', 'JKT-01 Giacca in pelle - Black', 'JKT-01 Giacca in pelle - Black, made to measure', 'JKT-01 Giacca in pelle - Black - size 60 out of the chart, made to measure', 'Replacement for return #4 line 10: JKT-01 Giacca in pelle - Black', 'Size exchange for return #4 line 10: size 52 instead of 50, JKT-01 Giacca in pelle - Black', '', null]) expect(line(made), String(made)).toBeNull()
  })
  it('words of a person are one', () => {
    for (const typed of ['For the team of Anna', 'JKT-01 with a red zip', 'Giacca in pelle']) expect(line(typed)).toBe(typed)
  })
  it('a person\'s words behind the server\'s beginning of a line made for a return are read too, and no new note is written over them', () => {
    const of = { style: { code: 'JKT-01', name: 'Leather jacket' }, colourway: { name: 'Black' } }
    for (const said of ['Replacement for return #4 line 10: For the Rome shop, size 50', 'Sostituzione per il reso #4, riga 10: For the Rome shop']) {
      expect(line(said)).toBe(said)
      expect(noteStandsInDescription({ ...of, description: said })).toBe(false)
    }
    expect(noteStandsInDescription({ ...of, description: 'For the Rome shop' })).toBe(true)
    expect(noteStandsInDescription({ ...of, description: 'JKT-01 Leather jacket - Black' })).toBe(false)
    expect(noteStandsInDescription({ ...of, description: null })).toBe(false)
  })
})
